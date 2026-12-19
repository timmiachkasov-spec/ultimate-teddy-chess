// Pure v6 regression tests. Real-WASM outcome/search tests live in verify-chess-engine.mjs.
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { RATING_VERSION, classifyMove, scoreWinningChance, centipawnLoss } from '../lib/chess-rating.ts';

let groups = 0;
const bad = new Set(['mistake', 'semi-blunder', 'blunder']);
const uci = move => move.from + move.to + (move.promotion || '');
const play = (game, move) => game.move({ from: move.slice(0, 2), to: move.slice(2, 4), promotion: move[4] });
const replay = (moves, startFen) => {
  const game = startFen ? new Chess(startFen) : new Chess();
  moves.forEach(move => play(game, move));
  return game;
};
const pv = (move, score = 0, mate = null, line = [move], depth = 20) => ({ move, score, mate, line, depth });
const lineFromSan = (fen, moves) => {
  const game = new Chess(fen);
  return moves.map(move => uci(game.move(move)));
};
function rate(fen, move, rows, { context, previous, depth = 20, limited = false, ...rest } = {}) {
  const lines = rows.map(row => ({ ...row, depth }));
  const analysis = {
    bestMove: lines[0].move, score: lines[0].score, mate: lines[0].mate, depth,
    variations: lines, previousVariations: previous ?? lines.map(row => ({ ...row, depth: depth - 1 })),
    targetDepth: 20, limited, ...rest,
  };
  const opponent = { bestMove: '', score: 0, mate: null, depth, variations: [] };
  const result = classifyMove(fen, move, analysis, opponent, context);
  assert.equal(result.version, RATING_VERSION);
  assert(Number.isFinite(result.outcomeLoss) && result.outcomeLoss >= 0 && result.outcomeLoss <= 100);
  assert(Number.isFinite(result.decisionImpact) && result.decisionImpact >= 0 && result.decisionImpact <= 100);
  assert.equal(result.boundaryReviewed, !!rest.boundaryReviewed);
  assert.equal(result.quickReview, !!rest.quickReview);
  assert(['high', 'medium', 'low'].includes(result.confidence));
  return result;
}
function equal(game, move, context) {
  const other = game.moves({ verbose: true }).map(uci).find(candidate => candidate !== move);
  return rate(game.fen(), move, [pv(move, 30), ...(other ? [pv(other, 28)] : [])], { context });
}
function check(label, run) {
  run(); groups++; console.log(`PASS ${label}`);
}
function mirror(fen) {
  const [board, turn, castles, ep, half, full] = fen.split(' ');
  const swap = char => char === char.toUpperCase() ? char.toLowerCase() : char.toUpperCase();
  const flipped = board.split('/').reverse().join('/').replace(/[a-z]/gi, swap);
  const rights = castles === '-' ? '-' : 'KQkq'.split('').filter(char => castles.includes(swap(char))).join('');
  return `${flipped} ${turn === 'w' ? 'b' : 'w'} ${rights} ${ep === '-' ? '-' : ep[0] + (9 - Number(ep[1]))} ${half} ${full}`;
}
const flipMove = move => move[0] + (9 - Number(move[1])) + move[2] + (9 - Number(move[3])) + (move[4] || '');

check('published comparative curve, typed mate signs and finite legacy loss', () => {
  assert.equal(RATING_VERSION, 7);
  assert.equal(scoreWinningChance(0, null), 50);
  assert(Math.abs(scoreWinningChance(100, null) + scoreWinningChance(-100, null) - 100) < 1e-10);
  assert(scoreWinningChance(99999, null) < 100); // A large cp is not a mate.
  assert.equal(scoreWinningChance(-99999, 2), 100); // Typed mate overrides numeric order value.
  assert.equal(scoreWinningChance(99999, -2), 0);
  assert.equal(scoreWinningChance(99999, 0), 0);
  const a = { bestMove: 'a1a2', score: 123, mate: 3, depth: 20, variations: [pv('a1a2', 123, 3), pv('a1b1', -456, 8)] };
  assert.equal(centipawnLoss(a, { ...a, score: 9999, mate: null, variations: [] }, 'a1b1'), 0);
});

