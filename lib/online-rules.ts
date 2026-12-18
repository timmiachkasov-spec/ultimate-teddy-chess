import { Chess, type Color, type Move, type Square } from 'chess.js';
import type { OnlineAction, OnlineMove } from './online-types.ts';

export const MAX_ROOM_PLIES = 800;
export const MAX_ROOM_PGN_BYTES = 65_536;
export const MAX_RECENT_ROOM_REQUESTS = 128;
export const MAX_ROOM_REQUEST_ID_LENGTH = 128;

export type RoomGameState = {
  status: 'waiting' | 'playing' | 'finished' | 'cancelled';
  pgn: string;
  result: '1-0' | '0-1' | '1/2-1/2' | null;
  reason: string | null;
  drawOffer: Color | null;
  recentRequests: Array<{ id: string; actor: Color }>;
};

export type OnlineRuleCode = 'INVALID_ACTION' | 'INVALID_ROOM_STATE' | 'GAME_NOT_STARTED' | 'GAME_FINISHED'
  | 'NOT_YOUR_TURN' | 'ILLEGAL_MOVE' | 'PROMOTION_REQUIRED' | 'DRAW_OFFER_PENDING' | 'NO_DRAW_OFFER'
  | 'OWN_DRAW_OFFER' | 'HOST_ONLY' | 'ALREADY_STARTED' | 'LIMIT_EXCEEDED';

export class OnlineRulesError extends Error {
  readonly code: OnlineRuleCode;
  readonly status: 400 | 403 | 409;
  constructor(code: OnlineRuleCode, message: string, status: 400 | 403 | 409 = 409) {
    super(message);
    this.name = 'OnlineRulesError';
    this.code = code;
    this.status = status;
  }
}

const isColor = (value: unknown): value is Color => value === 'w' || value === 'b';
const requestIdIsValid = (value: unknown): value is string => typeof value === 'string'
  && value.length <= MAX_ROOM_REQUEST_ID_LENGTH && /^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(value);
const opposite = (color: Color): Color => color === 'w' ? 'b' : 'w';
const colorName = (color: Color): string => color === 'w' ? 'White' : 'Black';
const winnerResult = (color: Color): '1-0' | '0-1' => color === 'w' ? '1-0' : '0-1';
const bytes = (value: string): number => new TextEncoder().encode(value).byteLength;

/** Treat request bodies as untrusted. Never accept a board, actor, or result from a client. */
export function parseOnlineAction(input: unknown): OnlineAction {
  const invalid = (message = 'Invalid game action.'): never => { throw new OnlineRulesError('INVALID_ACTION', message, 400); };
  if (!input || typeof input !== 'object' || Array.isArray(input)) return invalid();
  const value = input as Record<string, unknown>;
  if (!requestIdIsValid(value.requestId)) return invalid('A valid request ID is required.');
  if (!Number.isSafeInteger(value.expectedRevision) || (value.expectedRevision as number) < 0) return invalid('A valid room revision is required.');
  const base = { requestId: value.requestId, expectedRevision: value.expectedRevision as number };
  const allowed = value.type === 'move'
    ? new Set(['type', 'from', 'to', 'promotion', 'expectedRevision', 'requestId'])
    : new Set(['type', 'expectedRevision', 'requestId']);
  if (Object.keys(value).some(key => !allowed.has(key))) return invalid('Unexpected game action fields.');
  if (value.type === 'move') {
    if (typeof value.from !== 'string' || !/^[a-h][1-8]$/.test(value.from)
      || typeof value.to !== 'string' || !/^[a-h][1-8]$/.test(value.to) || value.from === value.to) return invalid('Choose valid source and destination squares.');
    if (value.promotion !== undefined && (typeof value.promotion !== 'string' || !/^[qrbn]$/.test(value.promotion))) return invalid('Choose a queen, rook, bishop, or knight for promotion.');
    return { type: 'move', from: value.from, to: value.to, ...(value.promotion === undefined ? {} : { promotion: value.promotion as string }), ...base };
  }
  if (value.type === 'resign' || value.type === 'offer-draw' || value.type === 'accept-draw'
    || value.type === 'decline-draw' || value.type === 'cancel') return { type: value.type, ...base };
  return invalid();
}

