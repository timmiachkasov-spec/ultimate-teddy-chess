import type { Color } from 'chess.js';
import type { Pool, PoolClient } from 'pg';
import { getPool, withTransaction } from '../db';
import { getCurrentUser } from './auth';
import { isGameMode, type GameMode } from './game-modes';
import {
  applyRoomAction, createRoomState, OnlineRulesError, parseOnlineAction,
  roomPosition, startRoomGame, type RoomGameState,
} from './online-rules';
import type { OnlineAction, OnlineRoom, OnlineRoomSummary } from './online-types';
import { ApiError, apiError, privateJson } from './server-validation';

const DAY = 24 * 60 * 60 * 1000;
export const WAITING_ROOM_LIFETIME = 7 * DAY;
export const ACTIVE_ROOM_LIFETIME = 30 * DAY;
const RECENT_ROOM_LIFETIME = 30 * DAY;
const MAX_WAITING_ROOMS = 3;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

type Account = { user_id: string; username: string };
type RoomRow = {
  id: string; code: string; mode: GameMode;
  host_user_id: string; guest_user_id: string | null;
  host_name: string; guest_name: string | null; host_color: Color;
  status: RoomGameState['status']; state_json: RoomGameState; revision: number;
  created_at: number | string; updated_at: number | string; expires_at: number | string;
};
type RoomSummaryRow = Omit<RoomRow, 'state_json'> & {
  result: RoomGameState['result']; reason: string | null; draw_offer: Color | null;
};

class RoomApiError extends ApiError {
  constructor(status: number, public code: string, message: string, public room?: OnlineRoom) {
    super(status, message);
    this.name = 'RoomApiError';
  }
}

export function onlineApiError(error: unknown): Response {
  if (error instanceof RoomApiError) {
    return privateJson({ error: error.message, code: error.code, ...(error.room ? { room: error.room } : {}) }, error.status);
  }
  if (error instanceof OnlineRulesError) return privateJson({ error: error.message, code: error.code }, error.status);
  return apiError(error);
}

export function normalizeRoomCode(value: unknown): string {
  const code = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (!/^[A-HJ-NP-Z2-9]{8}$/.test(code)) throw new RoomApiError(400, 'INVALID_CODE', 'Enter the eight-character room code.');
  return code;
}

function randomCode(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(8)), value => CODE_ALPHABET[value & 31]).join('');
}

function parseState(row: RoomRow): RoomGameState {
  const state = row.state_json;
  if (!state || typeof state !== 'object' || state.status !== row.status) throw new Error('Stored online room status does not match its game.');
  return state;
}

function otherColor(color: Color): Color { return color === 'w' ? 'b' : 'w'; }

/** Identity comes exclusively from a verified HTTP-only session cookie. */
export async function getOnlineService(): Promise<OnlineService> {
  const user = await getCurrentUser();
  if (!user) throw new RoomApiError(401, 'AUTH_REQUIRED', 'Sign in to play online.');
  return new OnlineService(getPool(), { user_id: user.userId, username: user.username });
}

class OnlineService {
  constructor(private pool: Pool, private account: Account) {}

  private isMember(row: RoomRow): boolean {
    return row.host_user_id === this.account.user_id || row.guest_user_id === this.account.user_id;
  }

  private assertMember(row: RoomRow | null): asserts row is RoomRow {
    if (!row || !this.isMember(row)) throw new RoomApiError(404, 'ROOM_NOT_FOUND', 'This room is unavailable. Use its invitation code to join.');
  }

  private assertOpen(row: RoomRow): void {
    if ((row.status === 'waiting' || row.status === 'playing') && Number(row.expires_at) <= Date.now()) {
      throw new RoomApiError(410, 'ROOM_EXPIRED', 'This room has expired. Create a new room to play again.');
    }
  }

