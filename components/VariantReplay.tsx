'use client';
import {useMemo,useState} from 'react';
import {ArrowLeft,RefreshCw,ChevronsLeft,ChevronsRight,ChevronLeft,ChevronRight,Trophy,Info} from 'lucide-react';
import {replayVariantArchive} from '@/lib/variant-archive';
import {viewVariant,other,type Side} from '@/lib/variant-rules';
import {modeName,type VariantMode} from '@/lib/game-modes';
import VariantBoard from './VariantBoard';
import MoveBadge,{RATINGS} from './MoveBadge';
type Props={pgn:string;mode:VariantMode;color:Side;result:'win'|'loss'|'draw';opponent:string;onBack:()=>void};
export default function VariantReplay({pgn,mode,color,result,opponent,onBack}:Props){
 const replay=useMemo(()=>{try{return replayVariantArchive(pgn);}catch{return null;}},[pgn]);
 const [ply,setPly]=useState<number|null>(null),[flipped,setFlipped]=useState(color==='b');
 if(!replay)return <section className="online-card"><button className="online-back" onClick={onBack}><ArrowLeft size={16}/>Your games</button><h2>This game is saved.</h2><p>The original board record is unavailable. The result remains in your history.</p></section>;
 const {final,positions}=replay,history=final.history,index=ply??history.length,shown=positions[index]??final,view=viewVariant(shown,color,true),last=view.history.at(-1),reviewable=positions.length===history.length;
 const row=(c:Side)=><div className="player-row"><div className="player-identity"><span className="person-avatar">{c===color?'Y':opponent.slice(0,1).toUpperCase()}</span><div><div className="player-name">{c===color?'You':opponent}</div><div className="player-caption">{c==='w'?'White':'Black'}</div></div></div><span className={`color-token ${c==='w'?'white-token':'black-token'}`}/></div>;
 return <><button className="online-back" onClick={onBack}><ArrowLeft size={16}/>Back to My games</button><div className="play-layout"><section className="board-column">
 {row(other(flipped?'b':'w'))}<div className="board-frame variant-board-frame"><VariantBoard view={view} color={color} flipped={flipped} enabled={false} onMove={()=>{}}/></div>{row(flipped?'b':'w')}
 <div className="board-toolbar"><div className="turn-status"><Trophy size={15}/>{index===history.length?(result==='win'?'You won!':result==='loss'?'You lost':'Draw'):'Reviewing move '+index}</div><button className="icon-button" aria-label="Flip board" onClick={()=>setFlipped(f=>!f)}><RefreshCw size={17}/></button></div>
 </section><aside className="side-column"><section className="utc-replay-summary"><span className="card-kicker">{modeName(mode)}</span><h2>You vs. {opponent}</h2><p>{final.reason??'Finished game'} · Saved to your account.</p>{!reviewable&&<p>This older match has a final board and move list, but no original starting layout.</p>}</section>
 <section className="moves-card"><div className="section-title"><h3>Moves</h3><span>{Math.ceil(history.length/2)} turns</span></div><div className="move-table-head"><span>#</span><span>White</span><span>Black</span></div><div className="moves-scroll">{Array.from({length:Math.ceil(history.length/2)},(_,i)=><div className="move-row" key={i}><span>{i+1}.</span>{[history[i*2],history[i*2+1]].map((m,j)=>m?<button key={j} className={index===i*2+j+1?'viewed':''} disabled={!reviewable} onClick={()=>setPly(i*2+j+1)}><span>{m.san}</span>{m.rating&&<MoveBadge category={m.rating} small/>}</button>:<span key={j}/>)}</div>)}</div>
 <div className="move-navigation"><button className="icon-button" aria-label="First position" disabled={!reviewable||index===0} onClick={()=>setPly(0)}><ChevronsLeft size={18}/></button><button className="icon-button" aria-label="Previous move" disabled={!reviewable||index===0} onClick={()=>setPly(index-1)}><ChevronLeft size={18}/></button><span>{index} / {history.length}</span><button className="icon-button" aria-label="Next move" disabled={!reviewable||index===history.length} onClick={()=>setPly(index+1)}><ChevronRight size={18}/></button><button className="icon-button" aria-label="Latest position" disabled={!reviewable||index===history.length} onClick={()=>setPly(null)}><ChevronsRight size={18}/></button></div></section>
 {last?.rating&&<section className={`analysis-card move-review ${last.rating}`}><MoveBadge category={last.rating}/><div><h3>{RATINGS[last.rating].name}<span>{last.san}</span></h3><p>{last.explanation}</p></div></section>}
 {!last?.rating&&<div className="analysis-card"><Info size={19}/><p>Select a move to review it.</p></div>}
 </aside></div></>;
}
