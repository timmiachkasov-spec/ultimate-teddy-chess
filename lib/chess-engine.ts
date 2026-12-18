import { Chess, type Move } from "chess.js";
import { classifyMove, scoreFromUci, type Analysis, type MoveRating, type RatingContext, type PrincipalVariation } from "./chess-rating.ts";
export { classifyMove, scoreFromUci, centipawnLoss } from "./chess-rating.ts";
export type { Analysis, MoveRating, RatingContext, RatingCategory, PrincipalVariation } from "./chess-rating.ts";
import {chooseTeddyMove,type StrengthContext} from "./teddy-strength.ts";

/** Local, single-threaded Stockfish. Positions and moves stay in this browser. */
const ENGINE_URL = "/engine/stockfish-19-lite-single.js";
const MATE_SCORE = 100_000;
const QUICK_REVIEW_MS = 900;
const DEEP_REVIEW_MS = 4_000;
const REVIEW_STOP_GRACE_MS = 150;
type SearchOptions = {multiPV?:number;milliseconds?:number;depth?:number;elo?:number;skill?:number;nodes?:number;rootMoves?:string[];clearHash?:boolean;playedMoves?:readonly string[];startFen?:string;reviewDeadline?:number};
export type ReviewOptions={deep?:boolean};
type ReviewBudget={deep:boolean;deadline:number};
type Pending = {line:(line:string)=>void;fail:(error:Error)=>void};
const now=()=>performance.now();
function reviewTimeout(){return new Error('This review reached its time limit. You can try Analyze deeper.');}
function reviewTimeRemaining(deadline:number,maximum=Infinity){
 const remaining=Math.floor(Math.min(maximum,deadline-now()));
 if(remaining<=0)throw reviewTimeout();
 return remaining;
}
function uci(move:Move):string{return move.from+move.to+(move.promotion||"");}
function playUci(game:Chess,move:string):Move{
 if(!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(move))throw new Error("The engine returned an invalid move.");
 return game.move({from:move.slice(0,2),to:move.slice(2,4),promotion:move[4]});
}

/** Restore history as well as the board, so repetition can affect evaluation. */
function preparePosition(fen:string,context?:{playedMoves?:readonly string[];startFen?:string}){
 const expected=new Chess(fen).fen();
 if(!context?.playedMoves)return {game:new Chess(expected),command:`position fen ${expected}`};
 const game=new Chess(context.startFen);
 for(const move of context.playedMoves)playUci(game,move);
 if(game.fen()!==expected)throw new Error("This move history does not match the board. Please reload the game.");
 const origin=context.startFen?`fen ${new Chess(context.startFen).fen()}`:'startpos';
 return {game,command:`position ${origin}${context.playedMoves.length?` moves ${context.playedMoves.join(' ')}`:''}`};
}
function historyKey(fen:string,context?:RatingContext){return `${fen}|${context?.startFen??''}|${context?.playedMoves?.join(' ')??''}`;}
function snapshotContext(context?:RatingContext):RatingContext|undefined{return context?{...context,playedMoves:context.playedMoves?[...context.playedMoves]:undefined}:undefined;}
function needsBoundaryReview(rating:MoveRating):boolean{
 const impact=rating.decisionImpact;
 return impact!==undefined&&[5,10,15].some(threshold=>Math.abs(impact-threshold)<=1.5);
}

export class KnightlineEngine {
  private worker: Worker | null = null;
  private initialization: Promise<void> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private pending: Pending | null = null;
  private disposed = false;
  private cache = new Map<string, Analysis>();
  private comparisons = new Map<string, Analysis>();

  initialize(): Promise<void> {
    if (this.disposed) return Promise.reject(new Error("The chess engine has been closed."));
    if (this.initialization) return this.initialization;
    this.initialization = this.boot().catch((error: unknown) => {
      this.worker?.terminate();
      this.worker = null;
      this.initialization = null;
      throw error;
    });
    return this.initialization;
  }

