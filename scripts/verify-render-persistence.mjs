// Actual production HTTP routes + PostgreSQL transactions. Never a hosted DB.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';
import { migratePostgres } from './migrate-postgres.mjs';
import { startPostgresTestApp } from './postgres-test-harness.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const reportPath = path.join(root, 'docs/validation/render-persistence-results.json');
const sourceFiles = ['db/index.ts', 'db/schema.ts', 'lib/online-service.ts', 'lib/online-rules.ts',
  'lib/server-validation.ts', 'app/api/me/route.ts', 'app/api/profile/route.ts', 'app/api/games/route.ts',
  'app/api/teddy/route.ts', 'scripts/migrate-postgres.mjs', 'scripts/postgres-test-harness.mjs', 'scripts/verify-render-persistence.mjs'];
const hashes = async () => Object.fromEntries(await Promise.all(sourceFiles.map(async file =>
  [file, createHash('sha256').update(await readFile(path.join(root, file))).digest('hex')])));
const beforeHashes = await hashes();
const checks = [];
const cookies = new Map();
let fixture;
let fatal;
let postgresVersion;
let room;
let guest;
let outsider;
let firstRequest;
let firstMove;
let photoUrl;
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6LwAAAABJRU5ErkJggg==', 'base64');

async function check(name, run) {
  const started = Date.now();
  try {
    await run();
    checks.push({ name, passed: true, elapsedMs: Date.now() - started });
    console.log(`PASS ${name}`);
  } catch (error) {
    checks.push({ name, passed: false, elapsedMs: Date.now() - started, error: String(error.stack ?? error) });
    throw error;
  }
}

async function request(route, { user, body, method = 'GET', headers: extraHeaders = {} } = {}) {
  const headers = { origin: fixture.baseUrl, ...extraHeaders };
  if (user && cookies.has(user)) headers.cookie = cookies.get(user);
  if (body !== undefined && !(body instanceof FormData)) headers['content-type'] = 'application/json';
  return fetch(fixture.baseUrl + route, { method, headers, signal: AbortSignal.timeout(20_000),
    body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body) });
}

async function call(route, options) {
  const response = await request(route, options);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  return { status: response.status, data: await response.json(), headers: response.headers };
}

async function expect(route, options, status = 200) {
  const response = await call(route, options);
  assert.equal(response.status, status, JSON.stringify(response.data));
  return response.data;
}

const createRoom = async (user, color = 'w') => (await expect('/api/rooms', {
  user, method: 'POST', body: { mode: 'teddychess', color },
}, 201)).room;
const joinRoom = async (user, code) => (await expect('/api/rooms/join', {
  user, method: 'POST', body: { code },
})).room;
const actionBody = (state, type, fields = {}, requestId = randomUUID()) => ({ type, expectedRevision: state.revision, requestId, ...fields });
const act = async (user, state, type, fields = {}, requestId) => (await expect(`/api/rooms/${state.code}`, {
  user, method: 'POST', body: actionBody(state, type, fields, requestId),
})).room;
const countRoomGames = async code => (await fixture.pool.query(`SELECT count(*)::int AS total FROM games
  WHERE room_id = (SELECT id FROM online_rooms WHERE code = $1)`, [code])).rows[0].total;
const photoForm = (bytes = png, type = 'image/png') => {
  const body = new FormData();
  body.set('photo', new File([bytes], 'fixture.png', { type }));
  return body;
};

