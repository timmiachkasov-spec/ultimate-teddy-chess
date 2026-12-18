'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Chess, type Color } from 'chess.js';
import { ArrowLeft, ArrowRight, Check, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Copy, Flag, Globe2, Handshake, Link2, LoaderCircle, LogIn, PawPrint, Plus, RefreshCw, Shuffle, Swords, Trophy, Users, Wifi, WifiOff, X } from 'lucide-react';
import Board from './Board';
import VariantBoard from './VariantBoard';
import { squareName } from '@/lib/variant-rules';
import { KnightlineEngine, type MoveRating } from '@/lib/chess-engine';
import { RATINGS } from './MoveBadge';
import ChessPiece from './ChessPiece';
import { GAME_MODES, modeName, isGameMode, type GameMode } from '@/lib/game-modes';
import type { OnlineRoom, OnlineRoomSummary } from '@/lib/online-types';
import { normalizeRoomCode, useOnlineRoom } from '@/hooks/use-online-room';

export type OnlinePlayProps = {
  authenticated: boolean;
  profile: { username: string } | null;
  accountLoading: boolean;
  onAccount: () => void;
  onFinished?: () => void;
  initialCode?: string;
  mode: GameMode;
  onMode: (m:GameMode)=>void;
};
const START_FEN = new Chess().fen();
const colorName = (color: Color) => color === 'w' ? 'White' : 'Black';
const opponentColor = (color: Color): Color => color === 'w' ? 'b' : 'w';
const playerAt = (room: OnlineRoomSummary, color: Color) => color === 'w' ? room.white : room.black;
function resultTitle(room: OnlineRoomSummary) {
  if (room.status === 'cancelled') return 'Room closed';
  if (room.result === '1/2-1/2') return 'An even match';
  const winner = room.result === '1-0' ? 'w' : 'b';
  return winner === room.yourColor ? 'You won!' : `${playerAt(room, winner)?.username ?? colorName(winner)} won`;
}