const quiet = replay(['e2e4','e7e5','g1f3','b8c6','f1c4','f8c5','c2c3','g8f6','d2d3','d7d6','e1g1','e8g8','f1e1','a7a6','c4b3','c5a7']);
check('quiet stable best is Brilliant even with a four-cp gap; near tie is Good', () => {
  const best = rate(quiet.fen(), 'b1d2', [pv('b1d2', 33), pv('h2h3', 29)]);
  const near = rate(quiet.fen(), 'h2h3', [pv('b1d2', 33), pv('h2h3', 29)]);
  assert.equal(best.quality, 'brilliant'); assert.equal(near.quality, 'good');
  assert.equal(best.confidence, 'high'); assert.equal(best.bestSan, 'Nbd2');
});

check('same cp drop has different significance in equal and decided positions', () => {
  const critical = rate(quiet.fen(), 'h2h3', [pv('b1d2', 100), pv('h2h3', -100)]);
  const winning = rate(quiet.fen(), 'h2h3', [pv('b1d2', 1000), pv('h2h3', 600)]);
  const losing = rate(quiet.fen(), 'h2h3', [pv('b1d2', -600), pv('h2h3', -1000)]);
  // A large impact alone is no longer evidence of a concrete material blunder.
  assert.equal(critical.quality, 'semi-blunder');
  assert.notEqual(winning.quality, 'blunder'); assert.notEqual(losing.quality, 'blunder');
  assert(critical.outcomeLoss > winning.outcomeLoss);
  assert(!/\bpawns?\b/i.test(winning.explanation));
});

check('borderline and unstable changes get a deadband and honest confidence', () => {
  const borderline = rate(quiet.fen(), 'h2h3', [pv('b1d2', 0), pv('h2h3', -58)], { previous: [pv('b1d2', 0, null, ['b1d2'], 19), pv('h2h3', -50, null, ['h2h3'], 19)] });
  assert(!bad.has(borderline.quality));
  const spike = rate(quiet.fen(), 'h2h3', [pv('b1d2', 0), pv('h2h3', -400)], { previous: [pv('b1d2', 0, null, ['b1d2'], 19), pv('h2h3', 0, null, ['h2h3'], 19)] });
  assert.equal(spike.confidence, 'low'); assert(!bad.has(spike.quality)); assert.match(spike.explanation, /Provisional/);
  const shallow = rate(quiet.fen(), 'b1d2', [pv('b1d2', 33), pv('h2h3', 29)], { depth: 7 });
  assert.notEqual(shallow.quality, 'brilliant'); assert.equal(shallow.confidence, 'low');
});

check('boundary review caps confidence and widens the margin at all three rank thresholds', () => {
  for (const [cp, playedCp, originalQuality, reviewedQuality] of [
    [65, 0, 'mistake', 'neutral'], [124, 0, 'semi-blunder', 'mistake'], [-35, -220, 'blunder', 'semi-blunder'],
  ]) {
    const rows = [pv('b1d2', cp), pv('h2h3', playedCp)];
    const initial = rate(quiet.fen(), 'h2h3', rows);
    const reviewed = rate(quiet.fen(), 'h2h3', rows, { boundaryReviewed: true });
    assert.equal(initial.quality, originalQuality);
    assert.equal(reviewed.quality, reviewedQuality);
    assert.equal(initial.confidence, 'high');
    assert.equal(reviewed.confidence, 'medium');
    assert(Math.abs(initial.decisionImpact - reviewed.decisionImpact - 1) < 1e-10);
    assert(Math.abs(reviewed.decisionImpact - (scoreWinningChance(cp, null) - scoreWinningChance(playedCp, null) - 1.5)) < 1e-10);
  }
  const rows = [pv('b1d2', 0), pv('h2h3', -400)];
  const previous = [pv('b1d2', 0, null, ['b1d2'], 19), pv('h2h3', -280, null, ['h2h3'], 19)];
  const unstable = rate(quiet.fen(), 'h2h3', rows, { previous });
  const reviewed = rate(quiet.fen(), 'h2h3', rows, { previous, boundaryReviewed: true });
  assert.equal(reviewed.confidence, 'low');
  assert.equal(reviewed.decisionImpact, unstable.decisionImpact, 'Boundary review must not shrink a larger existing uncertainty margin.');
  assert.equal(rate(quiet.fen(), 'h2h3', [pv('b1d2', 0), pv('h2h3', -500)], { boundaryReviewed: true }).quality, 'blunder');
});