  private async find(code: string, client: Pool | PoolClient = this.pool, lock = false): Promise<RoomRow | null> {
    const result = await client.query<RoomRow>(`SELECT * FROM online_rooms WHERE code = $1${lock ? ' FOR UPDATE' : ''}`, [code]);
    return result.rows[0] ?? null;
  }

  private summary(row: Omit<RoomRow, 'state_json'>, state: Pick<RoomGameState, 'status' | 'result' | 'reason' | 'drawOffer'>): OnlineRoomSummary {
    const host = { username: row.host_name };
    const guest = row.guest_name ? { username: row.guest_name } : null;
    return {
      code: row.code, mode: row.mode, status: state.status, revision: row.revision,
      yourColor: row.host_user_id === this.account.user_id ? row.host_color : otherColor(row.host_color),
      white: row.host_color === 'w' ? host : guest,
      black: row.host_color === 'b' ? host : guest,
      result: state.result, reason: state.reason, drawOffer: state.drawOffer,
      createdAt: new Date(Number(row.created_at)).toISOString(), updatedAt: new Date(Number(row.updated_at)).toISOString(),
      expiresAt: new Date(Number(row.expires_at)).toISOString(),
    };
  }

  private dto(row: RoomRow): OnlineRoom {
    const state = parseState(row);
    return { ...this.summary(row, state), ...roomPosition(state,this.summary(row,state).yourColor) };
  }

  async list(): Promise<OnlineRoomSummary[]> {
    const now = Date.now();
    const result = await this.pool.query<RoomSummaryRow>(`SELECT id, code, mode, host_user_id, guest_user_id,
      host_name, guest_name, host_color, status, revision, created_at, updated_at, expires_at,
      state_json->>'result' AS result, state_json->>'reason' AS reason, state_json->>'drawOffer' AS draw_offer
      FROM online_rooms WHERE (host_user_id = $1 OR guest_user_id = $1)
      AND ((status IN ('waiting', 'playing') AND expires_at > $2)
        OR (status IN ('finished', 'cancelled') AND updated_at >= $3))
      ORDER BY CASE WHEN status IN ('waiting', 'playing') THEN 0 ELSE 1 END, updated_at DESC LIMIT 50`,
    [this.account.user_id, now, now - RECENT_ROOM_LIFETIME]);
    return result.rows.map(row => this.summary(row, { status: row.status, result: row.result, reason: row.reason, drawOffer: row.draw_offer }));
  }

  async get(rawCode: unknown): Promise<OnlineRoom> {
    const row = await this.find(normalizeRoomCode(rawCode));
    this.assertMember(row);
    this.assertOpen(row);
    return this.dto(row);
  }

  async create(body: Record<string, unknown>): Promise<OnlineRoom> {
    if (Object.keys(body).some(key => key !== 'mode' && key !== 'color')) {
      throw new RoomApiError(400, 'INVALID_ROOM', 'Unexpected room fields.');
    }
    if (!isGameMode(body.mode)||body.mode==='xiangqi') throw new RoomApiError(400, 'INVALID_MODE', 'Choose a supported game mode.');
    if (body.color !== 'w' && body.color !== 'b' && body.color !== 'random') {
      throw new RoomApiError(400, 'INVALID_COLOR', 'Choose White, Black, or a random color.');
    }
    const color: Color = body.color === 'random'
      ? (crypto.getRandomValues(new Uint8Array(1))[0] & 1 ? 'w' : 'b') : body.color;
    return withTransaction(async client => {
      // Serializing creates on the host's profile prevents concurrent transactions
      // from all observing the same below-limit invitation count.
      const profile = (await client.query<Account>('SELECT user_id, username FROM profiles WHERE user_id = $1 FOR UPDATE', [this.account.user_id])).rows[0];
      if (!profile) throw new RoomApiError(409, 'PROFILE_REQUIRED', 'Create your Ultimate Teddy Chess profile to play online.');
      const now = Date.now();
      const count = await client.query<{ total: number }>(`SELECT count(*)::int AS total FROM online_rooms
        WHERE host_user_id = $1 AND status = 'waiting' AND expires_at > $2`, [this.account.user_id, now]);
      if (count.rows[0].total >= MAX_WAITING_ROOMS) {
        throw new RoomApiError(429, 'ROOM_LIMIT', 'You already have three open invitations. Join or cancel one before creating another.');
      }
      const state = createRoomState(body.mode as GameMode);
      for (let attempt = 0; attempt < 5; attempt++) {
        const inserted = await client.query<RoomRow>(`INSERT INTO online_rooms
          (id, code, mode, host_user_id, host_name, host_color, status, state_json, revision, created_at, updated_at, expires_at)
          VALUES ($1, $2, $3, $4, $5, $6, 'waiting', $7::jsonb, 0, $8, $8, $9)
          ON CONFLICT(code) DO NOTHING RETURNING *`,
        [crypto.randomUUID(), randomCode(), body.mode, this.account.user_id, profile.username, color,
          JSON.stringify(state), now, now + WAITING_ROOM_LIFETIME]);
        if (inserted.rows[0]) return this.dto(inserted.rows[0]);
      }
      throw new RoomApiError(503, 'ROOM_UNAVAILABLE', 'A room code could not be created. Please try again.');
    }, this.pool);
  }

