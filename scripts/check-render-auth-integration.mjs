import { createHash, randomBytes } from 'node:crypto';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { startPostgresTestApp } from './postgres-test-harness.mjs';
import { normalizeRecoveryCode, rateBucket, recoveryHash, sessionHash, validSessionToken, SESSION_LIFETIME_MS } from '../lib/auth-security.ts';

const report = {
  startedAt: new Date().toISOString(),
  runtime: process.version,
  scope: 'Real production Next HTTP routes with an isolated, temporary, loopback PostgreSQL database. No production service or user records.',
  passed: 0, failed: 0, checks: [],
};
const sourceFiles = ['lib/auth.ts', 'lib/auth-security.ts', 'lib/server-validation.ts', 'db/index.ts',
  'app/api/auth/register/route.ts', 'app/api/auth/login/route.ts', 'app/api/auth/logout/route.ts',
  'app/api/auth/recover/route.ts', 'scripts/check-render-auth-integration.mjs'];
async function sourceHashes() {
  return Object.fromEntries(await Promise.all(sourceFiles.map(async file => [file, createHash('sha256').update(await readFile(file)).digest('hex')])));
}
report.sourceHashes = await sourceHashes();
function ensure(condition, message) { if (!condition) throw new Error(message); }
async function check(name, run) {
  const started = Date.now();
  try {
    await run();
    report.passed++;
    report.checks.push({ name, passed: true, elapsedMs: Date.now() - started });
    console.log(`PASS ${name}`);
  } catch (error) {
    report.failed++;
    // Controlled assertion messages never include passwords, cookies, recovery codes, or SQL rows.
    const reason = error?.constructor === Error ? error.message : error?.name ?? 'UnknownError';
    report.checks.push({ name, passed: false, elapsedMs: Date.now() - started, reason });
    console.error(`FAIL ${name}: ${reason}`);
    throw error;
  }
}

let app;
const suffix = randomBytes(5).toString('hex');
const username = `Auth_${suffix}`;
const password = 'Cedar clouds drift past seven rooftops';
const changedPassword = 'Birch clouds pass over eight rooftops';
const raceName = `Race_${suffix}`;
const capName = `Cap_${suffix}`;
const fixtures = {};

async function request(path, { method = 'POST', payload, cookie, origin, headers = {}, raw } = {}) {
  const requestHeaders = new Headers(headers);
  if (method !== 'GET') {
    if (origin !== null) requestHeaders.set('Origin', origin ?? app.baseUrl);
    if (!requestHeaders.has('Content-Type')) requestHeaders.set('Content-Type', 'application/json');
  }
  if (cookie) requestHeaders.set('Cookie', cookie);
  const response = await fetch(new URL(path, app.baseUrl), {
    method,
    headers: requestHeaders,
    body: method === 'GET' ? undefined : raw ?? JSON.stringify(payload ?? {}),
    signal: AbortSignal.timeout(25_000),
    redirect: 'manual',
  });
  let body;
  try { body = await response.json(); } catch { body = null; }
  const setCookie = response.headers.get('set-cookie');
  return { status: response.status, headers: response.headers, body, setCookie, cookie: setCookie?.split(';')[0] ?? null };
}
function expectStatus(result, status) {
  ensure(result.status === status, `Expected HTTP ${status}; received HTTP ${result.status}.`);
  ensure(result.headers.get('cache-control')?.includes('no-store'), 'Account response must prohibit storage in shared caches.');
}
function token(cookie) {
  const value = cookie?.slice(cookie.indexOf('=') + 1);
  ensure(validSessionToken(value), 'A successful account action must issue a canonical random session token.');
  return value;
}
async function authenticated(cookie) {
  const result = await request('/api/me', { method: 'GET', cookie });
  expectStatus(result, 200);
  return result.body?.authenticated === true;
}
async function register(name, phrase = password) {
  const result = await request('/api/auth/register', { payload: { username: name, password: phrase } });
  expectStatus(result, 201);
  ensure(!!normalizeRecoveryCode(result.body?.recoveryCode), 'Registration must return one valid recovery code.');
  ensure(result.body?.profile?.username === name, 'Registration must return the public profile.');
  token(result.cookie);
  const { rows } = await app.pool.query('SELECT id, password_hash, recovery_hash FROM users JOIN profiles ON user_id = id WHERE username_key = $1', [name.toLowerCase()]);
  ensure(rows.length === 1, 'Registration must persist exactly one user and profile.');
  return { ...result, id: rows[0].id, row: rows[0] };
}

