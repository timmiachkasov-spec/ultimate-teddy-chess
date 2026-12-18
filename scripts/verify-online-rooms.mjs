// Isolated production-Worker checks. Never contacts a hosted Site or preview DB.
// Sites identity headers are supplied only by this local test harness; application
// auth is unchanged. All D1/R2 state is temporary and survives one Worker restart.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';
import { Miniflare } from 'miniflare';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const statePath = await mkdtemp(path.join(tmpdir(), 'teddy-online-v7-'));
const origin = 'https://teddy-online.test';
const reportPath = path.resolve(root, process.argv.find(arg => arg.startsWith('--output='))?.slice(9)
  ?? 'docs/validation/online-rooms-v7-results.json');
const serverPath = path.join(root, 'dist/server');
const moduleFiles = (await readdir(serverPath, { recursive: true })).filter(name => /\.m?js$/.test(name));
moduleFiles.sort((a, b) => a === 'index.js' ? -1 : b === 'index.js' ? 1 : a.localeCompare(b));
const sourceFiles = ['lib/online-service.ts', 'lib/online-rules.ts', 'lib/online-types.ts', 'db/schema.ts',
  'app/api/rooms/route.ts', 'app/api/rooms/join/route.ts', 'app/api/rooms/[code]/route.ts',
  'app/api/me/route.ts', 'app/api/games/route.ts', 'drizzle/0001_empty_trauma.sql', 'scripts/verify-online-rooms.mjs'];
const hashSources = async () => Object.fromEntries(await Promise.all(sourceFiles.map(async file =>
  [file, createHash('sha256').update(await readFile(path.join(root, file))).digest('hex')])));
const beforeHashes = await hashSources();
const bundleHasher = createHash('sha256');
for (const file of moduleFiles) bundleHasher.update(file).update('\0').update(await readFile(path.join(serverPath, file))).update('\0');
const builtWorkerSha256 = bundleHasher.digest('hex');
const checks = [];
let mf;
let db;

async function startWorker() {
  mf = new Miniflare({
    modulesRoot: serverPath,
    modules: moduleFiles.map(name => ({ type: 'ESModule', path: path.join(serverPath, name) })),
    compatibilityDate: '2026-05-15', compatibilityFlags: ['nodejs_compat'],
    d1Databases: { DB: 'isolated-teddy-online-d1' }, r2Buckets: { BUCKET: 'isolated-teddy-online-r2' },
    d1Persist: path.join(statePath, 'd1'), r2Persist: path.join(statePath, 'r2'), cf: false,
  });
  db = await mf.getD1Database('DB');
}

