import { KnightlineEngine } from './chess-engine.ts';
import type { MoveRating, RatingContext } from './chess-rating.ts';

/** rateMove initializes itself, as KnightlineEngine does, so its deadline includes boot. */
export type MoveReviewEngine = Pick<KnightlineEngine, 'initialize' | 'rateMove' | 'destroy'>;
export type PendingMoveReview = { key: string; deep: boolean };
export type MoveReviewTask = {
  key: string;
  beforeFen: string;
  uci: string;
  context: RatingContext;
  deep?: boolean;
  priority?: 'live' | 'history';
  onResult: (rating: MoveRating) => void;
  onError: (error: Error) => void;
};
type Job = Omit<MoveReviewTask, 'deep' | 'priority'> & {
  deep: boolean;
  priority: 'live' | 'history';
  fingerprint: string;
  order: number;
};
type Run = { job: Job; epoch: number };
type QueueOptions = {
  onPendingChange: (jobs: PendingMoveReview[]) => void;
  createEngine?: () => MoveReviewEngine;
};

function canceled() {
  const error = new Error('Move review was canceled.');
  error.name = 'AbortError';
  return error;
}
function asError(error: unknown) {
  return error instanceof Error ? error : new Error(String(error));
}
function fingerprint(task: MoveReviewTask) {
  return JSON.stringify([task.beforeFen, task.uci, task.context.startFen ?? null, task.context.playedMoves ?? null]);
}

/**
 * One dispatched review, with the latest live quick rank ahead of idle backfill.
 * This queue never owns the board or the opponent's worker. A worker replacement
 * invalidates its old run before termination, including late successful results.
 */
export class MoveReviewQueue {
  private readonly jobs = new Map<string, Job>();
  private readonly completedDeep = new Map<string, string>();
  private readonly createEngine: () => MoveReviewEngine;
  private readonly onPendingChange: QueueOptions['onPendingChange'];
  private engine: MoveReviewEngine | null = null;
  private initialization: Promise<void> | null = null;
  private workerGeneration = 0;
  private active: Run | null = null;
  private epoch = 0;
  private order = 0;
  private disposed = false;

  constructor({ onPendingChange, createEngine }: QueueOptions) {
    this.onPendingChange = onPendingChange;
    this.createEngine = createEngine ?? (() => new KnightlineEngine());
  }

  /** Optional warm-up; regular review dispatch also initializes the engine. */
  initialize(): Promise<void> {
    if (this.disposed) return Promise.reject(new Error('The move-review queue has been closed.'));
    let engine: MoveReviewEngine;
    try { engine = this.getEngine(); } catch (error) { return Promise.reject(asError(error)); }
    if (this.initialization) return this.initialization;
    const generation = this.workerGeneration;
    const current = () => !this.disposed && this.engine === engine && this.workerGeneration === generation;
    const attempt = Promise.resolve().then(() => {
      if (!current()) throw canceled();
      return engine.initialize();
    }).then(() => {
      if (!current()) throw canceled();
    }, error => {
      if (!current()) throw canceled();
      // A failed warm-up must not poison future attempts or reset a newer worker.
      this.replaceWorker();
      throw asError(error);
    });
    this.initialization = attempt;
    const release = () => { if (this.initialization === attempt) this.initialization = null; };
    // Deduplicate only an in-progress warm-up. The underlying engine can reset
    // its own worker after a deadline, so later initialize calls must reach it.
    void attempt.then(release, release);
    return attempt;
  }

  enqueue(task: MoveReviewTask): void {
    if (this.disposed) return;
    const identity = fingerprint(task), deep = !!task.deep;
    const priority = task.priority ?? 'history';
    const existing = this.jobs.get(task.key);
    if (existing?.fingerprint === identity) {
      // Background quick work must not supersede an explicit deeper request.
      if (existing.deep && !deep) return;
      if (existing.deep === deep) {
        existing.onResult = task.onResult;
        existing.onError = task.onError;
        if (!deep && priority === 'live') {
          if (existing.priority !== 'live') existing.order = ++this.order;
          existing.priority = 'live';
          this.prioritizeLive(existing);
        }
        this.notify();
        this.pump();
        return;
      }
      // Replacing a running quick job suppresses its result; its bounded search
      // can finish normally before the deeper request is dispatched.
    } else if (!existing && !deep && this.completedDeep.get(task.key) === identity) {
      return;
    }
    if (this.completedDeep.get(task.key) !== identity) this.completedDeep.delete(task.key);
    const job: Job = {
      ...task, deep, priority, fingerprint: identity, order: ++this.order,
      context: { ...task.context, playedMoves: task.context.playedMoves ? [...task.context.playedMoves] : undefined },
    };
    this.jobs.set(job.key, job);
    if (!deep && priority === 'live') this.prioritizeLive(job);
    this.notify();
    this.pump();
  }