export default function OnlinePlay({ authenticated, profile, accountLoading, onAccount, onFinished, initialCode, mode, onMode }: OnlinePlayProps) {
  const identity = !accountLoading && authenticated && profile ? profile.username : null;
  const online = useOnlineRoom({ identity, initialCode });
  const [side, setSide] = useState<Color | 'random'>('random');
  const [codeInput, setCodeInput] = useState(normalizeRoomCode(initialCode ?? '').slice(0, 8));
  const [viewPly, setViewPly] = useState<number | null>(null);
  const [flipped, setFlipped] = useState(false);
  const [resignCode, setResignCode] = useState<string | null>(null);
  const [copied, setCopied] = useState<{ code: string; kind: 'code' | 'link' } | null>(null);
  const [copyFallback, setCopyFallback] = useState<string | null>(null);
  const moveList = useRef<HTMLDivElement>(null), copyInput = useRef<HTMLInputElement>(null);
  const resignDialog = useRef<HTMLDialogElement>(null), activeCode = useRef<string | null>(null);
  const notifiedGames = useRef(new Set<string>()), finishedCallback = useRef(onFinished);
  finishedCallback.current = onFinished;
  const room = online.room;
  const ratingEngine=useRef<KnightlineEngine|null>(null);
  const [rating,setRating]=useState<{key:string;value:MoveRating}|null>(null);
  const latest=room?.mode==='teddychess'?room.moves.at(-1):undefined;
  const ratingKey=latest?room?.code+':'+room?.moves.length+':'+latest.uci+':'+latest.beforeFen:'';
  const standardRoom=room?.mode==='teddychess';
  useEffect(()=>{
    if(!standardRoom)return;
    const engine=new KnightlineEngine();ratingEngine.current=engine;
    void engine.initialize().catch(()=>{});
    return()=>{engine.destroy();if(ratingEngine.current===engine)ratingEngine.current=null;};
  },[standardRoom,room?.code]);
  useEffect(()=>{
    const engine=ratingEngine.current;
    if(!engine||!latest||!room||!ratingKey)return;
    let active=true;
    const context={startFen:room.moves[0]?.beforeFen,playedMoves:room.moves.slice(0,-1).map(m=>m.uci)};
    void engine.initialize().then(()=>active?engine.rateMove(latest.beforeFen,latest.uci,context):null).then(value=>{if(active&&value)setRating({key:ratingKey,value});}).catch(()=>{});
    return()=>{active=false;};
    // Only the latest committed move triggers a review. Room polling and draw offers do not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[ratingKey]);
  activeCode.current = room?.code ?? null;
  const selectedMode = GAME_MODES.find(value => value.id === mode) ?? GAME_MODES[0];
  const position = useMemo(() => { try { return room && !room.variant ? new Chess(room.fen) : null; } catch { return null; } }, [room?.fen]);
  const connected = online.connection === 'connected';
  const mutationBusy = !!online.operation;
  const canAct = connected && !mutationBusy && !online.uncertain && !online.authRequired;
  const invite = normalizeRoomCode(initialCode ?? '');

  useEffect(() => {
    setViewPly(null); setFlipped(room?.yourColor === 'b'); setResignCode(null); setCopied(null); setCopyFallback(null);
  }, [room?.code, room?.yourColor]);
  useEffect(() => { if (room?.status !== 'playing') setResignCode(null); }, [room?.status]);
  useEffect(() => {
    if (room && viewPly !== null && viewPly > room.moves.length) setViewPly(null);
    if (viewPly === null && moveList.current) moveList.current.scrollTop = moveList.current.scrollHeight;
  }, [room?.moves.length, viewPly]);
  useEffect(() => {
    if (room?.status === 'finished' && !notifiedGames.current.has(room.code)) {
      notifiedGames.current.add(room.code); finishedCallback.current?.();
    }
  }, [room?.code, room?.status]);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(null), 2200);
    return () => clearTimeout(timer);
  }, [copied]);
  useEffect(() => { if (copyFallback) { copyInput.current?.focus(); copyInput.current?.select(); } }, [copyFallback]);
  useEffect(() => {
    const dialog = resignDialog.current;
    if (resignCode && dialog && !dialog.open) dialog.showModal();
    else if (!resignCode && dialog?.open) dialog.close();
  }, [resignCode]);

  async function copyRoom(kind: 'code' | 'link') {
    if (!room) return;
    const code = room.code;
    const text = kind === 'code' ? code : new URL(`/?room=${code}`, window.location.origin).href;
    try {
      await navigator.clipboard.writeText(text);
      if (activeCode.current === code) { setCopied({ code, kind }); setCopyFallback(null); }
    } catch { if (activeCode.current === code) setCopyFallback(text); }
  }
  function join(event: FormEvent) { event.preventDefault(); void online.joinRoom(codeInput); }
  function makeMove(from: string, to: string, promotion?: string) {
    if (!room || room.status !== 'playing' || viewPly !== null || !canAct || position?.turn() !== room.yourColor) return;
    void online.send({ type: 'move', from, to, promotion }, { code: room.code, revision: room.revision, fen: room.fen });
  }

  const connectionText = online.connection === 'connected' ? 'Connected'
    : online.connection === 'offline' ? 'Offline'
      : online.connection === 'reconnecting' ? 'Reconnecting…'
        : online.connection === 'account' ? 'Account needed'
          : online.connection === 'connecting' ? 'Connecting…' : 'Play together';
  const connectionBadge = <span className={`online-connection ${online.connection}`} role="status">
    {online.connection === 'offline' ? <WifiOff size={13} /> : online.connection === 'connecting' || online.connection === 'reconnecting' ? <LoaderCircle size={13} className="spin" /> : <Wifi size={13} />}{connectionText}
  </span>;
  const errorPanel = online.error && <div className="online-error" role="alert">
    <div><strong>{online.uncertain ? 'Waiting for confirmation' : online.error.kind === 'connection' ? 'Let’s reconnect' : 'One more thing'}</strong><p>{online.error.message}</p></div>
    <button className="online-small-button" onClick={online.retry} disabled={mutationBusy || online.connection === 'offline'}><RefreshCw size={14} />{online.uncertain ? 'Retry last action' : 'Sync again'}</button>
    {!online.uncertain && <button className="icon-button" onClick={online.clearError} aria-label="Dismiss message"><X size={15} /></button>}
  </div>;

  if (accountLoading) return <section className="online-account-state"><LoaderCircle className="spin" size={28} /><h2>Getting your seat ready…</h2><p>Checking your account.</p></section>;
  if (!authenticated || !profile || online.authRequired) return <section className="online-account-state">
    <span className="online-feature-icon"><Users size={31} /></span><span className="online-eyebrow">A FRIEND ACROSS THE BOARD</span>
    <h2>One board. Two players.</h2><p>Sign in and choose a username to create a TeddyChess room or join a friend.</p>
    {/^[A-Z0-9]{8}$/.test(invite) && <div className="online-invitation"><Link2 size={16} /><span>Your invitation is ready: <strong>{invite}</strong></span></div>}
    {online.authRequired && online.error && <p className="online-account-message">{online.error.message}</p>}
    <button className="primary-button" onClick={onAccount}><LogIn size={17} />{online.authRequired ? 'Reconnect your account' : authenticated ? 'Choose your username' : 'Sign in to play online'}</button>
    {online.authRequired && <button className="text-button" onClick={online.retry}><RefreshCw size={14} />I’m signed in — try again</button>}
    <span className="online-rules-line">TeddyChess · Untimed · Standard chess · 400-move limit</span>
  </section>;

  if (online.roomCode && !room) return <section className="online-opening">
    <button className="online-back" onClick={online.leaveRoom}><ArrowLeft size={16} />Your rooms</button>
    <div className="online-opening-card"><LoaderCircle className={online.connection === 'offline' ? '' : 'spin'} size={32} /><h2>{online.connection === 'offline' ? 'Waiting for your connection' : 'Opening your room…'}</h2><p>{online.roomCode}</p>{connectionBadge}</div>
    {errorPanel}
  </section>;

  if (!room) return <section className="online-lobby">
    <div className="online-lobby-heading"><div><span className="online-eyebrow"><Globe2 size={13} />PLAY A FRIEND</span><h2>A little friendly rivalry.</h2><p>Create a room, share the code, and meet on the board.</p></div>{connectionBadge}</div>
    {errorPanel}
    <div className="online-lobby-grid">
      <section className="online-create-card online-card"><div className="online-card-heading"><span className="online-card-icon"><Plus size={21} /></span><div><h3>Make a room</h3><p>Your board. Your invitation.</p></div></div>
        <fieldset className="online-mode-field"><legend>Game mode</legend><select className="online-mode-select" aria-label="Game mode" value={mode} onChange={event=>{if(isGameMode(event.target.value))onMode(event.target.value);}}>{GAME_MODES.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select><p>{selectedMode.description}</p></fieldset>
        <fieldset className="online-side-field"><legend>Play as</legend><div className="online-side-picker">{(['w', 'random', 'b'] as const).map(color => <button key={color} type="button" className={side === color ? 'chosen' : ''} aria-pressed={side === color} onClick={() => setSide(color)} disabled={mutationBusy}>{color === 'random' ? <Shuffle size={20} /> : <span className="online-side-piece"><ChessPiece type="k" color={color} /></span>}{color === 'random' ? 'Surprise me' : colorName(color)}</button>)}</div></fieldset>
        <button className="primary-button online-create-button" onClick={() => void online.createRoom(mode, side)} disabled={mutationBusy || online.connection === 'offline'}>{online.operation === 'create' ? <LoaderCircle className="spin" size={17} /> : <Plus size={17} />}Create room<ArrowRight size={16} /></button>
        <p className="online-card-note">Your friend joins with an 8-character code.</p>
      </section>
      <section className="online-join-card online-card"><div className="online-card-heading"><span className="online-card-icon"><Link2 size={21} /></span><div><h3>Got an invitation?</h3><p>There’s a seat waiting for you.</p></div></div>
        <form onSubmit={join}><label htmlFor="online-room-code">Room code</label><input id="online-room-code" value={codeInput} onChange={event => setCodeInput(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8))} maxLength={8} autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="ABCDEFGH" aria-describedby="online-code-help" disabled={mutationBusy} /><p id="online-code-help">Enter the 8 characters from your friend’s room.</p><button className="secondary-button online-join-button" type="submit" disabled={mutationBusy || codeInput.length !== 8 || online.connection === 'offline'}>{online.operation === 'join' ? <LoaderCircle className="spin" size={17} /> : <Users size={17} />}Join room<ArrowRight size={16} /></button></form>
        <div className="online-join-art" aria-hidden="true"><span><ChessPiece type="n" color="w" /></span><i>vs.</i><span><ChessPiece type="n" color="b" /></span></div>
      </section>
    </div>
    <section className="online-rooms-card online-card"><div className="online-rooms-heading"><div><h3>Your rooms</h3><p>Come back to a game from any device.</p></div><button className="icon-button" onClick={online.retry} aria-label="Refresh your rooms" disabled={mutationBusy}><RefreshCw size={17} className={online.loadingRooms ? 'spin' : ''} /></button></div>
      {online.loadingRooms ? <div className="online-rooms-empty"><LoaderCircle className="spin" size={23} /><p>Finding your rooms…</p></div> : online.rooms.length ? <div className="online-room-list">{online.rooms.map(saved => <RoomRow key={saved.code} room={saved} onOpen={() => online.openRoom(saved.code)} disabled={mutationBusy} />)}</div> : <div className="online-rooms-empty"><Swords size={29} /><p>No games here yet.</p><span>Make a room and let the rivalry begin.</span></div>}
    </section><p className="online-rules-line">Untimed · Standard chess · 400-move limit</p>
  </section>;

  if(room.variant){
    const v=room.variant,color=room.yourColor,setup=v.phase==='setup',opponent=playerAt(room,opponentColor(color)),mine=playerAt(room,color),acting=room.status==='playing'&&canAct&&!v.result&&(setup?!v.ready.includes(color):v.turn===color);
    return <section className={'online-game '+room.status}><div className="online-room-topline"><button className="online-back" onClick={online.leaveRoom}><ArrowLeft size={16}/>Your rooms</button><span className="online-mode-badge">{modeName(room.mode)}</span>{connectionBadge}</div>{errorPanel}<div className="online-game-grid"><div className="online-board-column">
      <div className="variant-player"><strong>{opponent?.username??'Waiting for friend'}</strong><span>{opponentColor(color)==='w'?'White / Red':'Black'}</span></div>
      <VariantBoard view={v} color={color} flipped={flipped} enabled={acting} onMove={m=>{void online.send({type:'move',from:squareName(v.mode,m.from),to:squareName(v.mode,m.to),promotion:m.promotion},{code:room.code,revision:room.revision,fen:room.fen});}} onSwap={(a,b)=>{void online.send({type:'swap',from:squareName(v.mode,a),to:squareName(v.mode,b)},{code:room.code,revision:room.revision,fen:room.fen});}}/>
      <div className="variant-player"><strong>{mine?.username} · You</strong><span>{color==='w'?'White / Red':'Black'}</span></div>
      {room.status==='playing'&&setup&&<div><p>{v.ready.includes(color)?'Your pieces are locked. Waiting for your opponent.':'Swap two back-rank pieces on your side. Both players must lock in.'}</p><p>{v.ready.includes(opponentColor(color))?'Opponent locked in.':'Opponent is still arranging pieces.'}</p><button className="primary-button" disabled={!canAct||v.ready.includes(color)} onClick={()=>void online.send({type:'ready'})}>Lock in my pieces</button></div>}
      <div className="online-board-toolbar"><div role="status">{room.status==='waiting'?'Waiting for your friend':room.status==='finished'?resultTitle(room):setup?'Secret setup':v.turn===color?'Your move':'Opponent’s turn'}{v.check?' · Check!':''}</div><button className="icon-button" aria-label="Flip board" onClick={()=>setFlipped(f=>!f)}><RefreshCw size={17}/></button></div>
      {v.mode==='trapdoor'&&room.status==='playing'&&<p>Next trapdoor in <strong>{12-v.history.length%12} moves</strong>.</p>}
    </div><aside className="online-game-sidebar"><section className="online-invite-card online-card"><h2>{modeName(room.mode)}</h2><p>{GAME_MODES.find(m=>m.id===room.mode)?.description}</p><output className="online-room-code" aria-label={'Room code '+room.code}>{room.code}</output><div className="online-share-buttons"><button className="secondary-button" onClick={()=>void copyRoom('code')}>{copied?.kind==='code'?'Copied!':'Copy code'}</button><button className="secondary-button" onClick={()=>void copyRoom('link')}>{copied?.kind==='link'?'Copied!':'Copy link'}</button></div>{copyFallback&&<input ref={copyInput} readOnly value={copyFallback}/>}</section>
     {room.status==='waiting'&&<button className="secondary-button" disabled={!canAct} onClick={()=>void online.send({type:'cancel'})}>Cancel invitation</button>}
     {room.status==='playing'&&<section className="online-card"><button className="secondary-button" disabled={!canAct} onClick={()=>setResignCode(room.code)}>Resign game</button>{room.drawOffer===null?<button className="secondary-button" disabled={!canAct} onClick={()=>void online.send({type:'offer-draw'})}>Offer draw</button>:room.drawOffer!==color?<><button className="secondary-button" disabled={!canAct} onClick={()=>void online.send({type:'accept-draw'})}>Accept draw</button><button className="text-button" disabled={!canAct} onClick={()=>void online.send({type:'decline-draw'})}>Decline draw</button></>:<p>Draw offer sent.</p>}</section>}
     {room.status==='finished'&&<section className="online-result-card online-card"><h3>{resultTitle(room)}</h3><p>{room.reason}</p><span>Saved to both players’ game histories</span><button className="primary-button" onClick={online.leaveRoom}>Create another room</button></section>}
     <section className="online-card"><h3>Moves</h3><div className="variant-moves">{v.history.map((m,i)=><span key={i}>{i+1}. {m.san}</span>)}</div></section>
     </aside></div><dialog ref={resignDialog} className="online-confirm-dialog" onCancel={()=>setResignCode(null)} aria-label="Resign this game"><h2>Resign this game?</h2><button className="primary-button" onClick={()=>{setResignCode(null);void online.send({type:'resign'});}}>Resign game</button><button className="text-button" onClick={()=>setResignCode(null)}>Keep playing</button></dialog></section>;
  }
  const ply = viewPly === null ? room.moves.length : Math.min(viewPly, room.moves.length);
  const last = ply > 0 ? room.moves[ply - 1] : null;
  const displayFen = viewPly === null ? room.fen : ply === 0 ? room.moves[0]?.beforeFen ?? START_FEN : room.moves[ply - 1]?.fen ?? room.fen;
  const other = playerAt(room, opponentColor(room.yourColor));
  const yourTurn = room.status === 'playing' && position?.turn() === room.yourColor;
  const bottomColor: Color = flipped ? 'b' : 'w';
  const movePairs = Array.from({ length: Math.ceil(room.moves.length / 2) }, (_, index) => [room.moves[index * 2], room.moves[index * 2 + 1]]);
  const liveStatus = room.status === 'waiting' ? 'Waiting for your friend to join.'
    : room.status === 'cancelled' ? 'This room is closed.'
      : room.status === 'finished' ? resultTitle(room)
        : online.operation === 'move' ? 'Sending your move…'
          : !connected ? 'Reconnecting to your game…'
            : yourTurn ? position?.isCheck() ? 'Check! Protect your king.' : 'Your move.'
              : `${other?.username ?? 'Your opponent'}’s turn${position?.isCheck() ? ' — check!' : '.'}`;
  function playerRow(color: Color) {
    const player = playerAt(room!, color), you = color === room!.yourColor;
    return <div className={`online-player ${viewPly === null && room!.status === 'playing' && position?.turn() === color ? 'active' : ''}`}>
      <span className={`online-player-avatar ${you ? 'you' : ''}`}>{player ? player.username.slice(0, 1).toUpperCase() : <Users size={19} />}</span>
      <div><strong>{player?.username ?? 'Your friend'}{you && <span>You</span>}</strong><small>{player ? `Playing ${colorName(color).toLowerCase()}` : 'Waiting for an opponent'}</small></div><span className={`online-color-token ${color}`} aria-label={colorName(color)} />
    </div>;
  }

  return <section className={`online-game ${room.status}`}>
    <div className="online-room-topline"><button className="online-back" onClick={online.leaveRoom}><ArrowLeft size={16} />Your rooms</button><span className="online-mode-badge"><PawPrint size={13} />TeddyChess</span>{connectionBadge}</div>
    {errorPanel}
    <div className="online-game-grid"><div className="online-board-column">
      {playerRow(opponentColor(bottomColor))}
      <div className={`board-frame online-board-frame ${room.status === 'waiting' ? 'waiting' : ''}`}>
        {position ? <Board key={`${room.code}:${room.yourColor}:${flipped}:${room.status}:${viewPly === null ? 'live' : 'replay'}`} fen={displayFen} flipped={flipped} enabled={room.status === 'playing' && yourTurn && viewPly === null && canAct} playerColor={room.yourColor} lastMove={last ? { from: last.from, to: last.to, category:viewPly===null&&rating?.key===ratingKey?rating.value.category:undefined, explanation:viewPly===null&&rating?.key===ratingKey?RATINGS[rating.value.category].description:undefined } : null} onMove={makeMove} /> : <div className="online-board-unavailable"><p>The board needs to be synced.</p><button className="secondary-button" onClick={online.retry}><RefreshCw size={16} />Sync board</button></div>}
        {room.status === 'waiting' && <div className="online-waiting-overlay"><span><Users size={24} /></span><strong>A friend-shaped space.</strong><p>Share your invitation to start.</p></div>}
      </div>
      {playerRow(bottomColor)}
      <div className="online-board-toolbar"><div className="online-turn-status" role="status">{online.operation === 'move' ? <LoaderCircle className="spin" size={15} /> : room.status === 'finished' ? <Trophy size={15} /> : <span className={`online-turn-dot ${yourTurn && connected ? 'your-turn' : ''}`} />}<span>{viewPly === null ? liveStatus : `Reviewing move ${Math.ceil(ply / 2)}${last ? ` · ${last.san}` : ''}`}</span></div><div><button className="icon-button" onClick={() => setFlipped(value => !value)} aria-label="Flip board" title="Flip board"><RefreshCw size={17} /></button>{room.status === 'playing' && <button className="icon-button" onClick={() => setResignCode(room.code)} aria-label="Resign online game" title="Resign game" disabled={!canAct}><Flag size={17} /></button>}</div></div>
      {viewPly !== null && <button className="online-return-live" onClick={() => setViewPly(null)}><ArrowRight size={15} />{room.status === 'finished' ? 'Show final position' : 'Return to live game'}{room.status === 'playing' && yourTurn && <span>Your move</span>}</button>}
      <p className="online-board-note">{room.status === 'waiting' ? 'You’re all set. The game starts when your friend joins.' : 'Moves are shared automatically. You can leave this view and resume from Your rooms.'}</p>
    </div><aside className="online-game-sidebar">
      <section className="online-invite-card online-card"><div className="online-card-kicker"><span>{room.status === 'waiting' ? 'YOUR INVITATION' : 'YOUR ROOM'}</span><Link2 size={15} /></div><h2>{room.status === 'waiting' ? 'Bring your rival.' : 'The board is yours.'}</h2><p>{room.status === 'waiting' ? `You’re playing ${colorName(room.yourColor).toLowerCase()}. Send your friend this code or the invitation link.` : `${room.white?.username ?? 'White'} vs. ${room.black?.username ?? 'Black'}`}</p>
        <output className="online-room-code" aria-label={`Room code ${room.code}`}>{room.code.slice(0, 4)}<span> </span>{room.code.slice(4)}</output>
        <div className="online-share-buttons"><button className="secondary-button" onClick={() => void copyRoom('code')}>{copied?.code === room.code && copied.kind === 'code' ? <Check size={15} /> : <Copy size={15} />}{copied?.code === room.code && copied.kind === 'code' ? 'Copied!' : 'Copy code'}</button><button className="secondary-button" onClick={() => void copyRoom('link')}>{copied?.code === room.code && copied.kind === 'link' ? <Check size={15} /> : <Link2 size={15} />}{copied?.code === room.code && copied.kind === 'link' ? 'Copied!' : 'Copy link'}</button></div>
        {copyFallback && <label className="online-copy-fallback">Copy this invitation<input ref={copyInput} readOnly value={copyFallback} onFocus={event => event.currentTarget.select()} /></label>}
        <div className="online-seats"><span><i className={`online-color-token ${room.yourColor}`} />Your seat<strong>{colorName(room.yourColor)}</strong></span><span><Users size={14} />{room.white && room.black ? '2 players' : '1 of 2 players'}</span></div>
        {room.status === 'waiting' && <button className="online-cancel-room" onClick={() => void online.send({ type: 'cancel' })} disabled={!canAct}>{online.operation === 'cancel' ? <LoaderCircle size={13} className="spin" /> : <X size={13} />}Cancel waiting room</button>}
      </section>
      {room.status === 'playing' && <section className="online-draw-card online-card"><Handshake size={22} /><div><h3>{room.drawOffer && room.drawOffer !== room.yourColor ? 'A draw offer' : room.drawOffer ? 'Draw offered' : 'Call it a draw?'}</h3><p>{room.drawOffer && room.drawOffer !== room.yourColor ? `${other?.username ?? 'Your opponent'} offered to share the point.` : room.drawOffer ? 'Your opponent can accept, decline, or keep playing.' : 'You can offer your opponent a draw.'}</p></div>{room.drawOffer && room.drawOffer !== room.yourColor ? <div className="online-draw-actions"><button className="secondary-button" onClick={() => void online.send({ type: 'accept-draw' })} disabled={!canAct}><Check size={14} />Accept draw</button><button className="text-button" onClick={() => void online.send({ type: 'decline-draw' })} disabled={!canAct}>Keep playing</button></div> : !room.drawOffer && <button className="online-small-button" onClick={() => void online.send({ type: 'offer-draw' })} disabled={!canAct}>{online.operation === 'offer-draw' ? <LoaderCircle size={14} className="spin" /> : <Handshake size={14} />}Offer draw</button>}</section>}
      {(room.status === 'finished' || room.status === 'cancelled') && <section className={`online-result-card online-card ${room.result === '1/2-1/2' ? 'draw' : ''}`}><span className="online-result-icon">{room.status === 'cancelled' ? <X size={25} /> : <Trophy size={28} />}</span><h3>{resultTitle(room)}</h3><p>{room.reason ?? 'This game has ended.'}{room.status === 'finished' ? '.' : ''}</p>{room.status === 'finished' && <span className="online-saved-note"><Check size={13} />Saved to both players’ game histories</span>}<button className="primary-button" onClick={online.leaveRoom}><Plus size={16} />Create another room</button></section>}
      <section className="online-moves-card online-card"><div className="online-moves-heading"><h3>The game so far</h3><span>{room.moves.length ? `${Math.ceil(room.moves.length / 2)} turns` : 'A fresh board'}</span></div><div className="online-move-head"><span>#</span><span>White</span><span>Black</span></div>
        <div className={`online-moves-scroll ${room.moves.length ? '' : 'empty'}`} ref={moveList}>{room.moves.length ? movePairs.map((pair, index) => <div className="online-move-row" key={index}><span>{index + 1}.</span>{pair.map((move, offset) => move ? <button key={offset} className={ply === index * 2 + offset + 1 ? 'selected' : ''} onClick={() => setViewPly(index * 2 + offset + 1 === room.moves.length ? null : index * 2 + offset + 1)} aria-label={`View ${colorName(move.color)} move ${index + 1}: ${move.san}`}>{move.san}</button> : <span key={offset} />)}</div>) : <div className="online-no-moves"><PawPrint size={23} /><p>Your moves will appear here.</p></div>}</div>
        <div className="online-move-navigation"><button className="icon-button" aria-label="First position" onClick={() => setViewPly(0)} disabled={ply === 0}><ChevronsLeft size={17} /></button><button className="icon-button" aria-label="Previous move" onClick={() => setViewPly(Math.max(0, ply - 1))} disabled={ply === 0}><ChevronLeft size={17} /></button><span>{ply} / {room.moves.length}</span><button className="icon-button" aria-label="Next move" onClick={() => setViewPly(ply + 1 >= room.moves.length ? null : ply + 1)} disabled={ply >= room.moves.length}><ChevronRight size={17} /></button><button className="icon-button" aria-label="Latest position" onClick={() => setViewPly(null)} disabled={viewPly === null}><ChevronsRight size={17} /></button></div>
      </section><p className="online-rules-line">Untimed · Standard chess · 400-move limit</p>
    </aside></div>
    <dialog ref={resignDialog} className="online-confirm-dialog" onCancel={() => setResignCode(null)} onClick={event => { if (event.target === event.currentTarget) setResignCode(null); }} aria-labelledby="online-resign-title"><span className="online-card-icon"><Flag size={23} /></span><h2 id="online-resign-title">Resign this game?</h2><p>Your opponent wins this game. You can always start a new one together.</p><button className="primary-button" onClick={() => { const code = resignCode; setResignCode(null); if (code === activeCode.current) void online.send({ type: 'resign' }); }} disabled={!canAct}>Resign game</button><button className="text-button" onClick={() => setResignCode(null)} autoFocus>Keep playing</button></dialog>
  </section>;
}

function RoomRow({ room, onOpen, disabled }: { room: OnlineRoomSummary; onOpen: () => void; disabled: boolean }) {
  const waiting = room.status === 'waiting', playing = room.status === 'playing';
  const status = waiting ? 'Waiting for a friend' : playing ? 'Game in progress' : resultTitle(room);
  return <button className="online-room-row" onClick={onOpen} disabled={disabled} aria-label={`${waiting || playing ? 'Resume' : 'View'} room ${room.code}`}>
    <span className={`online-room-row-icon ${room.status}`}>{waiting ? <Users size={20} /> : playing ? <Swords size={20} /> : room.status === 'finished' ? <Trophy size={19} /> : <X size={19} />}</span><span className="online-room-row-main"><strong>{waiting ? 'Your invitation' : `${room.white?.username ?? 'White'} vs. ${room.black?.username ?? 'Black'}`}</strong><small><span>{room.code}</span> · {modeName(room.mode)} · You’re {colorName(room.yourColor).toLowerCase()}</small></span><span className={`online-room-row-status ${room.status}`}>{status}</span><ArrowRight size={17} />
  </button>;
}
