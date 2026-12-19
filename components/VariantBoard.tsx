'use client';
import {useEffect,useState,useRef,type CSSProperties} from 'react';
import {squareName,squareIndex,type VariantView,type VariantMove,type Side,type Kind} from '@/lib/variant-rules';
import ChessPiece from './ChessPiece';
import KingArt from './KingArt';
import MoveBadge from './MoveBadge';
const han={w:{k:'帥',a:'仕',b:'相',n:'馬',r:'車',c:'炮',p:'兵'},b:{k:'將',a:'士',b:'象',n:'馬',r:'車',c:'砲',p:'卒'}} as const;
const names:Record<string,string>={k:'king',q:'queen',r:'rook',b:'bishop',n:'knight',p:'pawn',a:'advisor',c:'cannon','?':'unknown piece'};
type VisiblePiece=NonNullable<VariantView['board'][number]>;
type Drag={from:number;piece:VisiblePiece;x:number;y:number;size:number};
export default function VariantBoard({view,color,enabled,flipped=color==='b',onMove,onSwap,onCheckSound}:{view:VariantView;color:Side;enabled:boolean;flipped?:boolean;onMove:(m:VariantMove)=>void;onCheckSound?:(position:string)=>void;onSwap?:(from:number,to:number)=>void}){
 const [selected,setSelected]=useState<number|null>(null),[promotion,setPromotion]=useState<VariantMove[]|null>(null),[drag,setDrag]=useState<Drag|null>(null),[pending,setPending]=useState<Drag|null>(null);
 const [w,h]=view.mode==='xiangqi'?[9,10]:[8,8];const last=view.history.at(-1),lastTo=last?squareIndex(view.mode,last.displayTo??last.to):-1,lastFrom=last?squareIndex(view.mode,last.from):-1;
 const boardRef=useRef<HTMLDivElement>(null),gesture=useRef<{from:number;x:number;y:number;dragging:boolean}|null>(null),drop=useRef<{from:number;to:number;x:number;y:number}|null>(null);
 const setup=view.phase==='setup'&&!view.ready.includes(color)&&!!onSwap;
 const signature=view.board.map(p=>p?p.color+p.kind:'--').join('')+view.history.length+view.phase+view.chaos?.blocks.join();
 const checkedKey=onCheckSound&&last&&view.mode!=='secret'&&view.checkedColor===color&&view.board.some(p=>p?.kind==='k'&&p.color===color)?signature:null;
 const checkSoundRef=useRef(onCheckSound);checkSoundRef.current=onCheckSound;
 useEffect(()=>{if(checkedKey)checkSoundRef.current?.(checkedKey);},[checkedKey]);
 useEffect(()=>{setSelected(null);setPromotion(null);setDrag(null);setPending(null);gesture.current=null;},[signature,flipped]);
 useEffect(()=>{if(!enabled){setSelected(null);setDrag(null);setPending(null);setPromotion(null);gesture.current=null;}},[enabled]);
 useEffect(()=>{if(!pending)return;const t=setTimeout(()=>{setPending(null);drop.current=null;},2200);return()=>clearTimeout(t);},[pending]);
 const choices=selected===null?[]:view.legal.filter(m=>m.from===selected);
 function canSwap(from:number,to:number){return setup&&view.board[from]?.color===color&&Math.floor(from/w)===(color==='w'?h-1:0)&&view.board[to]?.color===color&&Math.floor(to/w)===(color==='w'?h-1:0)&&from!==to;}
 function attempt(from:number,to:number){
  if(setup){if(canSwap(from,to)){if(view.board[from]?.kind!==view.board[to]?.kind)onSwap?.(from,to);setSelected(null);return true;}return false;}
  const options=view.legal.filter(m=>m.from===from&&m.to===to);if(!options.length)return false;
  if(options.length>1)setPromotion(options);else onMove(options[0]);setSelected(null);return true;
 }
 function select(i:number){if(!enabled)return;if(selected!==null&&attempt(selected,i))return;if(view.board[i]?.color===color&&(!setup||Math.floor(i/w)===(color==='w'?h-1:0)))setSelected(i===selected?null:i);else setSelected(null);}
 function art(p:VisiblePiece){return p.kind==='?'?<span className={'mystery-piece '+p.color}>?</span>:view.mode==='xiangqi'?<span className={'xiangqi-piece '+p.color}>{han[p.color][p.kind as keyof typeof han.w]}</span>:<ChessPiece type={p.kind as 'p'|'n'|'b'|'r'|'q'|'k'} color={p.color}/>;}
 const rows=Array.from({length:Math.max(0,h-view.ring*2)},(_,i)=>i+view.ring),cols=Array.from({length:Math.max(0,w-view.ring*2)},(_,i)=>i+view.ring);
 if(flipped){rows.reverse();cols.reverse();}
 if(!rows.length||!cols.length)return <div className="variant-empty-board">The last trapdoor has fallen!</div>;
 const floating=drag??pending;
 const winning=view.result==='1-0'?'w':view.result==='0-1'?'b':null;
 const mate=!!winning&&(view.reason==='Checkmate'||view.mode==='xiangqi'&&view.reason==='No legal moves');
 return <><div className={'variant-board '+(view.mode==='xiangqi'?'xiangqi-board':'western-variant-board')+(enabled?' interactive':'')} style={{gridTemplateColumns:'repeat('+cols.length+',minmax(0,1fr))',aspectRatio:cols.length+'/'+rows.length,width:view.mode==='trapdoor'?(cols.length/8*100)+'%':'100%',marginInline:'auto'}} ref={boardRef} role="group" aria-label="Variant chessboard"
 onPointerMove={e=>{const g=gesture.current;if(!g||!enabled)return;if(Math.hypot(e.clientX-g.x,e.clientY-g.y)>5)g.dragging=true;const p=view.board[g.from];if(g.dragging&&p){setDrag({from:g.from,piece:p,x:e.clientX,y:e.clientY,size:boardRef.current!.getBoundingClientRect().width/cols.length});}}}
 onPointerUp={e=>{const g=gesture.current;gesture.current=null;setDrag(null);setSelected(null);if(!g||!enabled||!g.dragging)return;const r=boardRef.current!.getBoundingClientRect(),x=Math.floor((e.clientX-r.left)/r.width*cols.length),y=Math.floor((e.clientY-r.top)/r.height*rows.length);if(x<0||x>=cols.length||y<0||y>=rows.length)return;const to=rows[y]*w+cols[x],p=view.board[g.from],options=view.legal.filter(m=>m.from===g.from&&m.to===to);if(p&&((canSwap(g.from,to)&&p.kind!==view.board[to]?.kind)||options.length===1)){drop.current={from:g.from,to,x:e.clientX,y:e.clientY};setPending({from:g.from,piece:p,x:e.clientX,y:e.clientY,size:r.width/cols.length});}attempt(g.from,to);}}
 onLostPointerCapture={()=>{gesture.current=null;setDrag(null);setSelected(null);}} onPointerCancel={()=>{gesture.current=null;setDrag(null);setSelected(null);}}>
 {rows.flatMap((y,row)=>cols.map((x,col)=>{const i=y*w+x,p=view.board[i],block=view.chaos?.blocks.includes(i),shield=!!p&&view.chaos?.treaties.some(t=>t.owner===p.color&&(t.square===undefined||t.square===i)),legal=choices.some(m=>m.to===i)||selected!==null&&canSwap(selected,i),marked=i===lastTo,previous=i===lastFrom;const mated=mate&&p?.kind==='k'&&p.color!==winning;const checked=mated||view.mode!=='secret'&&p?.kind==='k'&&p.color===view.checkedColor;
 let source=marked?lastFrom:-1;
 if(last?.rookTo&&i===squareIndex(view.mode,last.rookTo)&&last.rookFrom)source=squareIndex(view.mode,last.rookFrom);
 const d=drop.current,r=boardRef.current?.getBoundingClientRect();if(setup&&d&&i===d.to)source=d.from;else if(setup&&d&&i===d.from)source=d.to;
 const sx=source>=0?cols.indexOf(source%w):-1,sy=source>=0?rows.indexOf(Math.floor(source/w)):-1;
 const moving=source>=0&&sx>=0&&sy>=0&&source!==i;
 const dropped=!!(r&&d&&i===d.to&&source===d.from);
 const motion:CSSProperties=moving?{'--move-x':dropped?`${d!.x-(r!.left+(col+.5)*r!.width/cols.length)}px`:`${(sx-col)*116}%`,'--move-y':dropped?`${d!.y-(r!.top+(row+.5)*r!.height/rows.length)}px`:`${(sy-row)*116}%`} as CSSProperties:{};
 return <div key={i} className={'variant-square '+((x+y)%2?'dark':'light')+(selected===i?' selected':'')+(marked||previous?' last':'')+(view.mode==='xiangqi'&&(y===4||y===5)?' river':'')+(checked?' checked':'')+(block?' chaos-block-square':'')}><button type="button" aria-label={squareName(view.mode,i)+', '+(p?(p.color==='w'?'white ':'black ')+names[p.kind]:block?'blocked':'empty')+(legal?', legal move':'')}
 onPointerDown={e=>{if(!enabled||e.button!==0||p?.color!==color||pending||setup&&Math.floor(i/w)!==(color==='w'?h-1:0))return;e.preventDefault();drop.current=null;boardRef.current?.setPointerCapture(e.pointerId);setSelected(i);gesture.current={from:i,x:e.clientX,y:e.clientY,dragging:false};}} onClick={e=>{if(e.detail===0)select(i);}} disabled={!enabled} aria-pressed={selected===i}>
 {p&&<span key={`${i}-${p.color}-${p.kind}-${moving?signature:''}`} className={`variant-piece-motion ${moving?'just-moved':''} ${floating?.from===i?'drag-hidden':''}`} style={motion}><KingArt checked={checked} mated={mated} celebrate={p.color===winning} knight={p.kind==='n'}>{art(p)}</KingArt></span>}
 {block&&<span className="chaos-block" aria-label="Blocked square">▦</span>}{shield&&<span className="chaos-shield" title="Protected by treaty">⬡</span>}
 {legal&&<span className={p?'variant-capture-ring':'variant-legal'}/>}
 {x===cols[0]&&<span className="rank-label">{squareName(view.mode,i).slice(1)}</span>}{y===rows.at(-1)&&<span className="file-label">{squareName(view.mode,i)[0]}</span>}</button>
 {marked&&p&&last?.rating&&<div className="variant-badge"><MoveBadge category={last.rating} explanation={last.explanation} interactive/></div>}</div>;}))}
 </div>{floating&&<span className="drag-piece variant-drag-piece" style={{left:floating.x,top:floating.y,width:floating.size,height:floating.size}}><KingArt>{art(floating.piece)}</KingArt></span>}
 {promotion&&<div className="variant-promotion"><strong>Promote pawn:</strong>{promotion.map(m=><button key={m.promotion} className="secondary-button" onClick={()=>{onMove(m);setPromotion(null);}}>{names[m.promotion as Kind]}</button>)}<button className="text-button" onClick={()=>setPromotion(null)}>Cancel</button></div>}</>;
}
