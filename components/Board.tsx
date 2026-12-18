'use client';
import { useMemo, useRef, useState, type CSSProperties } from 'react';
import { Chess, type Color, type PieceSymbol, type Square } from 'chess.js';
import ChessPiece from './ChessPiece';
import MoveBadge, {type RatingCategory} from './MoveBadge';

type LastMove={from:string;to:string;category?:RatingCategory|null;explanation?:string};
type Props={fen:string;flipped:boolean;enabled:boolean;playerColor:Color;lastMove:LastMove|null;onMove:(from:string,to:string,promotion?:string)=>void};
const names:Record<PieceSymbol,string>={p:'pawn',n:'knight',b:'bishop',r:'rook',q:'queen',k:'king'};

export default function Board({fen,flipped,enabled,playerColor,lastMove,onMove}:Props){
 const chess=useMemo(()=>new Chess(fen),[fen]);
 const [selected,setSelected]=useState<string|null>(null);
 const [drag,setDrag]=useState<{from:string;type:PieceSymbol;color:Color;x:number;y:number;size:number}|null>(null);
 const [promotion,setPromotion]=useState<{from:string;to:string}|null>(null);
 const boardRef=useRef<HTMLDivElement>(null);
 const gesture=useRef<{from:string;x:number;y:number;dragging:boolean}|null>(null);
 const currentSelection=selected&&chess.get(selected as Square)?.color===playerColor&&enabled?selected:null;
 const legal=currentSelection?chess.moves({square:currentSelection as Square,verbose:true}):[];
 const files=flipped?'hgfedcba':'abcdefgh';
 const ranks=flipped?'12345678':'87654321';
 function attempt(from:string,to:string){
   if(!enabled)return;
   const possibilities=chess.moves({square:from as Square,verbose:true}).filter(m=>m.to===to);
   if(!possibilities.length)return false;
   if(possibilities[0].promotion){setPromotion({from,to});return true;}
   setSelected(null);onMove(from,to);return true;
 }
 function select(square:string){
   if(!enabled)return;
   if(currentSelection&&attempt(currentSelection,square))return;
   setSelected(chess.get(square as Square)?.color===playerColor&&currentSelection!==square?square:null);
 }
 return <>
 <div className={`chessboard ${enabled?'interactive':''}`} ref={boardRef} role="group" aria-label="Chessboard"
  onPointerMove={e=>{
   const g=gesture.current;if(!g||!enabled)return;
   if(Math.hypot(e.clientX-g.x,e.clientY-g.y)>5)g.dragging=true;
   const p=chess.get(g.from as Square);
   if(g.dragging&&p?.color===playerColor){setSelected(g.from);setDrag({from:g.from,type:p.type,color:p.color,x:e.clientX,y:e.clientY,size:(boardRef.current?.getBoundingClientRect().width??480)/8});}
  }}
  onPointerUp={e=>{
   const g=gesture.current;gesture.current=null;setDrag(null);if(!g)return;
   if(g.dragging){const r=boardRef.current!.getBoundingClientRect();const col=Math.floor((e.clientX-r.left)/r.width*8),row=Math.floor((e.clientY-r.top)/r.height*8);if(col>=0&&col<8&&row>=0&&row<8)attempt(g.from,files[col]+ranks[row]);}
   else select(g.from);
  }}
  onPointerCancel={()=>{gesture.current=null;setDrag(null);}}>
  {[...ranks].flatMap((rank,row)=>[...files].map((file,col)=>{
   const square=file+rank,piece=chess.get(square as Square);
   const isLast=lastMove?.to===square,isFrom=lastMove?.from===square;
   const canMove=legal.some(m=>m.to===square);
   const check=piece?.type==='k'&&piece.color===chess.turn()&&chess.isCheck();
   let style:CSSProperties={};
   if(isLast&&lastMove){const sx=files.indexOf(lastMove.from[0]),sy=ranks.indexOf(lastMove.from[1]);style={'--move-x':`${(sx-col)*100}%`,'--move-y':`${(sy-row)*100}%`} as CSSProperties;}
   return <button key={square} className={`square ${(Number(rank)+file.charCodeAt(0))%2===0?'dark':'light'} ${isLast||isFrom?'last-square':''} ${currentSelection===square?'selected':''} ${check?'in-check':''}`}
    aria-label={`${square}${piece?`, ${piece.color==='w'?'white':'black'} ${names[piece.type]}`:', empty'}${canMove?', legal move':''}`}
    aria-pressed={currentSelection===square} type="button"
    onPointerDown={e=>{if(!enabled||e.button!==0)return;e.preventDefault();boardRef.current?.setPointerCapture(e.pointerId);gesture.current={from:square,x:e.clientX,y:e.clientY,dragging:false};}}
    onClick={e=>{if(e.detail===0)select(square);}}>
    {col===0&&<span className="rank-label">{rank}</span>}
    {row===7&&<span className="file-label">{file}</span>}
    {piece&&<span key={`${square}-${piece.color}-${piece.type}-${isLast?fen:''}`} className={`piece ${isLast?'just-moved':''} ${drag?.from===square?'drag-hidden':''}`} style={style}><ChessPiece type={piece.type} color={piece.color}/></span>}
    {canMove&&<span className={piece?'capture-ring':'legal-dot'}/>}
   </button>;
  }))}
  {lastMove?.category&&<div className="board-rating-marker" key={`${fen}-${lastMove.to}`} style={{left:`${files.indexOf(lastMove.to[0])*12.5}%`,top:`${ranks.indexOf(lastMove.to[1])*12.5}%`}}><span className="piece-rating"><MoveBadge category={lastMove.category} explanation={lastMove.explanation} interactive/></span></div>}
 </div>
 {drag&&<span className="drag-piece" style={{left:drag.x,top:drag.y,width:drag.size,height:drag.size}}><ChessPiece type={drag.type} color={drag.color}/></span>}
 {promotion&&<div className="modal-backdrop" onClick={()=>setPromotion(null)}><section className="modal promotion-modal" role="dialog" aria-modal="true" aria-label="Choose promotion" onClick={e=>e.stopPropagation()}><h2>Choose your promotion</h2><p>Your pawn made it.</p><div className="promotion-options">{(['q','r','b','n'] as const).map(type=><button key={type} onClick={()=>{onMove(promotion.from,promotion.to,type);setPromotion(null);setSelected(null);}} aria-label={`Promote to ${names[type]}`}><ChessPiece type={type} color={playerColor}/><span>{names[type]}</span></button>)}</div><button className="text-button" onClick={()=>setPromotion(null)}>Cancel</button></section></div>}
 </>;
}