  /** Flush work without task callbacks; keep a safe idle/warming worker reusable. */
  cancelAll(): void {
    if (this.disposed) return;
    const hadActiveWork = this.active !== null;
    this.epoch++;
    this.active = null;
    this.jobs.clear();
    this.completedDeep.clear();
    if (hadActiveWork) this.replaceWorker();
    this.notify();
    // Hide replacement boot latency before the next live move. Failure is retried
    // by the next real request, which owns its own error callback.
    if (hadActiveWork) void this.initialize().catch(() => undefined);
  }

  destroy(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.epoch++;
    this.active = null;
    this.jobs.clear();
    this.completedDeep.clear();
    this.replaceWorker();
    this.notify();
  }

  private getEngine(): MoveReviewEngine {
    if (!this.engine) this.engine = this.createEngine();
    return this.engine;
  }

  private replaceWorker(): void {
    const previous = this.engine;
    this.engine = null;
    this.initialization = null;
    this.workerGeneration++;
    try { previous?.destroy(); } catch (error) { this.reportCallbackError(error); }
  }

  private prioritizeLive(job: Job): void {
    // Older live moves remain available as idle history work; a fast player
    // should not leave a FIFO of obsolete live badges in front of the latest one.
    for (const other of this.jobs.values()) {
      if (other !== job && other !== this.active?.job && !other.deep && other.priority === 'live') other.priority = 'history';
    }
    if (this.active?.job.deep) {
      // The deep job remains in jobs. Its replacement run gets a new identity.
      this.active = null;
      this.replaceWorker();
    }
  }

  private orderedJobs(): Job[] {
    const tier = (job: Job) => !job.deep && job.priority === 'live' ? 0 : job.deep ? 1 : 2;
    return [...this.jobs.values()].sort((a, b) => tier(a) - tier(b)
      || (tier(a) === 0 ? b.order - a.order : a.order - b.order));
  }

  private notify(): void {
    const jobs = this.orderedJobs();
    const active = this.active?.job;
    if (active && this.jobs.get(active.key) === active) {
      const index = jobs.indexOf(active);
      if (index > 0) jobs.unshift(...jobs.splice(index, 1));
    }
    try { this.onPendingChange(jobs.map(({ key, deep }) => ({ key, deep }))); }
    catch (error) { this.reportCallbackError(error); }
  }

  private pump(): void {
    if (this.disposed || this.active || !this.jobs.size) return;
    const run: Run = { job: this.orderedJobs()[0], epoch: this.epoch };
    this.active = run;
    void this.execute(run);
  }

  private current(run: Run): boolean {
    return !this.disposed && run.epoch === this.epoch && this.active === run;
  }

  private async execute(run: Run): Promise<void> {
    let result: MoveRating;
    try {
      // Do not await initialize separately: rateMove's request-wide deadline
      // includes its own boot, and the engine never receives a second queued job.
      const engine = this.getEngine();
      result = await engine.rateMove(run.job.beforeFen, run.job.uci, run.job.context, { deep: run.job.deep });
    } catch (error) {
      this.finish(run, { error: asError(error) });
      return;
    }
    this.finish(run, { result });
  }

  private finish(run: Run, outcome: { result: MoveRating } | { error: Error }): void {
    if (!this.current(run)) return;
    const job = run.job, wanted = this.jobs.get(job.key) === job;
    this.active = null;
    if (wanted) {
      this.jobs.delete(job.key);
      if ('result' in outcome && job.deep) this.completedDeep.set(job.key, job.fingerprint);
      try {
        if ('result' in outcome) job.onResult(outcome.result);
        else job.onError(outcome.error);
      } catch (error) { this.reportCallbackError(error); }
    }
    // Callbacks may cancel the queue or enqueue a new run. These operations only
    // inspect current state; an old completion cannot release that newer run.
    this.notify();
    this.pump();
  }

  private reportCallbackError(error: unknown): void {
    console.error('Move review callback failed.', error);
  }
}