check('the screenshot is a borderline missed advantage for either color, not a material-loss claim', () => {
  const original = 'r1bqkbnr/pppppp1p/2n5/6p1/3PP3/8/PPP2PPP/RNBQKBNR w KQkq - 0 3';
  for (const flip of [false, true]) {
    const fen = flip ? mirror(original) : original;
    const move = value => flip ? flipMove(value) : value;
    // Independent shipped-WASM depth-22 comparison: d5 +268cp, c3 +127cp.
    const rows = [pv(move('d4d5'), 268, null, [move('d4d5'), move('c6e5'), move('c1g5')]), pv(move('c2c3'), 127, null, [move('c2c3'), move('d7d5')])];
    const initial = rate(fen, move('c2c3'), rows, { depth: 22 });
    const reviewed = rate(fen, move('c2c3'), rows, { depth: 22, boundaryReviewed: true });
    assert.equal(initial.quality, 'semi-blunder');
    assert.equal(reviewed.quality, 'mistake');
    assert.equal(reviewed.confidence, 'medium');
    assert(reviewed.decisionImpact < 10 && reviewed.decisionImpact > 9.5);
    assert.match(reviewed.explanation, new RegExp(`${flip ? 'Black' : 'White'} still has an advantage`));
    assert.match(reviewed.explanation, new RegExp(`${flip ? 'd4' : 'd5'} offers more`));
    assert(!/loses? (?:a |the )?(?:pawn|knight|bishop|rook|queen|material)/i.test(reviewed.explanation));
    assert.equal(reviewed.development, undefined);
    // The independently deeper depth-28 score remains a Mistake as well.
    const deeper = rate(fen, move('c2c3'), [pv(move('d4d5'), 264), pv(move('c2c3'), 140)], { depth: 28, boundaryReviewed: true });
    assert.equal(deeper.quality, 'mistake');
  }
  const equalResult = rate(quiet.fen(), 'h2h3', [pv('b1d2', 250), pv('h2h3', 0)]);
  const losingResult = rate(quiet.fen(), 'h2h3', [pv('b1d2', 0), pv('h2h3', -250)]);
  assert(!/still has an advantage/.test(equalResult.explanation));
  assert(!/still has an advantage/.test(losingResult.explanation));
});

check('quick reviews stay provisional, preserve uncertainty and keep the c3 boundary conservative', () => {
  const fen = 'r1bqkbnr/pppppp1p/2n5/6p1/3PP3/8/PPP2PPP/RNBQKBNR w KQkq - 0 3';
  const rows = [pv('d4d5', 268), pv('c2c3', 127)];
  const quick = rate(fen, 'c2c3', rows, { quickReview: true, depth: 22 });
  assert.equal(quick.category, 'mistake'); assert.equal(quick.confidence, 'medium');
  assert.equal(quick.boundaryReviewed, false);
  assert.match(quick.explanation, /Provisional quick review/);
  const shallow = rate(fen, 'c2c3', rows, { quickReview: true, depth: 9 });
  assert.equal(shallow.confidence, 'low');
  assert(shallow.decisionImpact <= quick.decisionImpact);
  const good = rate(quiet.fen(), 'b1d2', [pv('b1d2', 33), pv('h2h3', 29)], { quickReview: true });
  assert.equal(good.confidence, 'medium'); assert.match(good.explanation, /best move found so far/);
  assert(!/stays best with a deeper search/.test(good.explanation));
});

const tradeFen = 'r1bqkb1r/ppp1pppp/n2p3n/8/3PP3/2N5/PPP2PPP/R1BQKBNR w KQkq - 0 4';
const tradeBest = lineFromSan(tradeFen, ['Bf4','e6','Nf3','Ng8','Qd2','Nf6','O-O-O','Be7']);
const intendedTrade = lineFromSan(tradeFen, ['e5','dxe5','dxe5','Qxd1+','Nxd1']);
const engineTrade = lineFromSan(tradeFen, ['e5','dxe5','Bxa6','exd4','Qf3','dxc3','Bxb7','Bxb7','Qxb7','Rb8','Qc6+','Qd7','Qxc3','e6','a3','Nf5','Nf3','Be7','Bf4','O-O','O-O','f6','Rad1']);
check('both e5 screenshot continuations trade evenly and relinquish an advantage, for both colors', () => {
  for (const flip of [false, true]) for (const playedLine of [intendedTrade, engineTrade]) for (const quickReview of [false, true]) {
    const fen = flip ? mirror(tradeFen) : tradeFen;
    const map = line => flip ? line.map(flipMove) : line;
    const bestLine = map(tradeBest), actualLine = map(playedLine);
    // Independent shipped-WASM root comparison: Bf4 +213cp, e5 -8cp.
    const result = rate(fen, actualLine[0], [pv(bestLine[0], 213, null, bestLine), pv(actualLine[0], -8, null, actualLine)], { quickReview, depth: 21 });
    assert.equal(result.category, 'semi-blunder');
    assert.equal(result.consequence, 'equalized');
    assert.equal(result.material.change, 0); assert.equal(result.material.bestChange, 0);
    assert.equal(result.material.settled, true);
    assert.match(result.explanation, new RegExp(`lets ${flip ? 'White' : 'Black'} reach a roughly level position`));
    assert.match(result.explanation, /analyzed exchange is even/);
    assert(!/gives up material|allows a forced mate/.test(result.explanation));
    assert(result.decisionImpact > 15, 'This is a consequence-based distinction, not a softened impact threshold.');
    if (quickReview) assert.equal(result.confidence, 'medium');
  }
});

