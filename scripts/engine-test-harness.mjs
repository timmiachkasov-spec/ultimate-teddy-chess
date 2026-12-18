// Test-only adapter for the exact browser WASM shipped with the app.
// Every process uses an isolated temporary directory and is killed on uninstall.
import { spawn } from 'node:child_process';
import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const binary = 'stockfish-19-lite-single';
const toUci = move => move.from + move.to + (move.promotion || '');

export function seededRandom(seed = 1) {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

export async function installNodeEngine({ root = projectRoot, onCommand } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'teddy-wasm-check-'));
  await Promise.all([
    copyFile(join(root, `public/engine/${binary}.js`), join(directory, `${binary}.js`)),
    copyFile(join(root, `public/engine/${binary}.wasm`), join(directory, `${binary}.wasm`)),
    writeFile(join(directory, 'package.json'), '{"type":"commonjs"}'),
  ]);
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  const workers = new Set();
  const trace = [];
  let nextId = 0;

  class NodeEngineWorker {
    onmessage = null;
    onerror = null;
    constructor(url = `/engine/${binary}.js`) {
      if (!String(url).endsWith(`/${binary}.js`)) throw new Error(`Unexpected engine worker: ${url}`);
      this.id = ++nextId;
      this.terminated = false;
      this.stderr = '';
      this.child = spawn(process.execPath, [join(directory, `${binary}.js`)], { stdio: ['pipe', 'pipe', 'pipe'] });
      workers.add(this);
      this.exited = new Promise(resolveExit => this.child.once('exit', (code, signal) => {
        workers.delete(this);
        if (!this.terminated && code !== 0) this.onerror?.(new Error(`Engine exited (${code ?? signal}): ${this.stderr.slice(-500)}`));
        resolveExit();
      }));
      let buffer = '';
      this.child.stdout.on('data', chunk => {
        buffer += chunk.toString();
        let newline;
        while ((newline = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, newline).replace(/\r$/, '');
          buffer = buffer.slice(newline + 1);
          this.onmessage?.({ data: line });
        }
      });
      this.child.stderr.on('data', chunk => { this.stderr = (this.stderr + chunk.toString()).slice(-4000); });
      this.child.on('error', error => this.onerror?.(error));
      this.child.stdin.on('error', error => { if (!this.terminated) this.onerror?.(error); });
    }
    postMessage(command) {
      if (this.terminated) throw new Error('Test engine worker was terminated.');
      trace.push({ worker: this.id, command: String(command) });
      onCommand?.(String(command), this.id);
      this.child.stdin.write(String(command) + '\n');
    }
    terminate() {
      this.terminated = true;
      this.child.kill();
      return this.exited;
    }
  }
  globalThis.Worker = NodeEngineWorker;
  return {
    Worker: NodeEngineWorker,
    trace,
    directory,
    async uninstall() {
      await Promise.all([...workers].map(worker => worker.terminate()));
      if (globalThis.Worker === NodeEngineWorker) {
        if (previous) Object.defineProperty(globalThis, 'Worker', previous);
        else delete globalThis.Worker;
      }
      await rm(directory, { recursive: true, force: true });
    },
  };
}

/** Reconstruct history independently; FEN alone cannot preserve repetition. */
export function gameAt(fen, { playedMoves, startFen } = {}) {
  if (!playedMoves) return new Chess(fen);
  const game = new Chess(startFen);
  for (const move of playedMoves) game.move({ from: move.slice(0, 2), to: move.slice(2, 4), promotion: move[4] });
  if (game.fen() !== new Chess(fen).fen()) throw new Error('Test history does not reproduce the requested FEN.');
  return game;
}

/**
 * Independent full-strength UCI oracle: bypasses app ranking, skill selection,
 * caches and transport parser. Uses the same bundled binary, so this validates
 * app behavior, not an independent neural evaluation or a human Elo scale.
 */
