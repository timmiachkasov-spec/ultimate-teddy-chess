import type { Color } from 'chess.js';
import type { VariantView,ChaosChoice } from './variant-rules';
import type { GameMode } from './game-modes';

export type OnlinePlayer = { username: string };
export type OnlineMove = { san: string; from: string; to: string; color: Color; piece: string; uci: string; fen: string; beforeFen: string };
export type OnlineRoom = {
  code: string;
  mode: GameMode;
  status: 'waiting' | 'playing' | 'finished' | 'cancelled';
  revision: number;
  yourColor: Color;
  white: OnlinePlayer | null;
  black: OnlinePlayer | null;
  fen: string;
  pgn: string;
  moves: OnlineMove[];
  variant?: VariantView;
  result: '1-0' | '0-1' | '1/2-1/2' | null;
  reason: string | null;
  drawOffer: Color | null;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
};

/** Lobby entries stay small; opening a room fetches its authoritative board. */
export type OnlineRoomSummary = Omit<OnlineRoom, 'fen' | 'pgn' | 'moves' | 'variant'>;

export type OnlineAction = {
  type: 'move'; from: string; to: string; promotion?: string;
  expectedRevision: number; requestId: string;
} | {type:'chaos';choice:ChaosChoice;expectedRevision:number;requestId:string} | { type: 'swap'; from: string; to: string; expectedRevision: number; requestId: string; } | {
  type: 'ready' | 'resign' | 'offer-draw' | 'accept-draw' | 'decline-draw' | 'cancel';
  expectedRevision: number; requestId: string;
};
