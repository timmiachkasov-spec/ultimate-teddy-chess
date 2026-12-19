import { Chess, type Move } from 'chess.js';
import { tacticalEvidence, sacrificeOffer, type TacticalRules } from './tactical-evidence.ts';
import { OPENING_BOOK } from './opening-book-data.ts';

export const RATING_VERSION = 9;
export type RatingCategory = 'blunder' | 'semi-blunder' | 'mistake' | 'neutral' | 'good' | 'brilliant' | 'forced' | 'developing' | 'well-known';
export type MoveQuality = Exclude<RatingCategory, 'forced' | 'developing' | 'well-known'>;
export type RatingConfidence = 'high' | 'medium' | 'low';
export type MoveConsequence = 'material-loss' | 'allows-mate' | 'missed-forced-win' | 'lost-decisive-win' | 'losing-position' | 'equalized' | 'reduced-advantage' | 'uncertain';
export type RatingContext = {
  /** All moves before the rated move, starting at startFen or the normal start. */
  playedMoves?: readonly string[];
  startFen?: string;
};
export type MoveRating = {
  category: RatingCategory;
  /** Legacy normalized-cp difference, only when both scores are cp. Never material lost. */
  loss: number;
  bestMove: string;
  explanation: string;
  version?: number;
  quality?: MoveQuality;
  confidence?: RatingConfidence;
  depth?: number;
  /** Comparative impact in percentage points, NOT this player's actual win probability. */
  outcomeLoss?: number;
  /** Full-precision impact after uncertainty; this is the value used for rank thresholds. */
  decisionImpact?: number;
  /** A rank near a threshold received an additional comparison. */
  boundaryReviewed?: boolean;
  /** Fast, provisional review; exact board-rule outcomes still take precedence. */
  quickReview?: boolean;
  consequence?: MoveConsequence;
  /** Board material uses 1/3/3/5/9 units, separately from normalized engine cp. */
  material?: { change: number; bestChange?: number; plies: number; settled: boolean };
  bestSan?: string;
  playedSan?: string;
  opening?: string;
  development?: { piece: 'knight' | 'bishop'; from: string; to: string };
  alternatives?: Array<{ uci: string; san: string; cp: number | null; mate: number | null }>;
  bestLine?: string[];
  playedLine?: string[];
};
export type PrincipalVariation = {
  move: string;
  /** Normalized UCI cp, or a numeric ordering value when mate is non-null. */
  score: number;
  /** Typed UCI mate distance from the ROOT mover's perspective; zero means mated. */
  mate: number | null;
  depth: number;
  line: string[];
  nodes?: number;
};
export type Analysis = {
  bestMove: string;
  score: number;
  mate: number | null;
  depth: number;
  variations: PrincipalVariation[];
  previousVariations?: PrincipalVariation[];
  targetDepth?: number;
  limited?: boolean;
  nodes?: number;
  /** Comparison reviewed because its provisional rank was close to a threshold. */
  boundaryReviewed?: boolean;
  /** Fast review cannot establish high search confidence from adjacent iterations alone. */
  quickReview?: boolean;
};

type Evaluation = { score: number; mate: number | null };
type Terminal = { checkmate: boolean; draw: boolean; reason?: string };
const INITIAL_FEN = new Chess().fen();
const NEGATIVE = new Set<MoveQuality>(['mistake', 'semi-blunder', 'blunder']);
const IMPACT_MULTIPLIER = 0.00368208;

function uci(move: Move): string {
  return move.from + move.to + (move.promotion || '');
}
function playUci(game: Chess, move: string): Move {
  if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(move)) throw new Error('Invalid chess move.');
  return game.move({ from: move.slice(0, 2), to: move.slice(2, 4), promotion: move[4] });
}
function positionKey(fen: string): string {
  return fen.split(' ').slice(0, 4).join(' ');
}
function asValue(value: { score: number; mate: number | null }): Evaluation {
  return {
    score: Number.isFinite(value.score) ? value.score : 0,
    mate: typeof value.mate === 'number' && Number.isFinite(value.mate) ? value.mate : null,
  };
}
function fromOpponent(value: Evaluation): Evaluation {
  // Negating mate 0 numerically would still look like a loss. A mated opponent
  // instead means the mover won; positive distance 1 represents that outcome here.
  return { score: -value.score, mate: value.mate === null ? null : value.mate === 0 ? 1 : -value.mate };
}

