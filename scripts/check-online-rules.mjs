// Pure server-authoritative room rules. Identity, CAS, and durable request-ledger
// integration are checked by the backend suite, not simulated here.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';
import {
  createRoomState, startRoomGame, applyRoomAction, roomPosition, parseOnlineAction,
  hasRoomRequest, OnlineRulesError, MAX_ROOM_PLIES, MAX_ROOM_PGN_BYTES,
  MAX_RECENT_ROOM_REQUESTS, MAX_ROOM_REQUEST_ID_LENGTH,
} from '../lib/online-rules.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const records = [];
let sequence = 0;
const command = (type, extra = {}) => ({ type, requestId: `rules-${++sequence}`, expectedRevision: 0, ...extra });
const newGame = () => startRoomGame(createRoomState(), { white: 'Alice', black: 'Bob' });
const move = (state, color, uci, extra = {}, host = 'w') => applyRoomAction(state, color,
  command('move', { from: uci.slice(0, 2), to: uci.slice(2, 4), ...(uci[4] ? { promotion: uci[4] } : {}), ...extra }), host);
const act = (state, color, type, extra = {}, host = 'w') => applyRoomAction(state, color, command(type, extra), host);
function fromFen(fen) {
  // Internal fixtures only: clients cannot submit FEN/PGN to applyRoomAction.
  const game = new Chess(fen);
  game.setHeader('White', 'Alice'); game.setHeader('Black', 'Bob'); game.setHeader('Result', '*');
  return { ...newGame(), pgn: game.pgn() };
}
function playSan(state, moves) {
  const game = new Chess(); game.loadPgn(state.pgn, { strict: true });
  for (const san of moves) {
    const played = game.move(san);
    state = move(state, played.color, played.from + played.to + (played.promotion || ''));
  }
  return state;
}
function reject(run, code, status) {
  assert.throws(run, error => {
    assert(error instanceof OnlineRulesError, String(error));
    if (code) assert.equal(error.code, code);
    if (status) assert.equal(error.status, status);
    return true;
  });
}
function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze); Object.freeze(value);
  }
  return value;
}
function check(id, run) {
  const began = performance.now();
  try { const detail = run(); records.push({ id, pass: true, milliseconds: Math.round(performance.now() - began), ...detail }); console.log(`PASS ${id}`); }
  catch (error) { records.push({ id, pass: false, milliseconds: Math.round(performance.now() - began), error: String(error), stack: error.stack }); console.log(`FAIL ${id}: ${error}`); }
}

check('waiting rooms start once with public player names and immutable inputs', () => {
  const waiting = freeze(createRoomState()), snapshot = JSON.stringify(waiting);
  assert.equal(waiting.status, 'waiting'); assert.equal(waiting.result, null);
  assert.equal(roomPosition(waiting).fen, new Chess().fen());
  reject(() => move(waiting, 'w', 'e2e4'), 'GAME_NOT_STARTED');
  reject(() => act(waiting, 'w', 'resign'), 'GAME_NOT_STARTED');
  const started = startRoomGame(waiting, { white: 'Alice', black: 'Bob' });
  assert.equal(started.status, 'playing'); assert.equal(started.drawOffer, null);
  assert.match(started.pgn, /\[White "Alice"\]/); assert.match(started.pgn, /\[Black "Bob"\]/);
  assert.equal(JSON.stringify(waiting), snapshot);
  reject(() => startRoomGame(started, { white: 'Alice', black: 'Bob' }), 'ALREADY_STARTED');
  reject(() => startRoomGame(waiting, { white: 'Alice"\n[Result "1-0"]', black: 'Bob' }), 'INVALID_ROOM_STATE');
});

