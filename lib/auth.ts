import { randomUUID } from 'node:crypto';
import { cookies } from 'next/headers';
import type { PoolClient } from 'pg';
import { getPool, withTransaction } from '../db';
import { ApiError, privateJson, publicProfile, readJson, requireSameOrigin, validUsername } from './server-validation';
import {
  AuthValidationError, PasswordWorkBusyError, SESSION_LIFETIME_MS, hashPassword, newRecoveryCode,
  newSessionToken, normalizeRecoveryCode, rateBucket, recoveryHash, requestNetwork, secretHashesEqual,
  sessionCookie, sessionCookieName, sessionHash, sessionTokenFromRequest, validPassword, validSessionToken, verifyPassword,
} from './auth-security';

export type CurrentUser = { userId: string; username: string };
type ProfileRow = { username: string; created_at: number | string; teddy_key: string | null; teddy_version: string | null };
type LoginRow = ProfileRow & { id: string; password_hash: string; recovery_hash: string };
type Operation = 'register' | 'login' | 'recover';
type Limit = { scope: string; subject: string; maximum: number; duration: number };
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const CLEANUP_KEY = Symbol.for('ultimate-teddy-chess.auth-cleanup');

class AuthRateError extends ApiError {
  retryAfter: number;
  constructor(retryAfter: number) {
    super(429, 'Too many account attempts. Please wait a little before trying again.');
    this.retryAfter = retryAfter;
  }
}

function profileValue(row: ProfileRow) {
  return publicProfile({ username: row.username, createdAt: Number(row.created_at), teddyKey: row.teddy_key, teddyVersion: row.teddy_version });
}

function authFailure(error: unknown): Response {
  if (error instanceof AuthRateError) {
    const response = privateJson({ error: error.message }, error.status);
    response.headers.set('Retry-After', String(error.retryAfter));
    return response;
  }
  if (error instanceof PasswordWorkBusyError) {
    const response = privateJson({ error: error.message }, 503);
    response.headers.set('Retry-After', '2');
    return response;
  }
  if (error instanceof AuthValidationError) return privateJson({ error: error.message }, 400);
  if (error instanceof ApiError) return privateJson({ error: error.message }, error.status);
  // Do not write request bodies, passwords, reset codes, cookies, or SQL parameter values to logs.
  console.error('UTC authentication failed', { name: error instanceof Error ? error.name : 'UnknownError' });
  return privateJson({ error: 'Your account could not be updated. Please try again.' }, 500);
}

function strictFields(body: Record<string, unknown>, expected: string[]) {
  if (Object.keys(body).some(key => !expected.includes(key)) || expected.some(key => !(key in body))) {
    throw new ApiError(400, 'Please complete the account form.');
  }
}

async function consumeLimit(limit: Limit, now: number): Promise<number> {
  const key = rateBucket(limit.scope, limit.subject);
  const { rows } = await getPool().query<{ window_start: string; attempts: number }>(`
    INSERT INTO auth_rate_limits (bucket_key, window_start, attempts) VALUES ($1, $2, 1)
    ON CONFLICT (bucket_key) DO UPDATE SET
      window_start = CASE WHEN auth_rate_limits.window_start <= $3 OR auth_rate_limits.window_start > $2
        THEN $2 ELSE auth_rate_limits.window_start END,
      attempts = CASE WHEN auth_rate_limits.window_start <= $3 OR auth_rate_limits.window_start > $2
        THEN 1 ELSE least(auth_rate_limits.attempts + 1, $4) END
    RETURNING window_start, attempts`, [key, now, now - limit.duration, limit.maximum + 1]);
  return rows[0].attempts > limit.maximum ? Math.max(1, Math.ceil((Number(rows[0].window_start) + limit.duration - now) / 1000)) : 0;
}