/**
 * Comparative human-game impact scale from Lichess's published WinPercent model.
 * https://lichess.org/page/accuracy
 * https://github.com/lichess-org/scalachess/blob/master/core/src/main/scala/eval.scala
 * This is not Stockfish's engine-self-play WDL and is not an individual prediction.
 * Cp is normalized engine evaluation, not a literal count of pawns/material.
 */
export function scoreWinningChance(score: number, mate: number | null): number {
  if (typeof mate === 'number' && Number.isFinite(mate)) return mate > 0 ? 100 : 0;
  const cp = Math.max(-1000, Math.min(1000, Number.isFinite(score) ? score : 0));
  return 100 / (1 + Math.exp(-IMPACT_MULTIPLIER * cp));
}
function chance(value: Evaluation): number {
  return scoreWinningChance(value.score, value.mate);
}
function cpDifference(best: Evaluation, played: Evaluation): number {
  // Mate distances are NOT centipawns. Their impact is handled by typed outcomes.
  if (best.mate !== null || played.mate !== null) return 0;
  return Math.max(0, Math.round(best.score - played.score));
}

/** Numeric UCI ordering only. Classifications always inspect the separate mate field. */
export function scoreFromUci(kind: 'cp' | 'mate', value: number): number {
  if (kind === 'cp') return value;
  if (value === 0) return -100_000;
  return Math.sign(value) * (100_000 - Math.min(Math.abs(value), 99) * 100);
}

/** Legacy helper; live ratings use the played PV from the same root comparison. */
export function centipawnLoss(before: Analysis, after: Analysis, playedMove: string): number {
  const best = before.variations.find((variation) => variation.move === before.bestMove) ?? before;
  const played = before.variations.find((variation) => variation.move === playedMove);
  return cpDifference(asValue(best), played ? asValue(played) : fromOpponent(asValue(after)));
}

function positionWithHistory(beforeFen: string, context?: RatingContext): {
  game: Chess; prior: Move[]; historyValid: boolean; originalStart: boolean;
} {
  const fallback = new Chess(beforeFen);
  if (context?.playedMoves === undefined) return { game: fallback, prior: [], historyValid: false, originalStart: false };
  try {
    const replay = new Chess(context.startFen ?? INITIAL_FEN);
    const originalStart = replay.fen() === INITIAL_FEN;
    const prior = context.playedMoves.map((move) => playUci(replay, move));
    // Include clocks, not only pieces: the fifty-move rule is part of the position.
    if (replay.fen() === fallback.fen()) return { game: replay, prior, historyValid: true, originalStart };
  } catch { /* Invalid history cannot justify either repetition or first development. */ }
  return { game: fallback, prior: [], historyValid: false, originalStart: false };
}
function firstDevelopment(move: Move, history: ReturnType<typeof positionWithHistory>): MoveRating['development'] | undefined {
  if (!history.historyValid || !history.originalStart || (move.piece !== 'n' && move.piece !== 'b')) return undefined;
  const rank = move.color === 'w' ? '1' : '8';
  const homes = move.piece === 'n' ? [`b${rank}`, `g${rank}`] : [`c${rank}`, `f${rank}`];
  if (!homes.includes(move.from) || move.to[1] === rank) return undefined;
  if (history.prior.some((prior) => prior.from === move.from || prior.to === move.from)) return undefined;
  return { piece: move.piece === 'n' ? 'knight' : 'bishop', from: move.from, to: move.to };
}
function terminal(game: Chess): Terminal {
  if (game.isCheckmate()) return { checkmate: true, draw: false };
  if (game.isStalemate()) return { checkmate: false, draw: true, reason: 'stalemate' };
  if (game.isThreefoldRepetition()) return { checkmate: false, draw: true, reason: 'threefold repetition' };
  if (game.isDrawByFiftyMoves()) return { checkmate: false, draw: true, reason: 'the fifty-move rule' };
  if (game.isInsufficientMaterial()) return { checkmate: false, draw: true, reason: 'insufficient material' };
  return { checkmate: false, draw: false };
}
function terminalValue(value: Evaluation, result: Terminal): Evaluation {
  if (result.checkmate) return { score: 0, mate: 1 };
  if (result.draw) return { score: 0, mate: null };
  return value;
}
function sanLine(beforeFen: string, line: readonly string[], stopAfterFirst = false): string[] {
  const game = new Chess(beforeFen);
  const result: string[] = [];
  for (const move of line.slice(0, stopAfterFirst ? 1 : 6)) {
    try {
      result.push(playUci(game, move).san);
      if (game.isGameOver()) break;
    } catch { break; }
  }
  return result;
}

