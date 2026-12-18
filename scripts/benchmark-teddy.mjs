// Bounded diagnostics of the shipped bot, never a calibration to human Elo.
// Examples: node scripts/benchmark-teddy.mjs --phase=positions
//           node scripts/benchmark-teddy.mjs --phase=games
//           node scripts/benchmark-teddy.mjs --phase=games --matchups=1200:1320
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';
import { KnightlineEngine } from '../lib/chess-engine.ts';
import { getStrengthProfile } from '../lib/teddy-strength.ts';
import { installNodeEngine, createReferenceEngine, expectedScore, seededRandom, gameAt } from './engine-test-harness.mjs';
import { pairedOpenings, positionFromSan, strengthPositions, uci } from './teddy-validation-fixtures.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argument = (name, fallback) => process.argv.find(arg => arg.startsWith(`--${name}=`))?.split('=').slice(1).join('=') || fallback;
const phase = argument('phase', 'all');
if (!['all', 'positions', 'games'].includes(phase)) throw new Error('Use --phase=all, positions, or games.');
const output = resolve(root, argument('output', `docs/validation/teddy-benchmark-${phase}.json`));
const maxPlies = Number(argument('max-plies', '140'));
const levels = argument('levels', '200,800,1200,1320,1600,2000,2400').split(',').map(Number);
const seedCount = Number(argument('seed-count', '2'));
assert(Number.isInteger(seedCount) && seedCount >= 1 && seedCount <= 8, '--seed-count must be from 1 to 8.');
const seeds = Array.from({ length: seedCount }, (_, index) => 20261218 + index);
const matchupFilter = argument('matchups', 'all').split(',');
const fixtureSeed = (seed, id) => [...id.replace(/-black-mirror$/, '')].reduce((value, char) => Math.imul(value ^ char.charCodeAt(0), 16777619) >>> 0, seed);
const mean = values => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
const round = value => value === null ? null : Number(value.toFixed(5));
const sourceFiles = ['lib/chess-engine.ts', 'lib/teddy-strength.ts', 'scripts/engine-test-harness.mjs', 'scripts/teddy-validation-fixtures.mjs', 'scripts/benchmark-teddy.mjs', 'public/engine/stockfish-19-lite-single.wasm'];
const sourceHashes = async () => Object.fromEntries(await Promise.all(sourceFiles.map(async file => [file, createHash('sha256').update(await readFile(resolve(root, file))).digest('hex')])));
const report = {
  generatedAt: new Date().toISOString(),
  phase,
  engine: 'Bundled Stockfish 19 lite single-thread WASM',
  interpretation: 'A small reproducible diagnostic suite for this app. Slider numbers are requested/approximate strengths, not measured human, FIDE, Chess.com, or Lichess ratings.',
  reproducibility: 'Fixed positions, paired colors, fixed node budgets, recorded seeds. Position RNG seeds are salted by base fixture and shared across levels/color mirrors; games use continuous per-player streams. Custom novice sampling is seeded. Native Stockfish UCI weakening uses internal clock-seeded randomness and is not bitwise reproducible.',
  oracle: 'Independent full-strength UCI client with fresh hash, common-root scores and typed mate/WDL. Same binary/evaluation as the app; does not use app labels, caches, or move selection.',
  levels, seeds, maxPlies, matchupFilter, failures: [],
  strengthProfiles: levels.map(getStrengthProfile), sourceSha256: await sourceHashes(),
};
const harness = await installNodeEngine();
const started = performance.now();
let oracle;

function meanInterval(values, seed = 73) {
  if (!values.length) return null;
  const random = seededRandom(seed);
  const samples = Array.from({ length: 2000 }, () => mean(values.map(() => values[Math.floor(random() * values.length)]))).sort((a, b) => a - b);
  return { low: round(samples[50]), high: round(samples[1949]), clusters: values.length,
    interpretation: 'Descriptive bootstrap across the fixed base-position groups; not a confidence interval for human Elo.' };
}

