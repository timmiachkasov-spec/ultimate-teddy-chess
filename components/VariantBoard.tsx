'use client';
import {useEffect,useState,useRef} from 'react';
import {squareName,squareIndex,type VariantView,type VariantMove,type Side,type Kind} from '@/lib/variant-rules';
import ChessPiece from './ChessPiece';
import MoveBadge from './MoveBadge';
const han={w:{k:'帥',a:'仕',b:'相',n:'馬',r:'車',c:'炮',p:'兵'},b:{k:'將',a:'士',b:'象',n:'馬',r:'車',c:'砲',p:'卒'}} as const;
const names:Record<string,string>={k:'king',q:'queen',r:'rook',b:'bishop',n:'knight',p:'pawn',a:'advisor',c:'cannon','?':'unknown piece'};
export default function VariantBoard({view,color,enabled,flipped=color==='b',onMove,onSwap}:{view:VariantView;color:Side;enabled:boolean;flipped?:boolean;onMove:(m:VariantMove)=>void;onSwap?:(from:number,to:number)=>void}){
 const [selected,setSelected]=useState<number|null>(null),[promotion,setPromotion]=useState<VariantMove[]|null>(null);
 const [w,h]=view.mode==='xiangqi'?[9,10]:[8,8];const last=view.history.at(-1);const lastTo=last?squareIndex(view.mode,last.to):-1;
 const boardRef=useRef<HTMLDivElement>(null),gesture=useRef<{from:number;x:number;y:number}|null>(null);
 const setup=view.phase==='setup'&&!view.ready.includes(color)&&!!onSwap;
 useEffect(()=>{setSelected(null);setPromotion(null);},[view.history.length,view.phase,enabled]);
 const choices=selected===null?[]:view.legal.filter(m=>m.from===selected);
 function attempt(from:number,to:number){
  if(setup){if(view.board[from]?.color===color&&Math.floor(from/w)===(color==='w'?h-1:0)&&view.board[to]?.color===color&&Math.floor(to/w)===(color==='w'?h-1:0)&&from!==to){onSwap?.(from,to);setSelected(null);return true;}return false;}
  const options=view.legal.filter(m=>m.from===from&&m.to===to);if(!options.length)return false;
  if(options.length>1)setPromotion(options);else onMove(options[0]);setSelected(null);return true;
 }
 function click(i:number){
  if(!enabled)return;
  if(setup){if(view.board[i]?.color!==color||Math.floor(i/w)!==(color==='w'?h-1:0))return;if(selected!==null&&selected!==i){onSwap?.(selected,i);setSelected(null);}else setSelected(i===selected?null:i);return;}
  const options=choices.filter(m=>m.to===i);if(options.length){if(options.length>1)setPromotion(options);else onMove(options[0]);setSelected(null);return;}
  setSelected(view.board[i]?.color===color&&i!==selected?i:null);
 }
 const rows=Array.from({length:Math.max(0,h-view.ring*2)},(_,i)=>i+view.ring),cols=Array.from({length:Math.max(0,w-view.ring*2)},(_,i)=>i+view.ring);
 if(flipped){rows.reverse();cols.reverse();}
 if(!rows.length||!cols.length)return <div className="variant-empty-board">The last trapdoor has fallen!</div>;
 return <><div className={'variant-board '+(view.mode==='xiangqi'?'xiangqi-board':'western-variant-board')} style={{gridTemplateColumns:'repeat('+cols.length+',minmax(0,1fr))',aspectRatio:cols.length+'/'+rows.length,width:view.mode==='trapdoor'?(cols.length/8*100)+'%':'100%',marginInline:'auto'}} ref={boardRef} role="group" aria-label="Variant chessboard" onPointerUp={e=>{const g=gesture.current;gesture.current=null;if(!g||!enabled)return;if(Math.hypot(e.clientX-g.x,e.clientY-g.y)<5){click(g.from);return;}const r=boardRef.current!.getBoundingClientRect(),x=Math.floor((e.clientX-r.left)/r.width*cols.length),y=Math.floor((e.clientY-r.top)/r.height*rows.length);if(x>=0&&x<cols.length&&y>=0&&y<rows.length)attempt(g.from,rows[y]*w+cols[x]);}} onPointerCancel={()=>{gesture.current=null;}}>
 {rows.flatMap(y=>cols.map(x=>{const i=y*w+x,p=view.board[i],legal=choices.some(m=>m.to===i),marked=i===lastTo,previous=last?squareIndex(view.mode,last.from)===i:false;return <div key={i} className={'variant-square '+((x+y)%2?'dark':'light')+(selected===i?' selected':'')+(marked||previous?' last':'')+(view.mode==='xiangqi'&&(y===4||y===5)?' river':'')+(view.check&&p?.color===color&&p.kind==='k'?' checked':'')}><button type="button" aria-label={squareName(view.mode,i)+', '+(p?(p.color==='w'?'white ':'black ')+names[p.kind]:'empty')+(legal?', legal move':'')} onPointerDown={e=>{if(!enabled||e.button!==0)return;e.preventDefault();boardRef.current?.setPointerCapture(e.pointerId);gesture.current={from:i,x:e.clientX,y:e.clientY};}} onClick={e=>{if(e.detail===0)click(i);}} disabled={!enabled} aria-pressed={selected===i}>
 {p&&(p.kind==='?'?<span className={'mystery-piece '+p.color}>?</span>:view.mode==='xiangqi'?<span className={'xiangqi-piece '+p.color}>{han[p.color][p.kind as keyof typeof han.w]}</span>:<ChessPiece type={p.kind as 'p'|'n'|'b'|'r'|'q'|'k'} color={p.color}/>)}
 {legal&&<span className="variant-legal"/>}{x===cols[0]&&<span className="rank-label">{squareName(view.mode,i).slice(1)}</span>}{y===rows.at(-1)&&<span className="file-label">{squareName(view.mode,i)[0]}</span>}</button>
 {marked&&p&&last?.rating&&<div className="variant-badge"><MoveBadge category={last.rating} explanation={last.explanation} interactive/></div>}</div>;}))}
 </div>{promotion&&<div className="variant-promotion"><strong>Promote pawn:</strong>{promotion.map(m=><button key={m.promotion} className="secondary-button" onClick={()=>{onMove(m);setPromotion(null);}}>{names[m.promotion as Kind]}</button>)}<button className="text-button" onClick={()=>setPromotion(null)}>Cancel</button></div>}</>;
}
