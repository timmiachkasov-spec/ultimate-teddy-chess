// Bounded live/deep review integration checks; no Elo or strength benchmark.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';
import { KnightlineEngine } from '../lib/chess-engine.ts';
import { installNodeEngine, gameAt, seededRandom } from './engine-test-harness.mjs';
import { c3BoundaryFixtures, e5Screenshot, hangingQueen, positionFromSan, uci } from './teddy-validation-fixtures.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const play = (game, move) => game.move({ from: move.slice(0, 2), to: move.slice(2, 4), promotion: move[4] });
const sourceFiles = ['lib/chess-engine.ts', 'lib/chess-rating.ts', 'lib/tactical-evidence.ts', 'scripts/verify-review-performance.mjs', 'scripts/engine-test-harness.mjs', 'scripts/teddy-validation-fixtures.mjs', 'public/engine/stockfish-19-lite-single.wasm'];
const hashes = async () => Object.fromEntries(await Promise.all(sourceFiles.map(async file =>
  [file, createHash('sha256').update(await readFile(resolve(root, file))).digest('hex')])));

function scriptedWorker(mode) {
  const control = { instances: [], commands: [] };
  class ScriptedWorker {
    onmessage = null; onerror = null; count = 3; current = null; terminated = false; readyCount = 0;
    constructor() { this.id = control.instances.length; this.timers = []; control.instances.push(this); }
    emit(text) { if (!this.terminated) this.onmessage?.({ data: text }); }
    defer(fn, delay) { this.timers.push(setTimeout(fn, delay)); }
    finish() { if (this.current) this.emit(`bestmove ${this.current[0]}`); }
    postMessage(command) {
      control.commands.push({ worker: this.id, command });
      if (command === 'uci') {
        if (mode !== 'blocked-boot') queueMicrotask(() => this.emit('uciok'));
        return;
      }
      if (command === 'isready') {
        this.readyCount++;
        if (mode !== 'blocked-ready' || this.readyCount === 1) queueMicrotask(() => this.emit('readyok'));
        return;
      }
      const option = command.match(/^setoption name MultiPV value (\d+)/);
      if (option) this.count = Number(option[1]);
      if (command.startsWith('go ')) {
        this.current = (command.split(' searchmoves ')[1]?.split(' ') ?? ['e2e4','d2d4','g1f3','c2c4']).slice(0, this.count);
        const depth = mode === 'queued-behind-bot' ? 14 : 10;
        const lines = [depth - 1, depth].flatMap(d => this.current.map((move, index) =>
          `info depth ${d} multipv ${index + 1} score cp ${35 - index * 6} nodes 1200 pv ${move}`)).join('\n');
        queueMicrotask(() => this.emit(lines));
        if (mode === 'queued-behind-bot') this.defer(() => this.finish(), 1400);
        if (mode === 'recover-after-kill' && this.id > 0) {
          queueMicrotask(() => {
            // Deliberately deliver a late message from the terminated worker
            // while its replacement has an active request.
            control.instances[0].onmessage?.({ data: 'bestmove a1a8' });
            this.finish();
          });
        }
        return;
      }
      if (command === 'stop' && mode === 'stop-responsive') this.defer(() => this.finish(), 3);
    }
    terminate() { this.terminated = true; this.timers.forEach(clearTimeout); }
  }
  return { Worker: ScriptedWorker, control };
}

async function withScriptedWorker(mode, task) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  const fake = scriptedWorker(mode);
  globalThis.Worker = fake.Worker;
  const engine = new KnightlineEngine();
  try { return await task(engine, fake.control); }
  finally {
    engine.destroy(); fake.control.instances.forEach(worker => worker.terminate());
    if (previous) Object.defineProperty(globalThis, 'Worker', previous); else delete globalThis.Worker;
  }
}