async function positionDiagnostics() {
  const engine = new KnightlineEngine();
  const cases = [];
  try {
    await engine.initialize();
    for (const fixture of strengthPositions) {
      const start = performance.now();
      const game = gameAt(fixture.fen, fixture.context);
      const legal = new Set(game.moves({ verbose: true }).map(uci));
      const selections = [];
      for (const elo of levels) for (const seed of seeds) {
        const before = performance.now();
        try {
          const effectiveSeed = fixtureSeed(seed, fixture.id);
          const move = await engine.chooseMove(fixture.fen, elo, { ...fixture.context, random: seededRandom(effectiveSeed) });
          assert(legal.has(move), `${fixture.id} ${elo}: ${move} is illegal`);
          selections.push({ elo, seed, effectiveSeed, move, milliseconds: Math.round(performance.now() - before) });
        } catch (error) {
          report.failures.push({ phase: 'positions', id: fixture.id, elo, seed, error: String(error) });
        }
      }
      const reference = await oracle.search(fixture.fen, { ...fixture.context, nodes: 350000, multiPV: 4 });
      const candidates = [...new Set([...reference.variations.map(row => row.move), ...selections.map(row => row.move)])];
      const comparison = await oracle.search(fixture.fen, { ...fixture.context, rootMoves: candidates, multiPV: candidates.length,
        nodes: Math.min(2800000, Math.max(850000, candidates.length * 180000)) });
      const best = comparison.variations[0];
      for (const selected of selections) {
        const row = comparison.variations.find(candidate => candidate.move === selected.move);
        assert(row, 'Every sampled move must receive a same-root reference score.');
        const bestExpected = expectedScore(best), actualExpected = expectedScore(row);
        selected.reference = { cp: row.cp, mate: row.mate, wdl: row.wdl };
        selected.expectedScoreLoss = bestExpected === null || actualExpected === null ? null : round(Math.max(0, bestExpected - actualExpected));
        selected.centipawnLoss = best.cp === null || row.cp === null ? null : Math.max(0, best.cp - row.cp);
        selected.balancedCentipawnLoss = best.cp === null || Math.abs(best.cp) > 250 || row.cp === null ? null : Math.min(600, Math.max(0, best.cp - row.cp));
      }
      cases.push({ id: fixture.id, theme: fixture.theme, fen: fixture.fen, context: fixture.context ?? null,
        side: game.turn(), referenceDepth: comparison.depth, referenceNodes: comparison.nodes,
        referenceBest: best, selections, milliseconds: Math.round(performance.now() - start) });
      console.log(JSON.stringify({ progress: 'position', id: fixture.id, depth: comparison.depth,
        lossByLevel: Object.fromEntries(levels.map(elo => [elo, round(mean(selections.filter(row => row.elo === elo && row.expectedScoreLoss !== null).map(row => row.expectedScoreLoss)))])) }));
    }
  } finally { engine.destroy(); }
  const all = cases.flatMap(item => item.selections);
  const summary = levels.map(elo => {
    const rows = all.filter(row => row.elo === elo), losses = rows.map(row => row.expectedScoreLoss).filter(value => value !== null);
    const cps = rows.map(row => row.balancedCentipawnLoss).filter(value => value !== null);
    return { elo, samples: rows.length, meanExpectedScoreLoss: round(mean(losses)), meanCappedCplInBalancedPositions: round(mean(cps)),
      balancedSamples: cps.length, outcomeErrorsAtLeast20Percent: losses.filter(value => value >= 0.2).length,
      meanChoiceMilliseconds: Math.round(mean(rows.map(row => row.milliseconds)) ?? 0) };
  });
  const adjacentComparisons = levels.slice(1).map((higher, index) => {
    const lower = levels[index], baseIds = [...new Set(cases.map(item => item.id.replace(/-black-mirror$/, '')))];
    const differences = baseIds.map(id => {
      const rows = cases.filter(item => item.id.replace(/-black-mirror$/, '') === id).flatMap(item => item.selections);
      const low = mean(rows.filter(row => row.elo === lower && row.expectedScoreLoss !== null).map(row => row.expectedScoreLoss));
      const high = mean(rows.filter(row => row.elo === higher && row.expectedScoreLoss !== null).map(row => row.expectedScoreLoss));
      return low === null || high === null ? null : low - high;
    }).filter(value => value !== null);
    return { lower, higher, meanLossImprovement: round(mean(differences)), descriptiveInterval: meanInterval(differences),
      interpretation: 'Positive means the higher setting lost less expected score in this sample. An interval crossing zero is inconclusive, not proof of equal strength.' };
  });
  return { cases, summary, adjacentComparisons };
}

