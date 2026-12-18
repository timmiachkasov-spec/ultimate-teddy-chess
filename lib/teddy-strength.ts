import { Chess, type Color, type Move, type Square } from 'chess.js';
import type { Analysis, PrincipalVariation } from './chess-rating.ts';

export type StrengthContext = {
  playedMoves?: readonly string[];
  startFen?: string;
  /** Seeded in tests. Stockfish's native UCI_Elo random generator is independent. */
  random?: () => number;
};
export type StrengthSearchOptions = {
  multiPV?: number; milliseconds?: number; depth?: number; elo?: number;
  skill?: number; nodes?: number; rootMoves?: string[]; clearHash?: boolean;
  playedMoves?: readonly string[]; startFen?: string;
};
export type StrengthSearch = (fen: string, options: StrengthSearchOptions) => Promise<Analysis>;
export type StrengthProfile = {
  elo: number;
  estimated: true;
  mode: 'beginner' | 'native';
  description: string;
  nodes: number;
  depth: number;
  nativeElo: number | null;
  selectionDepth: number;
  beginner?: {
    temperature: number;
    ordinaryLossCap: number;
    oversightLossCap: number;
    oversightChance: number;
    /** A coarse catastrophe guard, not a deep-score move-ranking signal. */
    catastropheLossCap: number;
    /** How much the simple move prior notices exposed/savable pieces. */
    threatAwareness: number;
    mateSpotChance: number;
    /** Conditional on an oversight and a plausible move allowing mate in one. */
    mateThreatMissChance: number;
  };
};

export const STOCKFISH_ELO_FLOOR = 1320;
const STOCKFISH_ELO_CEILING = 3190;
const PIECE: Record<string, number> = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
const CANDIDATE_LIMIT = 14;
const DISCOVERY_NODES = 24_000;
const GUARD_NODES = 120_000;
const PERCEPTION_DEPTH = 1;

// Engineering presets, NOT a measured mapping to FIDE/Chess.com/Lichess ratings.
// Both how often a plausible mistake is made and its permitted severity decrease.
const BEGINNER_LADDER = [
  { elo: 200, temperature: 330, ordinaryLossCap: 900, oversightLossCap: 2000, oversightChance: .94, catastropheLossCap: 2000, threatAwareness: .15, mateSpotChance: .15, mateThreatMissChance: .65 },
  { elo: 400, temperature: 290, ordinaryLossCap: 700, oversightLossCap: 1800, oversightChance: .88, catastropheLossCap: 1800, threatAwareness: .30, mateSpotChance: .25, mateThreatMissChance: .50 },
  { elo: 600, temperature: 230, ordinaryLossCap: 500, oversightLossCap: 1250, oversightChance: .70, catastropheLossCap: 1500, threatAwareness: .60, mateSpotChance: .50, mateThreatMissChance: .25 },
  { elo: 800, temperature: 180, ordinaryLossCap: 360, oversightLossCap: 950, oversightChance: .45, catastropheLossCap: 1200, threatAwareness: 1, mateSpotChance: .82, mateThreatMissChance: .08 },
  { elo: 1000, temperature: 155, ordinaryLossCap: 300, oversightLossCap: 850, oversightChance: .35, catastropheLossCap: 1050, threatAwareness: 1, mateSpotChance: .92, mateThreatMissChance: .05 },
  { elo: 1200, temperature: 135, ordinaryLossCap: 250, oversightLossCap: 750, oversightChance: .30, catastropheLossCap: 900, threatAwareness: 1, mateSpotChance: .97, mateThreatMissChance: .03 },
  { elo: 1319, temperature: 125, ordinaryLossCap: 230, oversightLossCap: 700, oversightChance: .28, catastropheLossCap: 850, threatAwareness: 1, mateSpotChance: .985, mateThreatMissChance: .025 },
] as const;