export async function verifyReviewPerformance({ scope = 'all', output = 'docs/validation/review-performance-v6-results.json' } = {}) {
  assert(['all','c3','transport'].includes(scope));
  const report = {
    generatedAt: new Date().toISOString(), scope,
    interpretation: 'Wall-clock measurements of the shipped WASM on this machine, plus controlled delayed-worker tests. This is not a guarantee of CPU speed on every device or an Elo calibration.',
    budgets: { quickMilliseconds: 900, deepMilliseconds: 4000, shutdownGraceMilliseconds: 150, maximumSearchesPerReview: 2 },
    baseline: JSON.parse(await readFile(resolve(root, 'docs/validation/e5-review-v5-baseline.json'), 'utf8')),
    sourceSha256: await hashes(), records: [], failures: [],
  };
  const started = performance.now();
  const check = async (id, task) => {
    const began = performance.now();
    try {
      const detail = await task();
      report.records.push({ id, pass: true, milliseconds: Math.round(performance.now() - began), ...detail });
      console.log(JSON.stringify({ pass: id, ...detail }));
    } catch (error) {
      const failure = { id, pass: false, error: String(error), milliseconds: Math.round(performance.now() - began) };
      report.records.push(failure); report.failures.push(failure); console.log(JSON.stringify(failure));
    }
  };

  if (scope !== 'c3') {
    for (const deep of [false, true]) await check(`watchdog-stops-uncooperative-${deep ? 'deep' : 'quick'}-search`, () => withScriptedWorker('stop-responsive', async (engine, control) => {
      const t = performance.now();
      const rating = await engine.rateMove(new Chess().fen(), 'c2c3', { playedMoves: [] }, { deep });
      const elapsedMilliseconds = Math.round(performance.now() - t);
      const commands = control.commands.map(row => row.command), go = commands.filter(command => command.startsWith('go '));
      assert(elapsedMilliseconds <= (deep ? 4300 : 1200), 'Stop-responsive reviews must obey the total deadline.');
      assert.equal(go.length, 2); assert(commands.includes('stop'));
      assert(go.every(command => /\bnodes \d+\b.*\bmovetime \d+\b/.test(command)));
      assert.equal(rating.quickReview, !deep);
      return { elapsedMilliseconds, category: rating.category, commands: commands.filter(command => /^go |^stop$/.test(command)) };
    }));
    await check('watchdog-kills-ignored-stop-and-rejects-stale-worker', () => withScriptedWorker('recover-after-kill', async (engine, control) => {
      const t = performance.now();
      await assert.rejects(engine.rateMove(new Chess().fen(), 'c2c3', { playedMoves: [] }), /time limit|paused|respond/i);
      const elapsedMilliseconds = Math.round(performance.now() - t);
      assert(elapsedMilliseconds <= 1200);
      assert(control.instances[0].terminated, 'A worker ignoring stop must be terminated.');
      const recovered = await engine.rateMove(new Chess().fen(), 'c2c3', { playedMoves: [] });
      assert.equal(recovered.quickReview, true);
      assert.equal(control.instances.length, 2, 'The next request must use a replacement worker.');
      return { elapsedMilliseconds, recoveredCategory: recovered.category, replacements: 1 };
    }));
    for (const mode of ['blocked-ready', 'blocked-boot']) await check(`deadline-includes-${mode}`, () => withScriptedWorker(mode, async (engine, control) => {
      const t = performance.now();
      await assert.rejects(engine.rateMove(new Chess().fen(), 'c2c3', { playedMoves: [] }), /time limit|respond/i);
      const elapsedMilliseconds = Math.round(performance.now() - t);
      assert(elapsedMilliseconds <= 1200);
      assert(control.instances[0].terminated);
      return { elapsedMilliseconds, terminated: true };
    }));
    await check('queued-review-expires-without-interrupting-bot', () => withScriptedWorker('queued-behind-bot', async (engine, control) => {
      const bot = engine.chooseMove(new Chess().fen(), 1400, { playedMoves: [], random: seededRandom(12) });
      const t = performance.now();
      await assert.rejects(engine.rateMove(new Chess().fen(), 'c2c3', { playedMoves: [] }), /time limit/i);
      const elapsedMilliseconds = Math.round(performance.now() - t);
      assert(elapsedMilliseconds <= 1200);
      assert(!control.instances[0].terminated, 'An expired queued review must leave the active bot worker alone.');
      assert.equal(await bot, 'e2e4');
      const go = control.commands.filter(row => row.command.startsWith('go '));
      assert.equal(go.length, 1, 'An expired queued review must never start searching later.');
      assert(/\bnodes \d+\b/.test(go[0].command) && !/\bmovetime\b/.test(go[0].command), 'Bot strength remains fixed-node.');
      return { elapsedMilliseconds, botCompleted: true, go: go[0].command };
    }));
  }

  if (scope !== 'transport') {
    const harness = await installNodeEngine();
    const engine = new KnightlineEngine();
    try {
      await engine.initialize();
      const mateThreat = { id: 'allowing-mate-in-one', ...positionFromSan(['f3','e5']), move: 'g2g4' };
      const mateDelivered = { id: 'delivered-mate', ...positionFromSan(['f3','e5','g4']), move: 'd8h4' };
      const fixtures = scope === 'c3' ? c3BoundaryFixtures : [e5Screenshot, ...c3BoundaryFixtures, hangingQueen, mateThreat, mateDelivered];
      for (const fixture of fixtures) {
        const modes = fixture.id === 'screenshot-e5' || fixture.id.includes('c3-e4-first') ? [false, true] : [false];
        for (const deep of modes) await check(`${fixture.id}-${deep ? 'deep' : 'quick'}`, async () => {
          const game = gameAt(fixture.fen, fixture.context), mover = game.turn();
          let facts;
          if (fixture.id.includes('screenshot-c3')) {
            const queen = mover === 'w' ? 'd1' : 'd8', pawn = mover === 'w' ? 'd4' : 'd5';
            assert(game.attackers(pawn, mover).includes(queen));
            play(game, fixture.move);
            play(game, mover === 'w' ? 'c6d4' : 'c3d5');
            const recapture = play(game, mover === 'w' ? 'd1d4' : 'd8d5');
            assert.equal(recapture.piece, 'q'); assert.equal(recapture.captured, 'n');
            facts = { queenAlreadyDefendsPawn: true, legalQueenRecapture: recapture.san };
          } else {
            play(game, fixture.move);
            if (fixture.afterFen) assert.equal(game.fen(), fixture.afterFen);
            if (fixture.reply) assert.equal(play(game, fixture.reply).captured, 'q');
            if (fixture.id === 'delivered-mate') assert(game.isCheckmate());
          }
          const marker = harness.trace.length, t = performance.now();
          const rating = await engine.rateMove(fixture.fen, fixture.move, fixture.context, { deep });
          const elapsedMilliseconds = Math.round(performance.now() - t);
          const key = `${deep ? 'deep' : 'quick'}|${fixture.fen}|${fixture.context?.startFen ?? ''}|${fixture.context?.playedMoves?.join(' ') ?? ''}|${fixture.move}`;
          const analysis = engine.comparisons.get(key);
          const played = analysis.variations.find(row => row.move === fixture.move);
          const commands = harness.trace.slice(marker).map(row => row.command).filter(command => /^go |^position |^stop$/.test(command));
          const go = commands.filter(command => command.startsWith('go '));
          assert(elapsedMilliseconds <= (deep ? 4300 : 1200));
          assert(go.length >= 1 && go.length <= 2, 'A review must never hide a third escalation search.');
          assert(go.every(command => /\bnodes \d+\b.*\bmovetime \d+\b/.test(command)));
          assert.equal(rating.quickReview, !deep);
          if (!deep) assert.equal(analysis.boundaryReviewed, false, 'A quick pass must not claim deep boundary confirmation.');
          if (!deep && fixture.id !== 'delivered-mate') assert.notEqual(rating.confidence, 'high');
          if (fixture.id.includes('screenshot-c3')) {
            assert(played.mate === null && played.score > 0, 'c3/c6 must retain a favorable outlook.');
            assert(!['blunder','semi-blunder'].includes(rating.category), rating.explanation);
            assert.equal(rating.category, 'good', rating.explanation);
            assert.match(rating.explanation, /Good defense/);
          }
          if (fixture.id === 'screenshot-e5') assert.notEqual(rating.category, 'blunder', 'An advantage-only drop must not be presented as a proven material/mate loss.');
          if (fixture.id === 'queen-hang' || fixture.id === 'allowing-mate-in-one') assert.equal(rating.category, 'blunder', rating.explanation);
          if (fixture.id === 'delivered-mate') assert.equal(rating.category, 'brilliant');
          return { fen: fixture.fen, context: fixture.context, move: fixture.move, elapsedMilliseconds,
            rating, bestCp: analysis.mate === null ? analysis.score : null, bestMate: analysis.mate,
            playedCp: played.mate === null ? played.score : null, playedMate: played.mate, depth: analysis.depth,
            facts, commands };
        });
      }
      await check('quick-and-deep-caches-stay-distinct', async () => {
        const fixture = scope === 'c3' ? c3BoundaryFixtures[0] : e5Screenshot;
        const marker = harness.trace.length, t = performance.now();
        const quick = await engine.rateMove(fixture.fen, fixture.move, fixture.context);
        const deep = await engine.rateMove(fixture.fen, fixture.move, fixture.context, { deep: true });
        assert.equal(quick.quickReview, true); assert.equal(deep.quickReview, false);
        assert(!harness.trace.slice(marker).some(row => row.command.startsWith('go ')));
        return { elapsedMilliseconds: Math.round(performance.now() - t), additionalSearches: 0 };
      });
    } finally { engine.destroy(); await harness.uninstall(); }
  }

  report.sourcesUnchangedDuringRun = JSON.stringify(report.sourceSha256) === JSON.stringify(await hashes());
  if (!report.sourcesUnchangedDuringRun) report.failures.push({ id: 'provenance', error: 'Measured source changed during this run.' });
  report.passed = report.records.filter(row => row.pass).length;
  report.elapsedSeconds = Number(((performance.now() - started) / 1000).toFixed(3));
  const path = resolve(root, output);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ report: path, passed: report.passed, failures: report.failures.length, elapsedSeconds: report.elapsedSeconds }));
  if (report.failures.length) process.exitCode = 1;
  return report;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (name, fallback) => process.argv.find(item => item.startsWith(`--${name}=`))?.split('=').slice(1).join('=') || fallback;
  await verifyReviewPerformance({ scope: arg('scope', 'all'), output: arg('output', 'docs/validation/review-performance-v6-results.json') });
}