check('only the current player can make a legal move with their own piece', () => {
  const state = freeze(newGame()), before = JSON.stringify(state);
  reject(() => move(state, 'b', 'e7e5'), 'NOT_YOUR_TURN');
  reject(() => move(state, 'w', 'e7e5'), 'ILLEGAL_MOVE');
  reject(() => move(state, 'w', 'e2e5'), 'ILLEGAL_MOVE');
  reject(() => move(state, 'w', 'e2e4q'), 'ILLEGAL_MOVE');
  const first = move(state, 'w', 'e2e4');
  reject(() => move(first, 'w', 'd2d4'), 'NOT_YOUR_TURN');
  const second = move(first, 'b', 'e7e5');
  assert.deepEqual(roomPosition(second).moves.map(item => item.uci), ['e2e4', 'e7e5']);
  assert.equal(JSON.stringify(state), before);
});

check('pinned pieces cannot expose their king', () => {
  const state = fromFen('4r1k1/8/8/8/8/8/4R3/4K3 w - - 0 1');
  reject(() => move(state, 'w', 'e2d2'), 'ILLEGAL_MOVE');
  assert.equal(roomPosition(move(state, 'w', 'e2e8')).moves.at(-1).san, 'Rxe8+');
});

check('castling moves king and rook for both colors and queenside', () => {
  const state = playSan(newGame(), ['e4','e5','Nf3','Nc6','Bc4','Nf6','O-O','Bc5','d3','O-O']);
  const board = new Chess(roomPosition(state).fen);
  assert.equal(board.get('g1').type, 'k'); assert.equal(board.get('f1').type, 'r');
  assert.equal(board.get('g8').type, 'k'); assert.equal(board.get('f8').type, 'r');
  assert.equal(roomPosition(state).moves.filter(item => item.san === 'O-O').length, 2);
  const queenSide = move(fromFen('4k3/8/8/8/8/8/8/R3K3 w Q - 0 1'), 'w', 'e1c1');
  const queenBoard = new Chess(roomPosition(queenSide).fen);
  assert.equal(queenBoard.get('c1').type, 'k'); assert.equal(queenBoard.get('d1').type, 'r');
});

check('castling through check or after losing rights is rejected', () => {
  reject(() => move(fromFen('4kr2/8/8/8/8/8/8/4K2R w K - 0 1'), 'w', 'e1g1'), 'ILLEGAL_MOVE');
  const state = playSan(fromFen('4k3/8/8/8/8/8/8/4K2R w K - 0 1'), ['Rh2','Kd8','Rh1','Ke8']);
  reject(() => move(state, 'w', 'e1g1'), 'ILLEGAL_MOVE');
});

check('en passant removes the passed pawn and remains available through a non-move action', () => {
  const before = playSan(newGame(), ['e4','a6','e5','d5']);
  const offered = act(before, 'w', 'offer-draw');
  const state = move(offered, 'w', 'e5d6');
  const board = new Chess(roomPosition(state).fen);
  assert.equal(board.get('d5'), undefined); assert.equal(board.get('d6').color, 'w');
  assert.equal(roomPosition(state).moves.at(-1).san, 'exd6');
  assert.equal(state.drawOffer, 'w');
});

check('expired or king-exposing en passant is rejected', () => {
  const expired = playSan(newGame(), ['e4','a6','e5','d5','Nf3','Nc6']);
  reject(() => move(expired, 'w', 'e5d6'), 'ILLEGAL_MOVE');
  const pinned = fromFen('k3r3/8/8/3pP3/8/8/8/4K3 w - d6 0 1');
  reject(() => move(pinned, 'w', 'e5d6'), 'ILLEGAL_MOVE');
});

check('promotion requires a legal piece and supports underpromotion for both colors', () => {
  const state = fromFen('7k/P7/8/8/8/8/7p/4K3 w - - 0 1');
  reject(() => move(state, 'w', 'a7a8'), 'PROMOTION_REQUIRED');
  reject(() => move(state, 'w', 'a7a8k'), 'INVALID_ACTION');
  const white = move(state, 'w', 'a7a8n');
  assert.equal(new Chess(roomPosition(white).fen).get('a8').type, 'n');
  const black = move(white, 'b', 'h2h1r');
  assert.equal(new Chess(roomPosition(black).fen).get('h1').type, 'r');
  assert.deepEqual(roomPosition(black).moves.map(item => item.uci), ['a7a8n', 'h2h1r']);
});