async function call(route, { user, body, method = 'GET', headers: extraHeaders = {} } = {}) {
  const headers = { origin, ...extraHeaders };
  if (user) {
    headers['oai-authenticated-user-id'] = `test-only-${user}`;
    headers['oai-authenticated-user-email'] = `${user}@teddy-online.test`;
  }
  if (body !== undefined) headers['content-type'] = 'application/json';
  const response = await mf.dispatchFetch(origin + route, { method, headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const data = await response.json();
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  return { status: response.status, data };
}

async function expect(route, options, status = 200) {
  const response = await call(route, options);
  assert.equal(response.status, status, JSON.stringify(response.data));
  return response.data;
}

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

const createRoom = async (user, color = 'w') => (await expect('/api/rooms', {
  user, method: 'POST', body: { mode: 'teddychess', color },
}, 201)).room;
const joinRoom = async (user, code) => (await expect('/api/rooms/join', {
  user, method: 'POST', body: { code },
})).room;
const actionBody = (room, type, fields = {}, requestId = randomUUID()) => ({
  type, expectedRevision: room.revision, requestId, ...fields,
});
const act = async (user, room, type, fields = {}, requestId) => (await expect(`/api/rooms/${room.code}`, {
  user, method: 'POST', body: actionBody(room, type, fields, requestId),
})).room;
const countRoomGames = async code => (await db.prepare(`SELECT count(*) AS total FROM games
  WHERE room_id = (SELECT id FROM online_rooms WHERE code = ?)`).bind(code).first()).total;

let room;
let guest;
let outsider;
let firstMoveRequest;
let firstMoveFields;
let fatal;

try {
  await startWorker();
  await check('append-only migration preserves existing account and Teddy history', async () => {
    const migrations = (await readdir(path.join(root, 'drizzle'))).filter(name => name.endsWith('.sql')).sort();
    const apply = async name => {
      const statements = (await readFile(path.join(root, 'drizzle', name), 'utf8'))
        .split('--> statement-breakpoint').map(statement => statement.trim()).filter(Boolean);
      await db.batch(statements.map(statement => db.prepare(statement)));
    };
    await apply(migrations[0]);
    const game = new Chess();
    ['f3', 'e5', 'g4', 'Qh4#'].forEach(move => game.move(move));
    await db.prepare(`INSERT INTO profiles (user_id, username, username_key, created_at, updated_at)
      VALUES ('test-only-legacy', 'LegacyPlayer', 'legacyplayer', ?, ?)`).bind(Date.now(), Date.now()).run();
    await db.prepare(`INSERT INTO games (id, user_id, elo, color, result, pgn, moves, resignation, created_at)
      VALUES (?, 'test-only-legacy', 800, 'b', 'win', ?, 4, 0, ?)`)
      .bind(randomUUID(), game.pgn(), Date.now()).run();
    for (const migration of migrations.slice(1)) await apply(migration);
    const legacy = await expect('/api/me', { user: 'legacy' });
    assert.equal(legacy.profile.username, 'LegacyPlayer');
    assert.equal(legacy.games.length, 1);
    assert.equal(legacy.games[0].pgn, game.pgn());
    assert.equal(legacy.games[0].opponentType, 'teddy');
    assert.equal(legacy.games[0].opponentName, null);
    assert.equal(legacy.games[0].mode, 'teddychess');
    assert.equal(legacy.games[0].roomId, null);
  });

  await check('Sites identity, unique profiles, same-origin writes, and bounded room inputs', async () => {
    assert.equal((await expect('/api/rooms', {}, 401)).code, 'AUTH_REQUIRED');
    assert.equal((await expect('/api/rooms', { user: 'alpha' }, 409)).code, 'PROFILE_REQUIRED');
    await expect('/api/rooms', { method: 'POST', body: { mode: 'teddychess', color: 'w' } }, 401);
    for (const user of ['alpha', 'beta', 'gamma', 'delta', 'limit']) {
      await expect('/api/profile', { user, method: 'POST', body: { username: `${user}Player` } });
    }
    await expect('/api/profile', { user: 'collision', method: 'POST', body: { username: 'ALPHAPLAYER' } }, 409);
    await expect('/api/rooms', { user: 'alpha', method: 'POST', headers: { origin: 'https://wrong.test' }, body: { mode: 'teddychess', color: 'w' } }, 403);
    await expect('/api/rooms', { user: 'alpha', method: 'POST', body: { mode: 'fake', color: 'w' } }, 400);
    await expect('/api/rooms', { user: 'alpha', method: 'POST', body: { mode: 'teddychess', color: 'w', userId: 'test-only-beta' } }, 400);
    await expect('/api/rooms', { user: 'alpha', method: 'POST', body: { mode: 'teddychess', color: 'x' } }, 400);
    await expect('/api/rooms', { user: 'alpha', method: 'POST', body: { padding: 'x'.repeat(5000) } }, 413);
    await expect('/api/rooms/join', { user: 'alpha', method: 'POST', body: { code: 'bad' } }, 400);
  });

  await check('private waiting room, seven-day invitation, and lightweight member-only lobby', async () => {
    room = await createRoom('alpha');
    assert.match(room.code, /^[A-HJ-NP-Z2-9]{8}$/);
    assert.equal(room.status, 'waiting');
    assert.equal(room.revision, 0);
    assert.equal(room.yourColor, 'w');
    assert.equal(room.white.username, 'alphaPlayer');
    assert.equal(room.black, null);
    assert.equal(Date.parse(room.expiresAt) - Date.parse(room.createdAt), 7 * 86400_000);
    assert.equal(room.moves.length, 0);
    assert.equal(room.fen, new Chess().fen());
    const blocked = await expect(`/api/rooms/${room.code}`, { user: 'beta' }, 404);
    assert.equal(blocked.room, undefined);
    assert.equal((await expect('/api/rooms', { user: 'beta' })).rooms.length, 0);
    const own = (await expect('/api/rooms', { user: 'alpha' })).rooms[0];
    assert.equal(own.code, room.code);
    for (const privateOrLarge of ['fen', 'pgn', 'moves', 'id', 'hostUserId', 'guestUserId', 'userId', 'email']) {
      assert.equal(privateOrLarge in own, false);
    }
    assert.equal((await expect(`/api/rooms/${room.code.toLowerCase()}`, { user: 'alpha' })).room.code, room.code);
    const ownJoin = await joinRoom('alpha', room.code);
    assert.equal(ownJoin.revision, 0);
    assert.equal(ownJoin.status, 'waiting');
  });

  await check('concurrent join admits exactly one guest without leaking the room to the loser', async () => {
    const contenders = await Promise.all(['beta', 'gamma'].map(async user => ({ user, ...await call('/api/rooms/join', {
      user, method: 'POST', body: { code: room.code },
    }) })));
    assert.deepEqual(contenders.map(value => value.status).sort(), [200, 409]);
    const winner = contenders.find(value => value.status === 200);
    const loser = contenders.find(value => value.status === 409);
    guest = winner.user;
    outsider = loser.user;
    assert.equal(loser.data.room, undefined);
    assert.equal(winner.data.room.yourColor, 'b');
    assert.equal(winner.data.room.status, 'playing');
    assert.equal(winner.data.room.revision, 1);
    assert.equal(Date.parse(winner.data.room.expiresAt) - Date.parse(winner.data.room.updatedAt), 30 * 86400_000);
    room = (await expect(`/api/rooms/${room.code}`, { user: 'alpha' })).room;
    assert.equal(room.black.username, `${guest}Player`);
    assert.match(room.pgn, new RegExp(`Black "${guest}Player"`));
    assert.equal((await joinRoom(guest, room.code)).revision, 1);
    await expect(`/api/rooms/${room.code}`, { user: outsider }, 404);
    const rejected = await expect(`/api/rooms/${room.code}`, { user: outsider, method: 'POST',
      body: actionBody(room, 'resign') }, 404);
    assert.equal(rejected.room, undefined);
    assert.equal((await expect('/api/rooms', { user: outsider })).rooms.length, 0);
  });

  await check('server rejects forged state, illegal moves, and the wrong turn', async () => {
    await expect(`/api/rooms/${room.code}`, { user: 'alpha', method: 'POST',
      body: { ...actionBody(room, 'move', { from: 'e2', to: 'e4' }), actor: 'b' } }, 400);
    await expect(`/api/rooms/${room.code}`, { user: 'alpha', method: 'POST',
      body: actionBody(room, 'move', { from: 'e2', to: 'e5' }) }, 400);
    const wrongTurn = await expect(`/api/rooms/${room.code}`, { user: guest, method: 'POST',
      body: actionBody(room, 'move', { from: 'e7', to: 'e5' }) }, 409);
    assert.equal(wrongTurn.code, 'NOT_YOUR_TURN');
    await expect(`/api/rooms/${room.code}`, { user: 'alpha', method: 'POST', body: actionBody(room, 'cancel') }, 409);
    assert.equal((await expect(`/api/rooms/${room.code}`, { user: 'alpha' })).room.revision, 1);
  });

  await check('concurrent legal moves use revision CAS and expose current state only to members', async () => {
    const attempts = ['e2', 'd2'].map(from => ({ from, to: from[0] + '4', requestId: randomUUID() }));
    const outcomes = await Promise.all(attempts.map(async attempt => ({ ...attempt, ...await call(`/api/rooms/${room.code}`, {
      user: 'alpha', method: 'POST', body: actionBody(room, 'move', { from: attempt.from, to: attempt.to }, attempt.requestId),
    }) })));
    assert.deepEqual(outcomes.map(value => value.status).sort(), [200, 409]);
    const won = outcomes.find(value => value.status === 200);
    const lost = outcomes.find(value => value.status === 409);
    firstMoveRequest = won.requestId;
    firstMoveFields = { from: won.from, to: won.to };
    room = won.data.room;
    assert.equal(room.revision, 2);
    assert.equal(room.moves.length, 1);
    assert.equal(lost.data.code, 'STALE_REVISION');
    assert.equal(lost.data.room.revision, 2);
    assert.equal(lost.data.room.fen, room.fen);
    const ledger = await db.prepare('SELECT count(*) AS total FROM online_room_requests').first();
    assert.equal(ledger.total, 1);
  });

  await check('accepted request retries are idempotent and changed payloads cannot reuse IDs', async () => {
    const replay = await expect(`/api/rooms/${room.code}`, { user: 'alpha', method: 'POST',
      body: { ...actionBody(room, 'move', firstMoveFields, firstMoveRequest), expectedRevision: 1 } });
    assert.equal(replay.room.revision, room.revision);
    assert.equal(replay.room.moves.length, 1);
    const clash = await expect(`/api/rooms/${room.code}`, { user: 'alpha', method: 'POST',
      body: actionBody(room, 'resign', {}, firstMoveRequest) }, 409);
    assert.equal(clash.code, 'REQUEST_ID_REUSED');
    assert.equal(clash.room.status, 'playing');
    const requestId = randomUUID();
    const body = actionBody(room, 'move', { from: 'e7', to: 'e5' }, requestId);
    const replies = await Promise.all([call(`/api/rooms/${room.code}`, { user: guest, method: 'POST', body }),
      call(`/api/rooms/${room.code}`, { user: guest, method: 'POST', body })]);
    assert.deepEqual(replies.map(value => value.status), [200, 200]);
    room = (await expect(`/api/rooms/${room.code}`, { user: 'alpha' })).room;
    assert.equal(room.moves.length, 2);
    assert.equal(room.revision, 3);
  });

  await check('room, accounts, both perspectives, and accepted-request ledger survive Worker restart', async () => {
    const snapshot = room;
    await mf.dispose();
    await startWorker();
    room = (await expect(`/api/rooms/${snapshot.code}`, { user: 'alpha' })).room;
    assert.deepEqual(room, snapshot);
    const guestView = (await expect(`/api/rooms/${room.code}`, { user: guest })).room;
    assert.equal(guestView.yourColor, 'b');
    assert.equal(guestView.fen, room.fen);
    assert.equal((await expect('/api/me', { user: 'alpha' })).profile.username, 'alphaPlayer');
    const replay = await expect(`/api/rooms/${room.code}`, { user: 'alpha', method: 'POST',
      body: { ...actionBody(room, 'move', firstMoveFields, firstMoveRequest), expectedRevision: 1 } });
    assert.equal(replay.room.revision, room.revision);
    assert.equal(replay.room.moves.length, 2);
  });

  await check('draw offers follow moves and completed draw saves both accounts exactly once', async () => {
    room = await act('alpha', room, 'offer-draw');
    room = await act('alpha', room, 'move', { from: 'g1', to: 'f3' });
    assert.equal(room.drawOffer, 'w');
    room = await act(guest, room, 'move', { from: 'b8', to: 'c6' });
    assert.equal(room.drawOffer, null);
    room = await act(guest, room, 'offer-draw');
    room = await act('alpha', room, 'decline-draw');
    assert.equal(room.drawOffer, null);
    room = await act(guest, room, 'offer-draw');
    const acceptedId = randomUUID();
    const acceptedBody = actionBody(room, 'accept-draw', {}, acceptedId);
    room = (await expect(`/api/rooms/${room.code}`, { user: 'alpha', method: 'POST', body: acceptedBody })).room;
    assert.equal(room.status, 'finished');
    assert.equal(room.result, '1/2-1/2');
    assert.equal(room.reason, 'Draw by agreement');
    assert.equal(await countRoomGames(room.code), 2);
    await expect(`/api/rooms/${room.code}`, { user: 'alpha', method: 'POST', body: acceptedBody });
    await expect(`/api/rooms/${room.code}`, { user: 'alpha', method: 'POST', body: actionBody(room, 'resign') }, 409);
    const alphaHistory = await expect('/api/me', { user: 'alpha' });
    const guestHistory = await expect('/api/me', { user: guest });
    const own = alphaHistory.games.find(game => game.opponentType === 'online');
    const other = guestHistory.games.find(game => game.roomId === own.roomId);
    assert.equal(own.id, other.id);
    assert.equal(own.opponentName, `${guest}Player`);
    assert.equal(other.opponentName, 'alphaPlayer');
    assert.equal(own.mode, 'teddychess');
    assert.equal(own.elo, 0);
    assert.equal(own.result, 'draw');
    assert.equal(other.result, 'draw');
    assert.equal(own.moves, 4);
    assert.equal(other.pgn, own.pgn);
    assert.equal(await countRoomGames(room.code), 2);
  });

  await check('durable idempotency remains after the bounded in-state request cache is removed', async () => {
    // This local fixture models cache eviction without hundreds of redundant moves.
    await db.prepare("UPDATE online_rooms SET state_json = json_set(state_json, '$.recentRequests', json('[]')) WHERE code = ?")
      .bind(room.code).run();
    const replay = await expect(`/api/rooms/${room.code}`, { user: 'alpha', method: 'POST',
      body: { ...actionBody(room, 'move', firstMoveFields, firstMoveRequest), expectedRevision: 1 } });
    assert.equal(replay.room.revision, room.revision);
    assert.equal(replay.room.status, 'finished');
    assert.equal(await countRoomGames(room.code), 2);
  });

  await check('Black host starts correctly and server checkmate saves opposite win/loss results', async () => {
    let blackRoom = await createRoom('alpha', 'b');
    assert.equal(blackRoom.black.username, 'alphaPlayer');
    assert.equal(blackRoom.white, null);
    blackRoom = await joinRoom('beta', blackRoom.code);
    assert.equal(blackRoom.yourColor, 'w');
    const sharedId = randomUUID();
    blackRoom = await act('beta', blackRoom, 'move', { from: 'f2', to: 'f3' }, sharedId);
    blackRoom = await act('alpha', blackRoom, 'move', { from: 'e7', to: 'e5' }, sharedId);
    blackRoom = await act('beta', blackRoom, 'move', { from: 'g2', to: 'g4' });
    const mateBody = actionBody(blackRoom, 'move', { from: 'd8', to: 'h4' });
    blackRoom = (await expect(`/api/rooms/${blackRoom.code}`, { user: 'alpha', method: 'POST', body: mateBody })).room;
    assert.equal(blackRoom.status, 'finished');
    assert.equal(blackRoom.result, '0-1');
    assert.equal(blackRoom.reason, 'Checkmate');
    await expect(`/api/rooms/${blackRoom.code}`, { user: 'alpha', method: 'POST', body: mateBody });
    const saved = await db.prepare(`SELECT user_id, color, result FROM games WHERE room_id =
      (SELECT id FROM online_rooms WHERE code = ?) ORDER BY user_id`).bind(blackRoom.code).all();
    assert.deepEqual(saved.results, [
      { user_id: 'test-only-alpha', color: 'b', result: 'win' },
      { user_id: 'test-only-beta', color: 'w', result: 'loss' },
    ]);
  });

  await check('same-ID conflicting concurrent actions cannot insert a losing attempt’s terminal games', async () => {
    let conflictRoom = await createRoom('delta');
    conflictRoom = await joinRoom('beta', conflictRoom.code);
    const requestId = randomUUID();
    const outcomes = await Promise.all(['offer-draw', 'resign'].map(type => call(`/api/rooms/${conflictRoom.code}`, {
      user: 'delta', method: 'POST', body: actionBody(conflictRoom, type, {}, requestId),
    })));
    assert.deepEqual(outcomes.map(outcome => outcome.status).sort(), [200, 409]);
    const winner = outcomes.find(outcome => outcome.status === 200).data.room;
    const rejected = outcomes.find(outcome => outcome.status === 409).data;
    assert.equal(rejected.code, 'REQUEST_ID_REUSED');
    assert.equal(winner.revision, 2);
    assert.equal(await countRoomGames(conflictRoom.code), winner.status === 'finished' ? 2 : 0);
    const requestCount = await db.prepare(`SELECT count(*) AS total FROM online_room_requests WHERE room_id =
      (SELECT id FROM online_rooms WHERE code = ?)`).bind(conflictRoom.code).first();
    assert.equal(requestCount.total, 1);
  });

  await check('terminal state, request ledger, and both saved games roll back together on storage failure', async () => {
    let rollbackRoom = await createRoom('beta');
    rollbackRoom = await joinRoom('gamma', rollbackRoom.code);
    await db.prepare(`CREATE TRIGGER fixture_fail_guest_save BEFORE INSERT ON games
      WHEN NEW.opponent_type = 'online' AND NEW.user_id = 'test-only-gamma'
      BEGIN SELECT RAISE(ABORT, 'isolated guest-save failure'); END`).run();
    const body = actionBody(rollbackRoom, 'resign');
    try {
      await expect(`/api/rooms/${rollbackRoom.code}`, { user: 'beta', method: 'POST', body }, 500);
      const unchanged = (await expect(`/api/rooms/${rollbackRoom.code}`, { user: 'beta' })).room;
      assert.equal(unchanged.status, 'playing');
      assert.equal(unchanged.revision, rollbackRoom.revision);
      assert.equal(await countRoomGames(rollbackRoom.code), 0);
      const requestCount = await db.prepare('SELECT count(*) AS total FROM online_room_requests WHERE request_id = ?')
        .bind(body.requestId).first();
      assert.equal(requestCount.total, 0);
    } finally { await db.prepare('DROP TRIGGER fixture_fail_guest_save').run(); }
    rollbackRoom = (await expect(`/api/rooms/${rollbackRoom.code}`, { user: 'beta', method: 'POST', body })).room;
    assert.equal(rollbackRoom.reason, 'White resigned');
    assert.equal(rollbackRoom.moves.length, 0);
    assert.equal(await countRoomGames(rollbackRoom.code), 2);
    await expect(`/api/rooms/${rollbackRoom.code}`, { user: 'beta', method: 'POST', body });
    assert.equal(await countRoomGames(rollbackRoom.code), 2);
  });

  await check('concurrent creation enforces three open invitations and host cancellation is idempotent', async () => {
    const outcomes = await Promise.all(Array.from({ length: 6 }, () => call('/api/rooms', {
      user: 'limit', method: 'POST', body: { mode: 'teddychess', color: 'random' },
    })));
    assert.equal(outcomes.filter(value => value.status === 201).length, 3);
    assert.equal(outcomes.filter(value => value.status === 429 && value.data.code === 'ROOM_LIMIT').length, 3);
    const pending = outcomes.find(value => value.status === 201).data.room;
    assert.ok(pending.yourColor === 'w' || pending.yourColor === 'b');
    const body = actionBody(pending, 'cancel');
    const cancelled = (await expect(`/api/rooms/${pending.code}`, { user: 'limit', method: 'POST', body })).room;
    assert.equal(cancelled.status, 'cancelled');
    assert.equal(cancelled.result, null);
    await expect(`/api/rooms/${pending.code}`, { user: 'limit', method: 'POST', body });
    await expect('/api/rooms/join', { user: 'alpha', method: 'POST', body: { code: pending.code } }, 409);
    assert.equal(await countRoomGames(pending.code), 0);
    assert.equal((await createRoom('limit')).status, 'waiting');
  });

  await check('expiration blocks stale invitations without forfeits and leaves finished history available', async () => {
    const waiting = (await expect('/api/rooms', { user: 'limit' })).rooms.find(value => value.status === 'waiting');
    await db.prepare('UPDATE online_rooms SET expires_at = ? WHERE code = ?').bind(Date.now() - 1, waiting.code).run();
    await expect(`/api/rooms/${waiting.code}`, { user: 'limit' }, 410);
    await expect(`/api/rooms/${waiting.code}`, { user: 'alpha' }, 404);
    await expect('/api/rooms/join', { user: 'alpha', method: 'POST', body: { code: waiting.code } }, 410);
    assert.equal((await expect('/api/rooms', { user: 'limit' })).rooms.some(value => value.code === waiting.code), false);
    assert.equal((await createRoom('limit')).status, 'waiting');
    let expired = await createRoom('alpha');
    expired = await joinRoom('beta', expired.code);
    await db.prepare('UPDATE online_rooms SET expires_at = ? WHERE code = ?').bind(Date.now() - 1, expired.code).run();
    await expect(`/api/rooms/${expired.code}`, { user: 'alpha' }, 410);
    await expect(`/api/rooms/${expired.code}`, { user: 'alpha', method: 'POST', body: actionBody(expired, 'resign') }, 410);
    assert.equal(await countRoomGames(expired.code), 0);
    const stored = await db.prepare('SELECT status, state_json FROM online_rooms WHERE code = ?').bind(expired.code).first();
    assert.equal(stored.status, 'playing');
    assert.equal(JSON.parse(stored.state_json).result, null);
    await db.prepare('UPDATE online_rooms SET expires_at = ? WHERE code = ?').bind(Date.now() - 1, room.code).run();
    assert.equal((await expect(`/api/rooms/${room.code}`, { user: 'alpha' })).room.status, 'finished');
    assert.equal(await countRoomGames(room.code), 2);
  });

  await check('Teddy saves retain metadata and clients cannot forge online history', async () => {
    const game = new Chess();
    ['f3', 'e5', 'g4', 'Qh4#'].forEach(move => game.move(move));
    const body = { id: randomUUID(), elo: 400, color: 'b', result: 'win', pgn: game.pgn(), moves: 999, mode: 'teddychess' };
    await expect('/api/games', { user: 'alpha', method: 'POST', body: { ...body, opponentType: 'online' } }, 400);
    await expect('/api/games', { user: 'alpha', method: 'POST', body: { ...body, roomId: randomUUID() } }, 400);
    const saved = await expect('/api/games', { user: 'alpha', method: 'POST', body }, 201);
    assert.equal(saved.game.opponentType, 'teddy');
    assert.equal(saved.game.opponentName, 'Teddy');
    assert.equal(saved.game.mode, 'teddychess');
    assert.equal(saved.game.roomId, null);
    assert.equal(saved.game.moves, 4);
    assert.equal((await expect('/api/games', { user: 'alpha', method: 'POST', body })).duplicate, true);
    const history = await expect('/api/me', { user: 'alpha' });
    assert.equal(history.stats.played, history.games.length);
    assert.ok(history.games.some(value => value.opponentType === 'online'));
    assert.ok(history.games.some(value => value.opponentType === 'teddy'));
    for (const value of history.games) assert.equal(value.mode, 'teddychess');
  });
} catch (error) {
  fatal = error;
  console.error(error);
} finally {
  if (mf) await mf.dispose();
  await rm(statePath, { recursive: true, force: true });
  const afterHashes = await hashSources();
  const sourceUnchangedDuringRun = JSON.stringify(beforeHashes) === JSON.stringify(afterHashes);
  if (!sourceUnchangedDuringRun && !fatal) fatal = new Error('Backend source changed while its built Worker was being verified.');
  checks.push({ name: 'backend source stayed unchanged throughout the integration run', passed: sourceUnchangedDuringRun, elapsedMs: 0 });
  const report = {
    runAtUtc: new Date().toISOString(),
    method: 'Production built Worker in local Miniflare with temporary persistent D1/SQLite and R2 bindings. Test-only Sites identity headers exist only in this isolated harness. One Worker restart reuses the same temporary storage.',
    scope: 'No hosted Site, managed preview database, real sign-in session, production user, or production login bypass was used.',
    fixtures: 'A historical pre-v7 game, temporary expiry edits, bounded-request-cache eviction, and a deliberately failing guest-save SQLite trigger are isolated storage fixtures.',
    counts: { passed: checks.filter(value => value.passed).length, failed: checks.filter(value => !value.passed).length },
    sourceHashes: beforeHashes,
    builtWorkerSha256,
    sourceUnchangedDuringRun,
    checks,
    ...(fatal ? { fatal: String(fatal.stack ?? fatal) } : {}),
  };
  await mkdir(path.dirname(reportPath), { recursive: true });
  await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
  console.log(`Report: ${path.relative(root, reportPath)}`);
}
if (fatal) process.exitCode = 1;
