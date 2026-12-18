// Compare the previous published chooser against this checkout at the same
// requested beginner level. The legacy module exists only under ignored /work.
// Run without other engine workloads: the published chooser used movetime.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { KnightlineEngine } from '../lib/chess-engine.ts';
import { getStrengthProfile } from '../lib/teddy-strength.ts';
import { installNodeEngine, createReferenceEngine, expectedScore, gameAt, seededRandom } from './engine-test-harness.mjs';
import { pairedOpenings, positionFromSan, uci } from './teddy-validation-fixtures.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, fallback) => process.argv.find(item => item.startsWith(`--${name}=`))?.split('=').slice(1).join('=') || fallback;
const elo = Number(arg('elo', '400'));
const maxPlies = Number(arg('max-plies', '140'));
// Pin the published v3 control. HEAD will advance when the new site is saved.
const baseline = arg('baseline', '96626ed944ceb2ecc64e8b95f4910b6b31a858f2');
assert(Number.isInteger(elo) && elo >= 200 && elo < 1320, 'Use a beginner Elo from 200 to 1319.');
const output = resolve(root, arg('output', `docs/validation/teddy-published-vs-current-${elo}.json`));
const sha256 = content => createHash('sha256').update(content).digest('hex');
const files = ['lib/chess-engine.ts', 'lib/teddy-strength.ts', 'scripts/compare-published-beginner.mjs', 'public/engine/stockfish-19-lite-single.wasm'];
const hashes = async () => Object.fromEntries(await Promise.all(files.map(async file => [file, sha256(await readFile(resolve(root, file)))])));
const revision = execFileSync('git', ['rev-parse', '--verify', `${baseline}^{commit}`], { cwd: root, encoding: 'utf8' }).trim();
const legacySource = execFileSync('git', ['show', `${revision}:lib/chess-engine.ts`], { cwd: root, encoding: 'utf8' });
await mkdir(join(root, 'work'), { recursive: true });
const temporary = await mkdtemp(join(root, 'work', 'published-chooser-'));
const legacyPath = join(temporary, 'legacy-engine.ts');
await writeFile(legacyPath, legacySource);
const { KnightlineEngine: PublishedEngine } = await import(pathToFileURL(legacyPath).href);
const harness = await installNodeEngine();
const report = {
  generatedAt: new Date().toISOString(), requestedElo: elo, maxAdditionalPlies: maxPlies,
  comparison: 'The exact chooser at the specified published baseline commit versus the current working tree, at the same requested slider setting.',
  interpretation: 'Two color-swapped games can expose a large practical difference; they cannot establish human Elo, a precise difficulty calibration, or statistically reliable superiority.',
  reproducibility: 'Fixed opening and per-player RNG seeds. Legacy Math.random is replaced only inside this isolated test, while its source stays exact. The published chooser uses wall-clock movetime, so results remain machine/load dependent. Current chooser uses fixed nodes. Run this script without other benchmark workloads.',
  old: { baselineRef: baseline, gitRevision: revision, sourceSha256: sha256(legacySource) },
  current: { profile: getStrengthProfile(elo), sourceSha256: await hashes() },
  games: [], failures: [],
};
const started = performance.now();
let oracle;

async function play(newColor) {
  const opening = positionFromSan(pairedOpenings[0].san);
  const game = gameAt(opening.fen, opening.context), moves = [...opening.context.playedMoves];
  const oldEngine = new PublishedEngine(), newEngine = new KnightlineEngine();
  const oldRandom = seededRandom(20261218 + 400), newRandom = seededRandom(20261218 + 401);
  const began = performance.now();
  const record = { id: `published-vs-current-${elo}-new-${newColor}`, newColor, opening: pairedOpenings[0].id,
    seeds: { published: 20261218 + 400, current: 20261218 + 401 } };
  try {
    await oldEngine.initialize();
    await newEngine.initialize();
    while (!game.isGameOver() && moves.length - opening.context.playedMoves.length < maxPlies) {
      let move;
      if (game.turn() === newColor) {
        move = await newEngine.chooseMove(game.fen(), elo, { playedMoves: moves, random: newRandom });
      } else {
        const originalRandom = Math.random;
        Math.random = oldRandom;
        try { move = await oldEngine.chooseMove(game.fen(), elo); }
        finally { Math.random = originalRandom; }
      }
      assert(game.moves({ verbose: true }).some(candidate => uci(candidate) === move), `${record.id}: illegal move ${move}`);
      game.move({ from: move.slice(0, 2), to: move.slice(2, 4), promotion: move[4] });
      moves.push(move);
    }
    if (game.isCheckmate()) {
      record.result = game.turn() === newColor ? 'published-win' : 'current-win';
    } else if (game.isDraw()) {
      record.result = 'draw';
      record.drawReason = game.isStalemate() ? 'stalemate' : game.isThreefoldRepetition() ? 'threefold' : game.isInsufficientMaterial() ? 'insufficient material' : 'fifty-move rule';
    } else record.result = 'censored-at-ply-limit';
  } catch (error) {
    record.result = 'error'; record.error = String(error);
    report.failures.push({ game: record.id, error: String(error) });
  } finally { oldEngine.destroy(); newEngine.destroy(); }
  record.plies = moves.length; record.moves = moves; record.pgn = game.pgn(); record.finalFen = game.fen();
  if (record.result === 'censored-at-ply-limit') {
    const analysis = await oracle.search(game.fen(), { playedMoves: moves, multiPV: 1, nodes: 250000 });
    const row = analysis.variations[0];
    record.finalReference = row ? { ...row, perspective: game.turn(), expectedScore: expectedScore(row) } : null;
  }
  record.milliseconds = Math.round(performance.now() - began);
  console.log(JSON.stringify({ progress: 'published-comparison', id: record.id, result: record.result, plies: record.plies, milliseconds: record.milliseconds }));
  return record;
}

try {
  oracle = await createReferenceEngine(harness);
  report.uciIdentification = oracle.identification.filter(line => /^id |^option name (?:UCI_Elo|UCI_LimitStrength|Skill Level|Threads|Hash)\b/.test(line));
  // Sequential games keep the legacy global random source isolated and avoid
  // deliberately underfunding its old wall-clock budget with another game.
  for (const color of ['w', 'b']) report.games.push(await play(color));
  report.summary = {
    games: report.games.length,
    publishedWins: report.games.filter(game => game.result === 'published-win').length,
    currentWins: report.games.filter(game => game.result === 'current-win').length,
    draws: report.games.filter(game => game.result === 'draw').length,
    censored: report.games.filter(game => game.result === 'censored-at-ply-limit').length,
  };
  report.sourcesUnchangedDuringRun = JSON.stringify(report.current.sourceSha256) === JSON.stringify(await hashes());
  if (!report.sourcesUnchangedDuringRun) report.failures.push({ error: 'Measured source changed during this run.' });
  report.elapsedSeconds = Number(((performance.now() - started) / 1000).toFixed(3));
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ report: output, summary: report.summary, failures: report.failures.length, elapsedSeconds: report.elapsedSeconds }));
  if (report.failures.length) process.exitCode = 1;
} finally {
  await oracle?.close();
  await harness.uninstall();
  await rm(temporary, { recursive: true, force: true });
}