async function oneGame(spec) {
  const engine = new KnightlineEngine();
  const opening = positionFromSan(spec.opening.san);
  const game = gameAt(opening.fen, opening.context);
  const moves = [...opening.context.playedMoves];
  const randomByColor = { w: seededRandom(spec.seed + (spec.strongColor === 'w' ? 100 : 200)), b: seededRandom(spec.seed + (spec.strongColor === 'b' ? 100 : 200)) };
  const began = performance.now();
  const record = { id: spec.id, lower: spec.lower, higher: spec.higher, strongColor: spec.strongColor, opening: spec.opening.id, seed: spec.seed };
  try {
    await engine.initialize();
    while (!game.isGameOver() && moves.length - opening.context.playedMoves.length < maxPlies) {
      const color = game.turn(), elo = color === spec.strongColor ? spec.higher : spec.lower;
      const move = await engine.chooseMove(game.fen(), elo, { playedMoves: moves, random: randomByColor[color] });
      assert(game.moves({ verbose: true }).some(candidate => uci(candidate) === move), `${spec.id}: illegal move ${move}`);
      game.move({ from: move.slice(0, 2), to: move.slice(2, 4), promotion: move[4] });
      moves.push(move);
    }
    if (game.isCheckmate()) {
      record.result = game.turn() === spec.strongColor ? 'higher-loss' : 'higher-win';
      record.higherScore = record.result === 'higher-win' ? 1 : 0;
    } else if (game.isDraw()) {
      record.result = 'draw'; record.higherScore = 0.5;
      record.drawReason = game.isStalemate() ? 'stalemate' : game.isThreefoldRepetition() ? 'threefold' : game.isInsufficientMaterial() ? 'insufficient material' : 'fifty-move rule';
    } else {
      record.result = 'censored-at-ply-limit'; record.higherScore = null;
    }
  } catch (error) {
    record.result = 'error'; record.higherScore = null; record.error = String(error);
    report.failures.push({ phase: 'games', id: spec.id, error: String(error) });
  } finally { engine.destroy(); }
  record.plies = moves.length; record.moves = moves; record.finalFen = game.fen(); record.pgn = game.pgn();
  record.milliseconds = Math.round(performance.now() - began);
  console.log(JSON.stringify({ progress: 'game', id: spec.id, result: record.result, plies: record.plies, milliseconds: record.milliseconds }));
  return record;
}

async function gameDiagnostics() {
  const allMatchups = [
    { lower: 200, higher: 800, openings: pairedOpenings },
    { lower: 800, higher: 1600, openings: pairedOpenings.slice(0, 1) },
    { lower: 1200, higher: 1320, openings: pairedOpenings.slice(1) },
    { lower: 1400, higher: 2400, openings: pairedOpenings },
  ];
  assert(matchupFilter.every(id => id === 'all' || allMatchups.some(pair => `${pair.lower}:${pair.higher}` === id)), 'Unknown --matchups pair.');
  const matchups = allMatchups.filter(pair => matchupFilter.includes('all') || matchupFilter.includes(`${pair.lower}:${pair.higher}`));
  const specs = matchups.flatMap(pair => pair.openings.flatMap((opening, j) => ['w','b'].map(strongColor => ({
    ...pair, opening, strongColor, seed: 8347 + allMatchups.indexOf(pair) * 31 + j,
    id: `${pair.lower}-vs-${pair.higher}-${opening.id}-higher-${strongColor}`,
  }))));
  const results = [];
  // Two independent games at a time; budgets are nodes, not a time-control race.
  for (let i = 0; i < specs.length; i += 2) results.push(...await Promise.all(specs.slice(i, i + 2).map(oneGame)));
  for (const record of results.filter(record => record.result === 'censored-at-ply-limit')) {
    const final = await oracle.search(record.finalFen, { playedMoves: record.moves, multiPV: 1, nodes: 200000 });
    const row = final.variations[0];
    record.finalReference = row ? { ...row, perspective: new Chess(record.finalFen).turn(), expectedScore: expectedScore(row) } : null;
    // This evaluation is deliberately not substituted for an actual game result.
  }
  const summary = matchups.map(pair => {
    const rows = results.filter(row => row.lower === pair.lower && row.higher === pair.higher);
    const complete = rows.filter(row => row.higherScore !== null);
    return { lower: pair.lower, higher: pair.higher, games: rows.length, completedGames: complete.length,
      higherWins: rows.filter(row => row.result === 'higher-win').length, draws: rows.filter(row => row.result === 'draw').length,
      higherLosses: rows.filter(row => row.result === 'higher-loss').length, censored: rows.filter(row => row.result === 'censored-at-ply-limit').length,
      completedScore: round(mean(complete.map(row => row.higherScore))),
      uncertainty: 'Only one or two color-swapped opening pairs. Too small for an Elo estimate or a statistically reliable ordering; read with position diagnostics. Censored games are excluded, not called draws.' };
  });
  return { games: results, summary };
}

try {
  oracle = await createReferenceEngine(harness);
  report.uciIdentification = oracle.identification.filter(line => /^id |^option name (?:UCI_Elo|UCI_LimitStrength|Skill Level|Threads|Hash)\b/.test(line));
  if (phase !== 'games') report.positions = await positionDiagnostics();
  if (phase !== 'positions') report.matchups = await gameDiagnostics();
  report.sourcesUnchangedDuringRun = JSON.stringify(report.sourceSha256) === JSON.stringify(await sourceHashes());
  if (!report.sourcesUnchangedDuringRun) report.failures.push({ phase: 'provenance', error: 'A measured source changed during this run; rerun before treating this as final evidence.' });
  report.elapsedSeconds = round((performance.now() - started) / 1000);
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ report: output, elapsedSeconds: report.elapsedSeconds, failures: report.failures.length,
    positionSummary: report.positions?.summary, matchupSummary: report.matchups?.summary }));
  if (report.failures.length) process.exitCode = 1;
} finally {
  await oracle?.close();
  await harness.uninstall();
}