  async join(body: Record<string, unknown>): Promise<OnlineRoom> {
    if (Object.keys(body).some(key => key !== 'code')) throw new RoomApiError(400, 'INVALID_ROOM', 'Unexpected join fields.');
    const code = normalizeRoomCode(body.code);
    return withTransaction(async client => {
      const row = await this.find(code, client, true);
      if (!row) throw new RoomApiError(404, 'ROOM_NOT_FOUND', 'No room was found with that code.');
      this.assertOpen(row);
      if (this.isMember(row)) return this.dto(row);
      if (row.status !== 'waiting' || row.guest_user_id !== null) {
        throw new RoomApiError(409, 'ROOM_UNAVAILABLE', 'This invitation is no longer available.');
      }
      const state = startRoomGame(parseState(row), {
        white: row.host_color === 'w' ? row.host_name : this.account.username,
        black: row.host_color === 'b' ? row.host_name : this.account.username,
      });
      const now = Date.now();
      const joined = await client.query<RoomRow>(`UPDATE online_rooms SET guest_user_id = $1, guest_name = $2,
        state_json = $3::jsonb, status = 'playing', revision = revision + 1, updated_at = $4, expires_at = $5
        WHERE id = $6 AND revision = $7 AND status = 'waiting' AND guest_user_id IS NULL AND expires_at > $4 RETURNING *`,
      [this.account.user_id, this.account.username, JSON.stringify(state), now, now + ACTIVE_ROOM_LIFETIME, row.id, row.revision]);
      if (!joined.rows[0]) throw new RoomApiError(410, 'ROOM_EXPIRED', 'This invitation has expired. Ask for a new room.');
      return this.dto(joined.rows[0]);
    }, this.pool);
  }

  private actionPayload(action: OnlineAction): string {
    // Revision is deliberately excluded: an accepted retry is still the same action.
    return action.type === 'move' || action.type === 'swap'
      ? JSON.stringify({ type: action.type, from: action.from, to: action.to, promotion: action.type==='move'?action.promotion??null:null })
      : JSON.stringify(action.type==='chaos'?{type:action.type,choice:action.choice}:{ type: action.type });
  }

  private async acceptedRequest(client: PoolClient, row: RoomRow, action: OnlineAction, payload: string): Promise<boolean> {
    const accepted = (await client.query<{ payload: string }>(`SELECT payload FROM online_room_requests
      WHERE room_id = $1 AND user_id = $2 AND request_id = $3`, [row.id, this.account.user_id, action.requestId])).rows[0];
    if (!accepted) return false;
    if (accepted.payload !== payload) {
      throw new RoomApiError(409, 'REQUEST_ID_REUSED', 'That request ID was already used for a different action.', this.dto(row));
    }
    return true;
  }

