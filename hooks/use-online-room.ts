'use client';

import { useEffect, useRef, useState } from 'react';
import type { Color } from 'chess.js';
import { isGameMode, type GameMode } from '@/lib/game-modes';
import type { OnlineAction, OnlineRoom, OnlineRoomSummary } from '@/lib/online-types';

const STORAGE_KEY = 'ultimate-teddy.online-room';
const CODE = /^[A-Z0-9]{8}$/;
export const normalizeRoomCode = (value: string) => value.toUpperCase().replace(/[\s-]/g, '');
export type OnlineConnection = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'offline' | 'account';
export type OnlineIntent = { type: 'move'; from: string; to: string; promotion?: string }
  | {type:'chaos';choice:import('@/lib/variant-rules').ChaosChoice} | { type: 'swap'; from:string; to:string } | { type: 'ready' | 'resign' | 'offer-draw' | 'accept-draw' | 'decline-draw' | 'cancel' };
type Snapshot = { code: string; revision: number; fen: string };
type ClientError = { message: string; kind: 'connection' | 'action' | 'uncertain' };
type Mutation = { id: number; epoch: number; view: number; identity: string; controller: AbortController };
type UncertainAction = { code: string; action: OnlineAction };

class RoomRequestError extends Error {
  constructor(message: string, readonly status = 0, readonly code?: string, readonly room?: OnlineRoom) { super(message); }
}
function isRoomSummary(value: unknown): value is OnlineRoomSummary {
  if (!value || typeof value !== 'object') return false;
  const room = value as OnlineRoomSummary;
  return typeof room.code === 'string' && CODE.test(room.code) && isGameMode(room.mode)
    && ['waiting', 'playing', 'finished', 'cancelled'].includes(room.status)
    && Number.isSafeInteger(room.revision) && room.revision >= 0
    && ['w', 'b'].includes(room.yourColor);
}
function isRoom(value: unknown): value is OnlineRoom {
  return isRoomSummary(value) && typeof (value as OnlineRoom).fen === 'string' && Array.isArray((value as OnlineRoom).moves);
}
function rememberedCode() {
  try { const code = localStorage.getItem(STORAGE_KEY) ?? ''; return CODE.test(code) ? code : null; } catch { return null; }
}
function rememberCode(code: string | null) {
  try { if (code) localStorage.setItem(STORAGE_KEY, code); else localStorage.removeItem(STORAGE_KEY); } catch {}
}
function setRoomUrl(code: string | null) {
  try {
    const url = new URL(window.location.href);
    if (code) { url.searchParams.set('room', code); url.searchParams.delete('online'); }
    else { url.searchParams.delete('room'); url.searchParams.set('online', '1'); }
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
  } catch {}
}
async function request(url: string, controller: AbortController, body?: unknown) {
  let timedOut = false;
  const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, 10_000);
  try {
    const response = await fetch(url, {
      method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body), signal: controller.signal,
    });
    const data = await response.json().catch(() => null) as { room?: unknown; rooms?: unknown; error?: string; code?: string } | null;
    if (!response.ok) throw new RoomRequestError(data?.error ?? 'The room could not be updated. Please retry.', response.status, data?.code, isRoom(data?.room) ? data.room : undefined);
    if (!data) throw new RoomRequestError('The server sent an unreadable response. Please sync again.');
    return data;
  } catch (error) {
    if (error instanceof RoomRequestError) throw error;
    if (controller.signal.aborted && !timedOut) throw error;
    throw new RoomRequestError(timedOut ? 'The connection took too long. Please retry.' : 'The connection was interrupted. Please retry.');
  } finally { clearTimeout(timeout); }
}