check('queen promotion that stalemates is drawn; rook promotion can continue', () => {
  const state = fromFen('8/k1P5/2K5/8/8/8/8/8 w - - 0 1');
  const queen = move(state, 'w', 'c7c8q');
  assert.equal(queen.status, 'finished'); assert.equal(queen.result, '1/2-1/2'); assert.match(queen.reason, /stalemate/);
  const rook = move(state, 'w', 'c7c8r');
  assert.equal(rook.status, 'playing'); assert.equal(rook.result, null);
});

check('checkmate finishes with the correct result and finished games are immune', () => {
  const before = playSan(newGame(), ['f3','e5','g4']);
  const action = freeze(command('move', { from: 'd8', to: 'h4', requestId: 'mate-request' }));
  const mate = freeze(applyRoomAction(before, 'b', action, 'w'));
  assert.equal(mate.status, 'finished'); assert.equal(mate.result, '0-1'); assert.equal(mate.reason, 'Checkmate');
  assert.equal(roomPosition(mate).moves.at(-1).san, 'Qh4#'); assert.match(mate.pgn, /\[Result "0-1"\]/);
  for (const type of ['resign','offer-draw','accept-draw','decline-draw','cancel']) reject(() => act(mate, 'w', type), 'GAME_FINISHED');
  reject(() => move(mate, 'w', 'a2a3'), 'GAME_FINISHED');
  assert.strictEqual(applyRoomAction(mate, 'b', action, 'w'), mate, 'Retrying the finishing move must return the final state.');
  reject(() => applyRoomAction(mate, 'w', action, 'w'), 'GAME_FINISHED');
});

check('checkmate takes precedence over the fifty-move draw counter', () => {
  const state = fromFen('7k/8/5KQ1/8/8/8/8/8 w - - 99 50');
  const mate = move(state, 'w', 'g6g7');
  assert.equal(mate.result, '1-0'); assert.equal(mate.reason, 'Checkmate');
  const draw = move(state, 'w', 'g6h6');
  assert.equal(draw.result, '1/2-1/2'); assert.match(draw.reason, /fifty-move/);
});

check('stalemate and insufficient material automatically draw', () => {
  const stale = move(fromFen('7k/8/5KQ1/8/8/8/8/8 w - - 0 1'), 'w', 'g6f7');
  assert.equal(stale.result, '1/2-1/2'); assert.match(stale.reason, /stalemate/);
  const insufficient = move(fromFen('4k3/8/8/8/8/8/3n4/2B1K3 w - - 0 1'), 'w', 'c1d2');
  assert.equal(insufficient.result, '1/2-1/2'); assert.match(insufficient.reason, /insufficient material/);
});

check('full saved history triggers automatic threefold repetition', () => {
  const state = playSan(newGame(), ['Nf3','Nf6','Ng1','Ng8','Nf3','Nf6','Ng1','Ng8']);
  assert.equal(state.status, 'finished'); assert.equal(state.result, '1/2-1/2'); assert.match(state.reason, /threefold/);
  assert.equal(roomPosition(state).moves.length, 8);
  reject(() => move(state, 'w', 'e2e4'), 'GAME_FINISHED');
});

