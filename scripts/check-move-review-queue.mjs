// Deterministic delayed-promise checks; no WASM, browser, or wall-clock sleeps.
import assert from 'node:assert/strict';
import { MoveReviewQueue } from '../lib/move-review-queue.ts';

const quick = { category: 'neutral', loss: 0, bestMove: 'e2e4', explanation: 'Quick estimate', depth: 10 };
const deep = { ...quick, category: 'good', explanation: 'Deeper result', depth: 22 };
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
async function tick() { for (let i = 0; i < 16; i++) await Promise.resolve(); }
function rig(boots = []) {
  const engines = [], calls = [], results = [], errors = [], notifications = [];
  const queue = new MoveReviewQueue({
    onPendingChange: jobs => notifications.push(jobs),
    createEngine: () => {
      const boot = boots[engines.length] ?? { promise: Promise.resolve() };
      const engine = {
        id: engines.length, destroyed: 0, initializing: 0, inFlight: 0,
        initialize() { this.initializing++; return boot.promise; },
        rateMove(beforeFen, uci, context, options) {
          this.inFlight++;
          assert.equal(this.inFlight, 1, 'Never dispatch a second job into an engine FIFO.');
          const reply = deferred();
          const call = { engine: this.id, beforeFen, uci, context, options, reply };
          calls.push(call);
          return this.initialize().then(() => reply.promise).finally(() => { this.inFlight--; });
        },
        // Deliberately allow zombie promises to settle later. Real termination
        // normally rejects them; the scheduler must be correct in either case.
        destroy() { this.destroyed++; },
      };
      engines.push(engine);
      return engine;
    },
  });
  const task = (key, options = {}) => ({
    key, beforeFen: `position-${key}`, uci: 'e2e4', context: {}, priority: 'live',
    onResult: rating => results.push({ key, rating }),
    onError: error => errors.push({ key, error }),
    ...options,
  });
  return { queue, task, engines, calls, results, errors, notifications };
}
async function resolve(call, rating = quick) { call.reply.resolve(rating); await tick(); }
async function reject(call, error = new Error('Review failed.')) { call.reply.reject(error); await tick(); }
let passed = 0;
async function test(name, body) {
  await body();
  passed++;
  console.log(`PASS: ${name}`);
}

await test('latest live quick first, while all older moves remain for idle backfill', async () => {
  const r = rig();
  r.queue.enqueue(r.task('a'));
  r.queue.enqueue(r.task('b'));
  r.queue.enqueue(r.task('history', { priority: 'history' }));
  r.queue.enqueue(r.task('c'));
  await tick();
  assert.deepEqual(r.calls.map(call => call.beforeFen), ['position-a']);
  await resolve(r.calls[0]);
  assert.equal(r.calls[1].beforeFen, 'position-c');
  await resolve(r.calls[1]);
  assert.equal(r.calls[2].beforeFen, 'position-b');
  await resolve(r.calls[2]);
  assert.equal(r.calls[3].beforeFen, 'position-history');
  await resolve(r.calls[3]);
  assert.deepEqual(r.results.map(row => row.key), ['a', 'c', 'b', 'history']);
  assert.deepEqual(r.notifications.at(-1), []);
  assert.equal(r.engines.length, 1);
  r.queue.destroy();
});

await test('same-depth duplicates replace callbacks without adding engine work', async () => {
  const r = rig(), delivered = [];
  r.queue.enqueue(r.task('a', { onResult: () => delivered.push('old-a') }));
  r.queue.enqueue(r.task('b', { onResult: () => delivered.push('old-b') }));
  r.queue.enqueue(r.task('a', { onResult: () => delivered.push('new-a') }));
  r.queue.enqueue(r.task('b', { onResult: () => delivered.push('new-b') }));
  assert.equal(r.calls.length, 1);
  await resolve(r.calls[0]);
  await resolve(r.calls[1]);
  assert.deepEqual(delivered, ['new-a', 'new-b']);
  assert.equal(r.calls.length, 2);
  r.queue.destroy();
});

await test('a quick result cannot overwrite a newer deep request or its completed result', async () => {
  const r = rig(), delivered = [];
  r.queue.enqueue(r.task('a', { onResult: () => delivered.push('old-quick') }));
  r.queue.enqueue(r.task('a', { deep: true, onResult: rating => delivered.push(rating.explanation) }));
  r.queue.enqueue(r.task('a', { onResult: () => delivered.push('late-quick') }));
  assert.deepEqual(r.notifications.at(-1), [{ key: 'a', deep: true }]);
  await resolve(r.calls[0]);
  assert.deepEqual(delivered, []);
  assert.equal(r.calls[1].options.deep, true);
  await resolve(r.calls[1], deep);
  r.queue.enqueue(r.task('a', { onResult: () => delivered.push('after-deep-quick') }));
  await tick();
  assert.deepEqual(delivered, ['Deeper result']);
  assert.equal(r.calls.length, 2);
  assert.equal(r.engines.length, 1, 'An active bounded quick search need not be terminated.');
  r.queue.destroy();
});