export function getStrengthProfile(requestedElo: number): StrengthProfile {
  const elo = Math.round(Math.max(200, Math.min(2400, Number.isFinite(requestedElo) ? requestedElo : 800)));
  if (elo >= STOCKFISH_ELO_FLOOR) {
    // Stockfish's own Elo -> Skill fit, not a linear Elo/120 guess. In SF19 the
    // weak move is selected at 1 + floor(skill); always budget beyond that depth.
    // https://github.com/official-stockfish/Stockfish/blob/master/src/search.h
    const e = (elo - STOCKFISH_ELO_FLOOR) / (STOCKFISH_ELO_CEILING - STOCKFISH_ELO_FLOOR);
    const skill = Math.max(0, Math.min(19, ((37.2473 * e - 40.8525) * e + 22.2943) * e - .311438));
    const selectionDepth = 1 + Math.floor(skill);
    return {
      elo, estimated: true, mode: 'native', nativeElo: elo, selectionDepth,
      nodes: Math.round(100_000 + (elo - 1320) / 1080 * 320_000), depth: Math.max(14, selectionDepth + 4),
      description: elo < 1700 ? 'More reliable tactics, with some imperfect decisions.'
        : elo < 2100 ? 'A demanding opponent with sharper calculation.'
          : 'Tough tactical play. Small errors are easier to punish.',
    };
  }
  const high = BEGINNER_LADDER.findIndex(point => point.elo >= elo);
  const a = BEGINNER_LADDER[Math.max(0, high - 1)], b = BEGINNER_LADDER[Math.max(0, high)];
  const t = a.elo === b.elo ? 0 : (elo - a.elo) / (b.elo - a.elo);
  const mix = (key: 'temperature' | 'ordinaryLossCap' | 'oversightLossCap' | 'oversightChance' | 'catastropheLossCap' | 'threatAwareness' | 'mateSpotChance' | 'mateThreatMissChance') => a[key] + (b[key] - a[key]) * t;
  return {
    elo, estimated: true, mode: 'beginner', nativeElo: null, selectionDepth: 0,
    nodes: DISCOVERY_NODES, depth: PERCEPTION_DEPTH,
    beginner: { temperature: mix('temperature'), ordinaryLossCap: mix('ordinaryLossCap'), oversightLossCap: mix('oversightLossCap'), oversightChance: mix('oversightChance'), catastropheLossCap: mix('catastropheLossCap'), threatAwareness: mix('threatAwareness'), mateSpotChance: mix('mateSpotChance'), mateThreatMissChance: mix('mateThreatMissChance') },
    description: elo <= 400 ? 'Learns the basics and often overlooks tactical threats.'
      : elo <= 700 ? 'Develops naturally, but leaves chances for you to spot.'
        : elo <= 1000 ? 'Finds simple ideas, with fewer costly oversights.'
          : 'More careful choices; occasional tactical mistakes remain.',
  };
}

const uci = (move: Move) => move.from + move.to + (move.promotion ?? '');
const other = (color: Color): Color => color === 'w' ? 'b' : 'w';
function makeMove(game: Chess, text: string) {
  if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(text)) throw new Error('Invalid move in Teddy’s game history.');
  return game.move({ from: text.slice(0, 2), to: text.slice(2, 4), promotion: text[4] });
}
function gameWithHistory(fen: string, context?: StrengthContext): Chess {
  const position = new Chess(fen);
  if (!context?.playedMoves) return position;
  const replay = context.startFen ? new Chess(context.startFen) : new Chess();
  for (const move of context.playedMoves) makeMove(replay, move);
  if (replay.fen() !== position.fen()) throw new Error('Teddy’s position does not match the game history.');
  return replay;
}

