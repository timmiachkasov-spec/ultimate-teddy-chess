// Regression checks against the shipped WASM and an independent UCI oracle.
// Pure classifier thresholds and novice-policy tests live in their own scripts.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';
import { KnightlineEngine } from '../lib/chess-engine.ts';
import { installNodeEngine, createReferenceEngine, seededRandom, gameAt } from './engine-test-harness.mjs';
import { hardRatingFixtures, repetitionWinToDraw, mirrorFixture, alreadyRepeated, strengthPositions, positionFromUci, uci } from './teddy-validation-fixtures.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const reportPath = process.argv.find(arg => arg.startsWith('--output='))?.slice('--output='.length)
  ?? process.env.TEDDY_VALIDATION_REPORT ?? 'docs/validation/engine-regression-results.json';
const records = [], failures = [];
const harness = await installNodeEngine();
let oracle;
async function check(id, fn) {
  const began = performance.now();
  try {
    const detail = await fn();
    records.push({ id, pass: true, milliseconds: Math.round(performance.now() - began), ...detail });
    console.log(JSON.stringify({ pass: id, ...detail }));
  } catch (error) {
    const row = { id, pass: false, error: String(error), milliseconds: Math.round(performance.now() - began) };
    records.push(row); failures.push(row); console.log(JSON.stringify(row));
  }
}

async function transportRegression() {
  const realWorker = globalThis.Worker;
  const commands = [];
  class CutoffWorker {
    onmessage = null;
    count = 3;
    postMessage(command) {
      commands.push(command);
      const option = command.match(/^setoption name MultiPV value (\d+)/);
      if (option) this.count = Number(option[1]);
      let output = '';
      if (command === 'uci') output = 'uciok';
      if (command === 'isready') output = 'readyok';
      if (command.startsWith('go ')) {
        const moves = ['e2e4','d2d4','c2c4','g1f3'].slice(0, this.count);
        const iteration = (depth, base, duplicate = false) => moves.map((move, index) =>
          `info depth ${depth} multipv ${index + 1} score cp ${base - index * 5} nodes 1200 pv ${duplicate && index === 1 ? moves[0] : move}`);
        output = [
          ...iteration(9, 35), ...iteration(10, 42),
          'info depth 11 multipv 1 score cp 180 nodes 1300 pv e2e4',
          ...moves.slice(1).map((move, index) => `info depth 10 multipv ${index + 2} score cp ${37 - index * 5} pv ${move}`),
          ...iteration(12, 700, true),
          'info depth 13 multipv 1 score mate 1 lowerbound pv e2e4',
          'info depth 13 multipv 2 score cp 200 upperbound pv d2d4',
          'info depth 14 multipv 1 score cp 999 pv e2e5',
          'bestmove e2e4',
        ].join('\n');
      }
      if (output) queueMicrotask(() => this.onmessage?.({ data: output }));
    }
    terminate() {}
  }
  globalThis.Worker = CutoffWorker;
  const engine = new KnightlineEngine();
  try {
    const result = await engine.analyze(new Chess().fen());
    assert.equal(result.depth, 10, 'Mixed, duplicate, bound-only, or illegal PVs must not become a complete iteration.');
    assert.equal(result.score, 42);
    assert(result.variations.every(row => row.depth === 10));
    assert(result.previousVariations.every(row => row.depth === 9));
    assert.equal(result.limited, true);
    assert(commands.some(command => /^go .*\bnodes \d+/.test(command)));
    assert(commands.some(command => /^go .*\bnodes \d+.*\bmovetime \d+/.test(command)), 'Review searches have both a node cap and a wall-clock budget.');
  } finally { engine.destroy(); globalThis.Worker = realWorker; }
}