function assertState(state: RoomGameState): void {
  const invalid = (): never => { throw new OnlineRulesError('INVALID_ROOM_STATE', 'This room’s game data could not be loaded.'); };
  if (!state || typeof state !== 'object' || !['waiting', 'playing', 'finished', 'cancelled'].includes(state.status)
    || typeof state.pgn !== 'string' || bytes(state.pgn) > MAX_ROOM_PGN_BYTES
    || ![null, '1-0', '0-1', '1/2-1/2'].includes(state.result)
    || (state.reason !== null && (typeof state.reason !== 'string' || !state.reason.trim() || state.reason.length > 160))
    || (state.drawOffer !== null && !isColor(state.drawOffer))
    || !Array.isArray(state.recentRequests) || state.recentRequests.length > MAX_RECENT_ROOM_REQUESTS
    || state.recentRequests.some(request => !request || !requestIdIsValid(request.id) || !isColor(request.actor))) invalid();
  if (state.status === 'finished') {
    if (state.result === null || state.reason === null || state.drawOffer !== null) invalid();
  } else if (state.result !== null || (state.status !== 'playing' && state.drawOffer !== null)) invalid();
  if ((state.status === 'waiting' || state.status === 'playing') && state.reason !== null) invalid();
  if (state.status === 'cancelled' && state.reason === null) invalid();
}

function loadGame(state: RoomGameState): { game: Chess; history: Move[] } {
  assertState(state);
  const game = new Chess();
  try { if (state.pgn.trim()) game.loadPgn(state.pgn, { strict: true }); }
  catch { throw new OnlineRulesError('INVALID_ROOM_STATE', 'This room’s saved moves are invalid.'); }
  const history = game.history({ verbose: true });
  if (history.length > MAX_ROOM_PLIES) throw new OnlineRulesError('LIMIT_EXCEEDED', 'This game exceeds the room’s move limit.');
  if ((state.status === 'waiting' || state.status === 'cancelled') && history.length !== 0) {
    throw new OnlineRulesError('INVALID_ROOM_STATE', 'A waiting room cannot contain played moves.');
  }
  if ((game.getHeaders().Result ?? '*') !== (state.result ?? '*')) {
    throw new OnlineRulesError('INVALID_ROOM_STATE', 'The saved game result does not match the room.');
  }
  return { game, history };
}

function serialize(game: Chess): string {
  const pgn = game.pgn();
  if (bytes(pgn) > MAX_ROOM_PGN_BYTES) throw new OnlineRulesError('LIMIT_EXCEEDED', 'This game exceeds the room’s storage limit.');
  return pgn;
}

function publicPlayerName(value: string): string {
  // Accounts already enforce this public username format. Internal user IDs are
  // neither required nor stored in this state or its public position data.
  if (typeof value !== 'string' || !/^[A-Za-z0-9_]{3,20}$/.test(value)) {
    throw new OnlineRulesError('INVALID_ROOM_STATE', 'A valid public username is required for each player.');
  }
  return value;
}

export function createRoomState(): RoomGameState {
  const game = new Chess();
  game.setHeader('Event', 'TeddyChess online');
  game.setHeader('Site', 'Ultimate Teddy Chess');
  game.setHeader('Result', '*');
  return { status: 'waiting', pgn: serialize(game), result: null, reason: null, drawOffer: null, recentRequests: [] };
}

export function startRoomGame(state: RoomGameState, players: { white: string; black: string }): RoomGameState {
  assertState(state);
  if (state.status !== 'waiting') throw new OnlineRulesError('ALREADY_STARTED', 'This room is no longer waiting for a player.');
  const { game } = loadGame(state);
  game.setHeader('White', publicPlayerName(players.white));
  game.setHeader('Black', publicPlayerName(players.black));
  game.setHeader('Result', '*');
  return { ...state, status: 'playing', pgn: serialize(game), recentRequests: [...state.recentRequests] };
}

/** Call before revision rejection: a successful retry returns the current room, never an old snapshot. */
export function hasRoomRequest(state: RoomGameState, actor: Color, requestId: string): boolean {
  return isColor(actor) && requestIdIsValid(requestId) && Array.isArray(state?.recentRequests)
    && state.recentRequests.some(request => request.id === requestId && request.actor === actor);
}

type Finished = { result: NonNullable<RoomGameState['result']>; reason: string };
function automaticResult(game: Chess, plies: number): Finished | null {
  // Checkmate wins even when the last move also reaches a draw counter.
  if (game.isCheckmate()) return { result: winnerResult(opposite(game.turn())), reason: 'Checkmate' };
  if (game.isStalemate()) return { result: '1/2-1/2', reason: 'Draw by stalemate' };
  if (game.isInsufficientMaterial()) return { result: '1/2-1/2', reason: 'Draw by insufficient material' };
  if (game.isThreefoldRepetition()) return { result: '1/2-1/2', reason: 'Draw by threefold repetition' };
  if (game.isDrawByFiftyMoves()) return { result: '1/2-1/2', reason: 'Draw by the fifty-move rule' };
  if (plies >= MAX_ROOM_PLIES) return { result: '1/2-1/2', reason: 'Game reached the move limit' };
  return null;
}

