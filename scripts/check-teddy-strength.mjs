// Deterministic policy/contract checks. These fixtures are NOT an Elo calibration.
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { chooseTeddyMove, getStrengthProfile, STOCKFISH_ELO_FLOOR } from '../lib/teddy-strength.ts';

const moveText = move => move.from + move.to + (move.promotion ?? '');
const pv = (move, score, depth = 11, mate = null) => ({ move, score, depth, mate, line: [move] });
const analysis = variations => ({ bestMove: variations[0].move, score: variations[0].score, mate: variations[0].mate, depth: variations[0].depth, variations });
const starting = new Chess().fen();
const fixtureScores = {
  e2e4: 100, d2d4: 80, g1f3: 60, b1c3: 40, g2g3: 0, e2e3: -25,
  c2c3: -50, d2d3: -55, b2b3: -70, c2c4: -90, a2a3: -120, h2h3: -140,
  f2f4: -200, g1h3: -220, b1a3: -300, a2a4: -350, f2f3: -400,
  b2b4: -480, h2h4: -500, g2g4: -700,
};
function seeded(seed) {
  return () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 0x100000000; };
}
function fixtureSearch(scores = fixtureScores) {
  const calls = [];
  const search = async (fen, options) => {
    calls.push({ fen, ...options });
    const legal = new Chess(fen).moves({ verbose: true }).map(moveText);
    const moves = options.rootMoves ?? legal;
    const variations = moves.map(move => pv(move, scores[move] ?? 0, options.depth ?? 11)).sort((a, b) => b.score - a.score || a.move.localeCompare(b.move)).slice(0, options.multiPV ?? 1);
    return analysis(variations);
  };
  return { calls, search };
}

for (let elo = 200; elo <= 2400; elo++) {
  const profile = getStrengthProfile(elo);
  assert.equal(profile.elo, elo); assert.equal(profile.estimated, true); assert.ok(profile.description.length);
  if (elo < STOCKFISH_ELO_FLOOR) {
    assert.equal(profile.mode, 'beginner'); assert.equal(profile.nativeElo, null);
    const next = getStrengthProfile(Math.min(1319, elo + 1)).beginner;
    for (const key of ['temperature', 'ordinaryLossCap', 'oversightLossCap', 'oversightChance', 'catastropheLossCap']) assert.ok(profile.beginner[key] >= next[key]);
    assert.equal(profile.depth, 1, 'Novice preferences must not borrow the deep review scorer.');
  } else {
    assert.equal(profile.mode, 'native'); assert.equal(profile.nativeElo, elo);
    assert.ok(profile.depth >= profile.selectionDepth + 3); assert.ok(profile.nodes <= 500000);
  }
}
assert.equal(getStrengthProfile(2400).selectionDepth, 7);
assert.equal(getStrengthProfile(NaN).elo, 800); assert.equal(getStrengthProfile(-1).elo, 200); assert.equal(getStrengthProfile(9999).elo, 2400);
console.log('PASS: every displayed target has a bounded, explicit approximate profile; native floor and skill depth match SF19.');

const distributions = [];
for (const elo of [200, 400, 600, 800, 1000, 1200, 1319]) {
  const fixture = fixtureSearch(), profile = getStrengthProfile(elo);
  let totalLoss = 0, serious = 0;
  // A fixed two-dimensional quantile grid tests the exact policy distribution;
  // it avoids mistaking a lucky handful of RNG seeds for strength separation.
  for (let branch = 0; branch < 20; branch++) for (let choice = 0; choice < 20; choice++) {
    const values = [(branch + .5) / 20, (choice + .5) / 20];
    const move = await chooseTeddyMove(starting, elo, fixture.search, { random: () => values.shift() ?? .5 });
    const loss = 100 - fixtureScores[move]; totalLoss += loss; serious += loss >= 150 ? 1 : 0;
    const perceivedLoss = 100 - Math.max(-600, fixtureScores[move]);
    assert.ok(perceivedLoss <= profile.beginner.oversightLossCap);
  }
  const result = { elo, fixtureMeanLoss: +(totalLoss / 400).toFixed(2), fixtureSeriousErrorPercent: serious / 4 };
  distributions.push(result);
  assert.ok(fixture.calls.every(call => call.skill === 20 && !call.elo && call.clearHash && call.nodes > 0 && call.milliseconds === undefined));
  assert.ok(fixture.calls.every(call => call.multiPV <= 14));
}
for (let i = 1; i < distributions.length; i++) assert.ok(distributions[i].fixtureMeanLoss < distributions[i - 1].fixtureMeanLoss);
console.table(distributions);
assert.ok(distributions[0].fixtureMeanLoss > distributions.at(-1).fixtureMeanLoss * 1.5);
console.log('PASS: the same scored candidate fixture produces strictly ordered beginner error distributions, not uniformly random moves.');

for (const elo of [200, 800, 1200]) {
  const a = fixtureSearch(), b = fixtureSearch();
  assert.equal(await chooseTeddyMove(starting, elo, a.search, { random: seeded(4678) }), await chooseTeddyMove(starting, elo, b.search, { random: seeded(4678) }));
}
console.log('PASS: injected RNG reproduces beginner decisions.');