  private async saveFinishedGame(client: PoolClient, row: RoomRow, state: RoomGameState, color: Color, moves: number, now: number): Promise<void> {
    if (!row.guest_user_id || !row.guest_name || state.result === null) throw new Error('A finished room is missing its players or result.');
    const isHost = color === row.host_color;
    const userId = isHost ? row.host_user_id : row.guest_user_id;
    const opponentName = isHost ? row.guest_name : row.host_name;
    const result = state.result === '1/2-1/2' ? 'draw'
      : (state.result === '1-0') === (color === 'w') ? 'win' : 'loss';
    await client.query(`INSERT INTO games
      (id, user_id, elo, color, result, pgn, moves, resignation, opponent_type, opponent_name, mode, room_id, created_at)
      VALUES ($1, $2, 0, $3, $4, $5, $6, $7, 'online', $8, $9, $1, $10)
      ON CONFLICT(user_id, room_id) DO NOTHING`,
    [row.id, userId, color, result, state.pgn, moves, /resigned$/i.test(state.reason ?? ''), opponentName, row.mode, now]);
  }

  async act(rawCode: unknown, body: Record<string, unknown>): Promise<OnlineRoom> {
    const code = normalizeRoomCode(rawCode);
    return withTransaction(async client => {
      // All writers lock this row before reading the ledger or state. Concurrent
      // retries see the committed winner, including its durable request entry.
      const row = await this.find(code, client, true);
      this.assertMember(row);
      const action=parseOnlineAction(body,row.mode);
      const payload=this.actionPayload(action);
      if (await this.acceptedRequest(client, row, action, payload)) return this.dto(row);
      this.assertOpen(row);
      const actorColor = row.host_user_id === this.account.user_id ? row.host_color : otherColor(row.host_color);
      const prior=parseState(row);
      // The two secret setups commute. Permit a revision changed only by the
      // opponent, never silently reorder swaps from two devices of the same player.
      const independentSetup=(action.type==='swap'||action.type==='ready')&&prior.variant?.phase==='setup'
        &&action.expectedRevision<row.revision&&action.expectedRevision>=(prior.setupRevision?.[actorColor]??row.revision);
      if (action.expectedRevision !== row.revision && !independentSetup) {
        throw new RoomApiError(409, 'STALE_REVISION', 'The room changed. Your board has been refreshed; try your action again.', this.dto(row));
      }
      let state = applyRoomAction(prior, actorColor, action, row.host_color);
      const now = Date.now();
      const nextRevision = row.revision + 1;
      if(action.type==='swap'||action.type==='ready')state={...state,setupRevision:{...(prior.setupRevision??{w:row.revision,b:row.revision}),[actorColor]:nextRevision}};
      const expiry = state.status === 'waiting' ? Number(row.expires_at) : now + ACTIVE_ROOM_LIFETIME;
      const updated = await client.query<RoomRow>(`UPDATE online_rooms SET state_json = $1::jsonb, status = $2,
        revision = $3, updated_at = $4, expires_at = $5 WHERE id = $6 AND revision = $7 AND expires_at > $4 RETURNING *`,
      [JSON.stringify(state), state.status, nextRevision, now, expiry, row.id, row.revision]);
      if (!updated.rows[0]) throw new RoomApiError(410, 'ROOM_EXPIRED', 'This room has expired. Create a new room to play again.');
      await client.query(`INSERT INTO online_room_requests
        (room_id, user_id, request_id, payload, base_revision, applied_revision, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [row.id, this.account.user_id, action.requestId, payload, row.revision, nextRevision, now]);
      if (state.status === 'finished') {
        const moves = roomPosition(state).moves.length;
        await this.saveFinishedGame(client, row, state, 'w', moves, now);
        await this.saveFinishedGame(client, row, state, 'b', moves, now);
      }
      // The room, accepted ID, and both histories commit together or all roll back.
      return this.dto(updated.rows[0]);
    }, this.pool);
  }
}