type NaturalCandidate = { move: string; prior: number; immediateMate: boolean };
function naturalCandidates(game: Chess, legal: Move[], threatAwareness: number): NaturalCandidate[] {
  const color = game.turn(), opponent = other(color), early = game.moveNumber() <= 12, inCheck = game.isCheck();
  const home = color === 'w' ? '1' : '8';
  const lastOwn = [...game.history({ verbose: true })].reverse().find(move => move.color === color);
  const minorHomes = new Set([`b${home}`, `g${home}`, `c${home}`, `f${home}`]);
  return legal.map(move => {
    const value = PIECE[move.piece], captured = PIECE[move.captured ?? ''] ?? 0;
    const threatened = game.isAttacked(move.from, opponent);
    let intent = .25;
    const file = move.to.charCodeAt(0) - 97, rank = Number(move.to[1]) - 1;
    intent += ((3.5 - Math.abs(file - 3.5)) + (3.5 - Math.abs(rank - 3.5))) * .09;
    if (move.captured) intent += 1 + Math.min(3, captured / 280);
    if (move.san.includes('+')) intent += .65;
    if (move.flags.includes('k') || move.flags.includes('q')) intent += 2.2;
    if (early && (move.piece === 'n' || move.piece === 'b') && minorHomes.has(move.from) && move.to[1] !== home) intent += 1.65;
    if (move.piece === 'p') {
      if (early && ['d', 'e'].includes(move.from[0])) intent += 1.2;
      else if (early && ['c', 'f'].includes(move.from[0])) intent += .35;
      else if (early && ['b', 'g'].includes(move.from[0])) intent += .15;
      const progress = color === 'w' ? rank : 7 - rank;
      if (progress >= 5) intent += (progress - 4) * .55;
    }
    if (move.promotion) intent += move.promotion === 'q' ? 3 : -.8;
    if (early && move.piece === 'q' && !move.captured && !inCheck) intent -= 1.35;
    if (early && move.piece === 'k' && !move.flags.includes('k') && !move.flags.includes('q') && !inCheck) intent -= 2.4;
    if (early && lastOwn?.to === move.from && !threatened && !move.captured && !inCheck) intent -= .85;

    game.move({ from: move.from, to: move.to, promotion: move.promotion });
    const immediateMate = game.isCheckmate();
    const attackers = game.attackers(move.to, opponent);
    const defended = game.isAttacked(move.to, color);
    const cheapestAttacker = Math.min(...attackers.map(square => PIECE[game.get(square)?.type ?? 'k'] || 20_000));
    const exposedValue = attackers.length ? Math.max(0, value - captured - (defended ? cheapestAttacker : 0)) : 0;
    // Prefer a purpose to a move. These are priors, not a claim that a sacrifice is bad:
    // the engine anchor remains eligible even when this simple heuristic dislikes it.
    intent -= threatAwareness * Math.min(3.2, exposedValue / 260);
    if (threatened && !attackers.length && value >= 300) intent += threatAwareness * Math.min(2.4, value / 300);
    if (game.isThreefoldRepetition()) intent -= .8;
    game.undo();
    return { move: uci(move), prior: Math.exp(Math.max(-3, Math.min(4.5, intent)) / 1.65), immediateMate };
  }).sort((a, b) => b.prior - a.prior || a.move.localeCompare(b.move));
}

/** Practical loss for training-policy caps. Never interpret the mate sentinel as pawns. */
function candidateLoss(best: PrincipalVariation, move: PrincipalVariation): number {
  if (best.mate !== null && best.mate > 0) {
    if (move.mate !== null && move.mate > 0) return Math.max(0, move.mate - best.mate) * 12;
    if (move.mate !== null) return Infinity;
    // A beginner can miss a nontrivial mating sequence while keeping a plausible move.
    return Math.max(0, 650 - Math.min(650, move.score));
  }
  if (best.mate !== null && best.mate < 0) {
    return move.mate !== null && move.mate < 0 ? Math.max(0, Math.abs(best.mate) - Math.abs(move.mate)) * 40 : 0;
  }
  if (move.mate !== null && move.mate < 0) return move.mate === -1 ? Infinity : Math.max(1000, best.score + 1000);
  if (move.mate !== null && move.mate > 0) return 0;
  return Math.max(0, best.score - move.score);
}