try {
  fixture = await startPostgresTestApp('rooms');
  postgresVersion = (await fixture.pool.query('SELECT version() AS version')).rows[0].version;

  await check('advisory-locked migrations apply once, reject changed history, and roll back failed SQL', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'utc-pg-migrations-'));
    try {
      const source = path.join(root, 'db/migrations/postgres');
      for (const file of (await readdir(source)).filter(file => file.endsWith('.sql'))) await cp(path.join(source, file), path.join(directory, file));
      const probe = '9998_integration_probe.sql';
      const sql = 'CREATE TABLE integration_migration_probe (id integer PRIMARY KEY); SELECT pg_sleep(0.15);';
      await writeFile(path.join(directory, probe), sql);
      const runs = await Promise.all([migratePostgres({ pool: fixture.pool, directory, log: () => undefined }),
        migratePostgres({ pool: fixture.pool, directory, log: () => undefined })]);
      assert.equal(runs.reduce((sum, value) => sum + value.applied.length, 0), 1);
      assert.equal((await fixture.pool.query('SELECT count(*)::int AS total FROM app_schema_migrations WHERE version = $1', [probe])).rows[0].total, 1);
      assert.equal((await migratePostgres({ pool: fixture.pool, directory, log: () => undefined })).applied.length, 0);
      await writeFile(path.join(directory, probe), sql + '\n-- modified fixture');
      await assert.rejects(migratePostgres({ pool: fixture.pool, directory, log: () => undefined }), /was modified/);
      await fixture.pool.query('DROP TABLE integration_migration_probe');
      await fixture.pool.query('DELETE FROM app_schema_migrations WHERE version = $1', [probe]);
      await rm(path.join(directory, probe));
      const failed = '9999_integration_failure.sql';
      await writeFile(path.join(directory, failed), 'CREATE TABLE integration_failed_migration (id integer); SELECT 1 / 0;');
      await assert.rejects(migratePostgres({ pool: fixture.pool, directory, log: () => undefined }), /division by zero/);
      assert.equal((await fixture.pool.query("SELECT to_regclass('integration_failed_migration') AS table_name")).rows[0].table_name, null);
      assert.equal((await fixture.pool.query('SELECT count(*)::int AS total FROM app_schema_migrations WHERE version = $1', [failed])).rows[0].total, 0);
      assert.equal((await migratePostgres({ pool: fixture.pool, log: () => undefined })).applied.length, 0);
    } finally { await rm(directory, { recursive: true, force: true }); }
  });

  await check('real registered accounts authorize storage and Sites identity headers cannot impersonate them', async () => {
    assert.equal((await expect('/api/me', {})).authenticated, false);
    await expect('/api/rooms', {}, 401);
    for (const user of ['alpha', 'beta', 'gamma', 'delta', 'limit']) {
      const response = await call('/api/auth/register', { method: 'POST', body: { username: `room_${user}`, password: 'OrangeMittens!38Coffee' } });
      assert.equal(response.status, 201, JSON.stringify(response.data));
      assert.equal(response.data.profile.username, `room_${user}`);
      const cookie = response.headers.get('set-cookie');
      assert.match(cookie, /HttpOnly/);
      assert.match(cookie, /Secure/);
      cookies.set(user, cookie.split(';')[0]);
    }
    const id = (await fixture.pool.query("SELECT user_id FROM profiles WHERE username_key = 'room_alpha'")).rows[0].user_id;
    const forged = { 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': 'fixture@example.test' };
    assert.equal((await expect('/api/me', { headers: forged })).authenticated, false);
    await expect('/api/rooms', { headers: forged }, 401);
    await expect('/api/profile', { user: 'beta', method: 'POST', body: { username: 'ROOM_ALPHA' } }, 409);
    await expect('/api/rooms', { user: 'alpha', method: 'POST', headers: { origin: 'https://wrong.test' }, body: { mode: 'teddychess', color: 'w' } }, 403);
    await expect('/api/rooms', { user: 'alpha', method: 'POST', body: { mode: 'fake', color: 'w' } }, 400);
    await expect('/api/rooms', { user: 'alpha', method: 'POST', body: { mode: 'teddychess', color: 'w', userId: id } }, 400);
    await expect('/api/rooms', { user: 'alpha', method: 'POST', body: { padding: 'x'.repeat(5000) } }, 413);
  });

  await check('private seven-day invitations and lightweight room lists preserve the API contract', async () => {
    room = await createRoom('alpha');
    assert.match(room.code, /^[A-HJ-NP-Z2-9]{8}$/);
    assert.equal(room.status, 'waiting');
    assert.equal(room.yourColor, 'w');
    assert.equal(room.white.username, 'room_alpha');
    assert.equal(room.black, null);
    assert.equal(room.fen, new Chess().fen());
    assert.equal(Date.parse(room.expiresAt) - Date.parse(room.createdAt), 7 * 86400_000);
    assert.equal((await expect(`/api/rooms/${room.code}`, { user: 'beta' }, 404)).room, undefined);
    assert.equal((await expect('/api/rooms', { user: 'beta' })).rooms.length, 0);
    const summary = (await expect('/api/rooms', { user: 'alpha' })).rooms[0];
    assert.equal(summary.code, room.code);
    for (const field of ['fen', 'pgn', 'moves', 'id', 'hostUserId', 'guestUserId', 'userId', 'email']) assert.equal(field in summary, false);
    assert.equal((await joinRoom('alpha', room.code)).revision, 0);
  });

  await check('row-locked concurrent joins admit one guest and hide the full room from outsiders', async () => {
    const attempts = await Promise.all(['beta', 'gamma'].map(async user => ({ user, ...await call('/api/rooms/join', {
      user, method: 'POST', body: { code: room.code },
    }) })));
    assert.deepEqual(attempts.map(value => value.status).sort(), [200, 409]);
    const winner = attempts.find(value => value.status === 200), loser = attempts.find(value => value.status === 409);
    guest = winner.user; outsider = loser.user;
    assert.equal(loser.data.room, undefined);
    assert.equal(winner.data.room.yourColor, 'b');
    assert.equal(winner.data.room.revision, 1);
    assert.equal(Date.parse(winner.data.room.expiresAt) - Date.parse(winner.data.room.updatedAt), 30 * 86400_000);
    room = (await expect(`/api/rooms/${room.code}`, { user: 'alpha' })).room;
    assert.equal(room.black.username, `room_${guest}`);
    assert.equal((await joinRoom(guest, room.code)).revision, 1);
    await expect(`/api/rooms/${room.code}`, { user: outsider }, 404);
    assert.equal((await expect(`/api/rooms/${room.code}`, { user: outsider, method: 'POST', body: actionBody(room, 'resign') }, 404)).room, undefined);
  });

  await check('server legality and revision CAS accept one of two simultaneous legal moves', async () => {
    await expect(`/api/rooms/${room.code}`, { user: 'alpha', method: 'POST', body: { ...actionBody(room, 'resign'), actor: 'b' } }, 400);
    await expect(`/api/rooms/${room.code}`, { user: 'alpha', method: 'POST', body: actionBody(room, 'move', { from: 'e2', to: 'e5' }) }, 400);
    assert.equal((await expect(`/api/rooms/${room.code}`, { user: guest, method: 'POST', body: actionBody(room, 'move', { from: 'e7', to: 'e5' }) }, 409)).code, 'NOT_YOUR_TURN');
    const attempts = ['e2', 'd2'].map(from => ({ from, to: from[0] + '4', requestId: randomUUID() }));
    const responses = await Promise.all(attempts.map(async attempt => ({ ...attempt, ...await call(`/api/rooms/${room.code}`, {
      user: 'alpha', method: 'POST', body: actionBody(room, 'move', { from: attempt.from, to: attempt.to }, attempt.requestId),
    }) })));
    assert.deepEqual(responses.map(value => value.status).sort(), [200, 409]);
    const winner = responses.find(value => value.status === 200), loser = responses.find(value => value.status === 409);
    firstRequest = winner.requestId; firstMove = { from: winner.from, to: winner.to }; room = winner.data.room;
    assert.equal(room.revision, 2);
    assert.equal(room.moves.length, 1);
    assert.equal(loser.data.code, 'STALE_REVISION');
    assert.equal(loser.data.room.fen, room.fen);
    assert.equal((await fixture.pool.query('SELECT count(*)::int AS total FROM online_room_requests')).rows[0].total, 1);
  });

  await check('durable request IDs deduplicate concurrent retries and reject changed action payloads', async () => {
    const replay = await expect(`/api/rooms/${room.code}`, { user: 'alpha', method: 'POST',
      body: { ...actionBody(room, 'move', firstMove, firstRequest), expectedRevision: 1 } });
    assert.equal(replay.room.revision, room.revision);
    assert.equal((await expect(`/api/rooms/${room.code}`, { user: 'alpha', method: 'POST', body: actionBody(room, 'resign', {}, firstRequest) }, 409)).code, 'REQUEST_ID_REUSED');
    const body = actionBody(room, 'move', { from: 'e7', to: 'e5' });
    const responses = await Promise.all([call(`/api/rooms/${room.code}`, { user: guest, method: 'POST', body }),
      call(`/api/rooms/${room.code}`, { user: guest, method: 'POST', body })]);
    assert.deepEqual(responses.map(value => value.status), [200, 200]);
    room = (await expect(`/api/rooms/${room.code}`, { user: 'alpha' })).room;
    assert.equal(room.revision, 3);
    assert.equal(room.moves.length, 2);
  });

  await check('an active match, account sessions, and accepted-request ledger survive production-app restart', async () => {
    const snapshot = room;
    await fixture.restart();
    room = (await expect(`/api/rooms/${room.code}`, { user: 'alpha' })).room;
    assert.deepEqual(room, snapshot);
    assert.equal((await expect(`/api/rooms/${room.code}`, { user: guest })).room.yourColor, 'b');
    assert.equal((await expect('/api/me', { user: 'alpha' })).profile.username, 'room_alpha');
    assert.equal((await expect(`/api/rooms/${room.code}`, { user: 'alpha', method: 'POST',
      body: { ...actionBody(room, 'move', firstMove, firstRequest), expectedRevision: 1 } })).room.moves.length, 2);
  });

  await check('draw offers and completed results save once for both owners with opponent metadata', async () => {
    room = await act('alpha', room, 'offer-draw');
    room = await act('alpha', room, 'move', { from: 'g1', to: 'f3' });
    assert.equal(room.drawOffer, 'w');
    room = await act(guest, room, 'move', { from: 'b8', to: 'c6' });
    assert.equal(room.drawOffer, null);
    room = await act(guest, room, 'offer-draw');
    const accepted = actionBody(room, 'accept-draw');
    room = (await expect(`/api/rooms/${room.code}`, { user: 'alpha', method: 'POST', body: accepted })).room;
    assert.equal(room.status, 'finished');
    assert.equal(room.result, '1/2-1/2');
    await expect(`/api/rooms/${room.code}`, { user: 'alpha', method: 'POST', body: accepted });
    await expect(`/api/rooms/${room.code}`, { user: 'alpha', method: 'POST', body: actionBody(room, 'resign') }, 409);
    assert.equal(await countRoomGames(room.code), 2);
    const own = (await expect('/api/me', { user: 'alpha' })).games[0];
    const other = (await expect('/api/me', { user: guest })).games[0];
    assert.equal(own.id, other.id);
    assert.equal(own.roomId, other.roomId);
    assert.equal(own.opponentName, `room_${guest}`);
    assert.equal(other.opponentName, 'room_alpha');
    assert.equal(own.opponentType, 'online');
    assert.equal(own.mode, 'teddychess');
    assert.equal(own.elo, 0);
    assert.equal(own.moves, 4);
    assert.equal(own.result, 'draw');
    assert.equal(other.pgn, own.pgn);
  });

  await check('accepted actions remain idempotent after the bounded in-state request cache is evicted', async () => {
    await fixture.pool.query("UPDATE online_rooms SET state_json = jsonb_set(state_json, '{recentRequests}', '[]'::jsonb) WHERE code = $1", [room.code]);
    const replay = await expect(`/api/rooms/${room.code}`, { user: 'alpha', method: 'POST',
      body: { ...actionBody(room, 'move', firstMove, firstRequest), expectedRevision: 1 } });
    assert.equal(replay.room.revision, room.revision);
    assert.equal(replay.room.status, 'finished');
    assert.equal(await countRoomGames(room.code), 2);
  });

  await check('Black-host games finish by authoritative checkmate with opposite win/loss histories', async () => {
    let black = await createRoom('alpha', 'b');
    assert.equal(black.black.username, 'room_alpha');
    black = await joinRoom('beta', black.code);
    assert.equal(black.yourColor, 'w');
    const shared = randomUUID();
    black = await act('beta', black, 'move', { from: 'f2', to: 'f3' }, shared);
    black = await act('alpha', black, 'move', { from: 'e7', to: 'e5' }, shared);
    black = await act('beta', black, 'move', { from: 'g2', to: 'g4' });
    const mate = actionBody(black, 'move', { from: 'd8', to: 'h4' });
    black = (await expect(`/api/rooms/${black.code}`, { user: 'alpha', method: 'POST', body: mate })).room;
    assert.equal(black.result, '0-1');
    assert.equal(black.reason, 'Checkmate');
    await expect(`/api/rooms/${black.code}`, { user: 'alpha', method: 'POST', body: mate });
    const records = (await fixture.pool.query(`SELECT p.username_key, g.color, g.result FROM games g JOIN profiles p ON p.user_id = g.user_id
      WHERE room_id = (SELECT id FROM online_rooms WHERE code = $1) ORDER BY username_key`, [black.code])).rows;
    assert.deepEqual(records, [{ username_key: 'room_alpha', color: 'b', result: 'win' }, { username_key: 'room_beta', color: 'w', result: 'loss' }]);
  });

  await check('same-ID conflicting concurrent actions cannot persist the losing action’s outcome', async () => {
    let conflict = await createRoom('delta'); conflict = await joinRoom('beta', conflict.code);
    const id = randomUUID();
    const responses = await Promise.all(['offer-draw', 'resign'].map(type => call(`/api/rooms/${conflict.code}`, {
      user: 'delta', method: 'POST', body: actionBody(conflict, type, {}, id),
    })));
    assert.deepEqual(responses.map(value => value.status).sort(), [200, 409]);
    const winner = responses.find(value => value.status === 200).data.room;
    assert.equal(responses.find(value => value.status === 409).data.code, 'REQUEST_ID_REUSED');
    assert.equal(winner.revision, 2);
    assert.equal(await countRoomGames(conflict.code), winner.status === 'finished' ? 2 : 0);
  });

  await check('a second-player history failure rolls back the room, request ledger, and first-player save', async () => {
    let rollback = await createRoom('beta'); rollback = await joinRoom('gamma', rollback.code);
    await fixture.pool.query(`CREATE FUNCTION integration_fail_guest_game() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.opponent_type = 'online' AND NEW.color = 'b' THEN RAISE EXCEPTION 'isolated guest-save failure'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER integration_fail_guest_game BEFORE INSERT ON games FOR EACH ROW EXECUTE FUNCTION integration_fail_guest_game();`);
    const body = actionBody(rollback, 'resign');
    try {
      await expect(`/api/rooms/${rollback.code}`, { user: 'beta', method: 'POST', body }, 500);
      const unchanged = (await expect(`/api/rooms/${rollback.code}`, { user: 'beta' })).room;
      assert.equal(unchanged.status, 'playing');
      assert.equal(unchanged.revision, rollback.revision);
      assert.equal(await countRoomGames(rollback.code), 0);
      assert.equal((await fixture.pool.query('SELECT count(*)::int AS total FROM online_room_requests WHERE request_id = $1', [body.requestId])).rows[0].total, 0);
    } finally { await fixture.pool.query('DROP TRIGGER integration_fail_guest_game ON games; DROP FUNCTION integration_fail_guest_game();'); }
    rollback = (await expect(`/api/rooms/${rollback.code}`, { user: 'beta', method: 'POST', body })).room;
    assert.equal(rollback.reason, 'White resigned');
    assert.equal(rollback.moves.length, 0);
    await expect(`/api/rooms/${rollback.code}`, { user: 'beta', method: 'POST', body });
    assert.equal(await countRoomGames(rollback.code), 2);
  });

  await check('concurrent room creation enforces its per-account cap and cancellation is idempotent', async () => {
    const responses = await Promise.all(Array.from({ length: 6 }, () => call('/api/rooms', {
      user: 'limit', method: 'POST', body: { mode: 'teddychess', color: 'random' },
    })));
    assert.equal(responses.filter(value => value.status === 201).length, 3);
    assert.equal(responses.filter(value => value.status === 429 && value.data.code === 'ROOM_LIMIT').length, 3);
    const waiting = responses.find(value => value.status === 201).data.room;
    const body = actionBody(waiting, 'cancel');
    assert.equal((await expect(`/api/rooms/${waiting.code}`, { user: 'limit', method: 'POST', body })).room.status, 'cancelled');
    await expect(`/api/rooms/${waiting.code}`, { user: 'limit', method: 'POST', body });
    await expect('/api/rooms/join', { user: 'alpha', method: 'POST', body: { code: waiting.code } }, 409);
    assert.equal(await countRoomGames(waiting.code), 0);
    assert.equal((await createRoom('limit')).status, 'waiting');
  });

  await check('expired rooms do not cause forfeits and finished history remains accessible', async () => {
    const waiting = (await expect('/api/rooms', { user: 'limit' })).rooms.find(value => value.status === 'waiting');
    await fixture.pool.query('UPDATE online_rooms SET expires_at = $1 WHERE code = $2', [Date.now() - 1, waiting.code]);
    await expect(`/api/rooms/${waiting.code}`, { user: 'limit' }, 410);
    await expect(`/api/rooms/${waiting.code}`, { user: 'alpha' }, 404);
    await expect('/api/rooms/join', { user: 'alpha', method: 'POST', body: { code: waiting.code } }, 410);
    assert.equal((await expect('/api/rooms', { user: 'limit' })).rooms.some(value => value.code === waiting.code), false);
    assert.equal((await createRoom('limit')).status, 'waiting');
    let expired = await createRoom('alpha'); expired = await joinRoom('beta', expired.code);
    await fixture.pool.query('UPDATE online_rooms SET expires_at = $1 WHERE code = $2', [Date.now() - 1, expired.code]);
    await expect(`/api/rooms/${expired.code}`, { user: 'alpha', method: 'POST', body: actionBody(expired, 'resign') }, 410);
    assert.equal(await countRoomGames(expired.code), 0);
    const stored = (await fixture.pool.query('SELECT status, state_json FROM online_rooms WHERE code = $1', [expired.code])).rows[0];
    assert.equal(stored.status, 'playing'); assert.equal(stored.state_json.result, null);
    await fixture.pool.query('UPDATE online_rooms SET expires_at = $1 WHERE code = $2', [Date.now() - 1, room.code]);
    assert.equal((await expect(`/api/rooms/${room.code}`, { user: 'alpha' })).room.status, 'finished');
    assert.equal(await countRoomGames(room.code), 2);
  });

  await check('Teddy history stays compatible and clients cannot fabricate online records', async () => {
    const mate = new Chess(); ['f3', 'e5', 'g4', 'Qh4#'].forEach(move => mate.move(move));
    const body = { id: randomUUID(), elo: 400, color: 'b', result: 'win', pgn: mate.pgn(), moves: 999, mode: 'teddychess' };
    await expect('/api/games', { user: 'alpha', method: 'POST', body: { ...body, opponentType: 'online' } }, 400);
    await expect('/api/games', { user: 'alpha', method: 'POST', body: { ...body, roomId: randomUUID() } }, 400);
    const saved = await expect('/api/games', { user: 'alpha', method: 'POST', body }, 201);
    assert.equal(saved.game.opponentType, 'teddy'); assert.equal(saved.game.opponentName, 'Teddy');
    assert.equal(saved.game.roomId, null); assert.equal(saved.game.moves, 4);
    assert.equal((await expect('/api/games', { user: 'alpha', method: 'POST', body })).duplicate, true);
    const history = await expect('/api/me', { user: 'alpha' });
    assert.equal(history.stats.played, history.games.length);
    assert.equal(typeof history.stats.wins, 'number');
    assert.ok(history.games.some(game => game.opponentType === 'teddy'));
    assert.ok(history.games.some(game => game.opponentType === 'online'));
  });

  await check('bytea photo uploads are owned, bounded, signature-checked, and versioned', async () => {
    const uploaded = await expect('/api/teddy', { user: 'alpha', method: 'POST', body: photoForm() });
    photoUrl = uploaded.photoUrl;
    assert.match(photoUrl, /^\/api\/teddy\?v=/);
    const photo = await request(photoUrl, { user: 'alpha' });
    assert.equal(photo.status, 200); assert.equal(photo.headers.get('content-type'), 'image/png');
    assert.equal(photo.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(Buffer.from(await photo.arrayBuffer()), png);
    await expect(photoUrl, { user: 'beta' }, 404);
    await expect(photoUrl, {}, 401);
    await expect('/api/teddy', { user: 'alpha', method: 'POST', body: photoForm(png, 'image/jpeg') }, 415);
    await expect('/api/teddy', { user: 'alpha', method: 'POST', body: photoForm(Buffer.from('not an image')) }, 415);
    await expect('/api/teddy', { user: 'alpha', method: 'POST', body: photoForm(Buffer.alloc(5 * 1024 * 1024 + 1)) }, 413);
    assert.equal((await expect('/api/me', { user: 'alpha' })).profile.teddyPhotoUrl, photoUrl);
    const row = (await fixture.pool.query(`SELECT bytes, content_type FROM teddy_photos WHERE user_id =
      (SELECT user_id FROM profiles WHERE username_key = 'room_alpha')`)).rows[0];
    assert.equal(row.content_type, 'image/png'); assert.deepEqual(row.bytes, png);
  });

  await check('photo bytes and profile version roll back together when metadata storage fails', async () => {
    await fixture.pool.query(`CREATE FUNCTION integration_fail_photo_metadata() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'isolated photo-metadata failure'; RETURN NEW; END $$;
      CREATE TRIGGER integration_fail_photo_metadata BEFORE UPDATE ON profiles FOR EACH ROW
      WHEN (NEW.teddy_version IS DISTINCT FROM OLD.teddy_version) EXECUTE FUNCTION integration_fail_photo_metadata();`);
    try {
      await expect('/api/teddy', { user: 'alpha', method: 'POST', body: photoForm(Buffer.concat([png, Buffer.from([0])])) }, 500);
      assert.equal((await expect('/api/me', { user: 'alpha' })).profile.teddyPhotoUrl, photoUrl);
      assert.deepEqual(Buffer.from(await (await request(photoUrl, { user: 'alpha' })).arrayBuffer()), png);
    } finally { await fixture.pool.query('DROP TRIGGER integration_fail_photo_metadata ON profiles; DROP FUNCTION integration_fail_photo_metadata();'); }
  });

  await check('photos and completed account histories survive another production-app restart', async () => {
    const before = await expect('/api/me', { user: 'alpha' });
    await fixture.restart();
    assert.deepEqual(await expect('/api/me', { user: 'alpha' }), before);
    assert.deepEqual(Buffer.from(await (await request(photoUrl, { user: 'alpha' })).arrayBuffer()), png);
  });
} catch (error) {
  fatal = error;
  console.error(error);
  if (fixture) console.error(fixture.logs());
} finally {
  if (fixture) await fixture.cleanup();
  const afterHashes = await hashes();
  const unchanged = JSON.stringify(beforeHashes) === JSON.stringify(afterHashes);
  checks.push({ name: 'backend source stayed unchanged throughout verification', passed: unchanged, elapsedMs: 0 });
  if (!unchanged && !fatal) fatal = new Error('Backend source changed while its production build was under test.');
  await mkdir(path.dirname(reportPath), { recursive: true });
  await writeFile(reportPath, JSON.stringify({
    runAtUtc: new Date().toISOString(), postgresVersion,
    method: 'Production Next.js/Node HTTP application using actual PostgreSQL, separate local test database, real registration and verified session cookies, and application restarts.',
    scope: 'No hosted database or Sites users were accessed or automatically migrated. The temporary test database and application process are removed afterward.',
    fixtures: 'Temporary migration files, intentional PostgreSQL failure triggers, expiry edits, and request-cache eviction are isolated test fixtures.',
    counts: { passed: checks.filter(value => value.passed).length, failed: checks.filter(value => !value.passed).length },
    sourceHashes: beforeHashes, sourceUnchangedDuringRun: unchanged, checks,
    ...(fatal ? { fatal: String(fatal.stack ?? fatal) } : {}),
  }, null, 2) + '\n');
  console.log(`Report: ${path.relative(root, reportPath)}`);
}
if (fatal) process.exitCode = 1;