export async function createReferenceEngine(harness, { nodes = 600000 } = {}) {
  const worker = new harness.Worker();
  let pending = null;
  worker.onmessage = ({ data }) => pending?.(data);
  let rejectPending = null;
  worker.onerror = error => rejectPending?.(error instanceof Error ? error : new Error(String(error)));
  const command = (text, done, timeout = 30000) => new Promise((resolveCommand, reject) => {
    const lines = [];
    const timer = setTimeout(() => { pending = rejectPending = null; reject(new Error(`Oracle timed out: ${text}`)); }, timeout);
    rejectPending = error => { clearTimeout(timer); pending = rejectPending = null; reject(error); };
    pending = line => {
      lines.push(line);
      if (!done(line)) return;
      clearTimeout(timer);
      pending = rejectPending = null;
      resolveCommand(lines);
    };
    worker.postMessage(text);
  });
  const identification = await command('uci', line => line === 'uciok');
  const supportsWdl = identification.some(line => /option name UCI_ShowWDL\b/.test(line));
  worker.postMessage('setoption name Threads value 1');
  worker.postMessage('setoption name Hash value 32');
  worker.postMessage('setoption name Ponder value false');
  if (supportsWdl) worker.postMessage('setoption name UCI_ShowWDL value true');
  await command('isready', line => line === 'readyok');

  return {
    workerId: worker.id,
    identification,
    async search(fen, options = {}) {
      const game = gameAt(fen, options);
      if (game.isGameOver()) return { bestMove: '', depth: 0, variations: [], terminal: game.isCheckmate() ? 'loss' : 'draw' };
      const legal = new Set(game.moves({ verbose: true }).map(toUci));
      const rootMoves = options.rootMoves ? [...new Set(options.rootMoves)] : null;
      if (rootMoves?.some(move => !legal.has(move))) throw new Error('Illegal oracle searchmove.');
      const count = Math.min(options.multiPV ?? 4, rootMoves?.length ?? legal.size);
      worker.postMessage('setoption name UCI_LimitStrength value false');
      worker.postMessage('setoption name Skill Level value 20');
      worker.postMessage(`setoption name MultiPV value ${count}`);
      worker.postMessage('setoption name Clear Hash');
      await command('isready', line => line === 'readyok');
      const position = options.playedMoves
        ? `position ${options.startFen ? `fen ${options.startFen}` : 'startpos'}${options.playedMoves.length ? ` moves ${options.playedMoves.join(' ')}` : ''}`
        : `position fen ${game.fen()}`;
      worker.postMessage(position);
      const lines = await command(`go nodes ${options.nodes ?? nodes}${rootMoves ? ` searchmoves ${rootMoves.join(' ')}` : ''}`, line => line.startsWith('bestmove '));
      let batch = [];
      const complete = new Map();
      for (const line of lines) {
        if (!line.startsWith('info ') || /\b(?:lowerbound|upperbound)\b/.test(line)) continue;
        const score = line.match(/\bscore (cp|mate) (-?\d+)/), depth = Number(line.match(/\bdepth (\d+)/)?.[1]);
        const rank = Number(line.match(/\bmultipv (\d+)/)?.[1] || 1);
        const pv = line.split(' pv ')[1]?.trim().split(/\s+/);
        if (!score || !pv?.[0] || !legal.has(pv[0]) || !depth) continue;
        const wdl = line.match(/\bwdl (\d+) (\d+) (\d+)/);
        const row = { move: pv[0], cp: score[1] === 'cp' ? Number(score[2]) : null, mate: score[1] === 'mate' ? Number(score[2]) : null, depth, line: pv,
          wdl: wdl ? { win: Number(wdl[1]), draw: Number(wdl[2]), loss: Number(wdl[3]) } : null };
        if (rank === 1) batch = [row];
        else if (rank === batch.length + 1 && batch[0]?.depth === depth) batch.push(row);
        else batch = [];
        if (batch.length === count && new Set(batch.map(row => row.move)).size === count) complete.set(depth, [...batch]);
      }
      const latest = [...complete.entries()].sort((a, b) => b[0] - a[0])[0];
      if (!latest) throw new Error('Oracle search did not complete a comparable MultiPV iteration.');
      return { bestMove: latest[1][0].move, depth: latest[0], variations: latest[1], nodes: options.nodes ?? nodes };
    },
    async close() { await worker.terminate(); },
  };
}

export function expectedScore(variation) {
  if (variation.mate !== null) return variation.mate > 0 ? 1 : 0;
  if (!variation.wdl) return null;
  return (variation.wdl.win + variation.wdl.draw / 2) / 1000;
}