const perceptionFixture = fixtureSearch();
await chooseTeddyMove(starting, 1200, perceptionFixture.search, { random: seeded(4678) });
assert.deepEqual(perceptionFixture.calls.map(call => call.depth), [1, 1, 11]);
const misleadingDepth = async (fen, options) => {
  const search = fixtureSearch(options.depth === 1 ? fixtureScores : { ...fixtureScores, d2d4: 600 }).search;
  return search(fen, options);
};
// Even when a deeper analysis likes another move much more, a noncatastrophic
// shallow preference survives. This prevents the previously observed floor bug.
const choices = [.99, 0];
assert.equal(await chooseTeddyMove(starting, 1200, misleadingDepth, { random: () => choices.shift() ?? .5 }), 'e2e4');
console.log('PASS: novice ranking uses only shallow perception; a deep preference cannot turn a careful beginner move into a master choice.');

for (const elo of [1320, 1400, 2000, 2400]) {
  const fixture = fixtureSearch();
  const move = await chooseTeddyMove(starting, elo, fixture.search, { random: () => { throw new Error('Native Elo must use the native policy.'); } });
  assert.equal(move, 'e2e4'); assert.equal(fixture.calls.length, 1);
  assert.equal(fixture.calls[0].elo, elo); assert.equal(fixture.calls[0].clearHash, true);
  assert.ok(fixture.calls[0].nodes >= 100000 && fixture.calls[0].nodes <= 500000);
}
let retries = 0;
await chooseTeddyMove(starting, 2400, async (_fen, options) => {
  retries++;
  if (retries === 1) return analysis([pv('e2e4', 10, 3)]);
  assert.equal(options.nodes, 500000); return analysis([pv('e2e4', 10, 14)]);
});
assert.equal(retries, 2);
await assert.rejects(chooseTeddyMove(starting, 2400, async () => analysis([pv('e2e4', 10, 2)])), /finish this strength/);
console.log('PASS: native settings receive their real UCI target and enough depth; a truncated search is retried and never silently sold as completed.');

const forced = 'k6r/8/8/2b5/8/8/6R1/7K w - - 0 1';
assert.equal(await chooseTeddyMove(forced, 200, async () => { throw new Error('No search needed.'); }), 'g2h2');
const mate = new Chess(); for (const san of ['f3', 'e5', 'g4']) mate.move(san);
assert.equal(await chooseTeddyMove(mate.fen(), 200, async () => { throw new Error('A spotted mate does not need a search.'); }, { random: () => 0 }), 'd8h4');
const missed = fixtureSearch();
assert.notEqual(await chooseTeddyMove(mate.fen(), 200, missed.search, { random: () => .99 }), 'd8h4');
assert.ok(missed.calls.every(call => !call.rootMoves?.includes('d8h4')));
mate.move('Qh4#'); await assert.rejects(chooseTeddyMove(mate.fen(), 200, fixtureSearch().search), /finished/);
console.log('PASS: forced replies and terminal positions are handled; beginners can spot or miss mate without the scorer overriding the miss.');

const scholar = new Chess(); for (const san of ['e4', 'e5', 'Bc4', 'Nc6', 'Qh5']) scholar.move(san);
const afterNf6 = new Chess(scholar.fen()); afterNf6.move('Nf6'); afterNf6.move('Qxf7#'); assert.equal(afterNf6.isCheckmate(), true);
const mateThreatSearch = async (fen, options) => {
  const moves = options.rootMoves ?? new Chess(fen).moves({ verbose: true }).map(moveText);
  return analysis(moves.map(move => pv(move, move === 'g8f6' ? -99900 : 0, 11, move === 'g8f6' ? -1 : null)).sort((a, b) => b.score - a.score || a.move.localeCompare(b.move)).slice(0, options.multiPV ?? 1));
};
assert.equal(await chooseTeddyMove(scholar.fen(), 200, mateThreatSearch, { random: () => 0 }), 'g8f6');
const careful = [0, .5, .5];
assert.notEqual(await chooseTeddyMove(scholar.fen(), 1200, mateThreatSearch, { random: () => careful.shift() ?? .5 }), 'g8f6');
console.log('PASS: a plausible developing move can overlook Scholar’s Mate at beginner strength; the error is controlled rather than uniformly random.');

const progressed = new Chess(); progressed.move('e4');
const withHistory = fixtureSearch(); await chooseTeddyMove(progressed.fen(), 800, withHistory.search, { playedMoves: ['e2e4'], random: seeded(12) });
assert.ok(withHistory.calls.every(call => call.playedMoves?.join() === 'e2e4'));
await assert.rejects(chooseTeddyMove(starting, 800, fixtureSearch().search, { playedMoves: ['e2e4'] }), /does not match/);
const repeated = new Chess(); const repeats = ['g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6', 'f3g1', 'f6g8'];
for (const move of repeats) repeated.move({ from: move.slice(0, 2), to: move.slice(2, 4) });
assert.equal(repeated.isThreefoldRepetition(), true);
await assert.rejects(chooseTeddyMove(repeated.fen(), 800, fixtureSearch().search, { playedMoves: repeats }), /finished/);
console.log('PASS: complete history is forwarded, mismatches rejected, and threefold repetition is retained.');

await assert.rejects(chooseTeddyMove(starting, 800, async (_fen, options) => options.rootMoves
  ? analysis([pv(options.rootMoves[0], 10)]) : analysis([pv('e2e4', 10)])), /all candidate/);
console.log('PASS: missing candidate analysis is an explicit error, never a random legal fallback.');
