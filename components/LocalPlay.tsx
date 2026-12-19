'use client';
import {useEffect,useRef,useState} from 'react';
import {Chess,type Move} from 'chess.js';
import {ArrowRight,EyeOff,Flag,Info,LockKeyhole,RefreshCw,Swords,Trophy,Users,Volume2,VolumeX} from 'lucide-react';
import {GAME_MODES,type GameMode,type VariantMode} from '@/lib/game-modes';
import {other,type Side} from '@/lib/variant-rules';
import {startLocalVariant,localContinue,localReady,localSwap,localMove,localChaos,localView,type LocalVariant} from '@/lib/local-match';
import {KnightlineEngine,type MoveRating} from '@/lib/chess-engine';
import Board from './Board';
import VariantBoard from './VariantBoard';
import ChaosPanel from './ChaosPanel';
import ChessPiece from './ChessPiece';
import MoveBadge,{RATINGS} from './MoveBadge';

const colorName=(c:Side)=>c==='w'?'White':'Black';
type ClassicRecord={move:Move;rating?:MoveRating};
type Props={visible:boolean;playSound:(capture?:boolean,end?:boolean)=>void;onCheckSound:(key:string)=>void;sound:boolean;toggleSound:()=>void;openGuide:()=>void};
export default function LocalPlay({visible,playSound,onCheckSound,sound,toggleSound,openGuide}:Props){
 const [mode,setMode]=useState<GameMode>('teddychess'),[started,setStarted]=useState(false);
 const [variant,setVariant]=useState<LocalVariant|null>(null),varRef=useRef<LocalVariant|null>(null);
 const classic=useRef(new Chess()),[fen,setFen]=useState(classic.current.fen()),[records,setRecords]=useState<ClassicRecord[]>([]);
 const [classicResult,setClassicResult]=useState<{result:string;reason:string}|null>(null),[error,setError]=useState('');
 const [autoFlip,setAutoFlip]=useState(true),[fixedSide,setFixedSide]=useState<Side>('w');
 const [generation,setGeneration]=useState(0),round=useRef(0),engine=useRef<KnightlineEngine|null>(null);
 useEffect(()=>()=>{engine.current?.destroy();engine.current=null;},[]);
 function updateVariant(next:LocalVariant){varRef.current=next;setVariant(next);}
 function start(nextMode:GameMode=mode){
  round.current++;setGeneration(round.current);engine.current?.destroy();engine.current=null;
  setMode(nextMode);setStarted(true);setError('');setFixedSide('w');setClassicResult(null);setRecords([]);
  classic.current=new Chess();setFen(classic.current.fen());
  if(nextMode==='teddychess'){varRef.current=null;setVariant(null);}else updateVariant(startLocalVariant(nextMode as VariantMode));
 }
 function restart(){if(!finished&&started&&!window.confirm('Start a new match? This unfinished match will end.'))return;start();}
 function changeMode(value:GameMode){if(value===mode)return;if(started&&!finished&&!window.confirm('Change mode? This unfinished match will end.'))return;round.current++;engine.current?.destroy();engine.current=null;varRef.current=null;setVariant(null);setStarted(false);setMode(value);setError('');setRecords([]);setClassicResult(null);classic.current=new Chess();setFen(classic.current.fen());}
 function variantAction(fn:(v:LocalVariant)=>LocalVariant,move=false){
  const current=varRef.current;if(!current)return;
  try{const next=fn(current);updateVariant(next);setError('');
   if(move){const count=(v:LocalVariant)=>v.game.board.filter(Boolean).length;playSound(count(next)<count(current),!!next.game.result);}
  }catch(e){setError(e instanceof Error?e.message:'That action is not available.');}
 }
 function classicMove(from:string,to:string,promotion?:string){
  if(!started||mode!=='teddychess'||classicResult||classic.current.isGameOver())return;
  try{
   const game=classic.current,before=game.fen(),prior=game.history({verbose:true}).map(m=>m.from+m.to+(m.promotion??'')),move=game.move({from,to,promotion});
   const index=prior.length,token=round.current;setFen(game.fen());setRecords(r=>[...r,{move}]);setError('');
   if(game.isGameOver())setClassicResult({result:game.isCheckmate()?(move.color==='w'?'1-0':'0-1'):'1/2-1/2',reason:game.isCheckmate()?'Checkmate':game.isStalemate()?'Stalemate':game.isThreefoldRepetition()?'Threefold repetition':game.isInsufficientMaterial()?'Insufficient material':'Draw'});
   playSound(!!move.captured,game.isGameOver());
   // Ratings never block the next player's move.
   const worker=engine.current??(engine.current=new KnightlineEngine());
   void worker.rateMove(before,move.from+move.to+(move.promotion??''),{playedMoves:prior}).then(rating=>{if(round.current===token)setRecords(old=>old.map((r,i)=>i===index?{...r,rating}:r));}).catch(()=>{});
  }catch{setError('That move is not legal.');}
 }
 const active:Side=variant?.viewer??classic.current.turn();
 const finished=variant?.game.result??classicResult?.result??null;
 const reason=variant?.game.reason??classicResult?.reason;
 const winner=finished==='1-0'?'w':finished==='0-1'?'b':null;
 const secret=mode==='secret',setup=variant?.game.phase==='setup',pending=variant?.game.chaos?.pending;
 const bottom=secret||autoFlip?active:fixedSide;
 const view=variant?localView(variant):null;
 const last=records.at(-1),vlast=view?.history.at(-1);
 const rating=vlast?.rating??last?.rating?.category;
 const explanation=vlast?.explanation??last?.rating?.explanation;
 function finish(result:string,reason:string){
  if(!started||finished||variant?.handoff)return;
  if(variant){updateVariant({...variant,game:{...variant.game,result,reason},handoff:false});}
  else setClassicResult({result,reason});
  playSound(false,true);
 }
 function playerRow(c:Side){return <div className={'player-row local-player '+(started&&!finished&&active===c?'active-player':'')}><div className="local-player-piece"><ChessPiece type="k" color={c}/></div><div><strong>{colorName(c)}</strong><small>Player {c==='w'?'1':'2'}</small></div><span className={'local-turn-light '+(active===c&&started&&!finished?'active':'')} aria-label={active===c&&started&&!finished?'Active player':'Waiting'}/></div>;}
 if(!visible)return null;
 if(variant?.handoff)return <section className="local-handoff" aria-label="Private handoff"><div className="local-handoff-icon"><EyeOff size={48}/></div><h2>Don't peek!</h2><p>Give the device to the other player.</p><div className="local-handoff-player"><ChessPiece type="k" color={active}/><div><strong>{colorName(active)}'s turn</strong><small>{setup?'Arrange your secret pieces':'Only your own pieces will be revealed'}</small></div></div><button autoFocus className="primary-button" onClick={()=>variantAction(localContinue)}>Continue <ArrowRight size={19}/></button><span>The board stays hidden until you continue.</span></section>;
 const history=variant?view?.history.map(m=>({san:m.san,rating:m.rating}))??[]:records.map(r=>({san:r.move.san,rating:r.rating?.category}));
 const preview=mode!=='teddychess'&&!variant?localView(startLocalVariant(mode as VariantMode)):null;
 return <div className="play-layout local-play"><section className="board-column" aria-label="Two-player chess game">
 {pending&&<div className="chaos-pause-note chaos-top-note" role="status"><strong>{colorName(active)}: dice time!</strong><span>Resolve the dice event to continue.</span></div>}
 {playerRow(other(bottom))}
 <div className="board-frame variant-board-frame">{mode==='teddychess'?<Board key={generation} fen={fen} flipped={bottom==='b'} enabled={started&&!finished} playerColor={active} winner={winner} lastMove={last?{from:last.move.from,to:last.move.to,category:last.rating?.category,explanation:last.rating?.explanation}:null} onMove={classicMove} onCheckSound={k=>onCheckSound('local:'+generation+':'+k)}/>: (view??preview)&&<VariantBoard key={generation+':'+(secret?active:'shared')} view={(view??preview)!} color={active} enabled={started&&!finished&&!pending} flipped={bottom==='b'} onMove={m=>variantAction(s=>localMove(s,m),true)} onSwap={(a,b)=>variantAction(s=>localSwap(s,a,b))} onCheckSound={k=>onCheckSound('local:'+generation+':'+k)}/>}</div>
 {playerRow(bottom)}
 {started&&!finished&&setup&&<div className="turn-dock secret-setup-dock"><div><span className="turn-dock-kicker">{colorName(active).toUpperCase()} · PRIVATE SETUP</span><strong>Drag your back-rank pieces to swap their positions.</strong></div><button className="teddy-turn-button" onClick={()=>variantAction(localReady)}><LockKeyhole size={18}/>Lock in my pieces</button></div>}
 {view?.chaos&&<ChaosPanel view={view} color={active} enabled={started&&!finished} onChoice={c=>variantAction(s=>localChaos(s,c))} opponent={colorName(other(active))}/>}
 <div className="board-toolbar"><div className="turn-status" role="status"><span className={'turn-marker '+(started&&!finished?'live':'')}/>{!started?'Ready to play':finished?(winner?colorName(winner)+' wins!':'Draw'):setup?colorName(active)+' is arranging pieces':pending?colorName(active)+' rolls the dice':colorName(active)+' to move'}</div><div className="board-actions">{!secret&&<button className="icon-button" aria-label="Flip board" title="Flip board" onClick={()=>{setAutoFlip(false);setFixedSide(other(bottom));}}><RefreshCw size={17}/></button>}<button className="icon-button" aria-label={sound?'Mute sounds':'Enable sounds'} onClick={toggleSound}>{sound?<Volume2 size={17}/>:<VolumeX size={17}/>}</button></div></div>
 {error&&<p role="alert" className="inline-error">{error}</p>}
 <div className="board-footnote"><span>{secret?'Only the active player’s pieces are visible':mode==='trapdoor'&&view?`Next trapdoor: ${12-view.history.length%12} moves`:'Drag a piece to move'}</span><button onClick={openGuide}><Info size={13}/> Move ratings</button></div>
 </section><aside className="side-column local-sidebar">
 <section className="club-card local-config"><div className="club-card-heading"><span className="club-icon lilac"><Users size={24}/></span><div><h2>Two-player</h2><p>Same device · no account required</p></div></div><label htmlFor="local-mode">Game mode</label><select id="local-mode" className="club-filter" value={mode} onChange={e=>changeMode(e.target.value as GameMode)}>{GAME_MODES.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select><p>{GAME_MODES.find(m=>m.id===mode)?.description}</p>
 {secret?<div className="local-rule"><EyeOff size={18}/><span>Private handoff after setup and every move. The other player must not peek.</span></div>:<button className="setting-toggle" aria-pressed={autoFlip} onClick={()=>{if(autoFlip)setFixedSide(bottom);setAutoFlip(!autoFlip);}}><span>Auto-flip each turn</span><i className={autoFlip?'on':''}/></button>}
 <button className="primary-button" onClick={()=>started?restart():start()}><Swords size={18}/>{started?'Start a new match':'Start match'}</button>
 {started&&!finished&&!setup&&<div className="local-game-actions"><button className="secondary-button" onClick={()=>{if(window.confirm(colorName(active)+' resigns this match?'))finish(active==='w'?'0-1':'1-0',colorName(active)+' resigned');}}><Flag size={14}/> Resign</button><button className="secondary-button" onClick={()=>{if(window.confirm('Do both players agree to a draw?'))finish('1/2-1/2','Draw by agreement');}}>Agree draw</button></div>}
 </section>
 {finished&&<section className="result-card"><Trophy size={24}/><h3>{winner?colorName(winner)+' wins!':'Draw!'}</h3><p>{reason}</p><button className="primary-button" onClick={()=>start()}>Rematch</button></section>}
 <section className="moves-card local-moves"><div className="section-title"><h3>Moves</h3><span>{history.length} moves</span></div><div className="move-table-head"><span>#</span><span>White</span><span>Black</span></div><div className="moves-scroll">{Array.from({length:Math.ceil(history.length/2)},(_,i)=><div className="move-row" key={i}><span>{i+1}.</span>{[history[i*2],history[i*2+1]].map((m,j)=><span key={j} className="local-history-move">{m?.san}{m?.rating&&<MoveBadge category={m.rating} small/>}</span>)}</div>)}{!history.length&&<p className="local-empty">Moves appear here as you play.</p>}</div></section>
 {rating&&<section className="analysis-card move-review"><MoveBadge category={rating}/><div><h3>{RATINGS[rating].name}</h3><p>{explanation}</p></div></section>}
 </aside></div>;
}