  private async boot(): Promise<void> {
    if (typeof Worker === "undefined") throw new Error("This browser does not support the chess engine. Please use a current browser.");
    const worker = new Worker(ENGINE_URL);
    this.worker = worker;
    worker.onmessage = (event: MessageEvent) => {
      // A late message from a timed-out worker must not finish its replacement's job.
      if(this.worker!==worker||this.disposed)return;
      if (typeof event.data !== "string") return;
      for (const line of event.data.split(/\r?\n/)) this.pending?.line(line.trim());
    };
    worker.onerror = () => {
      if(this.worker!==worker||this.disposed)return;
      const error = new Error("Teddy's chess engine could not load. Check your connection and try again.");
      this.abortWorker(error);
    };
    await this.commandUntil("uci", (line) => line === "uciok", 25_000);
    this.send("setoption name Hash value 32");
    this.send("setoption name Threads value 1");
    this.send("setoption name Ponder value false");
    await this.commandUntil("isready", (line) => line === "readyok", 10_000);
  }

  private send(command: string): void {
    if (this.disposed || !this.worker) throw new Error("The chess engine is unavailable. Please try again.");
    this.worker.postMessage(command);
  }

  private abortWorker(error:Error):void{
    const worker=this.worker,pending=this.pending;
    this.worker=null;this.initialization=null;this.pending=null;
    worker?.terminate();
    pending?.fail(error);
  }