check('unfinished queen recaptures and temporary sacrifices cannot establish a material blunder', () => {
  const unfinishedQueen = intendedTrade.slice(0, 4); // ...Qxd1+ before the legal Nxd1 recapture.
  const unfinishedSacrifice = engineTrade.slice(0, 6); // Before White completes the tactical exchanges.
  for (const line of [unfinishedQueen, unfinishedSacrifice, [...engineTrade.slice(0, 6), 'a1a8']]) {
    const result = rate(tradeFen, 'e4e5', [pv('c1f4', 213, null, tradeBest), pv('e4e5', -8, null, line)]);
    assert.equal(result.material.settled, false);
    assert(result.material.change < 0, 'The fixture must contain an apparent temporary material deficit.');
    assert.equal(result.category, 'semi-blunder'); assert.notEqual(result.consequence, 'material-loss');
    assert.match(result.explanation, /does not confirm a material loss/);
  }
});

check('actual losing trades and hung queens retain red with legal material evidence for both colors', () => {
  const original = '4k3/3r3p/8/8/8/8/3Q3P/4K3 w - - 0 1';
  const best = lineFromSan(original, ['Qe3+','Kd8','Ke2','Kc7']);
  const trade = lineFromSan(original, ['Qxd7+','Kxd7','Kd2','Ke6']);
  const queen = lineFromSan(original, ['Qd6','Rxd6','Kf2','Ke7']);
  for (const flip of [false, true]) for (const [line, change, playedCp] of [[trade, -4, 100], [queen, -9, -600]]) {
    const fen = flip ? mirror(original) : original;
    const map = values => flip ? values.map(flipMove) : values;
    const bestLine = map(best), actualLine = map(line);
    const result = rate(fen, actualLine[0], [pv(bestLine[0], 400, null, bestLine), pv(actualLine[0], playedCp, null, actualLine)], { quickReview: true });
    assert.equal(result.category, 'blunder'); assert.equal(result.consequence, 'material-loss');
    assert.equal(result.material.change, change); assert.equal(result.material.bestChange, 0);
    assert.equal(result.material.settled, true); assert.match(result.explanation, /gives up material/);
  }
});

check('a genuinely lost knight is red rather than protected by a developing or capture label', () => {
  const fen = 'rnbqkbnr/pppppp1p/8/8/6p1/8/PPPPPPPP/RNBQKBNR w KQkq - 0 3';
  const best = lineFromSan(fen, ['e4','d5','e5','Nc6']);
  const played = lineFromSan(fen, ['Nh3','gxh3','gxh3','Nf6','d4','d5']);
  const result = rate(fen, 'g1h3', [pv('e2e4', 100, null, best), pv('g1h3', -250, null, played)], { quickReview: true });
  assert.equal(result.category, 'blunder'); assert.equal(result.consequence, 'material-loss');
  assert.equal(result.material.change, -2); assert.equal(result.material.settled, true);
});