// Novices should not inherit the review engine's tactical foresight. Their move
// preferences use only a one-ply search (plus Stockfish's capture quiescence).
// Saturating the perceived advantage also lets beginners spoil a won position;
// an enormous engine evaluation must not make the winning move compulsory.
function perceivedScore(pv: PrincipalVariation): number {
  return pv.mate !== null ? Math.sign(pv.mate) * 600 : Math.max(-600, Math.min(600, pv.score));
}

function completeCandidates(analysis: Analysis, rootMoves: string[]): PrincipalVariation[] {
  const variations = analysis.variations.filter(pv => rootMoves.includes(pv.move) && Number.isFinite(pv.score));
  if (new Set(variations.map(pv => pv.move)).size !== rootMoves.length) throw new Error('Teddy could not compare all candidate moves. Please retry.');
  return variations;
}

function drawRandom(random: () => number) {
  const number = random();
  if (!Number.isFinite(number)) throw new Error('Teddy’s random source returned an invalid number.');
  return Math.max(0, Math.min(1 - Number.EPSILON, number));
}
function sample<T>(items: readonly T[], weights: readonly number[], random: () => number): T {
  let remaining = drawRandom(random) * weights.reduce((sum, weight) => sum + weight, 0);
  for (let i = 0; i < items.length; i++) { remaining -= weights[i]; if (remaining <= 0) return items[i]; }
  return items[items.length - 1];
}

/**
 * Native UCI_Elo is calibrated to an engine pool, not a human site rating. Stockfish
 * 19 supports 1320..3190; below that we use transparent, approximate training presets.
 * https://official-stockfish.github.io/docs/stockfish-wiki/UCI-Protocol-and-Stockfish-Commands.html
 * Every candidate search explicitly restores full skill and clears old analysis hash.
 */
