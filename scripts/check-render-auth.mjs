// Bounded cryptographic/credential-boundary checks. No external service or real user data.
import assert from 'node:assert/strict';
import { createHash, scrypt as referenceScrypt } from 'node:crypto';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  AuthValidationError, PasswordWorkBusyError, SCRYPT_PARAMETERS, SESSION_LIFETIME_MS,
  validPassword, hashPassword, verifyPassword, newSessionToken, validSessionToken, sessionHash,
  newRecoveryCode, normalizeRecoveryCode, recoveryHash, secretHashesEqual, authSecret,
  rateBucket, requestNetwork, sessionCookieName, sessionCookie, sessionTokenFromRequest,
} from '../lib/auth-security.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.join(root, 'docs/validation/render-auth-security-results.json');
const sourceFiles = ['lib/auth-security.ts', 'lib/auth.ts', 'scripts/check-render-auth.mjs'];
const hashes = async () => Object.fromEntries(await Promise.all(sourceFiles.map(async file =>
  [file, createHash('sha256').update(await readFile(path.join(root, file))).digest('hex')])));
const initialHashes = await hashes();
const checks = [];
const startedAt = new Date().toISOString();
const phrase = 'violet chess paws dance across the board';
const restore = (key, previous) => previous === undefined ? delete process.env[key] : process.env[key] = previous;

async function check(name, run) {
  const began = Date.now();
  try { await run(); checks.push({ name, passed: true, elapsedMs: Date.now() - began }); console.log(`PASS ${name}`); }
  catch (error) { checks.push({ name, passed: false, elapsedMs: Date.now() - began, error: String(error.stack ?? error) }); throw error; }
}

