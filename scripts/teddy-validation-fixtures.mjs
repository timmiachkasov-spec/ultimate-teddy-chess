import { Chess } from 'chess.js';

export const uci = move => move.from + move.to + (move.promotion || '');
export function positionFromSan(moves, startFen) {
  const game = new Chess(startFen);
  const playedMoves = moves.map(move => uci(game.move(move)));
  return { fen: game.fen(), context: { playedMoves, ...(startFen ? { startFen } : {}) } };
}
export function positionFromUci(moves, startFen) {
  const game = new Chess(startFen);
  for (const move of moves) game.move({ from: move.slice(0, 2), to: move.slice(2, 4), promotion: move[4] });
  return { fen: game.fen(), context: { playedMoves: [...moves], ...(startFen ? { startFen } : {}) } };
}

/** Rank reflection + color swap, including turn, castling rights and en passant. */
export function mirrorFen(fen) {
  const [board, turn, rights, ep, halfmove, fullmove] = fen.split(' ');
  const swap = ch => /[a-z]/.test(ch) ? ch.toUpperCase() : /[A-Z]/.test(ch) ? ch.toLowerCase() : ch;
  const mirroredRights = [...rights].map(swap).join('');
  return [board.split('/').reverse().map(rank => [...rank].map(swap).join('')).join('/'), turn === 'w' ? 'b' : 'w',
    rights === '-' ? '-' : [...'KQkq'].filter(ch => mirroredRights.includes(ch)).join(''),
    ep === '-' ? '-' : ep[0] + (9 - Number(ep[1])), halfmove, fullmove].join(' ');
}
export function mirrorMove(move) { return move[0] + (9 - Number(move[1])) + move[2] + (9 - Number(move[3])) + (move[4] || ''); }
export function mirrorFixture(fixture) {
  let position = { fen: mirrorFen(fixture.fen) };
  if (fixture.context?.playedMoves) {
    position = positionFromUci(fixture.context.playedMoves.map(mirrorMove), mirrorFen(fixture.context.startFen || new Chess().fen()));
  }
  return { ...fixture, ...position, id: fixture.id + '-black-mirror', move: fixture.move ? mirrorMove(fixture.move) : undefined };
}

// Hard assertions are based on legal move counts or immediate board outcomes,
// not on whatever move the app itself happened to call best.
const hardBase = [
  { id: 'mate-delivered', theme: 'winning ending', fen: '7k/8/5KQ1/8/8/8/8/8 w - - 0 1', move: 'g6g7', expected: 'brilliant', after: 'mate' },
  { id: 'mate-missed-still-winning', theme: 'same winning outcome', fen: '7k/8/5KQ1/8/8/8/8/8 w - - 0 1', move: 'g6h6', forbidden: ['blunder', 'semi-blunder'], after: 'nonterminal' },
  { id: 'win-thrown-by-stalemate', theme: 'outcome loss', fen: '7k/8/5KQ1/8/8/8/8/8 w - - 0 1', move: 'g6f7', expected: 'blunder', after: 'stalemate' },
  { id: 'rook-underpromotion', theme: 'underpromotion', fen: '8/k1P5/2K5/8/8/8/8/8 w - - 0 1', move: 'c7c8r', forbidden: ['blunder', 'semi-blunder'], after: 'nonterminal' },
  { id: 'queen-promotion-stalemates', theme: 'underpromotion', fen: '8/k1P5/2K5/8/8/8/8/8 w - - 0 1', move: 'c7c8q', expected: 'blunder', after: 'stalemate' },
  { id: 'sole-escape-in-check', theme: 'forced move', fen: '7r/8/8/8/8/6k1/8/7K w - - 0 1', move: 'h1g1', expected: 'forced', legal: 1, check: true },
  { id: 'two-escapes-are-not-forced', theme: 'choice while losing', fen: '7r/8/8/8/6k1/8/8/7K w - - 0 1', move: 'h1g1', forbidden: ['forced'], legal: 2, check: true },
  { id: 'sole-move-without-check', theme: 'forced-label negative', fen: '8/8/8/8/4q3/2k5/8/K7 w - - 0 1', move: 'a1a2', forbidden: ['forced'], legal: 1, check: false },
  { id: 'all-choices-already-lost', theme: 'same losing outcome', fen: '8/8/8/4q3/2k5/8/8/K7 w - - 0 1', move: 'a1b1', forbidden: ['blunder', 'semi-blunder', 'mistake', 'forced'], legal: 2, check: true },
  { id: 'mate-before-fifty-move-draw', theme: 'draw boundary', fen: '7k/8/5KQ1/8/8/8/8/8 w - - 99 50', move: 'g6g7', expected: 'brilliant', after: 'mate' },
  { id: 'fifty-move-win-to-draw', theme: 'draw boundary', fen: '7k/8/5KQ1/8/8/8/8/8 w - - 99 50', move: 'g6h6', expected: 'blunder', after: 'draw' },
  { id: 'allowing-mate-in-one', theme: 'king safety', ...positionFromSan(['f3', 'e5']), move: 'g2g4', expected: 'blunder' },
  { id: 'development-does-not-excuse-mate', theme: 'development false positive', ...positionFromSan(['e4', 'e5', 'Bc4', 'Nc6', 'Qh5']), move: 'g8f6', expected: 'blunder' },
  { id: 'opera-queen-sacrifice', theme: 'forcing sacrifice', ...positionFromSan(['e4','e5','Nf3','d6','d4','Bg4','dxe5','Bxf3','Qxf3','dxe5','Bc4','Nf6','Qb3','Qe7','Nc3','c6','Bg5','b5','Nxb5','cxb5','Bxb5+','Nbd7','O-O-O','Rd8','Rxd7','Rxd7','Rd1','Qe6','Bxd7+','Nxd7']), move: 'b3b8', forbidden: ['blunder','semi-blunder','mistake'] },
];
export const hardRatingFixtures = hardBase.flatMap(fixture => [fixture, mirrorFixture(fixture)]);