check('only the opponent can accept or decline a draw offer', () => {
  const state = newGame();
  reject(() => act(state, 'b', 'accept-draw'), 'NO_DRAW_OFFER');
  const offered = act(state, 'w', 'offer-draw');
  reject(() => act(offered, 'w', 'accept-draw'), 'OWN_DRAW_OFFER', 403);
  reject(() => act(offered, 'w', 'decline-draw'), 'OWN_DRAW_OFFER', 403);
  reject(() => act(offered, 'b', 'offer-draw'), 'DRAW_OFFER_PENDING');
  assert.equal(act(offered, 'b', 'decline-draw').drawOffer, null);
  const accepted = act(offered, 'b', 'accept-draw');
  assert.equal(accepted.status, 'finished'); assert.equal(accepted.result, '1/2-1/2'); assert.equal(accepted.drawOffer, null);
  assert.equal(accepted.reason, 'Draw by agreement'); assert.match(accepted.pgn, /\[Result "1\/2-1\/2"\]/);
  const blackOffer = act(state, 'b', 'offer-draw');
  assert.equal(act(blackOffer, 'w', 'accept-draw').result, '1/2-1/2');
});

check('a sender move preserves their offer and an opponent move declines it', () => {
  const initial = newGame();
  const offer = act(initial, 'w', 'offer-draw');
  const moved = move(offer, 'w', 'e2e4');
  assert.equal(moved.drawOffer, 'w');
  assert.equal(move(moved, 'b', 'e7e5').drawOffer, null);
  reject(() => move(moved, 'b', 'e7e4'), 'ILLEGAL_MOVE');
  assert.equal(moved.drawOffer, 'w', 'An illegal response cannot silently decline an offer.');
  assert.equal(move(act(initial, 'b', 'offer-draw'), 'w', 'e2e4').drawOffer, null);
});

check('either player can resign independent of whose turn it is', () => {
  const state = newGame();
  const white = act(state, 'w', 'resign'), black = act(state, 'b', 'resign');
  assert.equal(white.result, '0-1'); assert.equal(white.reason, 'White resigned');
  assert.equal(black.result, '1-0'); assert.equal(black.reason, 'Black resigned');
  assert.equal(white.status, 'finished'); assert.equal(black.status, 'finished');
});

check('only the host can cancel, and only while the room is waiting', () => {
  for (const host of ['w','b']) {
    const waiting = createRoomState(), other = host === 'w' ? 'b' : 'w';
    reject(() => act(waiting, other, 'cancel', {}, host), 'HOST_ONLY', 403);
    const cancelled = act(waiting, host, 'cancel', {}, host);
    assert.equal(cancelled.status, 'cancelled'); assert.equal(cancelled.result, null);
    assert.equal(roomPosition(cancelled).moves.length, 0); assert.match(cancelled.pgn, /\[Result "\*"\]/);
    reject(() => startRoomGame(cancelled, { white: 'Alice', black: 'Bob' }), 'ALREADY_STARTED');
    reject(() => act(newGame(), host, 'cancel', {}, host), 'ALREADY_STARTED');
  }
});

check('duplicate request IDs are per actor and return the current snapshot without replay', () => {
  const initial = newGame();
  const whiteAction = command('move', { from: 'e2', to: 'e4', requestId: 'same-id' });
  const first = applyRoomAction(initial, 'w', whiteAction, 'w');
  const second = move(first, 'b', 'e7e5', { requestId: 'same-id' });
  assert(hasRoomRequest(second, 'w', 'same-id')); assert(hasRoomRequest(second, 'b', 'same-id'));
  assert.strictEqual(applyRoomAction(second, 'w', whiteAction, 'w'), second);
  assert.equal(roomPosition(second).moves.length, 2);
  assert.strictEqual(act(second, 'w', 'resign', { requestId: 'same-id' }), second, 'Reusing a recent ID cannot turn a previous move into a resignation.');
  assert.equal(second.status, 'playing');
});

check('the recent-request window stays bounded without changing chess history', () => {
  let state = newGame();
  for (let index = 0; index < MAX_RECENT_ROOM_REQUESTS / 2 + 5; index++) {
    state = act(state, 'w', 'offer-draw', { requestId: `window-${index}-offer` });
    state = act(state, 'b', 'decline-draw', { requestId: `window-${index}-decline` });
  }
  assert.equal(state.recentRequests.length, MAX_RECENT_ROOM_REQUESTS);
  assert.equal(roomPosition(state).moves.length, 0);
  assert.equal(hasRoomRequest(state, 'w', 'window-0-offer'), false);
  assert.equal(state.drawOffer, null);
  // The backend's durable ledger and revision CAS cover IDs outside this cache.
});