/** Only room codes are persisted locally. Boards, membership and results come from the server. */
export function useOnlineRoom({ identity, initialCode }: { identity: string | null; initialCode?: string }) {
  const [room, setRoom] = useState<OnlineRoom | null>(null);
  const [roomCode, setRoomCode] = useState<string | null>(null);
  const [rooms, setRooms] = useState<OnlineRoomSummary[]>([]);
  const [connection, setConnection] = useState<OnlineConnection>('idle');
  const [operation, setOperation] = useState<string | null>(null);
  const [loadingRooms, setLoadingRooms] = useState(false);
  const [error, setError] = useState<ClientError | null>(null);
  const [authRequired, setAuthRequired] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [reconnect, setReconnect] = useState(0);
  const mounted = useRef(false), epoch = useRef(0), view = useRef(0), sequence = useRef(0);
  const identityRef = useRef(identity); identityRef.current = identity;
  const activeIdentity = useRef<string | null>(null);
  const roomRef = useRef<OnlineRoom | null>(null), codeRef = useRef<string | null>(null);
  const statusRef = useRef<OnlineConnection>('idle'), accountBlocked = useRef(false);
  const mutation = useRef<Mutation | null>(null), uncertainAction = useRef<UncertainAction | null>(null);
  const controllers = useRef(new Set<AbortController>()), pollController = useRef<AbortController | null>(null);
  const kick = useRef<() => void>(() => undefined), initialHandled = useRef(false);
  const initialInvite = useRef<string | null>(null);

  function status(value: OnlineConnection) { statusRef.current = value; setConnection(value); }
  function controller() { const value = new AbortController(); controllers.current.add(value); return value; }
  function abortAll() { for (const value of controllers.current) value.abort(); controllers.current.clear(); pollController.current = null; }
  function current(token: number, user: string | null) { return mounted.current && epoch.current === token && identityRef.current === user; }
  function needsAccount(message: string) {
    epoch.current++; abortAll(); mutation.current = null; uncertainAction.current = null;
    accountBlocked.current = true; roomRef.current = null;
    setRoom(null); setRooms([]); setOperation(null); setUncertain(false); setLoadingRooms(false);
    setAuthRequired(true); status('account'); setError({ message, kind: 'action' });
  }
  function authError(value: RoomRequestError) {
    if (value.status === 401 || value.code === 'AUTH_REQUIRED' || value.code === 'PROFILE_REQUIRED') {
      needsAccount(value.message); return true;
    }
    return false;
  }
  function adopt(incoming: OnlineRoom) {
    const previous = roomRef.current;
    if (incoming.code !== codeRef.current) return false;
    if (previous?.code === incoming.code && incoming.yourColor !== previous.yourColor) {
      needsAccount('Your account changed. Reconnect your account before continuing.'); return false;
    }
    if (previous?.code === incoming.code && incoming.revision < previous.revision) return false;
    roomRef.current = incoming;
    setRoom(incoming);
    const { fen: _fen, pgn: _pgn, moves: _moves, ...summary } = incoming;
    setRooms(values => [summary, ...values.filter(value => value.code !== incoming.code)]);
    setLastSyncedAt(Date.now()); status('connected'); rememberCode(incoming.code);
    const pending = uncertainAction.current;
    if (pending?.code === incoming.code && incoming.revision > pending.action.expectedRevision) {
      uncertainAction.current = null; setUncertain(false);
      setError(value => value?.kind === 'uncertain' ? null : value);
    }
    setError(value => value?.kind === 'connection' ? null : value);
    return true;
  }
  function selectConfirmed(incoming: OnlineRoom) {
    view.current++; pollController.current?.abort();
    uncertainAction.current = null; setUncertain(false); setError(null);
    codeRef.current = incoming.code; roomRef.current = null;
    setRoomCode(incoming.code); setRoom(null); setRoomUrl(incoming.code);
    adopt(incoming); kick.current();
  }
  function release(job: Mutation) {
    controllers.current.delete(job.controller);
    if (mutation.current === job) { mutation.current = null; if (mounted.current) setOperation(null); }
  }
  function owns(job: Mutation) {
    return current(job.epoch, job.identity) && mutation.current === job && view.current === job.view;
  }
  function begin(name: string): Mutation | null {
    const user = identityRef.current;
    if (!mounted.current || !user || user !== activeIdentity.current || accountBlocked.current || mutation.current) return null;
    const job = { id: ++sequence.current, epoch: epoch.current, view: view.current, identity: user, controller: controller() };
    mutation.current = job; setOperation(name); setError(null); pollController.current?.abort();
    return job;
  }
  function unavailable(value: RoomRequestError, code: string) {
    if (![403, 404, 410].includes(value.status)) return false;
    uncertainAction.current = null; setUncertain(false);
    view.current++; codeRef.current = null; roomRef.current = null; setRoomCode(null); setRoom(null);
    if (rememberedCode() === code) rememberCode(null);
    // An invite is not membership: the recipient still presses Join room.
    if (initialInvite.current !== code || value.status === 410) setError({ message: value.message, kind: 'action' });
    else setError(null);
    status('connected'); kick.current();
    return true;
  }

  useEffect(() => {
    mounted.current = true; const token = ++epoch.current, user = identity;
    activeIdentity.current = user;
    abortAll(); mutation.current = null; uncertainAction.current = null; accountBlocked.current = false;
    roomRef.current = null; setRoom(null); setRooms([]); setOperation(null); setError(null);
    setAuthRequired(false); setUncertain(false); setLastSyncedAt(null);
    const invite = normalizeRoomCode(initialCode ?? '');
    if (!initialHandled.current && CODE.test(invite)) initialInvite.current = invite;
    const target = user ? (!initialHandled.current && CODE.test(invite) ? invite : rememberedCode()) : null;
    if (user) initialHandled.current = true;
    codeRef.current = target; setRoomCode(target); setLoadingRooms(!!user && !target);
    status(user ? 'connecting' : 'idle');
    let timer: ReturnType<typeof setTimeout> | null = null, running = false, rerun = false, failures = 0;
    const valid = () => current(token, user) && !!user && !accountBlocked.current;
    const schedule = (milliseconds: number) => {
      if (timer) clearTimeout(timer);
      if (valid()) timer = setTimeout(() => { timer = null; void poll(); }, milliseconds);
    };
    const poll = async () => {
      if (!valid()) return;
      if (running) { rerun = true; return; }
      if (document.hidden) return;
      if (!navigator.onLine) { status('offline'); return; }
      if (mutation.current) { schedule(400); return; }
      running = true; const code = codeRef.current, selected = view.current, requestController = controller();
      pollController.current = requestController;
      try {
        const data = await request(code ? `/api/rooms/${code}` : '/api/rooms', requestController);
        if (!valid() || requestController.signal.aborted || selected !== view.current || code !== codeRef.current) return;
        if (code) {
          if (!isRoom(data.room) || data.room.code !== code) throw new RoomRequestError('This room could not be read. Please sync again.');
          adopt(data.room);
        } else {
          if (!Array.isArray(data.rooms) || !data.rooms.every(isRoomSummary)) throw new RoomRequestError('Your rooms could not be read. Please retry.');
          setRooms(data.rooms); setLoadingRooms(false); setLastSyncedAt(Date.now()); status('connected');
          setError(value => value?.kind === 'connection' ? null : value);
        }
        failures = 0;
      } catch (caught) {
        if (!valid() || requestController.signal.aborted && !(caught instanceof RoomRequestError)
          || selected !== view.current || code !== codeRef.current) return;
        const problem = caught instanceof RoomRequestError ? caught : new RoomRequestError('Could not sync. Please retry.');
        if (authError(problem)) return;
        if (code && unavailable(problem, code)) return;
        failures++; setLoadingRooms(false); status(navigator.onLine ? 'reconnecting' : 'offline');
        setError(value => value?.kind === 'uncertain' ? value : { message: problem.message, kind: 'connection' });
      } finally {
        controllers.current.delete(requestController);
        if (pollController.current === requestController) pollController.current = null;
        running = false;
        if (valid()) {
          const delay = rerun ? 0 : failures ? Math.min(15_000, 1000 * 2 ** Math.min(failures, 4)) : codeRef.current ? 1000 : 8000;
          rerun = false; schedule(delay);
        }
      }
    };
    const wake = () => {
      if (!valid()) return;
      if (timer) clearTimeout(timer); timer = null;
      if (document.hidden) { pollController.current?.abort(); return; }
      if (!navigator.onLine) { pollController.current?.abort(); status('offline'); return; }
      if (statusRef.current !== 'connected') status('reconnecting');
      if (running) rerun = true; else void poll();
    };
    const recover = () => { if (!document.hidden && valid()) status(navigator.onLine ? 'reconnecting' : 'offline'); wake(); };
    kick.current = wake;
    if (user) schedule(0);
    document.addEventListener('visibilitychange', recover);
    window.addEventListener('online', recover); window.addEventListener('offline', recover); window.addEventListener('focus', recover);
    return () => {
      if (timer) clearTimeout(timer);
      document.removeEventListener('visibilitychange', recover);
      window.removeEventListener('online', recover); window.removeEventListener('offline', recover); window.removeEventListener('focus', recover);
      if (epoch.current === token) epoch.current++;
      mounted.current = false; abortAll(); kick.current = () => undefined;
    };
    // Refs own request identity; polling must not restart on every confirmed move.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identity, initialCode, reconnect]);

  async function createRoom(mode: GameMode, color: Color | 'random') {
    const job = begin('create'); if (!job) return false;
    try {
      const data = await request('/api/rooms', job.controller, { mode, color });
      if (!owns(job)) return false;
      if (!isRoom(data.room)) throw new RoomRequestError('Your room could not be confirmed. Refresh your rooms.');
      release(job); selectConfirmed(data.room); return true;
    } catch (caught) {
      if (owns(job)) {
        const problem = caught instanceof RoomRequestError ? caught : new RoomRequestError('Could not confirm the new room. Refresh your rooms before trying again.');
        if (!authError(problem)) setError({ message: problem.message, kind: 'action' });
      }
      return false;
    } finally { release(job); kick.current(); }
  }
  async function joinRoom(rawCode: string) {
    const code = normalizeRoomCode(rawCode);
    if (!CODE.test(code)) { setError({ message: 'Enter the 8-character room code.', kind: 'action' }); return false; }
    const job = begin('join'); if (!job) return false;
    // Keep an explicitly entered invitation through an expired-session sign-in.
    initialInvite.current = code; setRoomUrl(code);
    try {
      const data = await request('/api/rooms/join', job.controller, { code });
      if (!owns(job)) return false;
      if (!isRoom(data.room) || data.room.code !== code) throw new RoomRequestError('The room could not be confirmed. Try syncing again.');
      release(job); selectConfirmed(data.room); return true;
    } catch (caught) {
      if (owns(job)) {
        const problem = caught instanceof RoomRequestError ? caught : new RoomRequestError('Could not join this room. Please retry.');
        if (!authError(problem)) setError({ message: problem.message, kind: 'action' });
      }
      return false;
    } finally { release(job); kick.current(); }
  }
  function openRoom(code: string) {
    if (!CODE.test(code) || mutation.current || accountBlocked.current) return;
    view.current++; pollController.current?.abort(); codeRef.current = code; roomRef.current = null;
    setRoomCode(code); setRoom(null); setError(null); uncertainAction.current = null; setUncertain(false);
    status('connecting'); setRoomUrl(code); kick.current();
  }
  function leaveRoom() {
    view.current++; abortAll(); mutation.current = null; uncertainAction.current = null;
    codeRef.current = null; roomRef.current = null;
    setRoomCode(null); setRoom(null); setOperation(null); setUncertain(false); setError(null); setLoadingRooms(true);
    rememberCode(null); setRoomUrl(null); kick.current();
  }
  async function submitAction(payload: OnlineAction, code: string) {
    const job = begin(payload.type); if (!job) return false;
    try {
      const data = await request(`/api/rooms/${code}`, job.controller, payload);
      if (!owns(job) || codeRef.current !== code) return false;
      if (!isRoom(data.room) || data.room.code !== code) throw new RoomRequestError('Your action could not be confirmed. Please retry sending it.');
      uncertainAction.current = null; setUncertain(false); adopt(data.room); return true;
    } catch (caught) {
      if (!owns(job) || codeRef.current !== code) return false;
      const problem = caught instanceof RoomRequestError ? caught : new RoomRequestError('Your action could not be confirmed. Please retry sending it.');
      if (authError(problem) || unavailable(problem, code)) return false;
      if (problem.room?.code === code) adopt(problem.room);
      if (!problem.status || problem.status >= 500) {
        uncertainAction.current = { code, action: payload }; setUncertain(true);
        setError({ message: 'Your last action has not been confirmed. Retry it safely, or wait for the room to sync.', kind: 'uncertain' });
      } else {
        uncertainAction.current = null; setUncertain(false);
        setError({ message: problem.message, kind: 'action' });
      }
      return false;
    } finally { release(job); kick.current(); }
  }
  function send(action: OnlineIntent, snapshot?: Snapshot) {
    const selected = roomRef.current;
    if (!selected || mutation.current || uncertainAction.current || accountBlocked.current || statusRef.current !== 'connected') return Promise.resolve(false);
    if (snapshot && (snapshot.code !== selected.code || snapshot.revision !== selected.revision || snapshot.fen !== selected.fen)) {
      setError({ message: 'The board changed on another device. Choose your move again.', kind: 'action' });
      return Promise.resolve(false);
    }
    return submitAction({ ...action, expectedRevision: selected.revision, requestId: crypto.randomUUID() }, selected.code);
  }
  function retry() {
    if (accountBlocked.current) { setReconnect(value => value + 1); return; }
    const pending = uncertainAction.current;
    if (pending && !mutation.current && navigator.onLine) { void submitAction(pending.action, pending.code); return; }
    kick.current();
  }

  const sameAccount = identity === activeIdentity.current;
  return { room: sameAccount ? room : null, roomCode: sameAccount ? roomCode : null, rooms: sameAccount ? rooms : [],
    connection: sameAccount ? connection : 'connecting' as OnlineConnection, operation: sameAccount ? operation : null,
    loadingRooms: sameAccount ? loadingRooms : true, error: sameAccount ? error : null,
    authRequired: sameAccount && authRequired, uncertain: sameAccount && uncertain, lastSyncedAt: sameAccount ? lastSyncedAt : null,
    createRoom, joinRoom, openRoom, leaveRoom, send, retry, clearError: () => setError(null) };
}