async function throttle(request: Request, operation: Operation, usernameKey: string) {
  const now = Date.now();
  const host = globalThis as typeof globalThis & { [CLEANUP_KEY]?: number };
  if ((host[CLEANUP_KEY] ?? 0) <= now - MINUTE) {
    host[CLEANUP_KEY] = now;
    // Keep expired sessions and arbitrary invalid-username rate buckets bounded over time.
    // Cleanup is optional; its failure must never skip the limits below.
    await Promise.all([
      getPool().query(`DELETE FROM auth_rate_limits WHERE bucket_key IN (
        SELECT bucket_key FROM auth_rate_limits WHERE window_start < $1 ORDER BY window_start LIMIT 200
      )`, [now - 7 * 24 * HOUR]),
      getPool().query(`DELETE FROM sessions WHERE token_hash IN (
        SELECT token_hash FROM sessions WHERE expires_at <= $1 ORDER BY expires_at LIMIT 200
      )`, [now]),
    ]).catch(() => undefined);
  }
  const network = requestNetwork(request);
  const policies = operation === 'register'
    ? { duration: HOUR, global: 60, network: 12, account: 5 }
    : operation === 'recover'
      ? { duration: HOUR, global: 120, network: 24, account: 6 }
      : { duration: 10 * MINUTE, global: 400, network: 80, account: 10 };
  // Global/account buckets remain effective if a caller can change its IP or forwarding hints.
  const globalRetry = await consumeLimit({ scope: `${operation}:global`, subject: 'all', maximum: policies.global, duration: policies.duration }, now);
  if (globalRetry) throw new AuthRateError(globalRetry);
  const [networkRetry, accountRetry] = await Promise.all([
    consumeLimit({ scope: `${operation}:network`, subject: network, maximum: policies.network, duration: policies.duration }, now),
    consumeLimit({ scope: `${operation}:account`, subject: usernameKey, maximum: policies.account, duration: policies.duration }, now),
  ]);
  const retry = Math.max(networkRetry, accountRetry);
  if (retry) throw new AuthRateError(retry);
}

async function saveSession(client: PoolClient, userId: string, token: string, now: number) {
  // The caller holds its user's row lock. Keep at most ten live sessions per account.
  await client.query(`DELETE FROM sessions WHERE user_id = $1 AND (expires_at <= $2 OR token_hash IN (
    SELECT token_hash FROM sessions WHERE user_id = $1 ORDER BY created_at DESC, token_hash OFFSET 9
  ))`, [userId, now]);
  await client.query('INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES ($1, $2, $3, $4)',
    [sessionHash(token), userId, now + SESSION_LIFETIME_MS, now]);
}

function signedInResponse(profile: ProfileRow, token: string, recoveryCode?: string, created = false): Response {
  const response = privateJson({ profile: profileValue(profile), ...(recoveryCode ? { recoveryCode } : {}) }, created ? 201 : 200);
  response.headers.set('Set-Cookie', sessionCookie(token));
  return response;
}

/** Opaque cookie plus server-side session lookup; visitor-supplied identity headers are never accepted. */
export async function getCurrentUser(): Promise<CurrentUser | null> {
  const token = (await cookies()).get(sessionCookieName())?.value;
  if (!validSessionToken(token)) return null;
  const { rows } = await getPool().query<{ user_id: string; username: string }>(`
    SELECT s.user_id, p.username FROM sessions s JOIN profiles p ON p.user_id = s.user_id
    WHERE s.token_hash = $1 AND s.expires_at > $2 LIMIT 1`, [sessionHash(token), Date.now()]);
  return rows[0] ? { userId: rows[0].user_id, username: rows[0].username } : null;
}

export async function registerAccount(request: Request): Promise<Response> {
  try {
    requireSameOrigin(request);
    const body = await readJson(request);
    strictFields(body, ['username', 'password']);
    const username = validUsername(body.username), usernameKey = username.toLowerCase();
    const password = validPassword(body.password, usernameKey);
    await throttle(request, 'register', usernameKey);
    const passwordHash = await hashPassword(password);
    const recoveryCode = newRecoveryCode(), token = newSessionToken(), id = randomUUID(), now = Date.now();
    const profile = await withTransaction(async client => {
      await client.query('INSERT INTO users (id, password_hash, recovery_hash, created_at) VALUES ($1, $2, $3, $4)',
        [id, passwordHash, recoveryHash(recoveryCode), now]);
      const { rows } = await client.query<ProfileRow>(`INSERT INTO profiles (user_id, username, username_key, created_at, updated_at)
        VALUES ($1, $2, $3, $4, $4) RETURNING username, created_at, teddy_key, teddy_version`, [id, username, usernameKey, now]);
      await saveSession(client, id, token, now);
      return rows[0];
    });
    return signedInResponse(profile, token, recoveryCode, true);
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === '23505') {
      return authFailure(new ApiError(409, 'That username is already taken. Try another one.'));
    }
    return authFailure(error);
  }
}

