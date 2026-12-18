// Targeted regression for the reported "developing a knight was a semi-blunder".
// Uses the exact shipped WASM and the standard review budget used during play.
// Four positions, six routine knight moves, and one real tactical counterexample.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';
import { KnightlineEngine } from '../lib/chess-engine.ts';
import { RATING_VERSION } from '../lib/chess-rating.ts';
import { installNodeEngine } from './engine-test-harness.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const negative = new Set(['mistake', 'semi-blunder', 'blunder']);
const positions = [
  { id: 'initial-white', prior: [], moves: ['g1f3', 'b1c3'] },
  { id: 'after-e4-black', prior: ['e2e4'], moves: ['b8c6', 'g8f6'] },
  { id: 'after-d4-black', prior: ['d2d4'], moves: ['b8c6', 'g8f6'] },
  {
    id: 'scholars-mate-threat-black',
    prior: ['e2e4', 'e7e5', 'f1c4', 'b8c6', 'd1h5'],
    moves: ['g8f6'],
    losesToMate: true,
  },
];
const records = [];
const failures = [];
const harness = await installNodeEngine();
const engine = new KnightlineEngine();
try {
  await engine.initialize();
  for (const fixture of positions) {
    const game = new Chess();
    for (const move of fixture.prior) game.move({ from: move.slice(0, 2), to: move.slice(2, 4), promotion: move[4] });
    for (const move of fixture.moves) {
      const began = performance.now();
      let rating;
      try {
        rating = await engine.rateMove(game.fen(), move, { playedMoves: fixture.prior });
        assert.equal(rating.version, RATING_VERSION);
        assert.equal(rating.development?.piece, 'knight', 'First development must remain recorded even when quality is bad.');
        if (fixture.losesToMate) {
          const after = new Chess(game.fen());
          after.move({ from: move.slice(0, 2), to: move.slice(2, 4) });
          after.move('Qxf7#');
          assert(after.isCheckmate(), 'Counterexample must really allow mate on the next move.');
          assert.equal(rating.category, 'blunder', rating.explanation);
          assert.equal(rating.quality, 'blunder', rating.explanation);
          assert.equal(rating.playedLine?.[1], 'Qxf7#', 'Explanation must show the concrete mate reply.');
        } else {
          assert(!negative.has(rating.category), `Routine development received ${rating.category}: ${rating.explanation}`);
          assert(!negative.has(rating.quality), `Routine development received negative secondary quality: ${rating.explanation}`);
        }
        const row = { position: fixture.id, prior: fixture.prior, move, pass: true, milliseconds: Math.round(performance.now() - began), ...rating };
        records.push(row);
        console.log(JSON.stringify(row));
      } catch (error) {
        const row = { position: fixture.id, prior: fixture.prior, move, pass: false, error: String(error), milliseconds: Math.round(performance.now() - began), ...rating };
        records.push(row);
        failures.push(row);
        console.log(JSON.stringify(row));
      }
    }
  }
} finally {
  engine.destroy();
  await harness.uninstall();
}
const report = {
  ratingVersion: RATING_VERSION,
  engine: 'Bundled Stockfish 19 lite single-thread WASM',
  review: 'Standard live-game review, no deep-review override',
  scope: 'Four positions; six normal knight moves and one move allowing immediate checkmate. This does not claim that every developing move is good.',
  passed: records.length - failures.length,
  failed: failures.length,
  records,
};
const output = resolve(root, 'docs/validation/knight-development-results.json');
await mkdir(dirname(output), { recursive: true });
await writeFile(output, JSON.stringify(report, null, 2) + '\n');
console.log(`Knight development: ${report.passed} passed, ${report.failed} failed. Report: ${output}`);
if (failures.length) process.exitCode = 1;