export async function chooseTeddyMove(fen: string, requestedElo: number, search: StrengthSearch, context?: StrengthContext): Promise<string> {
  const game = gameWithHistory(fen, context), legal = game.moves({ verbose: true });
  if (game.isGameOver() || !legal.length) throw new Error('This game is already finished.');
  if (legal.length === 1) return uci(legal[0]);
  const legalSet = new Set(legal.map(uci)), profile = getStrengthProfile(requestedElo);
  const historyOptions = { playedMoves: context?.playedMoves, startFen: context?.startFen };
  if (profile.mode === 'native') {
    const options: StrengthSearchOptions = { ...historyOptions, elo: profile.nativeElo!, skill: 20, multiPV: 1, nodes: profile.nodes, depth: profile.depth, clearHash: true };
    let analysis = await search(fen, options);
    if (analysis.depth < profile.selectionDepth && analysis.mate === null) {
      // Avoid silently turning a high setting into an accidentally truncated search.
      analysis = await search(fen, { ...options, nodes: 500_000, depth: Math.max(profile.depth, profile.selectionDepth + 5), clearHash: true });
    }
    if (analysis.depth < profile.selectionDepth && analysis.mate === null) throw new Error('Teddy could not finish this strength setting’s search. Please retry the move.');
    if (!legalSet.has(analysis.bestMove)) throw new Error('Teddy’s engine did not return a legal move. Please retry.');
    return analysis.bestMove;
  }

  const settings = profile.beginner!, random = context?.random ?? Math.random;
  let natural = naturalCandidates(game, legal, settings.threatAwareness);
  const mateInOne = natural.filter(candidate => candidate.immediateMate);
  if (mateInOne.length) {
    if (mateInOne.length === legal.length || drawRandom(random) < settings.mateSpotChance) return mateInOne[0].move;
    // A beginner who misses the mating pattern should not immediately rediscover
    // it through the full-strength scorer. Other plausible moves remain playable.
    natural = natural.filter(candidate => !candidate.immediateMate);
  }
  const considered = new Set(natural.map(candidate => candidate.move));
  if (considered.size === 1) return natural[0].move;
  const discovery = await search(fen, { ...historyOptions, skill: 20, multiPV: Math.min(4, natural.length),
    ...(mateInOne.length ? { rootMoves: [...considered] } : {}), nodes: DISCOVERY_NODES, depth: PERCEPTION_DEPTH, clearHash: true });
  const anchors = [...new Set([discovery.bestMove, ...discovery.variations.slice(0, 2).map(pv => pv.move)])].filter(move => considered.has(move));
  if (!anchors.length) throw new Error('Teddy could not evaluate this position. Please retry.');
  // The pool contains purposeful short-sighted ideas, not only the engine's top 12
  // nearly-perfect moves. There is no branch that chooses uniformly from legal moves.
  const rootMoves = [...new Set([...anchors, ...natural.map(candidate => candidate.move)])].slice(0, Math.min(CANDIDATE_LIMIT, natural.length));
  const options = { ...historyOptions, skill: 20, rootMoves, multiPV: rootMoves.length, clearHash: true };
  const comparison = await search(fen, { ...options, nodes: profile.nodes, depth: profile.depth });
  const variations = completeCandidates(comparison, rootMoves);
  const bestPerceived = Math.max(...variations.map(perceivedScore));
  // This deeper look is deliberately a coarse safety guard, not a ranker. Using
  // it to choose ordinary moves made the old 1200 setting beat native 1320 in
  // both diagnostic games, despite narrower error thresholds claiming otherwise.
  const guard = await search(fen, { ...options, nodes: GUARD_NODES, depth: 11 });
  const guardVariations = completeCandidates(guard, rootMoves).sort((a, b) => b.score - a.score || a.move.localeCompare(b.move));
  const guardByMove = new Map(guardVariations.map(pv => [pv.move, pv]));
  const guardBest = guardVariations[0];
  const naturalByMove = new Map(natural.map(candidate => [candidate.move, candidate]));
  const candidates = variations.map(pv => {
    const guarded = guardByMove.get(pv.move)!;
    return {
      move: pv.move, loss: Math.max(0, bestPerceived - perceivedScore(pv)),
      danger: candidateLoss(guardBest, guarded), prior: naturalByMove.get(pv.move)?.prior ?? 1,
      missedMateThreat: guarded.mate === -1 && (guardBest.mate === null || guardBest.mate > 0),
    };
  }).sort((a, b) => a.loss - b.loss || a.move.localeCompare(b.move));
  const ordinary = candidates.filter(candidate => candidate.loss <= settings.ordinaryLossCap
    && candidate.danger <= settings.catastropheLossCap);
  const oversights = candidates.filter(candidate => !candidate.missedMateThreat
    && candidate.loss >= 60 && candidate.loss <= settings.oversightLossCap);
  const missedMateThreats = candidates.filter(candidate => candidate.missedMateThreat);
  const oversightRoll = drawRandom(random) < settings.oversightChance;
  if (oversightRoll && missedMateThreats.length && drawRandom(random) < settings.mateThreatMissChance) {
    return sample(missedMateThreats, missedMateThreats.map(candidate => candidate.prior), random).move;
  }
  const makeOversight = oversightRoll && oversights.length > 0;
  // If every superficially sensible move is catastrophic, let Teddy reconsider
  // the existing short-horizon candidates; do not jump to the deep engine's best.
  const safeReconsidered = candidates.filter(candidate => candidate.danger <= settings.catastropheLossCap);
  const pool = makeOversight ? oversights : ordinary.length ? ordinary : safeReconsidered;
  if (!pool.length) throw new Error('Teddy could not find a suitable move. Please retry.');
  const weights = pool.map(candidate => candidate.prior * (makeOversight
    ? Math.exp(-Math.abs(candidate.loss - settings.oversightLossCap * .45) / (settings.temperature * 1.6 + 70))
    : Math.exp(-candidate.loss / settings.temperature)));
  return sample(pool, weights, random).move;
}
