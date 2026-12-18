import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';

export const PASSWORD_MIN_LENGTH = 15;
export const PASSWORD_MAX_LENGTH = 128;
export const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
export const SCRYPT_PARAMETERS = Object.freeze({ N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
const HASH_PREFIX = '$scrypt$32768$8$3$';
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const SALT = /^[A-Za-z0-9_-]{22}$/;
const RECOVERY = /^UTC-[A-Za-z0-9_-]{43}$/;
const DUMMY_SALT = Buffer.from('utc-missing-account-comparison', 'utf8');
const DUMMY_RESULT = Buffer.alloc(32);
const WORK_KEY = Symbol.for('ultimate-teddy-chess.password-work');
const COMMON_PASSWORDS = new Set([
  'passwordpassword', 'password123456789', '123456789012345', '1234567890123456',
  'qwertyuiopasdfgh', 'abcdefghijklmnop', 'letmeinletmeinletmein',
  'ultimate teddy chess', 'ultimateteddychess',
]);

export class AuthValidationError extends Error {}
export class PasswordWorkBusyError extends Error {}

export function validPassword(value: unknown, username?: string): string {
  if (typeof value !== 'string' || value.length > PASSWORD_MAX_LENGTH * 2) {
    throw new AuthValidationError('Use a password with 15–128 characters. A phrase works well.');
  }
  const length = Array.from(value).length;
  if (length < PASSWORD_MIN_LENGTH || length > PASSWORD_MAX_LENGTH || !value.isWellFormed()) {
    throw new AuthValidationError('Use a password with 15–128 characters. A phrase works well.');
  }
  const comparable = value.trim().toLowerCase();
  if (!comparable || /^(.)\1+$/u.test(comparable) || COMMON_PASSWORDS.has(comparable)
    || comparable === username?.toLowerCase()) {
    throw new AuthValidationError('Choose a less predictable password or a longer phrase.');
  }
  return value;
}

function exactBase64(value: string, expression: RegExp, bytes: number): Buffer | null {
  if (!expression.test(value)) return null;
  const decoded = Buffer.from(value, 'base64url');
  return decoded.length === bytes && decoded.toString('base64url') === value ? decoded : null;
}

async function derive(password: string, salt: Buffer): Promise<Buffer> {
  const host = globalThis as typeof globalThis & { [WORK_KEY]?: { active: number } };
  const state = host[WORK_KEY] ??= { active: 0 };
  // The process has a strict memory/work bound even when requests arrive together.
  if (state.active >= 2) throw new PasswordWorkBusyError('Sign-in is busy. Please try again in a moment.');
  state.active++;
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      scrypt(password, salt, 32, SCRYPT_PARAMETERS, (error, result) => error ? reject(error) : resolve(result));
    });
  } finally { state.active--; }
}

/** OWASP's 32 MiB scrypt profile: N=2^15, r=8, p=3; fresh 16-byte salt per password. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const result = await derive(password, salt);
  return `${HASH_PREFIX}${salt.toString('base64url')}$${result.toString('base64url')}`;
}

/** Unknown users perform the same bounded KDF as known users; database hash costs are never executable input. */
export async function verifyPassword(password: string, storedHash: string | null | undefined): Promise<boolean> {
  const pieces = typeof storedHash === 'string' && storedHash.startsWith(HASH_PREFIX)
    ? storedHash.slice(HASH_PREFIX.length).split('$') : [];
  const salt = pieces.length === 2 ? exactBase64(pieces[0], SALT, 16) : null;
  const expected = pieces.length === 2 ? exactBase64(pieces[1], TOKEN, 32) : null;
  const result = await derive(password, salt ?? DUMMY_SALT);
  const matches = timingSafeEqual(result, expected ?? DUMMY_RESULT);
  return !!salt && !!expected && matches;
}

export function newSessionToken(): string { return randomBytes(32).toString('base64url'); }
export function validSessionToken(value: unknown): value is string {
  return typeof value === 'string' && exactBase64(value, TOKEN, 32) !== null;
}
export function sessionHash(token: string): string {
  return createHash('sha256').update('utc-session-v1:').update(token).digest('hex');
}
export function newRecoveryCode(): string { return `UTC-${randomBytes(32).toString('base64url')}`; }
export function normalizeRecoveryCode(value: unknown): string | null {
  const code = typeof value === 'string' ? value.trim() : '';
  return RECOVERY.test(code) && exactBase64(code.slice(4), TOKEN, 32) ? code : null;
}
export function recoveryHash(code: string): string {
  return createHash('sha256').update('utc-recovery-v1:').update(code).digest('hex');
}
export function secretHashesEqual(left: string, right: string): boolean {
  if (!/^[0-9a-f]{64}$/.test(left) || !/^[0-9a-f]{64}$/.test(right)) return false;
  return timingSafeEqual(Buffer.from(left, 'hex'), Buffer.from(right, 'hex'));
}

export function authSecret(): string {
  const secret = process.env.AUTH_SECRET;
  if (!secret || secret.length < 32) throw new Error('AUTH_SECRET must contain at least 32 characters.');
  return secret;
}

export function rateBucket(scope: string, subject: string, secret = authSecret()): string {
  return createHmac('sha256', secret).update('utc-auth-rate-v1\0').update(scope).update('\0').update(subject).digest('hex');
}

/** A supplementary abuse bucket, never identity. Global/account limits also apply when IPs change. */
export function requestNetwork(request: Request): string {
  if (process.env.RENDER !== 'true') return 'local-or-unconfigured-proxy';
  // Render appends ingress addresses. Read from the right so caller-supplied prefixes cannot select a bucket.
  const chain = (request.headers.get('x-forwarded-for') ?? '').split(',');
  const address = chain.at(-1)?.trim() ?? '';
  if (!isIP(address)) return 'unknown-render-ingress';
  return address.includes(':') ? new URL(`http://[${address}]/`).hostname : address;
}

export function sessionCookieName(production = process.env.NODE_ENV === 'production'): string {
  return production ? '__Host-utc_session' : 'utc_session';
}

export function sessionCookie(token: string | null, now = Date.now(), production = process.env.NODE_ENV === 'production'): string {
  if (token !== null && !validSessionToken(token)) throw new Error('Refusing to set an invalid session token.');
  const seconds = token === null ? 0 : SESSION_LIFETIME_MS / 1000;
  const expires = new Date(token === null ? 0 : now + SESSION_LIFETIME_MS).toUTCString();
  return `${sessionCookieName(production)}=${token ?? ''}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}; Expires=${expires}${production ? '; Secure' : ''}`;
}

export function sessionTokenFromRequest(request: Request): string | null {
  const name = sessionCookieName();
  const found = (request.headers.get('cookie') ?? '').split(';').map(part => part.trim()).find(part => part.startsWith(`${name}=`));
  const token = found?.slice(name.length + 1);
  return validSessionToken(token) ? token : null;
}