type MaterialLine = { change: number; plies: number; settled: boolean; captures: number };
const PIECE_MATERIAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 } as const;
function materialBalance(game: Chess, color: 'w' | 'b'): number {
  return game.board().flat().reduce((balance, piece) => balance + (piece
    ? PIECE_MATERIAL[piece.type] * (piece.color === color ? 1 : -1) : 0), 0);
}

// Use the same evidence checker as the variants, with chess.js legal moves.
function standardTactics(game:Chess,move:Move,soundSacrifice:boolean){
 const color=game.turn();
 const cache=new Map<string,Chess>();
 const board=(fen:string)=>{let copy=cache.get(fen);if(!copy){copy=new Chess(fen);cache.set(fen,copy);}return copy;};
 const play=(fen:string,m:Move)=>{const copy=new Chess(fen);copy.move(m);return copy.fen();};
 const moves=(fen:string)=>board(fen).moves({verbose:true});
 const rules:TacticalRules<string,Move>={
  moves,captures:fen=>moves(fen).filter(m=>m.captured||m.promotion),
  play,balance:fen=>materialBalance(board(fen),color)*100,
  targets:(fen,square)=>{const copy=board(fen);return copy.board().flat().filter(p=>p&&p.color!==color&&copy.attackers(p.square,color).includes(square as import('chess.js').Square)).map(p=>({square:p!.square,value:PIECE_MATERIAL[p!.type]*100,king:p!.type==='k'}));},
  pieces:fen=>board(fen).board().flat().flatMap(p=>p?[{square:p.square,value:PIECE_MATERIAL[p.type]*100,king:p.type==='k',own:p.color===color,kind:p.type,x:p.square.charCodeAt(0)-97,y:Number(p.square[1])}]:[]),
  pawn:(_,m)=>m.piece==='p',
  opponentTurn:fen=>{if(board(fen).isCheck())return null;const fields=fen.split(' ');fields[1]=color==='w'?'b':'w';fields[3]='-';return fields.join(' ');},
  ownTurn:fen=>{if(board(fen).isCheck())return null;const fields=fen.split(' ');fields[1]=color;fields[3]='-';return fields.join(' ');},
  terminal:fen=>board(fen).isGameOver(),
  wins:fen=>board(fen).isCheckmate()&&board(fen).turn()!==color,
 };
 const fen=game.fen();
 if(soundSacrifice&&sacrificeOffer(fen,move,rules))return {kind:'sacrifice' as const,explanation:'A sound sacrifice! The move offers material, but the engine finds sufficient compensation or a forced win.'};
 return tacticalEvidence(fen,move,rules);
}

/**
 * Count actual pieces in a legal continuation, never infer material from cp.
 * A line ending mid-exchange, in check, illegally, or at our replay limit cannot
 * establish a settled loss. Loss evidence also needs two quiet plies after the
 * final capture, so the first half of a sacrifice is not called lost material.
 */
function materialLine(game: Chess, line: readonly string[], expectedMove: string): MaterialLine | undefined {
  if (line[0] !== expectedMove) return undefined;
  const mover = game.turn();
  const initial = materialBalance(game, mover);
  let plies = 0, captures = 0, quietTail = 0;
  let last: Move | undefined;
  let valid = true, ended = false;
  try {
    for (const move of line.slice(0, 24)) {
      try { last = playUci(game, move); } catch { valid = false; break; }
      plies++;
      if (last.captured) captures++;
      quietTail = last.captured || last.promotion ? 0 : quietTail + 1;
      if (game.isGameOver()) { ended = true; break; }
    }
    const change = materialBalance(game, mover) - initial;
    const replies = ended ? [] : game.moves({ verbose: true });
    const unfinishedRecapture = !!last?.captured && replies.some((reply) => reply.captured && reply.to === last?.to);
    const immediateRecovery = game.turn() === mover && replies.some((reply) => reply.captured || reply.promotion);
    const complete = valid && (ended || plies === line.length);
    const settled = complete && (ended || (plies >= 2 && !game.isCheck() && !unfinishedRecapture
      && (change >= 0 || (quietTail >= 2 && !immediateRecovery))));
    return { change, plies, settled, captures };
  } finally {
    for (let count = 0; count < plies; count++) game.undo();
  }
}

