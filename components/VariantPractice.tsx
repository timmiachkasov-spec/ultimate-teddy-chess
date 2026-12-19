'use client';
import {useEffect,useRef,useState,type ReactNode} from 'react';
import {PawPrint,Play,LoaderCircle,RefreshCw,RotateCcw,Volume2,VolumeX,Flag,Trophy,Info,Flame,Sparkles,Swords,BookOpen,ChevronsLeft,ChevronsRight,ChevronLeft,ChevronRight,ArrowLeft} from 'lucide-react';
import {type VariantMode,type GameMode} from '@/lib/game-modes';
import {applyChaosAction,chaosEligible,type ChaosChoice,legalMoves,createVariant,viewVariant,playVariant,setupSwap,readyVariant,other,inCheck,squareIndex,type VariantMove,type VariantState,type Side} from '@/lib/variant-rules';
import {encodeVariantArchive} from '@/lib/variant-archive';
import {commentTactic,type TeddyEvent} from '@/lib/teddy-commentary';
import VariantBoard from './VariantBoard';
import ChaosPanel from './ChaosPanel';
import MoveBadge,{RATINGS} from './MoveBadge';

type CardProps={playing:boolean;result:unknown;gameElo:number;mood:string;dock:ReactNode;start:()=>void;experimental?:boolean};
export type VariantSave={id:string;mode:GameMode;elo:number;color:Side;result:'win'|'loss'|'draw';pgn:string;resignation:boolean};
type Props={saveGame:(game:VariantSave)=>void;saveStates:Record<string,string>;openAccount:()=>void;mode:VariantMode;elo:number;side:Side|'random';renderTeddyCard:(options:CardProps)=>ReactNode;renderPlayer:(color:Side,player:Side,elo:number,turn:Side|null)=>ReactNode;sayTeddy:(e:TeddyEvent)=>void;activateVoice:()=>void;playSound:(capture?:boolean,end?:boolean)=>void;onCheckSound?:(key:string)=>void;sound:boolean;toggleSound:()=>void;openGuide:()=>void};
export default function VariantPractice({mode,elo,side,renderTeddyCard,renderPlayer,sayTeddy,activateVoice,playSound,onCheckSound,sound,toggleSound,openGuide,saveGame,saveStates,openAccount}:Props){
 const [game,setGame]=useState<VariantState|null>(null),[player,setPlayer]=useState<Side>('w'),[gameElo,setGameElo]=useState(elo),[error,setError]=useState(''),[busy,setBusy]=useState(false),[flipped,setFlipped]=useState(false);
 const [gameId,setGameId]=useState('');
 const [past,setPast]=useState<VariantState[]>([]),[review,setReview]=useState<number|null>(null);
 const lastChaosInput=useRef<VariantState|null>(null);
 const locked=useRef(false),movesRef=useRef<HTMLDivElement>(null),generation=useRef(0);
 const cancelJob=useRef<(()=>void)|null>(null);
 useEffect(()=>()=>{generation.current++;cancelJob.current?.();},[]);
 async function calculate(current:VariantState,move?:VariantMove){
  const token=generation.current;
  try{
   return await new Promise<{move:VariantMove;next:VariantState}>((resolve,reject)=>{
    const worker=new Worker(new URL('../lib/variant-worker.ts',import.meta.url));
    const stop=()=>{clearTimeout(timeout);worker.terminate();cancelJob.current=null;};
    const fail=(message:string)=>{stop();reject(Error(message));};
    const timeout=setTimeout(()=>fail('Calculation timed out.'),6500);
    cancelJob.current=()=>fail('Game changed.');
    worker.onmessage=({data})=>{if(data.error){fail(data.error);return;}stop();resolve(data);};
    worker.onerror=()=>fail('Calculation unavailable.');
    try{worker.postMessage({state:current,move,elo:gameElo});}catch{fail('Calculation unavailable.');}
   });
  }catch(e){
   if(token!==generation.current)throw e;
   const legal=legalMoves(current),choice=move??legal[Math.floor(Math.random()*legal.length)];
   if(!choice)throw Error('No legal moves remain.');
   return {move:choice,next:playVariant(current,choice,false)};
  }
 }
 function safeVoice(){try{activateVoice();}catch{}}
 function recover(){generation.current++;cancelJob.current?.();locked.current=false;setBusy(false);setReview(null);setError('');}

 const activeSide=game?player:side==='b'?'b':'w';
 const preview=useRef(createVariant(mode,()=>.5));
 const shown=review===null?game:past[review]??game;
 const view=viewVariant(shown??preview.current,activeSide,!!game?.result);
 const history=game?viewVariant(game,activeSide).history:[];
 const playing=!!game&&!game.result,setup=game?.phase==='setup',botTurn=playing&&!setup&&(game.chaos?.pending?game.chaos.pending.owner!==player:game.turn!==player);
 const result=game?.result?game.result==='1/2-1/2'?'draw':game.result===(player==='w'?'1-0':'0-1')?'win':'loss':null;
 const ply=review??history.length,last=view.history.at(-1),pairs=Array.from({length:Math.ceil(history.length/2)},(_,i)=>[history[i*2],history[i*2+1]]);
 useEffect(()=>{if(movesRef.current)movesRef.current.scrollTop=movesRef.current.scrollHeight;},[history.length]);
 function start(){
  if(playing&&history.length&&!window.confirm('Start a new game? This match will be saved as a resignation.'))return;
  if(playing&&history.length&&game){saveCompleted({...game,result:player==='w'?'0-1':'1-0',reason:'You resigned.'},true);}
  recover();
  const c=side==='random'?(Math.random()<.5?'w':'b'):side;
  let s=createVariant(mode);if(mode==='secret'){const bot=other(c);for(let i=0;i<6;i++){const base=bot==='w'?56:0;const a=base+Math.floor(Math.random()*8),b=base+Math.floor(Math.random()*8);if(a!==b)s=setupSwap(s,bot,a,b);}s=readyVariant(s,bot);}
  setGameId(crypto.randomUUID());setPlayer(c);setGameElo(elo);setFlipped(c==='b');setGame(s);setPast([]);setReview(null);setBusy(false);setError('');safeVoice();sayTeddy(mode==='secret'?{kind:'setup',mode,stage:'arrange'}:{kind:'start',mode,color:c,elo});
 }
 function saveCompleted(next:VariantState,resignation=false){
  if(!next.result||!gameId||!next.history.length)return;
  saveGame({id:gameId,mode,elo:gameElo,color:player,result:next.result==='1/2-1/2'?'draw':next.result===(player==='w'?'1-0':'0-1')?'win':'loss',pgn:encodeVariantArchive(next),resignation});
 }
 function applyMove(current:VariantState,m:VariantMove,actor:'player'|'teddy',next:VariantState){
  const record=viewVariant(next,player).history.at(-1);
  const target=current.board[m.to],enPassant=mode!=='xiangqi'&&current.board[m.from]?.kind==='p'&&m.to===current.ep&&!target,capture=!!target&&target.color!==current.turn||enPassant;
  setPast(p=>[...p,current]);setGame(next);setError('');setReview(null);playSound(capture,!!next.result);
  if(next.result){saveCompleted(next);sayTeddy({kind:'result',mode,reason:next.reason??undefined,result:next.result==='1/2-1/2'?'draw':next.result===(player==='w'?'1-0':'0-1')?'win':'loss'});}
  else {
   const trapdoor=mode==='trapdoor'?next.ring>current.ring?'drop':next.history.length%12===11?'warning':undefined:undefined;
   const removed=trapdoor==='drop'?current.board.filter(Boolean).length-next.board.filter(Boolean).length-(capture?1:0):undefined;
   const special=record?.rookFrom?'castle':m.promotion?'promotion':enPassant?'en-passant':undefined;
   sayTeddy({kind:'move',mode,actor,rating:record?.rating,check:mode!=='secret'&&inCheck(next,next.turn),capture,san:record?.san,ply:next.history.length,tactic:mode==='secret'?undefined:commentTactic(record?.explanation),special,capturedPiece:mode==='secret'?undefined:capture?(enPassant?'p':target?.kind):undefined,remaining:capture?next.board.filter(p=>p?.color!==current.turn&&p?.kind===(enPassant?'p':target?.kind)).length:undefined,queensLeft:next.board.filter(p=>p?.kind==='q').length,piece:mode==='secret'?undefined:current.board[m.from]?.kind,trapdoor,removed});
  }
 }
 function chooseChaos(choice:ChaosChoice,actor:Side=player,current=game){
  if(!current)return;
  // The desktop and mobile controls share the same pending event. Never roll twice.
  if(actor===player){if(lastChaosInput.current===current)return;lastChaosInput.current=current;}
  try{const next=applyChaosAction(current,actor,choice);setGame(next);setError('');if(next.result){saveCompleted(next);sayTeddy({kind:'result',mode,result:next.result==='1/2-1/2'?'draw':next.result===(player==='w'?'1-0':'0-1')?'win':'loss'});}return next;}catch(e){if(actor===player)lastChaosInput.current=null;setError((e as Error).message);}
 }
 async function move(m:VariantMove){
  if(!game||game.chaos?.pending||game.turn!==player||locked.current||!playing||review!==null)return;
  const token=generation.current;locked.current=true;setBusy(true);
  try{safeVoice();const {next}=await calculate(game,m);if(token===generation.current)applyMove(game,m,'player',next);}
  catch(e){if(token===generation.current)setError((e as Error).message);}
  finally{if(token===generation.current){locked.current=false;setBusy(false);}}
 }
 async function bot(){
  if(review!==null){setReview(null);return;}
  if(!game||!botTurn||locked.current)return;const token=generation.current;locked.current=true;setBusy(true);
  try{safeVoice();await new Promise(r=>setTimeout(r,1000));if(token!==generation.current)return;
   if(game.chaos?.pending){const actor=other(player),face=game.chaos.pending.face;let next=chooseChaos(face===0?{type:'roll'}:face===1?{type:'skip'}:{type:'treaty-all'},actor,game);if(next?.chaos?.pending?.face===1){const eligible=chaosEligible(next,actor,1).filter(i=>next!.board[i]?.kind==='p');chooseChaos(eligible.length?{type:'gamble',square:eligible[0]}:{type:'skip'},actor,next);}else if(next?.chaos?.pending?.face===3)chooseChaos({type:'treaty-all'},actor,next);}
   else{const {move,next}=await calculate(game);if(token===generation.current)applyMove(game,move,'teddy',next);}
  }catch(e){if(token===generation.current)setError((e as Error).message);}
  finally{if(token===generation.current){locked.current=false;setBusy(false);}}
 }
 function swap(a:number,b:number){if(!game)return;try{setGame(setupSwap(game,player,a,b));setError('');sayTeddy({kind:'setup',mode,stage:'swap'});}catch(e){setError((e as Error).message);}}
 function ready(){if(!game)return;try{setGame(readyVariant(game,player));setError('');safeVoice();sayTeddy({kind:'setup',mode,stage:'ready'});}catch(e){setError((e as Error).message);}}
 function undo(){if(!game||busy||!playing||review!==null)return;let i=past.length-1;while(i>=0&&past[i].turn!==player)i--;if(i<0)return;setGame(past[i]);setPast(past.slice(0,i));setError('');}
 function resign(){if(!game||!playing||busy||!window.confirm('Resign this game? Teddy wins.'))return;const finished={...game,result:player==='w'?'0-1':'1-0',reason:'You resigned.'};setGame(finished);saveCompleted(finished,true);setReview(null);safeVoice();sayTeddy({kind:'result',mode,result:'loss',resigned:true});}
 const pendingDice=playing&&review===null?game?.chaos?.pending:null;
 const ownDice=!!pendingDice&&pendingDice.owner===player;
 const dock=(location:string)=>{
  if(!playing||setup)return null;
  if(ownDice)return <div className={location+' chaos-turn-control'}><ChaosPanel view={view} color={player} enabled={!busy} onChoice={choice=>chooseChaos(choice)} opponent="Teddy"/></div>;
  const teddyDice=!!pendingDice&&botTurn;
  return <div className={`turn-dock ${location} ${botTurn?'teddy-waiting':''}`}><div><span className="turn-dock-kicker">{teddyDice?'TEDDY’S DICE EVENT':botTurn?'YOU CONTROL THE PACE':'YOUR TURN'}</span><strong>{busy?'One paw on the chessboard…':teddyDice?'Teddy needs to roll the dice before play continues.':botTurn?'Ready for his next move?':'Find a move Teddy won’t see coming.'}</strong></div><button className="teddy-turn-button" onClick={bot} disabled={(!botTurn&&review===null)||busy} aria-label={teddyDice?'Roll Teddy’s dice':'Your turn, Teddy!'}>{busy?<LoaderCircle className="spin" size={18}/>:<PawPrint size={19}/>}<span>{busy?'Calculating move…':review!==null?'Resume live game':teddyDice?'Roll Teddy’s dice':'Your turn, Teddy!'}</span><Play size={13} fill="currentColor"/></button></div>;
 };
 const bottom=game?(flipped?'b':'w'):((flipped?other(activeSide):activeSide));
 const status=!game?'Ready to play':result?result==='win'?'You won!':result==='loss'?'Teddy wins!':'Draw':setup?'Arrange your secret pieces':busy?'Teddy is thinking…':review!==null?'Reviewing move '+review:game.chaos?.pending?(botTurn?'Teddy’s dice event':'Your dice event'):botTurn?'Teddy’s turn':view.check?'Check! Protect your king.':'Your move.';
 const mood=busy?'Plotting something':result==='win'?'Demanding a rematch':result==='loss'?'Victory zoomies':botTurn?'Paws on standby':playing?'Game face: on':'Accepting challengers';
 const own=history.filter(m=>m.color===activeSide);
 const brilliant=own.filter(m=>m.rating==='brilliant').length;
 let clean=0;for(let i=own.length-1;i>=0;i--){if(!own[i].rating||['blunder','semi-blunder','mistake'].includes(own[i].rating!))break;clean++;}
 const captures=history.reduce((n,m,i)=>{if(m.color!==activeSide||!past[i])return n;const prior=past[i],to=squareIndex(mode,m.to),from=squareIndex(mode,m.from);return n+(prior.board[to]?.color===other(activeSide)||(prior.board[from]?.kind==='p'&&prior.ep===to)?1:0);},0);
 return <div className="play-layout variant-practice"><section className="board-column" aria-label="Chess game">
 {review!==null&&playing&&<button className="return-live freeze-resume" onClick={()=>setReview(null)}><ArrowLeft size={15}/> Live game paused · Resume playing</button>}
 {pendingDice&&<div className="chaos-pause-note chaos-top-note" role="status"><strong>{ownDice?'🎲 Dice time — your action is required!':'🎲 Teddy’s dice event'}</strong><span>{ownDice?'Roll or choose your dice outcome before the next chess move.':'Use the Roll Teddy’s dice button to continue.'}</span></div>}
 {ownDice&&dock('board-turn-dock')}
 {renderPlayer(other(bottom),activeSide,game?gameElo:elo,playing&&!setup?(pendingDice?.owner??game.turn):null)}
 <div className="board-frame variant-board-frame"><VariantBoard key={mode+activeSide} view={view} color={activeSide} flipped={bottom==='b'} enabled={playing&&!game?.chaos?.pending&&!busy&&review===null&&(setup||!botTurn)} onMove={move} onSwap={swap} onCheckSound={onCheckSound?key=>onCheckSound(gameId+':'+key):undefined}/></div>
 {renderPlayer(bottom,activeSide,game?gameElo:elo,playing&&!setup?(pendingDice?.owner??game.turn):null)}
 {setup&&playing&&<div className="turn-dock secret-setup-dock"><div><span className="turn-dock-kicker">SECRET SETUP</span><strong>Drag one back-rank piece onto another to swap.</strong></div><button className="teddy-turn-button" disabled={game.ready.includes(player)||busy} onClick={ready}><PawPrint size={18}/>Lock in my pieces</button></div>}
 {view.chaos&&!ownDice&&<ChaosPanel view={view} color={player} enabled={playing&&!busy&&review===null} onChoice={choice=>chooseChaos(choice)} opponent="Teddy"/>}
 {!ownDice&&dock('board-turn-dock')}
 <div className="board-toolbar"><div className="turn-status" role="status">{busy?<LoaderCircle className="spin" size={15}/>:result?<Trophy size={15}/>:<span className={`turn-marker ${playing?'live':''}`}/>}<span>{status}</span></div><div className="board-actions"><button className="icon-button" title="Flip board" aria-label="Flip board" onClick={()=>setFlipped(f=>!f)}><RefreshCw size={17}/></button><button className="icon-button" title="Take back a turn" aria-label="Take back a turn" disabled={mode==='chaotic'||busy||!playing||review!==null||!past.some(p=>p.turn===player)} onClick={undo}><RotateCcw size={17}/></button><button className="icon-button" aria-label={sound?'Mute sounds':'Enable sounds'} onClick={toggleSound}>{sound?<Volume2 size={17}/>:<VolumeX size={17}/>}</button><span className="toolbar-divider"/><button className="icon-button" aria-label="Resign game" disabled={!playing||!history.length||busy} onClick={resign}><Flag size={16}/></button></div></div>
 {review!==null&&<button className="return-live" onClick={()=>setReview(null)}><ArrowLeft size={15}/>Return to current position</button>}
 <div className="board-footnote"><span>{mode==='trapdoor'&&playing?`Next trapdoor: ${12-history.length%12} moves remaining`:'Drag a piece to move'}</span><button onClick={openGuide}><Info size={13}/> Every move tells a story</button></div>
 {busy&&<button className="return-live" onClick={recover}>Cancel calculation and retry</button>}
 {error&&<p role="alert" className="inline-error">{error} <button onClick={recover}>Resume game</button></p>}
 <div className="game-pulse" aria-label="Your game highlights"><div><Flame size={18}/><strong>{clean}</strong><span>Clean streak</span></div><div><Sparkles size={18}/><strong>{brilliant}</strong><span>Brilliants</span></div><div title="Your opponent’s pieces you have captured"><Swords size={18}/><strong>{captures}</strong><span>Captures</span></div></div>
 </section><aside className="side-column">
 {renderTeddyCard({playing,result,gameElo,mood,dock:dock('side-turn-dock'),start,experimental:true})}
 <section className="moves-card"><div className="section-title"><h3>Moves</h3><span>{history.length?`${Math.ceil(history.length/2)} turns`:'A fresh board'}</span></div><div className="move-table-head"><span>#</span><span>White</span><span>Black</span></div><div ref={movesRef} className={`moves-scroll ${history.length?'':'empty'}`}>{history.length?pairs.map((pair,i)=><div className="move-row" key={i}><span>{i+1}.</span>{pair.map((m,j)=>m?<button key={j} className={ply===i*2+j+1?'viewed':''} onClick={()=>setReview(i*2+j+1===history.length?null:i*2+j+1)} disabled={busy}><span>{m.san}</span>{m.rating&&<MoveBadge category={m.rating} small/>}</button>:<span key={j}/>)}</div>):<div className="moves-empty"><BookOpen size={23} strokeWidth={1.4}/><p>Every rivalry starts somewhere.</p><span>Both sides’ moves appear here.</span></div>}</div><div className="move-navigation"><button className="icon-button" aria-label="First position" disabled={!ply||busy} onClick={()=>setReview(0)}><ChevronsLeft size={18}/></button><button className="icon-button" aria-label="Previous move" disabled={!ply||busy} onClick={()=>setReview(Math.max(0,ply-1))}><ChevronLeft size={18}/></button><span>{history.length?`${ply} / ${history.length}`:'—'}</span><button className="icon-button" aria-label="Next move" disabled={ply>=history.length||busy} onClick={()=>setReview(ply+1>=history.length?null:ply+1)}><ChevronRight size={18}/></button><button className="icon-button" aria-label="Latest position" disabled={review===null||busy} onClick={()=>setReview(null)}><ChevronsRight size={18}/></button></div></section>
 <section className={`analysis-card move-review ${last?.rating??''}`} aria-live="polite">{last?.rating?<><MoveBadge category={last.rating}/><div><h3>{RATINGS[last.rating].name}<span>{last.san}</span></h3><p>{last.explanation}</p></div></>:<><span className="analysis-icon"><Info size={19}/></span><div><h3>Nine ranks. Real chess ideas.</h3><p>Hover or tap the last move badge. Ratings compare legal continuations with a bounded tactical search.</p></div></>}</section>
 {result&&<section className="result-card"><Trophy size={22}/><h3>{result==='win'?'You beat the boss!':result==='loss'?'Teddy claims the crown.':'An even match.'}</h3><p>{game?.reason}</p><span className="save-status">{saveStates[gameId]??'Saving your game…'}</span>{saveStates[gameId]?.includes('Sign in')&&<button className="text-button" onClick={openAccount}>Sign in to save</button>}{saveStates[gameId]?.includes('Retry')&&<button className="text-button" onClick={()=>game&&saveCompleted(game,game.reason==='You resigned.')}>Retry saving</button>}<button className="secondary-button" onClick={start}>Play again</button></section>}
 </aside></div>;
}