let fatal;
try {
  await check('password policy permits long Unicode phrases without trimming or character-class rules', () => {
    assert.equal(validPassword(phrase), phrase);
    assert.equal(validPassword(`  ${phrase}  `), `  ${phrase}  `);
    assert.equal(validPassword('🐶 '.repeat(64)), '🐶 '.repeat(64));
    for (const value of ['short', 'a'.repeat(14), 'abcd '.repeat(26), ' '.repeat(20), 'x'.repeat(20), 'passwordpassword', '\ud800'.repeat(16), 123, null]) {
      assert.throws(() => validPassword(value), AuthValidationError);
    }
    assert.throws(() => validPassword('MyVeryLongUsername', 'myverylongusername'), AuthValidationError);
  });

  let encoded;
  await check('password hash agrees with independent Node scrypt at the OWASP 32 MiB profile', async () => {
    encoded = await hashPassword(phrase);
    const pieces = encoded.split('$');
    assert.deepEqual(pieces.slice(0, 5), ['', 'scrypt', '32768', '8', '3']);
    const salt = Buffer.from(pieces[5], 'base64url'), actual = Buffer.from(pieces[6], 'base64url');
    assert.equal(salt.length, 16); assert.equal(actual.length, 32);
    const expected = await new Promise((resolve, reject) => referenceScrypt(phrase, salt, 32,
      { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, (error, value) => error ? reject(error) : resolve(value)));
    assert.deepEqual(actual, expected);
    assert.equal(await verifyPassword(phrase, encoded), true);
    assert.equal(await verifyPassword(`${phrase} `, encoded), false);
    assert.equal(encoded.includes(phrase), false);
    assert.deepEqual(SCRYPT_PARAMETERS, { N: 32768, r: 8, p: 3, maxmem: 67108864 });
  });

  await check('equal passwords receive distinct random salts and hashes', async () => {
    const again = await hashPassword(phrase);
    assert.notEqual(again, encoded);
    assert.notEqual(again.split('$')[5], encoded.split('$')[5]);
    assert.equal(await verifyPassword(phrase, again), true);
  });

  await check('missing or malformed hashes fail closed without accepting database-supplied KDF costs', async () => {
    for (const candidate of [null, '', '$scrypt$1073741824$8$3$evil$evil', encoded.replace('$3$', '$1$'), `${encoded}$extra`]) {
      assert.equal(await verifyPassword(phrase, candidate), false);
    }
  });

  await check('expensive password work is bounded and recovers after overload', async () => {
    const results = await Promise.allSettled([hashPassword(phrase), hashPassword(phrase), hashPassword(phrase)]);
    assert.equal(results.filter(value => value.status === 'fulfilled').length, 2);
    const rejected = results.filter(value => value.status === 'rejected');
    assert.equal(rejected.length, 1);
    assert.ok(rejected[0].reason instanceof PasswordWorkBusyError);
    assert.equal(await verifyPassword(phrase, encoded), true);
  });

  await check('session tokens are canonical random 32-byte values and only their domain-separated hashes persist', () => {
    const tokens = Array.from({ length: 64 }, newSessionToken);
    assert.equal(new Set(tokens).size, tokens.length);
    for (const token of tokens) { assert.equal(validSessionToken(token), true); assert.equal(token.length, 43); assert.match(sessionHash(token), /^[0-9a-f]{64}$/); }
    for (const invalid of ['', 'x'.repeat(44), '%41'.repeat(43), tokens[0] + '=', null]) assert.equal(validSessionToken(invalid), false);
    assert.notEqual(sessionHash(tokens[0]), recoveryHash(tokens[0]));
    assert.equal(sessionHash(tokens[0]).includes(tokens[0]), false);
  });

  await check('recovery codes preserve case, allow surrounding whitespace, and compare only full hashes', () => {
    const code = newRecoveryCode();
    assert.equal(code.length, 47); assert.match(code, /^UTC-[A-Za-z0-9_-]{43}$/);
    assert.equal(normalizeRecoveryCode(` \n${code}\t `), code);
    assert.equal(normalizeRecoveryCode(code.toLowerCase()), null);
    assert.equal(normalizeRecoveryCode(code + '='), null);
    assert.equal(normalizeRecoveryCode('UTC-' + 'A'.repeat(42)), null);
    assert.equal(secretHashesEqual(recoveryHash(code), recoveryHash(code)), true);
    assert.equal(secretHashesEqual(recoveryHash(code), recoveryHash(newRecoveryCode())), false);
    assert.equal(secretHashesEqual('0'.repeat(63), '0'.repeat(64)), false);
  });

  await check('production cookies are Secure HttpOnly same-site host-only with server-aligned expiry', () => {
    const token = newSessionToken(), now = 1_800_000_000_000;
    const cookie = sessionCookie(token, now, true);
    assert.ok(cookie.startsWith('__Host-utc_session='));
    for (const attribute of ['Path=/', 'HttpOnly', 'SameSite=Lax', 'Secure', `Max-Age=${SESSION_LIFETIME_MS / 1000}`, `Expires=${new Date(now + SESSION_LIFETIME_MS).toUTCString()}`]) assert.ok(cookie.includes(attribute));
    assert.equal(cookie.includes('Domain='), false);
    assert.ok(sessionCookie(null, now, true).includes('Max-Age=0'));
    assert.ok(sessionCookie(null, now, true).includes('Expires=Thu, 01 Jan 1970'));
    assert.ok(sessionCookie(token, now, false).startsWith('utc_session='));
    assert.equal(sessionCookie(token, now, false).includes('; Secure'), false);
    assert.throws(() => sessionCookie('forged', now, true));
  });

  await check('request session parsing rejects forged Sites identity and invalid cookie encodings', () => {
    const previous = process.env.NODE_ENV; process.env.NODE_ENV = 'production';
    try {
      const token = newSessionToken();
      assert.equal(sessionCookieName(), '__Host-utc_session');
      assert.equal(sessionTokenFromRequest(new Request('https://utc.test/', { headers: {
        'oai-authenticated-user-id': 'forged', 'oai-authenticated-user-email': 'forged@example.test',
      } })), null);
      assert.equal(sessionTokenFromRequest(new Request('https://utc.test/', { headers: { cookie: `other=123; __Host-utc_session=${token}` } })), token);
      assert.equal(sessionTokenFromRequest(new Request('https://utc.test/', { headers: { cookie: '__Host-utc_session=forged' } })), null);
    } finally { restore('NODE_ENV', previous); }
  });

  await check('throttle keys hide subjects and separate operations and deployment secrets', () => {
    const first = rateBucket('login:account', 'Alice', 'a'.repeat(32));
    assert.match(first, /^[0-9a-f]{64}$/); assert.equal(first.includes('Alice'), false);
    assert.notEqual(first, rateBucket('recover:account', 'Alice', 'a'.repeat(32)));
    assert.notEqual(first, rateBucket('login:account', 'Alice', 'b'.repeat(32)));
    assert.equal(first, rateBucket('login:account', 'Alice', 'a'.repeat(32)));
  });

  await check('network hints cannot override account identity or choose caller-supplied forwarding prefixes', () => {
    const previous = process.env.RENDER; process.env.RENDER = 'true';
    try {
      const request = value => new Request('https://utc.test/', { headers: { 'x-forwarded-for': value } });
      assert.equal(requestNetwork(request('1.2.3.4, 192.0.2.8')), '192.0.2.8');
      assert.equal(requestNetwork(request('8.7.6.5, 192.0.2.8')), '192.0.2.8');
      assert.equal(requestNetwork(request('not-an-ip')), 'unknown-render-ingress');
      assert.equal(requestNetwork(request('2001:0db8:0:0::1')), '[2001:db8::1]');
      process.env.RENDER = 'false';
      assert.equal(requestNetwork(request('8.7.6.5')), 'local-or-unconfigured-proxy');
    } finally { restore('RENDER', previous); }
  });

  await check('missing or short AUTH_SECRET fails closed', () => {
    const previous = process.env.AUTH_SECRET;
    try {
      delete process.env.AUTH_SECRET; assert.throws(authSecret);
      process.env.AUTH_SECRET = 'short'; assert.throws(authSecret);
      process.env.AUTH_SECRET = 'a'.repeat(32); assert.equal(authSecret(), 'a'.repeat(32));
    } finally { restore('AUTH_SECRET', previous); }
  });

  await check('auth sources remain unchanged while measuring', async () => assert.deepEqual(await hashes(), initialHashes));
} catch (error) { fatal = error; }
await mkdir(path.dirname(output), { recursive: true });
await writeFile(output, JSON.stringify({ startedAt, runtime: process.version, sourceHashes: initialHashes,
  scope: 'Cryptographic primitives and input/session boundaries; live routes and database transactions are separate integration checks.',
  references: ['https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html', 'https://nodejs.org/api/crypto.html'],
  passed: checks.filter(item => item.passed).length, failed: checks.filter(item => !item.passed).length, checks }, null, 2) + '\n');
if (fatal) throw fatal;