// An avoidable clear piece drop must not disappear merely because both
// positions are already winning/losing and their win-probability delta is small.
function immediatePieceDrop(game:Chess,move:Move,best:Move|undefined):{loss:number;reply:string}|null{
 if(!best||uci(move)===uci(best)||move.piece==='p'||move.piece==='k')return null;
 const color=game.turn(),initial=materialBalance(game,color);
 const inspect=(candidate:Move,onlyMovedPiece:boolean)=>{
  let worst=0,reply='';
  game.move(candidate);
  try{
   for(const capture of game.moves({verbose:true})){
    if(!capture.captured||onlyMovedPiece&&capture.to!==candidate.to)continue;
    game.move(capture);
    try{
     let recovered=materialBalance(game,color);
     // Consider every legal immediate recovery, not just a recapture.
     for(const response of game.moves({verbose:true}).filter(m=>m.captured||m.promotion||m.san.endsWith('#'))){
      game.move(response);try{if(game.isCheckmate())recovered=Infinity;else recovered=Math.max(recovered,materialBalance(game,color));}finally{game.undo();}
     }
     if(initial-recovered>worst){worst=initial-recovered;reply=capture.san;}
    }finally{game.undo();}
   }
  }finally{game.undo();}
  return {worst,reply};
 };
 const actual=inspect(move,true);if(actual.worst<3)return null;
 const alternative=inspect(best,false);
 return actual.worst-alternative.worst>=3?{loss:actual.worst,reply:actual.reply}:null;
}
function consequenceFor(best: Evaluation, played: Evaluation, actual: MaterialLine | undefined, alternative: MaterialLine | undefined): MoveConsequence {
  if (played.mate !== null && played.mate <= 0 && (best.mate === null || best.mate > 0)) return 'allows-mate';
  if (best.mate !== null && best.mate > 0 && !(played.mate !== null && played.mate > 0)) return 'missed-forced-win';
  // Compare with the alternative as well: an unavoidable material loss should
  // not be attributed to this move merely because it appears in both lines.
  if (actual?.settled && alternative?.settled && actual.change <= -1 && alternative.change - actual.change >= 1) return 'material-loss';
  if (best.mate === null && played.mate === null) {
    if (best.score >= 500 && played.score <= 100) return 'lost-decisive-win';
    // This is a severe positional assessment, not a claim of a proven mate.
    if (played.score <= -200) return 'losing-position';
    if (best.score >= 100 && Math.abs(played.score) <= 75) return 'equalized';
    if (played.score >= 100 && best.score > played.score) return 'reduced-advantage';
  }
  return 'uncertain';
}
const SEVERE_CONSEQUENCES = new Set<MoveConsequence>(['allows-mate', 'missed-forced-win', 'lost-decisive-win', 'losing-position', 'material-loss']);