  private commandUntil(command: string, done: (line: string) => boolean, timeout: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const finish = (error?: Error) => {
        clearTimeout(timer);
        this.pending = null;
        if (error) reject(error); else resolve();
      };
      const timer = setTimeout(() => {
        // A late readyok from a timed-out worker must never complete the next job.
        this.abortWorker(new Error("The chess engine took too long to respond. Please try again."));
      }, timeout);
      this.pending = { line: (line) => { if (done(line)) finish(); }, fail: finish };
      try { this.send(command); } catch (error) { finish(error as Error); }
    });
  }

  private enqueue<T>(job: () => Promise<T>,guard?:()=>void): Promise<T> {
    const run = this.queue.catch(() => undefined).then(async () => {
      if (this.disposed) throw new Error("The chess engine has been closed.");
      guard?.();
      await this.initialize();
      guard?.();
      return job();
    });
    this.queue = run;
    return run;
  }

  /** One deadline covers queueing, readiness, every review search and shutdown. */
  private review<T>(deep:boolean,job:(budget:ReviewBudget)=>Promise<T>):Promise<T>{
    const milliseconds=deep?DEEP_REVIEW_MS:QUICK_REVIEW_MS;
    const deadline=now()+milliseconds;
    let active=false,expired=false,settled=false;
    const guard=()=>{
      if(expired||now()>=deadline)throw reviewTimeout();
      active=true;
    };
    const run=this.enqueue(()=>job({deep,deadline}),guard);
    return new Promise<T>((resolve,reject)=>{
      const timer=setTimeout(()=>{
        if(settled)return;
        expired=true;settled=true;
        const error=reviewTimeout();
        // A queued review can expire without stopping a different active job.
        if(active)this.abortWorker(error);
        reject(error);
      },milliseconds+REVIEW_STOP_GRACE_MS);
      run.then(value=>{
        if(settled)return;
        settled=true;clearTimeout(timer);resolve(value);
      },error=>{
        if(settled)return;
        settled=true;clearTimeout(timer);reject(error);
      });
    });
  }

  analyze(fen:string,context?:RatingContext,options?:ReviewOptions):Promise<Analysis>{
    const copied=snapshotContext(context);
    return this.review(!!options?.deep,budget=>this.analyzeUnlocked(fen,copied,budget));
  }

  private async analyzeUnlocked(fen:string,context:RatingContext|undefined,budget:ReviewBudget,maximum=Infinity):Promise<Analysis>{
    const {deep,deadline}=budget;
    const key=`${deep?'deep':'quick'}|${historyKey(fen,context)}`;
    const cached=this.cache.get(key);
    if(cached)return cached;
    const searched=await this.search(fen,{
      multiPV:3,nodes:deep?2_200_000:650_000,depth:deep?25:21,
      milliseconds:reviewTimeRemaining(deadline,maximum),reviewDeadline:deadline,
      clearHash:true,...context,
    });
    const analysis={...searched,quickReview:!deep,boundaryReviewed:false};
    this.cache.set(key,analysis);
    if(this.cache.size>100)this.cache.delete(this.cache.keys().next().value!);
    return analysis;
  }

  rateMove(beforeFen:string,playedMove:string,context?:RatingContext,options?:ReviewOptions):Promise<MoveRating>{
    const ratingContext=snapshotContext(context);
    const deep=!!options?.deep;
    return this.review(deep,async budget=>{
      const {game}=preparePosition(beforeFen,ratingContext);
      playUci(game,playedMove);
      const assess=(analysis:Analysis):MoveRating=>{
        const played=analysis.variations.find(v=>v.move===playedMove);
        if(!played)throw new Error("The engine could not compare that move fairly. Please recheck it.");
        const opponentView:Analysis={bestMove:'',score:-played.score,mate:played.mate===null?null:-played.mate,depth:played.depth,variations:[]};
        return classifyMove(beforeFen,playedMove,analysis,opponentView,ratingContext);
      };
      const suffix=`${historyKey(beforeFen,ratingContext)}|${playedMove}`;
      const key=`${deep?'deep':'quick'}|${suffix}`;
      let comparison=this.comparisons.get(key);
      if(!comparison){
        const previousQuick=deep?this.comparisons.get(`quick|${suffix}`):undefined;
        let boundaryConfirmed=!!previousQuick&&needsBoundaryReview(assess(previousQuick));
        const reference=await this.analyzeUnlocked(beforeFen,ratingContext,budget,deep?1_500:300);
        const playedInReference=reference.variations.some(v=>v.move===playedMove);
        const confirmReferenceBoundary=deep&&playedInReference&&needsBoundaryReview(assess(reference));
        if(playedInReference&&!confirmReferenceBoundary)comparison=reference;
        else{
          const candidates=[...new Set([...reference.variations.map(v=>v.move),playedMove])];
          comparison=await this.search(beforeFen,{
            rootMoves:candidates,multiPV:candidates.length,
            nodes:deep?2_500_000:850_000,depth:deep?25:21,
            milliseconds:reviewTimeRemaining(budget.deadline),reviewDeadline:budget.deadline,
            clearHash:true,...ratingContext,
          });
          boundaryConfirmed=boundaryConfirmed||confirmReferenceBoundary;
        }
        // Live badges are deliberately provisional. Extra calculation is an
        // explicit review request, never a hidden third search after a move.
        comparison={...comparison,quickReview:!deep,boundaryReviewed:deep&&boundaryConfirmed};
        // The completed explicit comparison can itself land near a cutoff,
        // even when discovery and the prior quick estimate did not. Retain the
        // uncertainty margin for that actual deep comparison without searching again.
        if(deep&&needsBoundaryReview(assess(comparison)))comparison={...comparison,boundaryReviewed:true};
        this.comparisons.set(key,comparison);
        if(this.comparisons.size>120)this.comparisons.delete(this.comparisons.keys().next().value!);
      }
      return assess(comparison);
    });
  }

  chooseMove(fen:string,requestedElo:number,context?:StrengthContext):Promise<string>{
    const copied=context?{...context,playedMoves:context.playedMoves?[...context.playedMoves]:undefined}:undefined;
    return this.enqueue(()=>chooseTeddyMove(fen,requestedElo,(position,options)=>this.search(position,options),copied));
  }

  private async search(fen: string, options: SearchOptions): Promise<Analysis> {
    const isReview=options.reviewDeadline!==undefined;
    const {game,command}=preparePosition(fen,options);
    const legal = game.moves({ verbose: true });
    if (game.isGameOver()) return { bestMove: "", score: game.isCheckmate() ? -MATE_SCORE : 0, mate: game.isCheckmate() ? 0 : null, depth: 0, variations: [] };
    const legalUci = new Set(legal.map(uci));
    const rootMoves = options.rootMoves ? [...new Set(options.rootMoves)] : undefined;
    if (rootMoves && (!rootMoves.length || rootMoves.some((move) => !legalUci.has(move)))) throw new Error("The analysis candidates include an illegal move.");
    const multiPV = Math.min(rootMoves?.length ?? legal.length, options.multiPV || 1);
    this.send(`setoption name MultiPV value ${multiPV}`);
    this.send(`setoption name UCI_LimitStrength value ${options.elo ? "true" : "false"}`);
    this.send(`setoption name Skill Level value ${options.skill??20}`);
    if (options.elo) this.send(`setoption name UCI_Elo value ${Math.round(options.elo)}`);
    if (options.clearHash) this.send("setoption name Clear Hash");
    await this.commandUntil("isready", (line) => line === "readyok",
      isReview?Math.min(8_000,reviewTimeRemaining(options.reviewDeadline!)):8_000);
    const milliseconds=isReview?reviewTimeRemaining(options.reviewDeadline!,options.milliseconds??350):(options.milliseconds||350);
    this.send(command);

    return new Promise<Analysis>((resolve, reject) => {
      const iterations = new Map<number, PrincipalVariation[]>();
      let batch: PrincipalVariation[] = [];
      let settled = false;
      let limited=false;
      let searchedNodes=0;
      let killTimer: ReturnType<typeof setTimeout> | null = null;
      const cleanup = () => {
        clearTimeout(stopTimer);
        if (killTimer) clearTimeout(killTimer);
        this.pending = null;
      };
      const fail = (error: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      };
      // A stop first gives a busy worker a chance to deliver its legal bestmove. If it
      // still cannot finish, terminate it so a later job cannot consume a stale result.
      const stopTimer = setTimeout(() => {
        limited=true;
        try { this.send("stop"); } catch (error) { fail(error as Error); return; }
        killTimer = setTimeout(() => {
          this.abortWorker(isReview?reviewTimeout():new Error("Teddy's engine paused. Please retry the move."));
        }, isReview?REVIEW_STOP_GRACE_MS:4_000);
      }, isReview?milliseconds+25:options.nodes?15_000:Math.max(8_000, milliseconds * 8));
      this.pending = {
        fail,
        line: (line) => {
          if (settled) return;
          if (line.startsWith("info ") && /\bscore (cp|mate) /.test(line) && /\bpv /.test(line) && !/\b(lowerbound|upperbound)\b/.test(line)) {
            const score = line.match(/\bscore (cp|mate) (-?\d+)/);
            const depth = Number(line.match(/\bdepth (\d+)/)?.[1] || 0);
            const rank = Number(line.match(/\bmultipv (\d+)/)?.[1] || 1);
            searchedNodes=Math.max(searchedNodes,Number(line.match(/\bnodes (\d+)/)?.[1]||0));
            const pv = line.split(" pv ")[1]?.trim().split(/\s+/) || [];
            if (score && pv[0] && legalUci.has(pv[0])) {
              const variation: PrincipalVariation = { move: pv[0], score: scoreFromUci(score[1] as "cp" | "mate", Number(score[2])), mate: score[1] === "mate" ? Number(score[2]) : null, depth, line: pv };
              if (rank === 1) batch = [variation];
              else if (rank === batch.length + 1 && batch[0]?.depth === depth) batch.push(variation);
              else batch = [];
              // At a time cutoff UCI can mix the new PV 1 with older PV 2/3/etc.
              // Preserve only whole, distinct, same-depth batches; never combine
              // those unfinished scores into an apparent best-move advantage.
              if (batch.length === multiPV && new Set(batch.map((item) => item.move)).size === multiPV) {
                iterations.set(depth, [...batch]);
              }
            }
          }
          if (!line.startsWith("bestmove ")) return;
          const bestMove = line.split(/\s+/)[1];
          if (!legalUci.has(bestMove) || (rootMoves && !rootMoves.includes(bestMove))) { fail(new Error("The chess engine returned no legal move. Please retry.")); return; }
          const completed = [...iterations.entries()].sort((a, b) => b[0] - a[0]);
          const variations = completed[0]?.[1] || [];
          const first = variations[0];
          if (!first) { fail(new Error("The engine could not evaluate this position. Please retry.")); return; }
          settled = true;
          cleanup();
          // In weakened mode Stockfish may intentionally choose something other than PV 1.
          resolve({ bestMove: options.elo || (options.skill!==undefined&&options.skill<20) ? bestMove : first.move, score: first.score, mate: first.mate, depth: first.depth, variations, previousVariations: completed[1]?.[1],nodes:searchedNodes,targetDepth:options.depth,limited:limited||first.depth<12 });
        },
      };
      try {
        // Stockfish requires searchmoves to be last: it consumes all remaining tokens.
        const limits=options.nodes?`nodes ${Math.max(1,Math.floor(options.nodes))}${isReview?` movetime ${milliseconds}`:''}`:`movetime ${milliseconds}`;
        this.send(`go depth ${options.depth || 19} ${limits}${rootMoves ? ` searchmoves ${rootMoves.join(" ")}` : ""}`);
      } catch (error) { fail(error as Error); }
    });
  }

  destroy(): void {
    this.disposed = true;
    this.pending?.fail(new Error("The chess engine has been closed."));
    this.pending = null;
    this.worker?.terminate();
    this.worker = null;
    this.initialization = null;
    this.cache.clear();
    this.comparisons.clear();
  }
}