check('missed gains and a loss shared by both lines are not falsely called newly lost material', () => {
  const fen = '6k1/3r4/8/8/8/8/3Q3P/4K3 w - - 0 1';
  const best = lineFromSan(fen, ['Qxd7','Kf8','Ke2','Kg8']);
  const played = lineFromSan(fen, ['h3','Rd6','Ke2','Kf8']);
  const missed = rate(fen, 'h2h3', [pv('d2d7', 300, null, best), pv('h2h3', 0, null, played)]);
  assert.equal(missed.category, 'semi-blunder'); assert.equal(missed.material.change, 0);
  assert.equal(missed.material.bestChange, 5); assert.notEqual(missed.consequence, 'material-loss');
  const decisive = rate(fen, 'h2h3', [pv('d2d7', 600, null, best), pv('h2h3', 0, null, played)]);
  assert.equal(decisive.category, 'blunder'); assert.equal(decisive.consequence, 'lost-decisive-win');
  assert(!/gives up material/.test(decisive.explanation));

  const sharedFen = '4k3/3r3p/8/8/8/8/3Q3P/4K3 w - - 0 1';
  const one = lineFromSan(sharedFen, ['Qd6','Rxd6','Kf2','Ke7']);
  const two = lineFromSan(sharedFen, ['Qd5','Rxd5','Kf2','Ke7']);
  const shared = rate(sharedFen, 'd2d5', [pv('d2d6', 100, null, one), pv('d2d5', -100, null, two)]);
  assert.equal(shared.material.change, -9); assert.equal(shared.material.bestChange, -9);
  assert.equal(shared.category, 'semi-blunder'); assert.notEqual(shared.consequence, 'material-loss');
});

check('a clearly losing positional outcome stays severe without inventing material or forced mate', () => {
  const best = lineFromSan(quiet.fen(), ['Nbd2','Be6','h3','Bb6']);
  const played = lineFromSan(quiet.fen(), ['h3','h6','Nbd2','Be6']);
  const result = rate(quiet.fen(), 'h2h3', [pv('b1d2', 0, null, best), pv('h2h3', -250, null, played)], { quickReview: true });
  assert.equal(result.category, 'blunder'); assert.equal(result.consequence, 'losing-position');
  assert.equal(result.material.change, 0);
  assert.match(result.explanation, /serious disadvantage/);
  assert(!/gives up material|forced mate/.test(result.explanation));
});