function confidenceFor(
  analysis: Analysis, bestMove: string, playedMove: string, best: Evaluation, played: Evaluation,
  legal: Set<string>, currentLoss: number, exactOutcomes: Map<string, Evaluation>,
): { level: RatingConfidence; previousLoss?: number; previous: PrincipalVariation[]; stableBest: boolean; uncertainty: number; depth: number } {
  const current = analysis.variations.filter((variation) => legal.has(variation.move));
  const playedPv = current.find((variation) => variation.move === playedMove);
  const bestPv = current.find((variation) => variation.move === bestMove);
  const depth = Math.max(0, Math.min(analysis.depth, playedPv?.depth ?? analysis.depth, bestPv?.depth ?? analysis.depth));
  const coherent = !!playedPv && !!bestPv && current.length >= Math.min(2, legal.size)
    && current.every((variation) => variation.depth === depth);
  const previous = (analysis.previousVariations ?? []).filter((variation) => legal.has(variation.move));
  const priorPlayed = previous.find((variation) => variation.move === playedMove);
  const priorBest = previous[0];
  const comparable = !!priorPlayed && !!priorBest
    && previous.every((variation) => variation.depth === priorBest.depth)
    && priorBest.depth < depth;
  const priorBestValue = priorBest ? exactOutcomes.get(priorBest.move) ?? asValue(priorBest) : best;
  const priorPlayedValue = priorPlayed ? exactOutcomes.get(priorPlayed.move) ?? asValue(priorPlayed) : played;
  const previousLoss = comparable ? Math.max(0, chance(priorBestValue) - chance(priorPlayedValue)) : undefined;
  const spread = previousLoss === undefined ? 100 : Math.abs(currentLoss - previousLoss);
  const drift = comparable ? Math.max(Math.abs(chance(best) - chance(priorBestValue)), Math.abs(chance(played) - chance(priorPlayedValue))) : 100;
  let level: RatingConfidence = 'low';
  if (coherent && depth >= 12 && comparable && spread <= 3 && drift <= 8) level = 'medium';
  if (coherent && depth >= 16 && comparable && spread <= 1 && drift <= 3 && !analysis.limited) level = 'high';
  // Adjacent iterations do not establish deep certainty in a quick review or
  // erase the uncertainty that prompted a boundary review. Board rules override.
  if ((analysis.boundaryReviewed || analysis.quickReview) && level === 'high') level = 'medium';
  const uncertainty = level === 'high' ? Math.max(0.5, spread / 2)
    : level === 'medium' ? Math.max(1.5, spread / 2)
      : Math.max(3, Math.min(8, previousLoss === undefined ? 5 : spread));
  return {
    level, previousLoss, previous,
    stableBest: coherent && level !== 'low' && priorBest?.depth >= 10 && bestMove === playedMove && priorBest?.move === playedMove,
    uncertainty, depth,
  };
}

function isRoutine(move: Move, legalCount: number, prior: readonly Move[]): boolean {
  if (legalCount === 1) return true;
  const last = prior[prior.length - 1];
  const recapture = !!move.captured && !!last?.captured && last.to === move.to;
  return recapture || move.flags.includes('k') || move.flags.includes('q');
}

/**
 * Nine primary badges plus independent quality/context metadata.
 * Negative impact thresholds are Lichess's .1/.2/.3 winning-chance delta on [-1,1],
 * i.e. 5/10/15 percentage points on [0,100], mapped to this user's three bad labels.
 * https://github.com/lichess-org/lila/blob/master/modules/tree/src/main/Advice.scala
 * An uncertainty deadband prevents marginal or changing scores becoming firm bad labels.
 * Red additionally needs a serious consequence. Merely giving back an advantage
 * in a materially balanced position is capped at this user's Semi-blunder label.
 */