export async function loginAccount(request: Request): Promise<Response> {
  try {
    requireSameOrigin(request);
    const body = await readJson(request);
    strictFields(body, ['username', 'password']);
    const username = validUsername(body.username), usernameKey = username.toLowerCase();
    if (typeof body.password !== 'string' || body.password.length > 256 || !body.password.isWellFormed()) {
      throw new ApiError(401, 'The username or password is incorrect.');
    }
    await throttle(request, 'login', usernameKey);
    const { rows } = await getPool().query<LoginRow>(`SELECT u.id, u.password_hash, u.recovery_hash,
      p.username, p.created_at, p.teddy_key, p.teddy_version FROM users u JOIN profiles p ON p.user_id = u.id
      WHERE p.username_key = $1 LIMIT 1`, [usernameKey]);
    const account = rows[0];
    const valid = await verifyPassword(body.password, account?.password_hash);
    if (!account || !valid) throw new ApiError(401, 'The username or password is incorrect.');
    const token = newSessionToken(), now = Date.now();
    const profile = await withTransaction(async client => {
      const { rows: locked } = await client.query<LoginRow>(`SELECT u.id, u.password_hash, u.recovery_hash,
        p.username, p.created_at, p.teddy_key, p.teddy_version FROM users u JOIN profiles p ON p.user_id = u.id
        WHERE u.id = $1 FOR UPDATE OF u`, [account.id]);
      // Recovery could have replaced the password while scrypt ran. Never issue an old-password session afterward.
      if (!locked[0] || locked[0].password_hash !== account.password_hash) {
        throw new ApiError(401, 'The username or password is incorrect.');
      }
      await saveSession(client, account.id, token, now);
      return locked[0];
    });
    return signedInResponse(profile, token);
  } catch (error) { return authFailure(error); }
}

export async function recoverAccount(request: Request): Promise<Response> {
  try {
    requireSameOrigin(request);
    const body = await readJson(request);
    strictFields(body, ['username', 'recoveryCode', 'password']);
    const username = validUsername(body.username), usernameKey = username.toLowerCase();
    const password = validPassword(body.password, usernameKey);
    const code = normalizeRecoveryCode(body.recoveryCode);
    await throttle(request, 'recover', usernameKey);
    const { rows } = await getPool().query<LoginRow>(`SELECT u.id, u.password_hash, u.recovery_hash,
      p.username, p.created_at, p.teddy_key, p.teddy_version FROM users u JOIN profiles p ON p.user_id = u.id
      WHERE p.username_key = $1 LIMIT 1`, [usernameKey]);
    const account = rows[0];
    const suppliedHash = recoveryHash(code ?? 'invalid-recovery-code');
    const matches = secretHashesEqual(suppliedHash, account?.recovery_hash ?? '0'.repeat(64));
    if (!account || !code || !matches) throw new ApiError(401, 'The username or recovery code is incorrect.');
    const passwordHash = await hashPassword(password), recoveryCode = newRecoveryCode(), token = newSessionToken(), now = Date.now();
    const profile = await withTransaction(async client => {
      const { rows: locked } = await client.query<LoginRow>(`SELECT u.id, u.password_hash, u.recovery_hash,
        p.username, p.created_at, p.teddy_key, p.teddy_version FROM users u JOIN profiles p ON p.user_id = u.id
        WHERE u.id = $1 FOR UPDATE OF u`, [account.id]);
      if (!locked[0] || !secretHashesEqual(locked[0].recovery_hash, suppliedHash)) {
        throw new ApiError(401, 'The username or recovery code is incorrect.');
      }
      await client.query('UPDATE users SET password_hash = $1, recovery_hash = $2 WHERE id = $3',
        [passwordHash, recoveryHash(recoveryCode), account.id]);
      await client.query('DELETE FROM sessions WHERE user_id = $1', [account.id]);
      await saveSession(client, account.id, token, now);
      return locked[0];
    });
    return signedInResponse(profile, token, recoveryCode);
  } catch (error) { return authFailure(error); }
}

export async function logoutAccount(request: Request): Promise<Response> {
  try {
    requireSameOrigin(request);
    const body = await readJson(request, 1024);
    strictFields(body, []);
    const token = sessionTokenFromRequest(request);
    if (token) await getPool().query('DELETE FROM sessions WHERE token_hash = $1', [sessionHash(token)]);
    const response = privateJson({ ok: true });
    response.headers.set('Set-Cookie', sessionCookie(null));
    return response;
  } catch (error) { return authFailure(error); }
}