function finish(state: RoomGameState, game: Chess, result: Finished): RoomGameState {
  game.setHeader('Result', result.result);
  game.setHeader('Termination', result.reason);
  return { ...state, status: 'finished', pgn: serialize(game), ...result, drawOffer: null };
}

/** Identity, membership, revision CAS, and persistence belong to the server caller. */
export function applyRoomAction(state: RoomGameState, actorColor: Color, input: OnlineAction, hostColor: Color): RoomGameState {
  assertState(state);
  if (!isColor(actorColor) || !isColor(hostColor)) throw new OnlineRulesError('INVALID_ACTION', 'A valid player color is required.', 403);
  const action = parseOnlineAction(input);
  if (hasRoomRequest(state, actorColor, action.requestId)) return state;
  if (state.status === 'finished' || state.status === 'cancelled') throw new OnlineRulesError('GAME_FINISHED', 'This game has already ended.');
  const { game, history } = loadGame(state);
  let next: RoomGameState;
  if (action.type === 'cancel') {
    if (actorColor !== hostColor) throw new OnlineRulesError('HOST_ONLY', 'Only the host can cancel a waiting room.', 403);
    if (state.status !== 'waiting') throw new OnlineRulesError('ALREADY_STARTED', 'A game that has started can be resigned, but cannot be cancelled.');
    game.setHeader('Termination', 'Cancelled by the host');
    next = { ...state, status: 'cancelled', pgn: serialize(game), reason: 'Cancelled by the host', drawOffer: null };
  } else {
    if (state.status !== 'playing') throw new OnlineRulesError('GAME_NOT_STARTED', 'The game starts when the other player joins.');
    if (automaticResult(game, history.length)) throw new OnlineRulesError('GAME_FINISHED', 'This game has already ended.');
    if (action.type === 'move') {
      if (game.turn() !== actorColor) throw new OnlineRulesError('NOT_YOUR_TURN', 'Wait for your opponent’s move.');
      const choices = game.moves({ verbose: true, square: action.from as Square }).filter(move => move.to === action.to);
      const legal = choices.find(move => move.promotion === action.promotion);
      if (!legal) {
        if (action.promotion === undefined && choices.some(move => move.promotion)) throw new OnlineRulesError('PROMOTION_REQUIRED', 'Choose a piece for the pawn promotion.', 400);
        throw new OnlineRulesError('ILLEGAL_MOVE', 'That move is not legal in this position.', 400);
      }
      game.move({ from: legal.from, to: legal.to, promotion: legal.promotion });
      next = { ...state, pgn: serialize(game), drawOffer: state.drawOffer === actorColor ? actorColor : null };
      const result = automaticResult(game, history.length + 1);
      if (result) next = finish(next, game, result);
    } else if (action.type === 'resign') {
      next = finish(state, game, { result: winnerResult(opposite(actorColor)), reason: `${colorName(actorColor)} resigned` });
    } else if (action.type === 'offer-draw') {
      if (state.drawOffer !== null) throw new OnlineRulesError('DRAW_OFFER_PENDING', 'There is already a draw offer to answer.');
      next = { ...state, drawOffer: actorColor };
    } else {
      if (state.drawOffer === null) throw new OnlineRulesError('NO_DRAW_OFFER', 'There is no draw offer to answer.');
      if (state.drawOffer === actorColor) throw new OnlineRulesError('OWN_DRAW_OFFER', 'Only your opponent can answer your draw offer.', 403);
      next = action.type === 'accept-draw'
        ? finish(state, game, { result: '1/2-1/2', reason: 'Draw by agreement' })
        : { ...state, drawOffer: null };
    }
  }
  return { ...next, recentRequests: [...state.recentRequests.slice(-(MAX_RECENT_ROOM_REQUESTS - 1)), { id: action.requestId, actor: actorColor }] };
}

/** Public board/history only: no user IDs, legal-move hints, evaluations, or bot data. */
export function roomPosition(state: RoomGameState): { fen: string; pgn: string; moves: OnlineMove[] } {
  const { game, history } = loadGame(state);
  return {
    fen: game.fen(), pgn: serialize(game),
    moves: history.map(move => ({
      san: move.san, from: move.from, to: move.to, color: move.color, piece: move.piece,
      uci: move.from + move.to + (move.promotion || ''), fen: move.after, beforeFen: move.before,
    })),
  };
}