export const repetitionWinToDraw = {
  id: 'repetition-throws-away-win',
  ...positionFromUci(['h8g8','c3b3','g8h8','b3c3','h8g8','c3b3','g8h8'], '7k/8/8/8/8/2Q5/8/K7 b - - 0 1'),
  move: 'b3c3', expected: 'blunder',
};
export const alreadyRepeated = positionFromUci(['g1f3','g8f6','f3g1','f6g8','g1f3','g8f6','f3g1','f6g8']);

// Exact user screenshot: c3 supports d4 but was overconfidently placed just
// above the orange rank boundary. Both legal move orders and both colors must
// use the same general review policy, with no position-specific exemption.
const c3BoundaryBase = [
  { id: 'screenshot-c3-e4-first', ...positionFromUci(['e2e4','b8c6','d2d4','g7g5']), move: 'c2c3' },
  { id: 'screenshot-c3-d4-first', ...positionFromUci(['d2d4','b8c6','e2e4','g7g5']), move: 'c2c3' },
];
export const c3BoundaryFixtures = c3BoundaryBase.flatMap(fixture => [fixture, mirrorFixture(fixture)]);
export const e5Screenshot = {
  id: 'screenshot-e5', ...positionFromUci(['e2e4','b8a6','d2d4','g8h6','b1c3','d7d6']), move: 'e4e5',
  afterFen: 'r1bqkb1r/ppp1pppp/n2p3n/4P3/3P4/2N5/PPP2PPP/R1BQKBNR b KQkq - 0 4',
};
export const hangingQueen = {
  id: 'queen-hang', ...positionFromSan(['e4','e5','Qh5','Nc6']), move: 'h5e5', reply: 'c6e5',
};

const italian = ['e4','e5','Nf3','Nc6','Bc4','Bc5','c3','Nf6','d3','d6','O-O','O-O','Re1','a6','Bb3','Ba7'];
const qgd = ['d4','d5','c4','e6','Nc3','Nf6','Bg5','Be7','e3','O-O','Nf3','h6','Bh4','b6'];
const tarrasch = ['d4','d5','c4','e6','Nc3','c5','cxd5','exd5','Nf3','Nc6','g3','Nf6','Bg2','Be7','O-O','O-O'];
const sicilian = ['e4','c5','Nf3','d6','d4','cxd4','Nxd4','Nf6','Nc3','a6','Be3','e5','Nb3','Be6'];

// Fixed in advance: tactical, strategic and endgame choices for BOTH colors.
// These are a diagnostic sample, not a standardized human Elo test.
const sampleBase = [
  { id: 'quiet-italian', theme: 'quiet maneuvering', ...positionFromSan(italian) },
  { id: 'quiet-queens-gambit', theme: 'quiet development', ...positionFromSan(qgd) },
  { id: 'isolated-pawn-tarrasch', theme: 'central structure', ...positionFromSan(tarrasch) },
  { id: 'sicilian-piece-play', theme: 'imbalanced middlegame', ...positionFromSan(sicilian) },
  { id: 'promotion-choice', theme: 'endgame technique', fen: '8/k1P5/2K5/8/8/8/8/8 w - - 0 1' },
  { id: 'sacrifice-choice', theme: 'forcing combination', ...positionFromSan(['e4','e5','Nf3','d6','d4','Bg4','dxe5','Bxf3','Qxf3','dxe5','Bc4','Nf6','Qb3','Qe7','Nc3','c6','Bg5','b5','Nxb5','cxb5','Bxb5+','Nbd7','O-O-O','Rd8','Rxd7','Rxd7','Rd1','Qe6','Bxd7+','Nxd7']) },
];
export const strengthPositions = sampleBase.flatMap(fixture => [fixture, mirrorFixture(fixture)]);

export const pairedOpenings = [
  { id: 'italian', san: ['e4','e5','Nf3','Nc6','Bc4','Bc5'] },
  { id: 'queens-gambit', san: ['d4','d5','c4','e6','Nc3','Nf6'] },
];