try {
  await check('transport-complete-iterations-and-node-budgets', transportRegression);
  oracle = await createReferenceEngine(harness);
  const identification = oracle.identification.filter(line => /^id |^option name (?:UCI_Elo|UCI_LimitStrength|Skill Level|Threads|Hash)\b/.test(line));
  console.log(JSON.stringify({ shippedEngine: identification }));
  records.push({ id: 'shipped-engine-identification', pass: true, lines: identification });

  const engine = new KnightlineEngine();
  try {
    await engine.initialize();
    for (const fixture of hardRatingFixtures) await check(fixture.id, async () => {
      const game = gameAt(fixture.fen, fixture.context);
      if (fixture.legal !== undefined) assert.equal(game.moves().length, fixture.legal);
      if (fixture.check !== undefined) assert.equal(game.isCheck(), fixture.check);
      game.move({ from: fixture.move.slice(0, 2), to: fixture.move.slice(2, 4), promotion: fixture.move[4] });
      if (fixture.after === 'mate') assert(game.isCheckmate());
      if (fixture.after === 'stalemate') assert(game.isStalemate());
      if (fixture.after === 'draw') assert(game.isDraw());
      if (fixture.after === 'nonterminal') assert(!game.isGameOver());
      const rating = await engine.rateMove(fixture.fen, fixture.move, fixture.context, { deep: true });
      if (fixture.expected) assert.equal(rating.category, fixture.expected, rating.explanation);
      if (fixture.forbidden) assert(!fixture.forbidden.includes(rating.category), rating.explanation);
      assert(Number.isFinite(rating.loss) && rating.loss >= 0);
      return { theme: fixture.theme, move: fixture.move, category: rating.category, quality: rating.quality,
        confidence: rating.confidence, depth: rating.depth, outcomeLoss: rating.outcomeLoss, explanation: rating.explanation };
    });

    for (const fixture of [repetitionWinToDraw, mirrorFixture(repetitionWinToDraw)]) await check(fixture.id + '-history-sensitive-cache', async () => {
      const before = gameAt(fixture.fen, fixture.context);
      assert(!before.isGameOver());
      before.move({ from: fixture.move.slice(0, 2), to: fixture.move.slice(2, 4) });
      assert(before.isThreefoldRepetition());
      const withoutHistory = await engine.rateMove(fixture.fen, fixture.move, undefined, { deep: true });
      const withHistory = await engine.rateMove(fixture.fen, fixture.move, fixture.context, { deep: true });
      assert.notEqual(withoutHistory.category, 'blunder', 'The same move still wins when no prior repetitions exist.');
      assert.equal(withHistory.category, 'blunder', withHistory.explanation);
      return { withoutHistory: withoutHistory.category, withHistory: withHistory.category, explanation: withHistory.explanation };
    });

    await check('terminal-history-and-invalid-history', async () => {
      assert(gameAt(alreadyRepeated.fen, alreadyRepeated.context).isThreefoldRepetition());
      const analysis = await engine.analyze(alreadyRepeated.fen, alreadyRepeated.context);
      assert.equal(analysis.bestMove, ''); assert.equal(analysis.score, 0); assert.equal(analysis.mate, null);
      await assert.rejects(engine.chooseMove(alreadyRepeated.fen, 800, alreadyRepeated.context), /finished|over|legal|ended/i);
      await assert.rejects(engine.analyze(new Chess().fen(), { playedMoves: ['e2e4'] }), /history|match|board/i);
      const fifty = '7k/8/5KQ1/8/8/8/8/8 w - - 100 51';
      assert.equal((await engine.analyze(fifty)).bestMove, '');
    });

    await check('quiet-near-equal-alternatives', async () => {
      const fixture = strengthPositions.find(item => item.id === 'quiet-italian');
      const independent = await oracle.search(fixture.fen, { ...fixture.context, nodes: 1000000, multiPV: 4 });
      const alternatives = independent.variations.filter(row => row.mate === null && independent.variations[0].mate === null && independent.variations[0].cp - row.cp < 25).slice(0, 3);
      assert(alternatives.length >= 2, 'The fixture must offer genuinely near-equal independent alternatives.');
      const results = [];
      for (const row of alternatives) {
        const rating = await engine.rateMove(fixture.fen, row.move, fixture.context, { deep: true });
        assert(!['blunder','semi-blunder'].includes(rating.category), rating.explanation);
        results.push({ move: row.move, oracleCp: row.cp, category: rating.category, confidence: rating.confidence });
      }
      return { referenceDepth: independent.depth, results };
    });

    await check('repeat-development-negative', async () => {
      const history = ['a2a3','a7a6','g1f3','g8f6','f3g1','f6g8','h2h3','h7h6'];
      const position = positionFromUci(history);
      const rating = await engine.rateMove(position.fen, 'g1f3', position.context);
      assert.equal(rating.development, undefined);
      assert.notEqual(rating.category, 'developing');
    });
  } finally { engine.destroy(); }

  await check('weakened-search-does-not-pollute-review', async () => {
    const fresh = new KnightlineEngine(), used = new KnightlineEngine();
    const quiet = strengthPositions.find(item => item.id === 'quiet-queens-gambit');
    try {
      const baseline = await fresh.analyze(quiet.fen, quiet.context);
      const start = new Chess();
      const botMarker = harness.trace.length;
      await used.chooseMove(start.fen(), 1400, { playedMoves: [], random: seededRandom(12) });
      start.move('e4');
      await used.chooseMove(start.fen(), 200, { playedMoves: ['e2e4'], random: seededRandom(12) });
      const botCommands = harness.trace.slice(botMarker).map(row => row.command).filter(command => command.startsWith('go '));
      assert(botCommands.length && botCommands.every(command => /\bnodes \d+/.test(command) && !/\bmovetime\b/.test(command)), 'The bot strength policy stays fixed-node.');
      const marker = harness.trace.length;
      const afterWeak = await used.analyze(quiet.fen, quiet.context);
      const commands = harness.trace.slice(marker).map(row => row.command);
      assert(commands.includes('setoption name UCI_LimitStrength value false'));
      assert(commands.includes('setoption name Skill Level value 20'));
      assert(commands.includes('setoption name Clear Hash'));
      assert(commands.some(command => command.startsWith('position startpos moves ')));
      assert.equal(afterWeak.quickReview, true); assert.equal(baseline.quickReview, true);
      assert.equal(afterWeak.mate, null); assert.equal(baseline.mate, null);
      // Wall-clock cutoffs can complete different iterations. Compare the quiet
      // position's outlook, while the commands above enforce full-strength/hash isolation.
      assert(Math.abs(afterWeak.score - baseline.score) <= 75, 'The same quiet position must keep a comparable full-strength outlook.');
      assert(new Chess(quiet.fen).moves({ verbose: true }).some(move => uci(move) === afterWeak.bestMove));
      return { depth: afterWeak.depth, bestMove: afterWeak.bestMove, score: afterWeak.score };
    } finally { fresh.destroy(); used.destroy(); }
  });

  await check('seeded-novice-context-snapshot', async () => {
    const engine = new KnightlineEngine();
    try {
      const fixture = strengthPositions.find(item => item.id === 'isolated-pawn-tarrasch');
      const context = { ...fixture.context, playedMoves: [...fixture.context.playedMoves], random: seededRandom(991) };
      const firstPending = engine.chooseMove(fixture.fen, 800, context);
      context.playedMoves.push('a1a8');
      const first = await firstPending;
      const second = await engine.chooseMove(fixture.fen, 800, { ...fixture.context, random: seededRandom(991) });
      assert.equal(first, second);
      assert(new Chess(fixture.fen).moves({ verbose: true }).some(move => uci(move) === first));
      return { move: first };
    } finally { engine.destroy(); }
  });

  const output = resolve(root, reportPath);
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, JSON.stringify({ generatedAt: new Date().toISOString(), scope: 'Actual shipped WASM + independent UCI and chess-rule outcomes; no human Elo claim.', passed: records.length - failures.length, failed: failures.length, records }, null, 2) + '\n');
  console.log(JSON.stringify({ summary: { passed: records.length - failures.length, failed: failures.length }, report: output }));
  if (failures.length) process.exitCode = 1;
} finally {
  await oracle?.close();
  await harness.uninstall();
}