export function classifyMove(beforeFen: string, playedMove: string, before: Analysis, after: Analysis, context?: RatingContext): MoveRating {
  const history = positionWithHistory(beforeFen, context);
  const game = history.game;
  const fen = game.fen();
  const legalMoves = game.moves({ verbose: true });
  const legal = new Set(legalMoves.map(uci));
  const onlyCheckEscape = game.isCheck() && legalMoves.length === 1;
  const playedMoveObject = playUci(game, playedMove); // Validates caller's actual move.
  const playedTerminal = terminal(game);
  game.undo();

  const validVariations = before.variations.filter((variation) => legal.has(variation.move));
  let bestMove = legal.has(before.bestMove) ? before.bestMove : validVariations[0]?.move ?? playedMove;
  let bestPv = validVariations.find((variation) => variation.move === bestMove);
  let best = asValue(bestPv ?? before);
  const immediateMate = legalMoves.find((move) => move.san.endsWith('#'));
  // Actual chess rules trump an engine snapshot, including alternative mate-in-one moves.
  if (immediateMate && !legalMoves.find((move) => uci(move) === bestMove)?.san.endsWith('#')) {
    bestMove = uci(immediateMate);
    bestPv = validVariations.find((variation) => variation.move === bestMove);
    best = { score: 0, mate: 1 };
  }
  const playedPv = validVariations.find((variation) => variation.move === playedMove);
  let played = playedPv ? asValue(playedPv) : fromOpponent(asValue(after));
  playUci(game, bestMove);
  const bestTerminal = terminal(game);
  game.undo();
  best = terminalValue(best, bestTerminal);
  played = terminalValue(played, playedTerminal);
  const exactOutcomes = new Map<string, Evaluation>();
  for (const candidate of new Set([bestMove, playedMove, ...validVariations.map((variation) => variation.move), ...(before.previousVariations ?? []).map((variation) => variation.move)])) {
    if (!legal.has(candidate)) continue;
    playUci(game, candidate);
    const result = terminal(game);
    game.undo();
    if (result.draw || result.checkmate) exactOutcomes.set(candidate, terminalValue({ score: 0, mate: null }, result));
  }

  let outcomeLoss = Math.max(0, chance(best) - chance(played));
  const assessment = confidenceFor(before, bestMove, playedMove, best, played, legal, outcomeLoss, exactOutcomes);
  let confidence = assessment.level;
  const knownWinningDraw = playedTerminal.draw && best.mate !== null && best.mate > 0;
  if (knownWinningDraw) confidence = 'high';
  // Requiring the smaller of two adjacent estimates prevents one unstable spike
  // crossing a bad-move boundary. Deep review can confirm a newly discovered tactic.
  let decisionImpact = knownWinningDraw ? outcomeLoss
    : Math.max(0, Math.min(outcomeLoss, assessment.previousLoss ?? outcomeLoss) - assessment.uncertainty);
  const bothWinningMates = best.mate !== null && best.mate > 0 && played.mate !== null && played.mate > 0;
  const bothLosingMates = best.mate !== null && best.mate <= 0 && played.mate !== null && played.mate <= 0;
  const loss = cpDifference(best, played);
  const sanFor = (move: string) => legalMoves.find((legalMove) => uci(legalMove) === move)?.san ?? move;
  let bestSan = sanFor(bestMove);
  const playedSan = playedMoveObject.san;
  const playedRootLine = playedPv?.line?.[0] === playedMove ? playedPv.line
    : [playedMove, ...(after.variations[0]?.line ?? [])];
  const playedSanLine = sanLine(fen, playedRootLine, playedTerminal.draw || playedTerminal.checkmate);
  const reply = playedSanLine[1];
  const moverName = playedMoveObject.color === 'w' ? 'White' : 'Black';
  const opponentName = playedMoveObject.color === 'w' ? 'Black' : 'White';
  const bestRootLine = bestPv?.line?.[0] === bestMove ? bestPv.line : [bestMove];
  const inspectMaterial = decisionImpact >= 5 && !onlyCheckEscape && !playedTerminal.draw && !playedTerminal.checkmate;
  const playedMaterial = inspectMaterial ? materialLine(game, playedRootLine, playedMove) : undefined;
  const bestMaterial = inspectMaterial ? materialLine(game, bestRootLine, bestMove) : undefined;
  let consequence: MoveConsequence | undefined;
  if (decisionImpact >= 5 && !onlyCheckEscape && !playedTerminal.checkmate) consequence = consequenceFor(best, played, playedMaterial, bestMaterial);
  const bookName = OPENING_BOOK[`${positionKey(fen)}|${playedMove}`];
  const opening = bookName === 'Zukertort Opening' ? 'Réti / Zukertort Opening' : bookName;
  const development = firstDevelopment(playedMoveObject, history);
  const directDrop=!onlyCheckEscape&&!playedTerminal.checkmate&&!playedTerminal.draw&&played.mate===null&&best.mate===null&&loss>=250?immediatePieceDrop(game,playedMoveObject,legalMoves.find(m=>uci(m)===bestMove)):null;
  const confirmedLoss=!!directDrop||consequence==='allows-mate'||consequence==='material-loss'||
    (confidence==='high'&&played.mate===null&&played.score<=-200&&decisionImpact>=15);
  const tactic=legalMoves.length>1&&!onlyCheckEscape&&!playedTerminal.checkmate&&!playedTerminal.draw&&!confirmedLoss
    &&(played.mate===null||played.mate>0)?standardTactics(game,playedMoveObject,played.mate!==null&&played.mate>0||played.mate===null&&played.score>=120&&loss<=65&&confidence!=='low'):null;
  let quality: MoveQuality;
  let category: RatingCategory;
  let explanation: string;

  if (onlyCheckEscape) {
    quality = 'neutral'; category = 'forced'; confidence = 'high'; outcomeLoss = 0; decisionImpact = 0;
    bestMove = playedMove; bestSan = playedSan;
    explanation = `The king was in check, and ${playedSan} was the only legal move available to any piece. There was no alternative to judge it against.`;
  } else if (playedTerminal.checkmate) {
    quality = 'brilliant'; category = 'brilliant'; confidence = 'high'; outcomeLoss = 0; decisionImpact = 0;
    bestMove = playedMove; bestSan = playedSan;
    explanation = `${playedSan} is checkmate. This is an immediate winning move, confirmed by the board position.`;
  } else {
    if(directDrop){quality='blunder';consequence='material-loss';}
    else if (decisionImpact >= 15) quality = consequence && SEVERE_CONSEQUENCES.has(consequence) ? 'blunder' : 'semi-blunder';
    else if (decisionImpact >= 10) quality = 'semi-blunder';
    else if (decisionImpact >= 5) quality = 'mistake';
    else if (legalMoves.length === 1) quality = 'neutral';
    else if (assessment.stableBest && outcomeLoss <= 0.5) quality = 'brilliant';
    else if (bothLosingMates) quality = 'neutral';
    else if (isRoutine(playedMoveObject, legalMoves.length, history.prior) && outcomeLoss < 3) quality = 'neutral';
    else if (bothWinningMates || outcomeLoss <= 2 || (best.mate === null && played.mate === null && loss <= 30)
      || (best.mate !== null && best.mate > 0 && chance(played) >= 95)) quality = 'good';
    else quality = 'neutral';

    // A verified tactical benefit is evidence independent of an unstable
    // evaluation delta. Never override an actual loss or a proven mate.
    if(tactic&&!(best.mate!==null&&best.mate>0&&played.mate===null)){
      if(quality!=='brilliant')quality='good';
      explanation=tactic.explanation+(quality==='brilliant'?(before.quickReview?' This is also the best move found so far.':' This is also the best move found in the deeper search.'):'');
      consequence=undefined;
    }
    else if(directDrop){explanation=playedSan+' gives up material: '+directDrop.reply+' causes an avoidable loss of about '+directDrop.loss+' pawn units, while '+bestSan+' avoids it.';}
    else if (playedTerminal.draw) {
      explanation = NEGATIVE.has(quality)
        ? `${playedSan} ends the game by ${playedTerminal.reason}, giving up ${best.mate !== null && best.mate > 0 ? 'a forced win' : 'a substantial advantage'}. ${bestSan} preserves the stronger continuation.`
        : `${playedSan} ends the game by ${playedTerminal.reason}. The actual draw result is included in this assessment.`;
    } else if (bothLosingMates) {
      explanation = quality === 'brilliant'
        ? `${playedSan} is the best defense found. Mate is still unavoidable, but this move resists best.`
        : 'Mate was already unavoidable in the compared lines. This move does not cause a new loss.';
    } else if (bothWinningMates && quality !== 'brilliant') {
      explanation = `${playedSan} keeps a forced mate. ${bestSan}${played.mate! > best.mate! ? ' finishes sooner' : ' is another winning continuation'}.`;
    } else if (quality === 'brilliant') {
      explanation = before.quickReview
        ? `${playedSan} is the best move found so far.`
        : `${playedSan} is the best move found. It stays best with a deeper search.`;
    } else if (NEGATIVE.has(quality)) {
      const description = quality === 'blunder' ? 'much weaker' : quality === 'semi-blunder' ? 'weaker' : 'less precise';
      explanation = `${playedSan} is ${description} than ${bestSan}.${reply ? ` A strong reply is ${reply}.` : ''}`;
      if (played.mate !== null && played.mate <= 0 && (best.mate === null || best.mate > 0)) {
        explanation = `${playedSan} allows a forced mate${reply ? ` beginning with ${reply}` : ''}. ${bestSan} resists better.`;
      } else if (best.mate !== null && best.mate > 0 && played.mate === null) {
        explanation = `${playedSan} misses the forced mate after ${bestSan}${chance(played) >= 85 ? ', but keeps a winning position' : ''}.`;
      } else if (consequence === 'material-loss') {
        explanation = `${playedSan} gives up material in the checked line. ${bestSan} ${bestMaterial && bestMaterial.change >= 0 ? 'avoids that loss' : 'keeps more material'}.${reply ? ` A strong reply is ${reply}.` : ''}`;
      } else if (consequence === 'equalized') {
        explanation = `${playedSan} lets ${opponentName} reach a roughly level position. ${bestSan} keeps ${moverName}'s advantage.`;
        if (playedMaterial?.settled && playedMaterial.change === 0 && playedMaterial.captures > 0) explanation += ' The analyzed exchange is even.';
        else if (!playedMaterial?.settled) explanation += ' The current line does not confirm a material loss.';
      } else if (consequence === 'lost-decisive-win') {
        explanation = `${playedSan} gives up a large winning advantage. ${bestSan} keeps the much stronger position.`;
      } else if (consequence === 'losing-position') {
        explanation = `${playedSan} leaves ${moverName} at a serious disadvantage. ${bestSan} gives better chances.${reply ? ` A strong reply is ${reply}.` : ''}`;
      } else if (played.mate === null && played.score >= 100) {
        explanation += ` ${moverName} still has an advantage; ${bestSan} offers more.`;
      } else if (decisionImpact >= 15 && !playedMaterial?.settled) {
        explanation += ' The current line does not confirm a material loss.';
      }
    } else if (quality === 'good') {
      explanation = playedMove === bestMove
        ? `${playedSan} is currently the best move found. It is not marked Brilliant until the comparison is stable enough.`
        : `${playedSan} is close to the best move, ${bestSan}, and keeps a similar outlook.`;
    } else {
      explanation = isRoutine(playedMoveObject, legalMoves.length, history.prior)
        ? `${playedSan} is a straightforward reply that keeps a similar outlook.`
        : `${playedSan} is playable. ${bestSan} is a little more precise.`;
    }

    category = quality;
    const showContext = !NEGATIVE.has(quality) && !playedTerminal.draw && (confidence !== 'low' || outcomeLoss < 3);
    if (showContext && opening && (!tactic||tactic.kind==='defense'||tactic.kind==='tempo')) {
      category = 'well-known';
      explanation = `${playedSan} is a named book move in ${opening}. ${explanation}`;
    } else if (showContext && development && (!tactic||tactic.kind==='defense'||tactic.kind==='tempo')) {
      category = 'developing';
      explanation = `The ${development.piece} develops from ${development.from} to ${development.to} for the first time. ${explanation}`;
    }
    if (before.quickReview && !knownWinningDraw) explanation += ' Provisional quick review. A deeper review may change this rank.';
    else if (confidence === 'low') explanation += ' Provisional: use a deeper review to check this rank.';
  }

  const alternatives = validVariations.filter((variation) => variation.move !== playedMove).slice(0, 3).map((variation) => {
    const value = exactOutcomes.get(variation.move) ?? asValue(variation);
    return { uci: variation.move, san: sanFor(variation.move), cp: value.mate === null ? value.score : null, mate: value.mate };
  });
  return {
    category, quality, version: RATING_VERSION,
    loss: onlyCheckEscape || playedTerminal.checkmate ? 0 : loss,
    bestMove, explanation, confidence, depth: assessment.depth,
    outcomeLoss: Math.round(outcomeLoss * 100) / 100,
    decisionImpact, boundaryReviewed: !!before.boundaryReviewed, quickReview: !!before.quickReview,
    consequence,
    material: playedMaterial ? { change: playedMaterial.change, bestChange: bestMaterial?.settled ? bestMaterial.change : undefined, plies: playedMaterial.plies, settled: playedMaterial.settled } : undefined,
    bestSan, playedSan, opening, development, alternatives,
    bestLine: sanLine(fen, bestMove === playedMove && playedTerminal.checkmate ? [playedMove] : bestRootLine, bestTerminal.draw || bestTerminal.checkmate),
    playedLine: playedSanLine,
  };
}