try {
  app = await startPostgresTestApp('auth');

  await check('origin, JSON type, size, field, and password checks reject invalid writes before accounts exist', async () => {
    const before = Number((await app.pool.query('SELECT count(*) FROM users')).rows[0].count);
    const valid = { username, password };
    const invalid = [
      [{ payload: valid, origin: null }, 403],
      [{ payload: valid, origin: 'https://other.invalid' }, 403],
      [{ payload: valid, headers: { 'Sec-Fetch-Site': 'cross-site' } }, 403],
      [{ payload: valid, headers: { 'Content-Type': 'text/plain' } }, 415],
      [{ raw: '{' }, 400],
      [{ raw: '[]' }, 400],
      [{ payload: { ...valid, admin: true } }, 400],
      [{ payload: { username, password: 'short' } }, 400],
      [{ payload: { username: 'bad space', password } }, 400],
      [{ payload: { username, password: 'x'.repeat(5000) } }, 413],
    ];
    for (const [options, expected] of invalid) {
      const result = await request('/api/auth/register', options);
      expectStatus(result, expected);
      ensure(typeof result.body?.error === 'string' && !result.setCookie, 'Rejected account requests need a public error without a session cookie.');
    }
    const after = Number((await app.pool.query('SELECT count(*) FROM users')).rows[0].count);
    ensure(before === after, 'Rejected account requests must not create partial records.');
  });

  await check('anonymous and forged Sites identity headers cannot authenticate a visitor', async () => {
    ensure(!(await authenticated()), 'An anonymous visitor must not be authenticated.');
    const result = await request('/api/me', { method: 'GET', headers: {
      'x-oai-user-id': 'forged-user', 'x-oai-user-email': 'forged@example.invalid',
      'x-oai-user': JSON.stringify({ userId: 'forged-user' }),
    } });
    expectStatus(result, 200);
    ensure(result.body?.authenticated === false, 'Visitor-supplied identity headers must be ignored.');
  });

  await check('registration persists salted credentials and hashed tokens with a production host cookie', async () => {
    fixtures.main = await register(username);
    const item = fixtures.main;
    ensure(item.row.password_hash.startsWith('$scrypt$32768$8$3$'), 'Password storage must use the reviewed fixed scrypt parameters.');
    ensure(!item.row.password_hash.includes(password), 'Password text must never be stored.');
    ensure(item.row.recovery_hash === recoveryHash(item.body.recoveryCode), 'Only a recovery-code hash may persist.');
    ensure(item.row.recovery_hash !== item.body.recoveryCode, 'A recovery code must not be stored in plaintext.');
    const sessions = (await app.pool.query('SELECT token_hash, expires_at, created_at FROM sessions WHERE user_id = $1', [item.id])).rows;
    ensure(sessions.length === 1 && sessions[0].token_hash === sessionHash(token(item.cookie)), 'Only the random session token hash may persist.');
    ensure(Number(sessions[0].expires_at) - Number(sessions[0].created_at) === SESSION_LIFETIME_MS, 'Server sessions must expire after thirty days.');
    ensure(item.setCookie.startsWith('__Host-utc_session=') && item.setCookie.includes('; Secure') && item.setCookie.includes('; HttpOnly')
      && item.setCookie.includes('; SameSite=Lax') && item.setCookie.includes('; Path=/') && !item.setCookie.toLowerCase().includes('domain='),
    'Production session cookies need host-only scope, HTTPS, HttpOnly, SameSite, and root path.');
    ensure(!JSON.stringify(item.body.profile).includes('hash') && Object.keys(item.body).sort().join(',') === 'profile,recoveryCode', 'Registration must return only the agreed public account fields.');
    ensure(await authenticated(item.cookie), 'A freshly registered account must authenticate through /api/me.');
  });

  await check('case-insensitive username collisions roll back the entire registration transaction', async () => {
    const before = Number((await app.pool.query('SELECT count(*) FROM users')).rows[0].count);
    const result = await request('/api/auth/register', { payload: { username: username.toUpperCase(), password } });
    expectStatus(result, 409);
    const after = Number((await app.pool.query('SELECT count(*) FROM users')).rows[0].count);
    const orphaned = Number((await app.pool.query('SELECT count(*) FROM users u LEFT JOIN profiles p ON p.user_id = u.id WHERE p.user_id IS NULL')).rows[0].count);
    ensure(before === after && orphaned === 0 && !result.setCookie, 'A duplicate username must not leave a user, profile, or session behind.');
  });

  await check('login accepts username case differences and issues independent server sessions', async () => {
    const result = await request('/api/auth/login', { payload: { username: username.toUpperCase(), password } });
    expectStatus(result, 200);
    ensure(result.body?.profile?.username === username && !('recoveryCode' in result.body), 'Login must return the account profile without revealing recovery material.');
    ensure(token(result.cookie) !== token(fixtures.main.cookie), 'A login must issue a fresh session token.');
    ensure(await authenticated(result.cookie) && await authenticated(fixtures.main.cookie), 'Independent current sessions must both authenticate.');
    fixtures.login = result;
  });

  await check('wrong passwords and unknown accounts return the same safe error and no cookie', async () => {
    const wrong = await request('/api/auth/login', { payload: { username, password: 'An incorrect but lengthy phrase' } });
    const unknown = await request('/api/auth/login', { payload: { username: `No_${suffix}`, password } });
    expectStatus(wrong, 401); expectStatus(unknown, 401);
    ensure(wrong.body?.error === unknown.body?.error && !wrong.setCookie && !unknown.setCookie, 'Wrong credentials must not reveal account existence or issue a cookie.');
  });

  await check('logout revokes the exact server session and rejects cross-origin logout', async () => {
    const blocked = await request('/api/auth/logout', { cookie: fixtures.login.cookie, origin: 'https://other.invalid' });
    expectStatus(blocked, 403);
    ensure(await authenticated(fixtures.login.cookie), 'A blocked logout must leave the session intact.');
    const result = await request('/api/auth/logout', { cookie: fixtures.main.cookie });
    expectStatus(result, 200);
    ensure(result.body?.ok === true && result.setCookie.includes('Max-Age=0'), 'Logout must clear the browser cookie.');
    ensure(!(await authenticated(fixtures.main.cookie)) && await authenticated(fixtures.login.cookie), 'Logout must revoke only the presented session.');
    const rows = (await app.pool.query('SELECT token_hash FROM sessions WHERE token_hash = $1', [sessionHash(token(fixtures.main.cookie))])).rows;
    ensure(rows.length === 0, 'Reusing a logged-out cookie must fail at the server.');
  });

  await check('server session expiry is enforced even when a client replays its cookie', async () => {
    const result = await request('/api/auth/login', { payload: { username, password } });
    expectStatus(result, 200);
    await app.pool.query('UPDATE sessions SET expires_at = $1 WHERE token_hash = $2', [Date.now() - 1, sessionHash(token(result.cookie))]);
    ensure(!(await authenticated(result.cookie)), 'An expired session must not authenticate.');
  });

  await check('accounts and current sessions survive a real server process restart', async () => {
    await app.restart();
    ensure(await authenticated(fixtures.login.cookie), 'Current sessions must survive a server restart.');
    const result = await request('/api/me', { method: 'GET', cookie: fixtures.login.cookie });
    ensure(result.body?.profile?.username === username, 'The same durable account must load after restart.');
  });

  await check('recovery rotates its one-time code and password while revoking every old session', async () => {
    const invalid = await request('/api/auth/recover', { payload: { username, recoveryCode: 'not-a-code', password: changedPassword } });
    const unknown = await request('/api/auth/recover', { payload: { username: `No_${suffix}`, recoveryCode: fixtures.main.body.recoveryCode, password: changedPassword } });
    expectStatus(invalid, 401); expectStatus(unknown, 401);
    ensure(invalid.body?.error === unknown.body?.error, 'Recovery errors must not reveal account existence.');
    const result = await request('/api/auth/recover', { payload: { username, recoveryCode: `  ${fixtures.main.body.recoveryCode}\n`, password: changedPassword } });
    expectStatus(result, 200);
    ensure(!!normalizeRecoveryCode(result.body?.recoveryCode) && result.body.recoveryCode !== fixtures.main.body.recoveryCode, 'Successful recovery must issue a new random one-time code.');
    ensure(!(await authenticated(fixtures.login.cookie)) && await authenticated(result.cookie), 'Recovery must invalidate every previous session and create a fresh one.');
    const rows = (await app.pool.query('SELECT token_hash FROM sessions WHERE user_id = $1', [fixtures.main.id])).rows;
    ensure(rows.length === 1 && rows[0].token_hash === sessionHash(token(result.cookie)), 'Recovery must atomically replace all server sessions.');
    const oldPassword = await request('/api/auth/login', { payload: { username, password } });
    const currentPassword = await request('/api/auth/login', { payload: { username, password: changedPassword } });
    expectStatus(oldPassword, 401); expectStatus(currentPassword, 200);
    const oldCode = await request('/api/auth/recover', { payload: { username, recoveryCode: fixtures.main.body.recoveryCode, password } });
    expectStatus(oldCode, 401);
    fixtures.recovered = result;
    fixtures.afterRecoveryLogin = currentPassword;
  });

  await check('two simultaneous recovery requests can redeem one code only once', async () => {
    const requests = [
      'A willow tree has fourteen golden leaves',
      'A maple tree has seventeen silver leaves',
    ].map(phrase => request('/api/auth/recover', { payload: { username, recoveryCode: fixtures.recovered.body.recoveryCode, password: phrase } }));
    const results = await Promise.all(requests);
    ensure(results.filter(result => result.status === 200).length === 1 && results.filter(result => result.status === 401).length === 1,
      'Concurrent redemption must have exactly one success and one rejected reused code.');
    const winner = results.find(result => result.status === 200);
    ensure(await authenticated(winner.cookie) && !(await authenticated(fixtures.recovered.cookie)) && !(await authenticated(fixtures.afterRecoveryLogin.cookie)),
      'Only the new recovered session may remain after concurrent redemption.');
    const row = (await app.pool.query('SELECT recovery_hash FROM users WHERE id = $1', [fixtures.main.id])).rows[0];
    ensure(row.recovery_hash === recoveryHash(winner.body.recoveryCode), 'The winning recovery response must match the committed replacement code.');
  });

  await check('a password verified before recovery cannot create a stale session after recovery commits', async () => {
    const account = await register(raceName);
    const lock = await app.pool.connect();
    let recoverPending, loginPending;
    async function waitForLockCount(minimum) {
      const deadline = Date.now() + 3500;
      while (Date.now() < deadline) {
        const { rows } = await app.pool.query("SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%FOR UPDATE OF u%'");
        if (Number(rows[0].count) >= minimum) return;
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      throw new Error('Expected account transactions did not reach the controlled row-lock boundary.');
    }
    try {
      await lock.query('BEGIN');
      await lock.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [account.id]);
      recoverPending = request('/api/auth/recover', { payload: { username: raceName, recoveryCode: account.body.recoveryCode, password: changedPassword } });
      await waitForLockCount(1);
      loginPending = request('/api/auth/login', { payload: { username: raceName, password } });
      await waitForLockCount(2);
      await lock.query('COMMIT');
      const [recovered, staleLogin] = await Promise.all([recoverPending, loginPending]);
      expectStatus(recovered, 200); expectStatus(staleLogin, 401);
      ensure(!staleLogin.setCookie && !(await authenticated(account.cookie)) && await authenticated(recovered.cookie), 'Recovery must win over an in-flight old-password login.');
    } finally {
      await lock.query('ROLLBACK').catch(() => undefined);
      lock.release();
      await Promise.allSettled([recoverPending, loginPending].filter(Boolean));
    }
  });

  await check('the account session cap prunes old sessions without interrupting the latest login', async () => {
    const account = await register(capName);
    let latest;
    for (let index = 0; index < 10; index++) {
      latest = await request('/api/auth/login', { payload: { username: capName, password } });
      expectStatus(latest, 200);
    }
    const count = Number((await app.pool.query('SELECT count(*) FROM sessions WHERE user_id = $1', [account.id])).rows[0].count);
    ensure(count === 10 && !(await authenticated(account.cookie)) && await authenticated(latest.cookie), 'Accounts must retain at most ten current sessions, newest first.');
  });

  await check('concurrent attempts cannot bypass the atomic per-account throttle and restart preserves it', async () => {
    const bucket = rateBucket('login:account', capName.toLowerCase(), app.authSecret);
    await app.pool.query('UPDATE auth_rate_limits SET attempts = 9, window_start = $1 WHERE bucket_key = $2', [Date.now(), bucket]);
    const attempts = await Promise.all(Array.from({ length: 8 }, (_, index) => request('/api/auth/login', {
      payload: { username: capName, password: 'This password is deliberately wrong' },
      headers: { 'x-forwarded-for': `192.0.2.${index + 1}` },
    })));
    ensure(attempts.filter(result => result.status === 401).length === 1 && attempts.filter(result => result.status === 429).length === 7,
      'Exactly one remaining attempt may pass the shared account limit despite concurrency and changing forwarding headers.');
    ensure(attempts.filter(result => result.status === 429).every(result => Number(result.headers.get('retry-after')) > 0 && !result.setCookie), 'Throttled requests must provide Retry-After and no session.');
    const rows = (await app.pool.query('SELECT attempts FROM auth_rate_limits WHERE bucket_key = $1', [bucket])).rows;
    ensure(rows[0]?.attempts === 11, 'Rate counters must saturate atomically at the limit plus one.');
    await app.restart();
    const blocked = await request('/api/auth/login', { payload: { username: capName, password } });
    expectStatus(blocked, 429);
    const keys = (await app.pool.query('SELECT bucket_key FROM auth_rate_limits')).rows;
    ensure(keys.length > 0 && keys.every(row => /^[a-f0-9]{64}$/.test(row.bucket_key)), 'Durable abuse buckets must store HMAC keys rather than raw usernames or IP addresses.');
  });

  await check('auth source files remain unchanged during the live integration run', async () => {
    ensure(JSON.stringify(await sourceHashes()) === JSON.stringify(report.sourceHashes), 'Authentication sources changed during integration; rebuild and rerun before relying on the result.');
  });
} catch (error) {
  if (!report.failed) {
    report.failed++;
    report.checks.push({ name: 'integration harness', passed: false, reason: error?.name ?? 'UnknownError' });
    console.error('FAIL integration harness; inspect the local test runner without sharing environment secrets.');
  }
} finally {
  if (app) await app.cleanup();
  report.finishedAt = new Date().toISOString();
  await mkdir('docs/validation', { recursive: true });
  await writeFile('docs/validation/render-auth-integration-results.json', `${JSON.stringify(report, null, 2)}\n`);
}

if (report.failed) process.exitCode = 1;