await test('live quick preempts deep, preserves deep for idle completion, and ignores its zombie result', async () => {
  const r = rig();
  r.queue.enqueue(r.task('deep', { deep: true, priority: 'history' }));
  r.queue.enqueue(r.task('history', { priority: 'history' }));
  assert.equal(r.engines.length, 1, 'History work does not preempt a deep request.');
  r.queue.enqueue(r.task('live'));
  r.queue.enqueue(r.task('latest'));
  await tick();
  assert.equal(r.engines[0].destroyed, 1);
  assert.equal(r.calls[1].beforeFen, 'position-live');
  await resolve(r.calls[1]);
  assert.equal(r.calls[2].beforeFen, 'position-latest');
  // The retired deep finishes while another quick request owns the worker.
  await resolve(r.calls[0], deep);
  assert.equal(r.calls.length, 3);
  assert(r.notifications.at(-1).some(job => job.key === 'latest'));
  assert.deepEqual(r.results.map(row => row.key), ['live']);
  await resolve(r.calls[2]);
  assert.equal(r.calls[3].beforeFen, 'position-deep');
  assert.equal(r.calls[3].engine, 1);
  await resolve(r.calls[3], deep);
  assert.equal(r.calls[4].beforeFen, 'position-history');
  await resolve(r.calls[4]);
  assert.deepEqual(r.results.map(row => row.key), ['live', 'latest', 'deep', 'history']);
  assert.equal(r.errors.length, 0);
  assert(r.notifications.every(jobs => new Set(jobs.map(job => job.key)).size === jobs.length));
  r.queue.destroy();
});

await test('cancelAll suppresses old callbacks, flushes queued work, warms a reusable replacement', async () => {
  const r = rig();
  r.queue.enqueue(r.task('a'));
  r.queue.enqueue(r.task('b'));
  r.queue.cancelAll();
  await tick();
  assert.deepEqual(r.notifications.at(-1), []);
  assert.equal(r.engines[0].destroyed, 1);
  assert.equal(r.engines.length, 2);
  r.queue.enqueue(r.task('c'));
  await reject(r.calls[0]);
  assert.equal(r.errors.length, 0);
  assert.deepEqual(r.notifications.at(-1), [{ key: 'c', deep: false }]);
  assert.deepEqual(r.calls.map(call => call.beforeFen), ['position-a', 'position-c']);
  await resolve(r.calls[1]);
  assert.deepEqual(r.results.map(row => row.key), ['c']);
  r.queue.cancelAll();
  assert.equal(r.engines[1].destroyed, 0, 'An idle worker survives a new-game reset.');
  r.queue.destroy();
});

await test('destroy is permanent and late fulfillment cannot create work or callbacks', async () => {
  const r = rig();
  r.queue.enqueue(r.task('a'));
  r.queue.destroy();
  r.queue.enqueue(r.task('b'));
  r.queue.cancelAll();
  await resolve(r.calls[0]);
  await assert.rejects(r.queue.initialize(), /closed/);
  assert.equal(r.calls.length, 1);
  assert.equal(r.engines.length, 1);
  assert.equal(r.engines[0].destroyed, 1);
  assert.equal(r.results.length + r.errors.length, 0);
  assert.deepEqual(r.notifications.at(-1), []);
});

await test('a failed review reports once and the next pending request still runs', async () => {
  const r = rig();
  r.queue.enqueue(r.task('a'));
  r.queue.enqueue(r.task('b'));
  await reject(r.calls[0]);
  assert.deepEqual(r.errors.map(row => row.key), ['a']);
  assert.equal(r.calls[1].beforeFen, 'position-b');
  await resolve(r.calls[1]);
  assert.deepEqual(r.results.map(row => row.key), ['b']);
  assert.deepEqual(r.notifications.at(-1), []);
  r.queue.destroy();
});

await test('position/history context is snapshotted at enqueue', async () => {
  const r = rig();
  r.queue.enqueue(r.task('a'));
  const context = { startFen: 'start', playedMoves: ['e2e4'] };
  r.queue.enqueue(r.task('b', { context }));
  context.startFen = 'changed';
  context.playedMoves.push('e7e5');
  await resolve(r.calls[0]);
  assert.deepEqual(r.calls[1].context, { startFen: 'start', playedMoves: ['e2e4'] });
  await resolve(r.calls[1]);
  r.queue.destroy();
});