check('action parsing rejects client boards, spoofed colors, malformed revisions and oversized IDs', () => {
  const valid = command('move', { from: 'e2', to: 'e4' });
  assert.deepEqual(parseOnlineAction(valid), valid);
  for (const bad of [null, [], 'move', { ...valid, color: 'b' }, { ...valid, fen: new Chess().fen() },
    { ...valid, pgn: '1. e4' }, { ...valid, expectedRevision: -1 }, { ...valid, expectedRevision: 0.1 },
    { ...valid, expectedRevision: Number.MAX_SAFE_INTEGER + 1 }, { ...valid, requestId: '' },
    { ...valid, requestId: 'x'.repeat(MAX_ROOM_REQUEST_ID_LENGTH + 1) }, { ...valid, requestId: 'bad\nid' },
    { ...valid, from: 'e9' }, { ...valid, to: 'e2' }, { ...valid, promotion: 'Q' }, { ...valid, type: 'restart' }]) {
    reject(() => parseOnlineAction(bad), 'INVALID_ACTION', 400);
  }
});

check('persisted PGN, result, request and history bounds fail closed', () => {
  const state = newGame();
  reject(() => roomPosition({ ...state, pgn: state.pgn + ' '.repeat(MAX_ROOM_PGN_BYTES) }), 'INVALID_ROOM_STATE');
  reject(() => roomPosition({ ...state, pgn: 'not valid chess notation' }), 'INVALID_ROOM_STATE');
  reject(() => roomPosition({ ...state, status: 'finished', result: '1-0', reason: 'White resigned' }), 'INVALID_ROOM_STATE');
  reject(() => roomPosition({ ...state, recentRequests: Array.from({ length: MAX_RECENT_ROOM_REQUESTS + 1 }, (_, index) => ({ id: `too-many-${index}`, actor: 'w' })) }), 'INVALID_ROOM_STATE');
  const oversized = new Chess();
  for (let ply = 0; ply <= MAX_ROOM_PLIES; ply++) oversized.move(['Nf3','Nf6','Ng1','Ng8'][ply % 4]);
  oversized.setHeader('Result', '*');
  reject(() => roomPosition({ ...state, pgn: oversized.pgn() }), 'LIMIT_EXCEEDED');
});

check('public position output contains only board state and verified move history', () => {
  const position = roomPosition(playSan(newGame(), ['e4','c5','Nf3']));
  assert.deepEqual(Object.keys(position).sort(), ['fen','moves','pgn']);
  for (const item of position.moves) {
    assert.deepEqual(Object.keys(item).sort(), ['beforeFen','color','fen','from','piece','san','to','uci']);
    const game = new Chess(item.beforeFen);
    assert.equal(game.move(item.san).after, item.fen);
  }
  assert(!/userId|rating|evaluation|bestMove|legalMoves/.test(JSON.stringify(position)));
});

const sourceFiles = ['lib/online-rules.ts', 'scripts/check-online-rules.mjs'];
const sources = Object.fromEntries(await Promise.all(sourceFiles.map(async file => [file, createHash('sha256').update(await readFile(resolve(root, file))).digest('hex')])));
const report = { generatedAt: new Date().toISOString(), scope: 'Pure authoritative TeddyChess room rules; server identity/CAS/persistence are separate integration checks.', sources,
  passed: records.filter(record => record.pass).length, failed: records.filter(record => !record.pass).length, records };
const output = resolve(root, 'docs/validation/render-rules-results.json');
await mkdir(dirname(output), { recursive: true });
await writeFile(output, JSON.stringify(report, null, 2) + '\n');
console.log(`Online rules: ${report.passed} passed, ${report.failed} failed. Report: ${output}`);
if (report.failed) process.exitCode = 1;