check('all three bad tiers override book context without discarding it', () => {
  for (const [cp, expected] of [[-80,'mistake'],[-145,'semi-blunder'],[-220,'blunder']]) {
    const result = rate(new Chess().fen(), 'e2e4', [pv('d2d4', 0), pv('e2e4', cp)]);
    assert.equal(result.category, expected); assert.equal(result.quality, expected);
    assert.match(result.opening, /King's Pawn/); assert.equal(result.playedSan, 'e4'); assert.equal(result.bestSan, 'd4');
  }
});

check('expanded named book includes Reti, Sicilian, Larsen ...e5 and transpositions', () => {
  assert.match(equal(new Chess(), 'g1f3', { playedMoves: [] }).opening, /Réti/);
  assert.match(equal(replay(['e2e4']), 'c7c5', { playedMoves: ['e2e4'] }).opening, /Sicilian/);
  assert.match(equal(replay(['b2b3']), 'e7e5', { playedMoves: ['b2b3'] }).opening, /Nimzo-Larsen/);
  const london = ['g1f3','g8f6','d2d4','d7d5'];
  const result = equal(replay(london), 'c1f4', { playedMoves: london });
  assert.equal(result.category, 'well-known'); assert.match(result.opening, /London/);
  assert.equal(result.quality, 'brilliant');
});

const waiting = ['a2a3','a7a6','h2h3','h7h6','a3a4','a6a5','h3h4','h6h5','d2d3','d7d6'];
check('original first minor-piece development works for both colors; bad development is not masked', () => {
  for (const [history, move, piece] of [
    [waiting, 'g1f3', 'knight'], [[...waiting,'b2b3'], 'g8f6', 'knight'],
    [[...waiting,'e2e3','e7e6'], 'f1e2', 'bishop'], [[...waiting,'e2e3','e7e6','b2b3'], 'f8e7', 'bishop'],
  ]) {
    const result = equal(replay(history), move, { playedMoves: history });
    assert.equal(result.development.piece, piece); assert.equal(result.category, 'developing');
  }
  const result = rate(replay(waiting).fen(), 'g1f3', [pv('b1c3',0),pv('g1f3',-220)], { context: { playedMoves: waiting } });
  assert.equal(result.category, 'blunder'); assert.equal(result.development.piece, 'knight');
});

check('same FEN with returned-piece history never earns development again', () => {
  const suffix = ['h2h3','h7h6','a3a4','a6a5','h3h4','h6h5','d2d3','d7d6'];
  const untouched = ['a2a3','a7a6','b1c3','b8c6','c3b1','c6b8',...suffix];
  const returned = ['a2a3','a7a6','g1f3','g8f6','f3g1','f6g8',...suffix];
  assert.equal(replay(untouched).fen(), replay(returned).fen());
  assert(equal(replay(untouched),'g1f3',{playedMoves:untouched}).development);
  assert.equal(equal(replay(returned),'g1f3',{playedMoves:returned}).development,undefined);
  const blackA=[...untouched,'b2b3'],blackB=[...returned,'b2b3'];
  assert(equal(replay(blackA),'g8f6',{playedMoves:blackA}).development);
  assert.equal(equal(replay(blackB),'g8f6',{playedMoves:blackB}).development,undefined);
  const custom = replay(untouched).fen();
  assert.equal(equal(new Chess(custom),'g1f3',{startFen:custom,playedMoves:[]}).development,undefined);
  assert.equal(equal(replay(untouched),'g1f3',{playedMoves:[]}).development,undefined);
});

check('Forced means the sole legal check escape, not the sole king move or a non-check move', () => {
  for (const fen of ['k6r/8/8/2b5/8/8/6R1/7K w - - 0 1',mirror('k6r/8/8/2b5/8/8/6R1/7K w - - 0 1')]) {
    const game=new Chess(fen),move=uci(game.moves({verbose:true})[0]);
    const result=rate(fen,move,[pv(move,-3000,-4)]);
    assert.equal(result.category,'forced'); assert.equal(result.quality,'neutral'); assert.equal(result.confidence,'high'); assert.equal(result.outcomeLoss,0);
  }
  const only=new Chess('8/8/8/8/8/P5q1/5k2/7K w - - 0 1');
  assert.equal(equal(only,'a3a4').category,'neutral');
  const two=new Chess('k6r/8/8/8/8/8/6R1/7K w - - 0 1');
  assert.notEqual(equal(two,'h1g1').category,'forced');
});

check('quick and boundary reviews preserve exact forced, checkmate and winning-to-draw overrides', () => {
  for (const options of [{ boundaryReviewed: true }, { quickReview: true }]) for (const flip of [false, true]) {
    const forcedStart = 'k6r/8/8/2b5/8/8/6R1/7K w - - 0 1';
    const forcedFen = flip ? mirror(forcedStart) : forcedStart;
    const forcedMove = uci(new Chess(forcedFen).moves({ verbose: true })[0]);
    const forced = rate(forcedFen, forcedMove, [pv(forcedMove, -3000, -4)], options);
    assert.equal(forced.category, 'forced'); assert.equal(forced.confidence, 'high');
    assert.equal(forced.decisionImpact, 0); assert.equal(forced.outcomeLoss, 0);
    assert(!/Provisional/.test(forced.explanation));

    const start = '7k/8/5KQ1/8/8/8/8/8 w - - 0 1';
    const fen = flip ? mirror(start) : start, move = value => flip ? flipMove(value) : value;
    const rows = [pv(move('g6g7'), 123, 1), pv(move('g6f7'), 900)];
    const mate = rate(fen, move('g6g7'), rows, options);
    assert.equal(mate.category, 'brilliant'); assert.equal(mate.confidence, 'high');
    assert.equal(mate.decisionImpact, 0); assert.equal(mate.outcomeLoss, 0);
    assert(!/Provisional/.test(mate.explanation));
    const draw = rate(fen, move('g6f7'), rows, options);
    assert.equal(draw.category, 'blunder'); assert.equal(draw.confidence, 'high');
    assert.equal(draw.decisionImpact, 50); assert.equal(draw.outcomeLoss, 50);
    assert.match(draw.explanation, /stalemate/);
    assert(!/Provisional/.test(draw.explanation));
    assert(!/still has an advantage/.test(draw.explanation));
  }
  const allowsMate = rate(quiet.fen(), 'h2h3', [pv('b1d2', 0), pv('h2h3', 900, -2)], { boundaryReviewed: true });
  assert.equal(allowsMate.quality, 'blunder');
  assert.match(allowsMate.explanation, /allows a forced mate/);
  assert(!/still has an advantage/.test(allowsMate.explanation));
});

for (const flip of [false,true]) check(`${flip?'Black':'White'} immediate mate, retained mate and stalemate have separate outcomes`, () => {
  const start='7k/8/5KQ1/8/8/8/8/8 w - - 0 1';
  const fen=flip?mirror(start):start, move=m=>flip?flipMove(m):m;
  const rows=[pv(move('g6g7'),123,1),pv(move('g6h6'),-456,6),pv(move('g6f7'),800,null)];
  const mate=rate(fen,move('g6g7'),rows); assert.equal(mate.category,'brilliant'); assert.equal(mate.confidence,'high');
  const retained=rate(fen,move('g6h6'),rows); assert(!bad.has(retained.quality)); assert.equal(retained.outcomeLoss,0); assert.equal(retained.loss,0);
  const stale=rate(fen,move('g6f7'),rows); assert.equal(stale.category,'blunder'); assert.equal(stale.outcomeLoss,50); assert.match(stale.explanation,/stalemate/);
});

for (const flip of [false,true]) check(`${flip?'Black':'White'} rook underpromotion preserves the win while queen promotion stalemates`, () => {
  const start='8/k1P5/2K5/8/8/8/8/8 w - - 0 1';
  const fen=flip?mirror(start):start, move=m=>flip?flipMove(m):m;
  const rows=[pv(move('c7c8r'),321,8),pv(move('c7c8q'),9999,null)];
  assert(!bad.has(rate(fen,move('c7c8r'),rows).quality));
  const stale=rate(fen,move('c7c8q'),rows); assert.equal(stale.category,'blunder'); assert.match(stale.playedSan,/=Q/); assert.equal(stale.playedLine.length,1);
});

check('mate disappearance while still winning and already-lost mate distances avoid fake cp blunders', () => {
  const missed=rate(quiet.fen(),'h2h3',[pv('b1d2',1,5),pv('h2h3',950,null)]);
  assert(!bad.has(missed.quality)); assert(missed.outcomeLoss<5); assert.equal(missed.loss,0);
  const lost=rate(quiet.fen(),'h2h3',[pv('b1d2',-1,-9),pv('h2h3',99999,-2)]);
  assert(!bad.has(lost.quality)); assert.equal(lost.outcomeLoss,0); assert.equal(lost.loss,0);
});

check('actual fifty-move draw overrides even an apparently winning PV', () => {
  const fen='6k1/8/8/8/8/8/6P1/3Q2K1 w - - 99 60';
  const result=rate(fen,'d1d2',[pv('g2g3',900),pv('d1d2',900)],{context:{startFen:fen,playedMoves:[]}});
  assert.equal(result.category,'blunder'); assert.match(result.explanation,/fifty-move/); assert(result.outcomeLoss>40);
});

check('full repetition history changes the actual result, while historyless phantom wins are rejected', () => {
  const history=['g1f3','g8f6','f3g1','f6g8','g1f3','g8f6','f3g1'];
  const game=replay(history),fen=game.fen();
  const rows=[pv('e7e5',500),pv('f6g8',500)];
  const actual=rate(fen,'f6g8',rows,{context:{playedMoves:history}});
  const historyless=rate(fen,'f6g8',rows);
  assert.equal(actual.category,'blunder'); assert.match(actual.explanation,/threefold/); assert(!bad.has(historyless.quality));
  // The supposed best move itself repeats: it cannot be treated as a forced win.
  const phantom=rate(fen,'f6d5',[pv('f6g8',123,3),pv('f6d5',0)],{context:{playedMoves:history}});
  assert(!bad.has(phantom.quality)); assert.equal(phantom.outcomeLoss,0);
});

check('SAN alternatives and six-ply continuations are legal, bounded and explanatory', () => {
  const history=['e2e4','e7e6','d2d4','d7d5'],game=replay(history);
  const line=['e4e5','c7c5','c2c3','b8c6','g1f3','d8b6','f1d3'];
  const result=rate(game.fen(),'e4e5',[pv('e4e5',30,null,line),pv('g1f3',28)],{context:{playedMoves:history}});
  assert.deepEqual(result.playedLine,['e5','c5','c3','Nc6','Nf3','Qb6']);
  assert.deepEqual(result.bestLine,result.playedLine); assert.equal(result.alternatives[0].san,'Nf3');
  assert.equal(result.alternatives[0].mate,null); assert.equal(result.alternatives[0].cp,28);
  const broken=rate(game.fen(),'e4e5',[pv('e4e5',30,null,['e4e5','h8h1']),pv('g1f3',28)]);
  assert.deepEqual(broken.playedLine,['e5']);
});

console.log(`Completed ${groups} pure/adversarial groups with no failures.`);
