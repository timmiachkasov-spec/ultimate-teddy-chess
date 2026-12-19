'use client';
import {type VariantView,type Side,type ChaosChoice,squareName} from '@/lib/variant-rules';
import {Dices,ShieldCheck,Crown,Box} from 'lucide-react';
const names:Record<string,string>={p:'Pawn',n:'Knight',b:'Bishop',r:'Rook',q:'Queen',k:'King'};
const symbols:Record<string,string>={p:'♟',n:'♞',b:'♝',r:'♜',q:'♛',k:'♚'};
export default function ChaosPanel({view,color,enabled,onChoice,opponent='Opponent'}:{view:VariantView;color:Side;enabled:boolean;onChoice:(choice:ChaosChoice)=>void;opponent?:string}){
 const c=view.chaos;if(!c)return null;
 const own=c.pending?.owner===color,can=enabled&&own&&!view.result;
 const face=c.pending?.face,active=c.wheel[color];
 return <section className={`chaos-panel ${c.pending?'chaos-panel-pending':''}`} aria-label="Chaos events">
 <div className="chaos-heading"><Dices size={22}/><div><h3>Chaos chamber</h3><span>{c.pending?(own?'Your dice event · board paused':opponent+'’s dice event · board paused'):view.result?'Game complete':(7-view.history.length%7)+' moves until the next roll'}</span></div><div className="chaos-die" key={c.events.length}>{c.face??'?'}</div></div>
 <div className="chaos-outcomes"><span><Crown size={13}/>1 Gamble</span><span>◉ 2 Wheel</span><span><ShieldCheck size={13}/>3 Treaty</span><span><Box size={13}/>4 Blocks · {c.blockRolls}/4</span></div>
 <p role="status">{c.message}</p>{c.pending&&<p className="chaos-required">{own?'Resolve this event to continue the match.':'Waiting for the other player to resolve this event.'}</p>}
 {c.face===2&&!!c.wheelOptions?.length&&<div className="chaos-wheel-wrap"><div className="chaos-wheel" key={c.events.length} style={{background:'conic-gradient('+c.wheelOptions.map((_,i)=>['#8069b9','#d7b669','#5eab94','#b86e86','#668ab9','#9471c4'][i%6]+' '+i*100/c.wheelOptions!.length+'% '+(i+1)*100/c.wheelOptions!.length+'%').join(',')+')'}}>{c.wheelOptions.map((k,i)=><span key={k} style={{transform:'rotate('+((i+.5)*360/c.wheelOptions!.length)+'deg) translateY(-39px) rotate('+(-(i+.5)*360/c.wheelOptions!.length)+'deg)'}}>{symbols[k]}</span>)}<strong>{symbols[c.wheelResult??'']}</strong></div><b>Wheel selected: {names[c.wheelResult??'']}</b></div>}
 {active&&<p className="chaos-rule">Your next move: move or capture a {names[active].toLowerCase()}. If none is legal, any legal move is allowed.</p>}
 {c.treaties.filter(t=>t.owner===color).map((t,i)=><p key={i} className="chaos-rule"><ShieldCheck size={14}/> {t.square===undefined?'All pieces':squareName(view.mode,t.square)+' '+names[view.board[t.square]?.kind??'']} protected · {t.until-c.clock} moves left</p>)}
 {can&&face===0&&<button className="primary-button" onClick={()=>onChoice({type:'roll'})}><Dices size={18}/> Roll the d4</button>}
 {can&&(face===1||face===3)&&<div className="chaos-choices"><p>{face===1?'Choose a piece: 50% queen, 50% gone forever.':'Choose protection for all pieces or one eligible piece.'}</p>{face===1?<button className="secondary-button" onClick={()=>onChoice({type:'skip'})}>Skip gamble</button>:<button className="primary-button" onClick={()=>onChoice({type:'treaty-all'})}>Protect all pieces for 7 moves</button>}<div className="chaos-pieces">{view.chaosChoices?.map(i=><button className="secondary-button" key={i} onClick={()=>onChoice({type:face===1?'gamble':'treaty-piece',square:i})}>{symbols[view.board[i]?.kind??'']} {names[view.board[i]?.kind??'']} · {squareName(view.mode,i)}</button>)}</div>{face===3&&<small>Individual protection lasts 20 moves.</small>}</div>}
 </section>;
}