await test('an idle warm-up survives cancelAll, avoiding a cold first move', async () => {
  const boot = deferred(), r = rig([boot]);
  const initialized = r.queue.initialize();
  r.queue.cancelAll();
  assert.equal(r.engines.length, 1);
  assert.equal(r.engines[0].destroyed, 0);
  boot.resolve();
  await initialized;
  r.queue.enqueue(r.task('a'));
  await resolve(r.calls[0]);
  assert.equal(r.engines.length, 1);
  r.queue.destroy();
});

await test('a retired initialization cannot reset a new worker or release its active job', async () => {
  const oldBoot = deferred(), r = rig([oldBoot]);
  const initialized = r.queue.initialize().catch(error => error);
  await tick();
  r.queue.enqueue(r.task('old'));
  r.queue.cancelAll();
  r.queue.enqueue(r.task('new'));
  oldBoot.reject(new Error('Old worker boot failed.'));
  assert.equal((await initialized).name, 'AbortError');
  await tick();
  assert.equal(r.engines[1].destroyed, 0);
  assert.deepEqual(r.notifications.at(-1), [{ key: 'new', deep: false }]);
  assert.equal(r.errors.length, 0);
  await resolve(r.calls[1]);
  assert.deepEqual(r.results.map(row => row.key), ['new']);
  r.queue.destroy();
});

await test('failed explicit warm-up can be retried with a fresh engine', async () => {
  const boot = deferred(), r = rig([boot]);
  const first = r.queue.initialize();
  boot.reject(new Error('Warm-up failed.'));
  await assert.rejects(first, /Warm-up failed/);
  assert.equal(r.engines[0].destroyed, 1);
  await r.queue.initialize();
  r.queue.enqueue(r.task('a'));
  await resolve(r.calls[0]);
  assert.equal(r.calls[0].engine, 1);
  assert.equal(r.results.length, 1);
  r.queue.destroy();
});

await test('later warm-up reaches an engine that may have reset itself after a review deadline', async () => {
  const r = rig();
  await r.queue.initialize();
  r.queue.enqueue(r.task('a'));
  await reject(r.calls[0], new Error('Review deadline exceeded.'));
  const before = r.engines[0].initializing;
  await r.queue.initialize();
  assert.equal(r.engines[0].initializing, before + 1);
  r.queue.destroy();
});

await test('reusing a key for another position cannot apply the old position’s rating', async () => {
  const r = rig();
  r.queue.enqueue(r.task('same', { beforeFen: 'old', deep: true }));
  r.queue.enqueue(r.task('same', { beforeFen: 'new' }));
  await resolve(r.calls[0], deep);
  assert.equal(r.results.length, 0);
  assert.equal(r.calls[1].beforeFen, 'new');
  await resolve(r.calls[1]);
  assert.deepEqual(r.results.map(row => row.rating.explanation), ['Quick estimate']);
  r.queue.destroy();
});

await test('result callbacks may enqueue work without an old completion clearing the new run', async () => {
  const r = rig();
  r.queue.enqueue(r.task('a', { onResult: () => r.queue.enqueue(r.task('b')) }));
  await resolve(r.calls[0]);
  assert.equal(r.calls.length, 2);
  assert.equal(r.calls[1].beforeFen, 'position-b');
  assert.deepEqual(r.notifications.at(-1), [{ key: 'b', deep: false }]);
  await resolve(r.calls[1]);
  assert.deepEqual(r.results.map(row => row.key), ['b']);
  r.queue.destroy();
});

await test('a callback exception does not wedge pending reviews', async () => {
  const r = rig(), logged = [], previous = console.error;
  console.error = (...args) => logged.push(args);
  try {
    r.queue.enqueue(r.task('a', { onResult: () => { throw new Error('UI callback failed.'); } }));
    r.queue.enqueue(r.task('b'));
    await resolve(r.calls[0]);
    await resolve(r.calls[1]);
    assert.equal(logged.length, 1);
    assert.deepEqual(r.results.map(row => row.key), ['b']);
    assert.equal(r.errors.length, 0, 'A UI callback failure is not misreported as an engine error.');
  } finally { console.error = previous; r.queue.destroy(); }
});

await test('canceling from a pending notification prevents dispatch altogether', async () => {
  let queue, created = 0, delivered = 0;
  queue = new MoveReviewQueue({
    createEngine: () => { created++; throw new Error('Must never dispatch.'); },
    onPendingChange: jobs => { if (jobs.length) queue.cancelAll(); },
  });
  queue.enqueue({ key: 'a', beforeFen: 'a', uci: 'e2e4', context: {}, onResult: () => delivered++, onError: () => delivered++ });
  await tick();
  assert.equal(created, 0);
  assert.equal(delivered, 0);
  queue.destroy();
});

console.log(`Completed ${passed} move-review scheduler scenarios.`);
