import { tacticalEvidence, provenSacrifice, type TacticalRules } from './tactical-evidence.ts';
import type { VariantMode } from './game-modes.ts';
import type { RatingCategory } from './chess-rating.ts';
export type Side='w'|'b';
export type Kind='p'|'n'|'b'|'r'|'q'|'k'|'a'|'c';
export type Piece={color:Side;kind:Kind};
export type Board=(Piece|null)[];
export type VariantMove={from:number;to:number;promotion?:Kind};
export type VariantRecord={from:string;to:string;color:Side;san:string;rating?:RatingCategory;explanation?:string;promotion?:Kind;displayTo?:string;rookFrom?:string;rookTo?:string};
export type ChaosChoice={type:'roll'}|{type:'gamble';square:number}|{type:'skip'}|{type:'treaty-all'}|{type:'treaty-piece';square:number};
export type ChaosLog={ply:number;choice:ChaosChoice;random:number[]};
export type ChaosState={rulesVersion?:2;clock:number;blocks:number[];blockRolls:number;pending:null|{owner:Side;face:0|1|3};wheel:Partial<Record<Side,Kind>>;treaties:{owner:Side;until:number;square?:number}[];events:ChaosLog[];message:string;face?:number;wheelOptions?:Kind[];wheelResult?:Kind};
export type VariantState={mode:VariantMode;board:Board;turn:Side;ring:number;phase:'setup'|'play';ready:Side[];castle:{w:number[];b:number[]};ep:number|null;half:number;history:VariantRecord[];positions:string[];result:string|null;reason:string|null;initialBoard?:Board;chaos?:ChaosState};
export type VariantView=Omit<VariantState,'castle'|'ep'|'half'|'positions'|'board'|'initialBoard'>&{board:(Piece|{color:Side;kind:'?'}|null)[];legal:VariantMove[];check:boolean;checkedColor?:Side;chaosChoices?:number[]};
export const other=(c:Side):Side=>c==='w'?'b':'w';
const size=(mode:VariantMode)=>mode==='xiangqi'?{w:9,h:10}:{w:8,h:8};
const coord=(i:number,w:number)=>[i%w,Math.floor(i/w)] as const;
export const squareName=(mode:VariantMode,i:number)=>{const {w,h}=size(mode);const [x,y]=coord(i,w);return String.fromCharCode(97+x)+(mode==='xiangqi'?h-1-y:h-y);};
export function squareIndex(mode:VariantMode,s:string){const {w,h}=size(mode);const m=/^([a-i])(10|[0-9])$/.exec(s);if(!m)return -1;const x=m[1].charCodeAt(0)-97,y=mode==='xiangqi'?h-1-Number(m[2]):h-Number(m[2]);return x>=0&&x<w&&y>=0&&y<h?y*w+x:-1;}
const val:Record<Kind,number>={p:1,n:3,b:3,r:5,q:9,k:1000,a:2,c:4};
const pick=(n:number,rng:()=>number)=>Math.floor(rng()*n);
export function backRank960(rng=Math.random):Kind[]{const a:(Kind|null)[]=Array(8).fill(null);a[pick(4,rng)*2]='b';a[pick(4,rng)*2+1]='b';const fill=(k:Kind)=>{const free=a.flatMap((p,i)=>p===null?[i]:[]);a[free[pick(free.length,rng)]]=k;};fill('q');fill('n');fill('n');const free=a.flatMap((p,i)=>p===null?[i]:[]);a[free[0]]='r';a[free[1]]='k';a[free[2]]='r';return a as Kind[];}
export function createVariant(mode:VariantMode,rng=Math.random):VariantState{
 const {w,h}=size(mode),board:Board=Array(w*h).fill(null);const rank:Kind[]=mode==='xiangqi'?['r','n','b','a','k','a','b','n','r']:mode==='teddy960'?backRank960(rng):['r','n','b','q','k','b','n','r'];
 for(const color of ['w','b'] as const){const y=color==='w'?h-1:0;rank.forEach((kind,x)=>board[y*w+x]={color,kind});if(mode==='xiangqi'){const dir=color==='w'?-1:1;for(const x of [1,7])board[(y+2*dir)*w+x]={color,kind:'c'};for(const x of [0,2,4,6,8])board[(y+3*dir)*w+x]={color,kind:'p'};}else for(let x=0;x<w;x++)board[(color==='w'?6:1)*w+x]={color,kind:'p'};}
 const rooks=(c:Side)=>board.flatMap((p,i)=>p?.color===c&&p.kind==='r'?[i]:[]);
 const s:VariantState={mode,board,turn:'w',ring:0,phase:mode==='secret'?'setup':'play',ready:[],castle:{w:mode==='secret'||mode==='xiangqi'?[]:rooks('w'),b:mode==='secret'||mode==='xiangqi'?[]:rooks('b')},ep:null,half:0,history:[],positions:[],result:null,reason:null};if(mode==='chaotic')s.chaos={rulesVersion:2,clock:0,blocks:[],blockRolls:0,pending:null,wheel:{},treaties:[],events:[],message:'The first die rolls after move 5.'};s.positions=[positionKey(s)];s.initialBoard=[...board];return s;
}
export const chaosInterval=(c:ChaosState)=>c.rulesVersion===2?5:7;
export function positionKey(s:VariantState){return s.board.map(p=>p?p.color+p.kind:'--').join('')+s.turn+s.ring+JSON.stringify(s.castle)+s.ep+(s.chaos?JSON.stringify([s.chaos.blocks,s.chaos.blockRolls,s.chaos.wheel,s.chaos.treaties.map(t=>[t.owner,t.square,t.until-s.chaos!.clock]),s.chaos.clock%chaosInterval(s.chaos),s.chaos.pending]):'');}
function inside(s:VariantState,x:number,y:number){const {w,h}=size(s.mode);return x>=s.ring&&x<w-s.ring&&y>=s.ring&&y<h-s.ring;}
const palace=(c:Side,x:number,y:number)=>x>=3&&x<=5&&(c==='w'?y>=7&&y<=9:y>=0&&y<=2);
function pseudo(s:VariantState,from:number,attack=false):VariantMove[]{
 const p=s.board[from];if(!p)return [];const {w,h}=size(s.mode),[x,y]=coord(from,w),dir=p.color==='w'?-1:1,out:VariantMove[]=[];
 const blocked=(a:number,b:number)=>s.chaos?.blocks.includes(b*w+a)??false;
 const at=(a:number,b:number)=>inside(s,a,b)?s.board[b*w+a]:null;
 const add=(a:number,b:number,onlyCapture=false,onlyEmpty=false)=>{if(!inside(s,a,b)||blocked(a,b))return;const target=at(a,b);if(target?.color===p.color||onlyCapture&&!target||onlyEmpty&&target)return;if(!attack&&target?.kind==='k')return;const to=b*w+a;if(p.kind==='p'&&s.mode!=='xiangqi'&&(b===s.ring||b===h-1-s.ring)){for(const promotion of ['q','r','b','n'] as const)out.push({from,to,promotion});}else out.push({from,to});};
 const line=(dx:number,dy:number,cannon=false)=>{let screened=false;for(let a=x+dx,b=y+dy;inside(s,a,b);a+=dx,b+=dy){if(blocked(a,b))break;const target=at(a,b);if(cannon){if(!screened){if(target)screened=true;else if(!attack)add(a,b);}else if(target){add(a,b,true);break;}}else{add(a,b);if(target)break;}}};
 const orth=[[1,0],[-1,0],[0,1],[0,-1]],diag=[[1,1],[-1,1],[1,-1],[-1,-1]];
 if(s.mode==='xiangqi'){
  switch(p.kind){
   case 'p':add(x,y+dir);if(p.color==='w'?y<=4:y>=5){add(x+1,y);add(x-1,y);}break;
   case 'r':for(const [a,b] of orth)line(a,b);break;
   case 'c':for(const [a,b] of orth)line(a,b,true);break;
   case 'n':for(const [dx,dy] of [[1,2],[-1,2],[1,-2],[-1,-2],[2,1],[-2,1],[2,-1],[-2,-1]])if(!at(x+(Math.abs(dx)===2?Math.sign(dx):0),y+(Math.abs(dy)===2?Math.sign(dy):0)))add(x+dx,y+dy);break;
   case 'b':for(const [dx,dy] of diag){const a=x+2*dx,b=y+2*dy;if((p.color==='w'?b>=5:b<=4)&&!at(x+dx,y+dy))add(a,b);}break;
   case 'a':for(const [dx,dy] of diag)if(palace(p.color,x+dx,y+dy))add(x+dx,y+dy);break;
   case 'k':for(const [dx,dy] of orth)if(palace(p.color,x+dx,y+dy))add(x+dx,y+dy);if(attack){for(let b=y+dir;inside(s,x,b);b+=dir){const t=at(x,b);if(t){if(t.kind==='k'&&t.color!==p.color)add(x,b,true);break;}}}break;
  }return out;
 }
 switch(p.kind){
  case 'p':
   if(!attack){if(inside(s,x,y+dir)&&!blocked(x,y+dir)&&!at(x,y+dir)){add(x,y+dir,false,true);if(y===(p.color==='w'?h-2:1)&&!at(x,y+2*dir))add(x,y+2*dir,false,true);}}
   for(const dx of [-1,1]){const a=x+dx,b=y+dir;if(inside(s,a,b)){if(blocked(a,b))continue;if(attack){out.push({from,to:b*w+a});}else if(at(a,b))add(a,b,true);else if(s.ep===b*w+a)out.push({from,to:b*w+a});}}break;
  case 'n':for(const [dx,dy] of [[1,2],[-1,2],[1,-2],[-1,-2],[2,1],[-2,1],[2,-1],[-2,-1]])add(x+dx,y+dy);break;
  case 'b':for(const [a,b] of diag)line(a,b);break;
  case 'r':for(const [a,b] of orth)line(a,b);break;
  case 'q':for(const [a,b] of [...orth,...diag])line(a,b);break;
  case 'k':for(const [a,b] of [...orth,...diag])add(x+a,y+b);break;
 }
 return out;
}
function attacked(s:VariantState,i:number,by:Side){return s.board.some((p,j)=>p?.color===by&&pseudo(s,j,true).some(m=>m.to===i));}
export function inCheck(s:VariantState,color:Side){const k=s.board.findIndex(p=>p?.color===color&&p.kind==='k');return k<0||attacked(s,k,other(color));}
function castleChoices(s:VariantState,from:number):VariantMove[]{const p=s.board[from];if(p?.kind!=='k'||s.ring||s.mode==='secret'||s.mode==='xiangqi'||inCheck(s,p.color))return [];const y=Math.floor(from/8),result:VariantMove[]=[];for(const rook of s.castle[p.color]){if(s.board[rook]?.kind!=='r'||s.board[rook]?.color!==p.color||Math.floor(rook/8)!==y)continue;const kingEnd=y*8+(rook>from?6:2),rookEnd=y*8+(rook>from?5:3);const path=(a:number,b:number)=>Array.from({length:Math.abs(a-b)+1},(_,i)=>Math.min(a,b)+i);const occupied=[...path(from,kingEnd),...path(rook,rookEnd)];if(occupied.some(i=>s.chaos?.blocks.includes(i)||i!==from&&i!==rook&&s.board[i]))continue;const transit=path(from,kingEnd);if(transit.some(i=>{const b=[...s.board];b[from]=null;if(i===rook)b[rook]=null;b[i]=p;return attacked({...s,board:b},i,other(p.color));}))continue;const next=applyBoard(s,{from,to:rook});if(!inCheck(next,p.color))result.push({from,to:rook});}return result;}
function captureSquare(s:VariantState,m:VariantMove){
 const p=s.board[m.from],victim=s.board[m.to];
 if(victim&&victim.color!==p?.color)return m.to;
 if(p?.kind==='p'&&s.mode!=='xiangqi'&&s.ep===m.to&&!victim)return m.to+(p.color==='w'?size(s.mode).w:-size(s.mode).w);
 return -1;
}
function protectedCapture(s:VariantState,m:VariantMove){
 const i=captureSquare(s,m),p=s.board[i];return !!p&&!!s.chaos?.treaties.some(t=>t.owner===p.color&&t.until>s.chaos!.clock&&(t.square===undefined||t.square===i));
}
function applyBoard(s:VariantState,m:VariantMove):VariantState{
 const board=[...s.board],p=board[m.from]!;const {w}=size(s.mode),old=board[m.to];const castle=p.kind==='k'&&old?.kind==='r'&&old.color===p.color;const rights={w:[...s.castle.w],b:[...s.castle.b]};rights[p.color]=p.kind==='k'?[]:rights[p.color].filter(i=>i!==m.from);rights[other(p.color)]=rights[other(p.color)].filter(i=>i!==m.to);
 board[m.from]=null;if(castle){board[m.to]=null;const y=Math.floor(m.from/w);board[y*w+(m.to>m.from?6:2)]=p;board[y*w+(m.to>m.from?5:3)]=old;}else{if(s.mode!=='xiangqi'&&p.kind==='p'&&m.to===s.ep&&!old)board[m.to+(p.color==='w'?w:-w)]=null;board[m.to]=m.promotion?{...p,kind:m.promotion}:p;}
 const chaos=s.chaos?{...s.chaos,clock:s.chaos.clock+1,wheel:{...s.chaos.wheel,[p.color]:undefined},treaties:s.chaos.treaties.filter(t=>t.until>s.chaos!.clock+1).map(t=>t.square===m.from?{...t,square:castle?Math.floor(m.from/w)*w+(m.to>m.from?6:2):m.to}:castle&&t.square===m.to?{...t,square:Math.floor(m.from/w)*w+(m.to>m.from?5:3)}:t)}:undefined;
 return {...s,board,chaos,castle:rights,turn:other(p.color),ep:s.mode!=='xiangqi'&&p.kind==='p'&&Math.abs(m.from-m.to)===2*w?(m.from+m.to)/2:null,half:p.kind==='p'||old?0:s.half+1};
}
function rawLegal(s:VariantState,color=s.turn):VariantMove[]{if(s.result||s.phase!=='play')return [];return s.board.flatMap((p,i)=>p?.color===color?[...pseudo(s,i).filter(m=>!protectedCapture(s,m)&&!inCheck(applyBoard(s,m),color)),...castleChoices(s,i)]:[]);}
function wheelMatch(s:VariantState,m:VariantMove,kind:Kind){return s.board[m.from]?.kind===kind||s.board[captureSquare(s,m)]?.kind===kind;}
export function legalMoves(s:VariantState,color=s.turn):VariantMove[]{
 const moves=rawLegal(s,color),kind=s.chaos?.wheel[color];if(!kind)return moves;
 const restricted=moves.filter(m=>wheelMatch(s,m,kind));return restricted.length?restricted:moves;
}
export function chaosEligible(s:VariantState,owner:Side,face:1|3):number[]{
 return s.board.flatMap((p,i)=>{
  if(!p||p.color!==owner||p.kind==='k'||face===1&&p.kind==='q'||face===3&&p.kind==='q')return [];
  if(face===1){const board=[...s.board];board[i]=null;if(inCheck({...s,board},owner))return [];}
  return [i];
 });
}
export function chaosWheelKinds(s:VariantState,owner:Side):Kind[]{
 return [...new Set(rawLegal({...s,ep:s.turn===owner?s.ep:null},owner).flatMap(m=>[s.board[m.from]?.kind,s.board[captureSquare(s,m)]?.kind].filter((k):k is Kind=>!!k)))];
}
export function applyChaosAction(s:VariantState,actor:Side,choice:ChaosChoice,rng=Math.random):VariantState{
 const c=s.chaos,pending=c?.pending;if(s.mode!=='chaotic'||!c||!pending||s.result||pending.owner!==actor)throw Error('It is not your dice event.');
 const rolls:number[]=[];const random=()=>{const v=rng();if(!Number.isFinite(v)||v<0||v>=1)throw Error('Invalid dice randomness.');rolls.push(v);return v;};
 let board=[...s.board],castle={w:[...s.castle.w],b:[...s.castle.b]},next:ChaosState={...c,pending:null,blocks:[...c.blocks],wheel:{...c.wheel},treaties:[...c.treaties]};
 if(choice.type==='roll'&&pending.face===0){
  const face=1+Math.floor(random()*(c.rulesVersion===2?6:c.blockRolls>=4?3:4));next.face=face;next.wheelOptions=undefined;next.wheelResult=undefined;
  if(face===1){next.pending={owner:actor,face:1};next.message='Queen Gamble — choose a piece or skip.';}
  else if(face===2){const kinds=chaosWheelKinds(s,actor),kind=kinds[Math.floor(random()*kinds.length)];next.wheelOptions=kinds;next.wheelResult=kind;if(kind){next.wheel[actor]=kind;next.message='Piece Wheel: '+kind.toUpperCase()+' — move or capture this type on your next turn.';}else next.message='Piece Wheel: no available piece type.';}
  else if(face===3){next.pending={owner:actor,face:3};next.message='Treaty of Not Capturing — choose protection.';}
  else if(c.rulesVersion!==2){const empty=board.flatMap((p,i)=>!p&&!c.blocks.includes(i)?[i]:[]);for(let n=0;n<5&&empty.length;n++){const i=Math.floor(random()*empty.length);next.blocks.push(empty.splice(i,1)[0]);}next.blockRolls++;next.message='Blocks: '+(next.blocks.length-c.blocks.length)+' permanent blocks appeared!';}
  else if(face===4){
   // Reinforcements spawn only on an empty home pawn square, never on a king.
   const home=actor==='w'?6:1;
   const eligible=board.flatMap((p,i)=>!p&&Math.floor(i/8)===home?[i]:[]);
   if(eligible.length){
    const i=eligible[Math.floor(random()*eligible.length)];board[i]={color:actor,kind:'p'};
    next.message='Pawn Drop: a new pawn arrived on '+squareName(s.mode,i)+'!';
   }else next.message='Pawn Drop: no room for reinforcements. Lucky escape!';
  }
  else if(face===5){
   // Randomly exchange two distinct friendly officers, never kings or pawns.
   // Preserve the rolling player's king safety and follow any individual shields.
   const pieces=board.flatMap((p,i)=>p?.color===actor&&['n','b','r','q'].includes(p.kind)?[i]:[]);
   const pairs:[number,number][]=[];
   for(const a of pieces)for(const b of pieces)if(a<b&&board[a]!.kind!==board[b]!.kind){
    const trial=[...board];[trial[a],trial[b]]=[trial[b],trial[a]];
    if(!inCheck({...s,board:trial},actor))pairs.push([a,b]);
   }
   if(pairs.length){
    const [a,b]=pairs[Math.floor(random()*pairs.length)];[board[a],board[b]]=[board[b],board[a]];
    castle[actor]=castle[actor].filter(i=>i!==a&&i!==b);
    next.treaties=next.treaties.map(t=>t.owner===actor&&t.square===a?{...t,square:b}:t.owner===actor&&t.square===b?{...t,square:a}:t);
    next.message='Swap Storm: your pieces on '+squareName(s.mode,a)+' and '+squareName(s.mode,b)+' traded places!';
   }else next.message='Swap Storm: no safe swap available.';
  }
  else if(face===6){
   // Treaties still protect pieces from this event; never expose the roller's king.
   const eligible=board.flatMap((p,i)=>{
    if(p?.color!==other(actor)||p.kind!=='p'||c.treaties.some(t=>t.owner===p.color&&t.until>c.clock&&(t.square===undefined||t.square===i)))return [];
    const trial=[...board];trial[i]=null;return inCheck({...s,board:trial},actor)?[]:[i];
   });
   if(eligible.length){
    const i=eligible[Math.floor(random()*eligible.length)];board[i]=null;
    next.message='Pawn Tax: an opponent pawn vanished from '+squareName(s.mode,i)+'!';
   }else next.message='Pawn Tax: no unprotected, safely removable enemy pawn.';
  }
 }else if(pending.face===1&&(choice.type==='gamble'||choice.type==='skip')){
  if(choice.type==='gamble'){
   if(!chaosEligible(s,actor,1).includes(choice.square))throw Error('Choose an eligible piece.');
   const success=random()<.5;board[choice.square]=success?{color:actor,kind:'q'}:null;
   next.treaties=next.treaties.filter(t=>t.square!==choice.square);castle[actor]=castle[actor].filter(i=>i!==choice.square);
   next.message=success?'Queen Gamble: SUCCESS! A queen appeared.':'Queen Gamble: FAILED! The piece disappeared.';
  }else next.message='Queen Gamble declined.';
 }else if(pending.face===3&&(choice.type==='treaty-all'||choice.type==='treaty-piece')){
  if(choice.type==='treaty-piece'&&!chaosEligible(s,actor,3).includes(choice.square))throw Error('Choose a non-queen, non-king piece.');
  next.treaties.push({owner:actor,until:c.clock+(choice.type==='treaty-all'?chaosInterval(c):20),...(choice.type==='treaty-piece'?{square:choice.square}:{})});
  next.message=choice.type==='treaty-all'?'Treaty: your pieces are protected for '+chaosInterval(c)+' moves.':'Treaty: selected piece protected for 20 moves.';
 }else throw Error('That dice choice is not available.');
 next.events=[...c.events,{ply:s.history.length,choice,random:rolls}];
 let result:VariantState={...s,board,castle,chaos:next};
 if(!next.pending&&!legalMoves(result).length)result=inCheck(result,result.turn)?end(result,winner(other(result.turn)),'Checkmate'):end(result,'1/2-1/2','Stalemate');
 return result;
}

export function setupSwap(s:VariantState,color:Side,from:number,to:number){if(s.phase!=='setup'||s.ready.includes(color)||from===to||s.board[from]?.color!==color||s.board[to]?.color!==color||Math.floor(from/8)!==(color==='w'?7:0)||Math.floor(to/8)!==(color==='w'?7:0))throw Error('Swap two pieces on your own back rank before locking in.');const board=[...s.board];[board[from],board[to]]=[board[to],board[from]];return {...s,board};}
export function readyVariant(s:VariantState,color:Side){if(s.phase!=='setup'||s.ready.includes(color))throw Error('Your arrangement is already locked.');const ready=[...s.ready,color];const next={...s,ready,phase:ready.length===2?'play' as const:'setup' as const};return {...next,positions:[positionKey(next)],initialBoard:[...next.board]};}
const winner=(c:Side)=>c==='w'?'1-0':'0-1';
function end(s:VariantState,result:string,reason:string){return {...s,result,reason};}
// A single transition function is shared by the rules and search, including trapdoors.
function transition(s:VariantState,m:VariantMove,ply:number):VariantState {
 let next=applyBoard(s,m);
 if(s.mode==='trapdoor'&&ply%12===0){
  const ring=next.ring+1,{w}=size(s.mode);next={...next,ring,ep:null,castle:{w:[],b:[]},board:next.board.map((p,i)=>{const [x,y]=coord(i,w);return inside({...next,ring},x,y)?p:null;})};
  const white=next.board.some(p=>p?.color==='w'&&p.kind==='k'),black=next.board.some(p=>p?.color==='b'&&p.kind==='k');
  if(!white||!black)return end(next,white?'1-0':black?'0-1':'1/2-1/2',white||black?'A king fell through the trapdoor':'Both kings fell through the trapdoor');
 }
 return next;
}
const material:Record<Kind,number>={p:100,n:320,b:330,r:500,q:900,k:0,a:200,c:450};
const pieceValue=(s:VariantState,k:Kind)=>s.mode==='xiangqi'?({p:100,n:400,b:200,r:900,q:900,k:0,a:200,c:450}[k]):material[k];
const MATE=30000;
function terminal(s:VariantState,perspective:Side,ply=0):number|null{
 if(!s.result)return null;return s.result==='1/2-1/2'?0:s.result===winner(perspective)?MATE-ply:-MATE+ply;
}
function evaluate(s:VariantState,perspective:Side,ply:number){
 const result=terminal(s,perspective);if(result!==null)return result;
 const {w,h}=size(s.mode);let score=0;
 for(let i=0;i<s.board.length;i++){
  const p=s.board[i];if(!p)continue;const [x,y]=coord(i,w),sign=p.color===perspective?1:-1;
  const advance=p.color==='w'?h-1-y:y,center=(w-1)/2-Math.abs(x-(w-1)/2)+(h-1)/2-Math.abs(y-(h-1)/2);
  let value=pieceValue(s,p.kind);
  if(p.kind==='p')value+=advance*(s.mode==='xiangqi'?8:9)+center*3;
  else if(p.kind==='n'||p.kind==='b'||p.kind==='c')value+=center*7+(advance>0?13:0);
  else if(p.kind==='r'||p.kind==='q')value+=center*2;
  else if(p.kind==='k'&&s.mode!=='trapdoor'&&s.mode!=='xiangqi')value+=advance===0?18:-advance*8;
  if(s.mode==='trapdoor'){
   const distance=Math.min(x,y,w-1-x,h-1-y)-s.ring,remaining=12-ply%12;
   if(distance===0){const urgency=Math.max(0,(10-remaining)/10);value-=p.kind==='k'?500+urgency*2600:pieceValue(s,p.kind)*(.15+urgency*.65);}
   if(p.kind==='k')value+=distance*180;
  }
  score+=sign*value;
 }
 return score;
}
function ordered(s:VariantState,moves:VariantMove[]){
 const priority=(m:VariantMove)=>{const victim=s.board[m.to],p=s.board[m.from]!;return (victim&&victim.color!==p.color?10*pieceValue(s,victim.kind)-pieceValue(s,p.kind):0)+(m.promotion?8000:0);};
 return [...moves].sort((a,b)=>priority(b)-priority(a));
}
// Recapture on the contested square before evaluating a leaf. This prevents
// simple exchanges from being scored as a lost piece just beyond the horizon.
function exchange(s:VariantState,focus:number,ply:number,depth:number):number{
 const stand=evaluate(s,s.turn,ply);if(!depth||s.result||focus<0)return stand;
 const target=s.board[focus];if(!target||target.color===s.turn)return stand;
 let best=stand;
 for(const m of s.board.flatMap((p,i)=>p?.color===s.turn?pseudo(s,i).filter(a=>a.to===focus&&!protectedCapture(s,a)&&!inCheck(applyBoard(s,a),s.turn)):[])){
  const next=transition(s,m,ply+1);best=Math.max(best,-exchange(next,focus,ply+1,depth-1));
 }
 return best;
}
function negamax(s:VariantState,depth:number,alpha:number,beta:number,ply:number,budget:{nodes:number},focus:number):number{
 const endScore=terminal(s,s.turn,ply);if(endScore!==null)return endScore;
 if(depth===0||--budget.nodes<=0){if(inCheck(s,s.turn)&&!legalMoves(s).length)return -MATE+ply;return exchange(s,focus,ply,2);}
 const moves=legalMoves(s);if(!moves.length)return inCheck(s,s.turn)||s.mode==='xiangqi'?-MATE+ply:0;
 let best=-Infinity;
 for(const m of ordered(s,moves)){
  const next=transition(s,m,ply+1);const value=-negamax(next,depth-1,-beta,-alpha,ply+1,budget,m.to);
  best=Math.max(best,value);alpha=Math.max(alpha,value);if(alpha>=beta)break;
 }
 return best;
}
type Scored={move:VariantMove;score:number};
function scoreMoves(s:VariantState,moves:VariantMove[],depth:number,nodes:number):Scored[]{
 const ply=s.history.length+1,budget={nodes};
 return ordered(s,moves).map(move=>({move,score:-negamax(transition(s,move,ply),depth-1,-Infinity,Infinity,ply,budget,move.to)})).sort((a,b)=>b.score-a.score);
}
const sameMove=(a:VariantMove,b:VariantMove)=>a.from===b.from&&a.to===b.to&&a.promotion===b.promotion;
function balance(s:VariantState,color:Side){
 const win=terminal(s,color);if(win!==null&&Math.abs(win)>MATE/2)return win;
 return s.board.reduce((n,p)=>p?n+(p.color===color?1:-1)*pieceValue(s,p.kind):n,0);
}
function variantTactics(s:VariantState,m:VariantMove){
 const color=s.turn;
 // Track ply separately from the real history: simulations must trigger the
 // same border removal as an actual Trapdoor game.
 type Node={state:VariantState;ply:number};
 const moves=(n:Node)=>legalMoves(n.state);
 const rules:TacticalRules<Node,VariantMove>={
  moves,captures:n=>moves(n).filter(a=>n.state.board[a.to]?.color===other(n.state.turn)||a.promotion||n.state.ep===a.to&&n.state.board[a.from]?.kind==='p'),
  play:(n,a)=>({state:transition(n.state,a,n.ply+1),ply:n.ply+1}),
  balance:n=>balance(n.state,color),
  targets:(n,square)=>{const i=Number(square),p=n.state.board[i];if(p?.color!==color)return [];return [...new Set(pseudo(n.state,i,true).map(x=>x.to))].flatMap(i=>{const target=n.state.board[i];return target?.color===other(color)?[{square:i,value:pieceValue(n.state,target.kind),king:target.kind==='k'}]:[];});},
  pieces:n=>n.state.board.flatMap((p,i)=>{if(!p)return [];const [x,y]=coord(i,size(n.state.mode).w);return [{square:i,value:pieceValue(n.state,p.kind),king:p.kind==='k',kind:n.state.mode==='xiangqi'&&p.kind==='b'?'elephant':p.kind,own:p.color===color,x,y}];}),
  wins:(n,legal)=>n.state.result===winner(color)||!n.state.result&&!legal.length&&n.state.turn!==color&&(inCheck(n.state,n.state.turn)||n.state.mode==='xiangqi'),
  pawn:(n,a)=>n.state.board[a.from]?.kind==='p',
  opponentTurn:n=>inCheck(n.state,color)?null:{...n,state:{...n.state,turn:other(color),ep:null}},
  ownTurn:n=>inCheck(n.state,n.state.turn)?null:{...n,state:{...n.state,turn:color,ep:null}},
  terminal:n=>!!n.state.result,
 };
 const before={state:s,ply:s.history.length};
 if(provenSacrifice(before,m,rules))return {kind:'sacrifice' as const,explanation:'A sound sacrifice! The legal tactical search verifies a forced win or profitable material recovery.'};
 return tacticalEvidence(before,m,rules);
}

// A separate material check keeps ordinary development, defense and equal
// exchanges from receiving a severe badge merely for missing a better idea.
function materialAfterReply(s:VariantState,m:VariantMove){
 const color=s.turn,ply=s.history.length+1,next=transition(s,m,ply);
 let worst=balance(next,color);if(next.result)return worst;
 for(const reply of legalMoves(next)){
  const target=next.board[reply.to];
  if(!target&&!(next.ep===reply.to&&next.board[reply.from]?.kind==='p')&&!(next.mode==='trapdoor'&&(ply+1)%12===0)&&!reply.promotion)continue;
  const after=transition(next,reply,ply+1);let recovered=balance(after,color);
  if(!after.result)for(const recapture of after.board.flatMap((p,i)=>p?.color===color?pseudo(after,i).filter(a=>(after.board[a.to]?.color===other(color)||a.promotion||after.ep===a.to&&p.kind==='p')&&!protectedCapture(after,a)&&!inCheck(applyBoard(after,a),color)):[])){
   recovered=Math.max(recovered,balance(transition(after,recapture,ply+2),color));
  }
  worst=Math.min(worst,recovered);
 }
 return worst;
}
function rankVariant(s:VariantState,m:VariantMove,legal:VariantMove[]):{rating:RatingCategory;explanation:string}{
 if(inCheck(s,s.turn)&&legal.length===1)return {rating:'forced',explanation:'The only legal move that gets your king out of check.'};
 const choices=scoreMoves(s,legal,2,5000),best=choices[0],played=choices.find(c=>sameMove(c.move,m))!;
 const loss=Math.max(0,best.score-played.score),p=s.board[m.from]!,victim=s.board[m.to],before=evaluate(s,s.turn,s.history.length);
 const ownMaterial=materialAfterReply(s,m),materialLoss=balance(s,s.turn)-ownMaterial;
 let safe=best.move,bestMaterial=materialAfterReply(s,safe);
 if(materialLoss>=75&&bestMaterial-ownMaterial<220){for(const candidate of choices){if(sameMove(candidate.move,m))continue;const value=materialAfterReply(s,candidate.move);if(value>bestMaterial){bestMaterial=value;safe=candidate.move;}if(bestMaterial-ownMaterial>=300)break;}}
 const materialRegret=bestMaterial-ownMaterial;
 const losingMate=played.score<-MATE/2&&best.score>-MATE/2;
 const line=squareName(s.mode,best.move.from)+'–'+squareName(s.mode,best.move.to),diff=(loss/100).toFixed(1);
 const hint=' A stronger option in the short search was '+line+'.';
 const tactic=!losingMate?variantTactics(s,m):null;
 if(s.mode==='trapdoor'&&s.history.length<5&&p.kind==='k'&&Math.abs(m.from-m.to)===8&&m.from%8===4&&materialLoss<135&& !losingMate)return {rating:'mistake',explanation:'The early Bongcloud king move gives up castling and exposes the king. In Trapdoor, evacuating the rim is important, but there is still time to develop first.'};
 if(tactic&&['fork','pin','skewer','discovered','sacrifice'].includes(tactic.kind)&&!(best.score>MATE/2&&played.score<MATE/2)&& (materialLoss<280||tactic.kind==='sacrifice')){
  return {rating:loss<=8&&choices.length>1&&best.score-choices[1].score>=125?'brilliant':'good',explanation:tactic.explanation};
 }
 // Bad grades need a meaningful, concrete cost, not just a small positional preference.
 if(losingMate||materialLoss>=280&&materialRegret>=250&&played.score<MATE/2)return {rating:'blunder',explanation:'The move allows a serious avoidable loss. A safer option is '+squareName(s.mode,safe.from)+'–'+squareName(s.mode,safe.to)+'.'};
 if(materialLoss>=135&&materialRegret>=115&&played.score<MATE/2)return {rating:'semi-blunder',explanation:'This leaves a significant tactical or material disadvantage ('+diff+' pawn units).'+hint};
 if(loss>=100&&materialRegret>=90&&materialLoss>=75)return {rating:'mistake',explanation:'A more effective move avoids a small material loss ('+diff+' pawn units).'+hint};
 if(loss<=45&&s.mode==='xiangqi'&&s.history.length===0&&p.kind==='c'&&squareName(s.mode,m.to)==='e2')return {rating:'well-known',explanation:'Central cannon: a familiar Xiangqi opening idea.'};
 const [,y]=coord(m.from,size(s.mode).w),home=s.turn==='w'?size(s.mode).h-1:0;
 if(materialLoss<=75&&p.kind!=='k'&&['n','b','c'].includes(p.kind)&&y===home&& !s.history.some(record=>record.color===s.turn&&squareIndex(s.mode,record.from)===m.from))return {rating:'developing',explanation:'This brings a starting piece into play without a large tactical cost.'+(tactic?' '+tactic.explanation:'')};
 if(tactic&&!(best.score>MATE/2&&played.score<MATE/2))return {rating:'good',explanation:tactic.explanation};
 if(loss<=8&&choices.length>1&&best.score-choices[1].score>=125&&played.score>before+85)return {rating:'brilliant',explanation:'The short search found this to be the standout tactical move, substantially ahead of the other choices.'};
 if(loss<=32&&(played.score>before+55||victim&&victim.color!==p.color&&played.score>=before-20))return {rating:'good',explanation:'A strong move close to the best continuation found, with a sound tactical idea.'};
 if(loss>=140&&best.score>MATE/2&&played.score<MATE/2)return {rating:'mistake',explanation:'A winning continuation was available, but this move did not immediately lose decisive material.'+hint};
 return {rating:'neutral',explanation:loss<=45?'A sound move that keeps the position steady in the short search.':'A reasonable move; the search found a stronger alternative, but no concrete large material loss.'};
}
export function playVariant(s:VariantState,m:VariantMove,rate=true):VariantState{
 if(s.chaos?.pending)throw Error('Resolve the dice event before moving.');
 const legal=legalMoves(s);const chosen=legal.find(v=>sameMove(v,m));if(!chosen)throw Error('That move is not legal.');
 let next=transition(s,m,s.history.length+1);
 const castle=s.board[m.from]?.kind==='k'&&s.board[m.to]?.color===s.turn&&s.board[m.to]?.kind==='r';
 const castleRank=Math.floor(m.from/8)*8;
 let grade:Partial<VariantRecord>={};if(rate){try{grade=rankVariant(s,m,legal);}catch{/* A rating error must not prevent a legal move. */}}
 const record:VariantRecord={...(castle?{displayTo:squareName(s.mode,castleRank+(m.to>m.from?6:2)),rookFrom:squareName(s.mode,m.to),rookTo:squareName(s.mode,castleRank+(m.to>m.from?5:3))}:{}),color:s.turn,from:squareName(s.mode,m.from),to:squareName(s.mode,m.to),san:squareName(s.mode,m.from)+'–'+squareName(s.mode,m.to)+(m.promotion?'='+m.promotion.toUpperCase():''),promotion:m.promotion,...grade};
 next={...next,history:[...s.history,record]};
 if(next.result){if(next.result===winner(s.turn)){record.rating='brilliant';record.explanation='This move wins the game.';}else if(next.result===winner(other(s.turn))){record.rating='blunder';record.explanation='Your king fell through the trapdoor, ending the game.';}return next;}
 const replies=legalMoves(next);if(!replies.length){if(inCheck(next,next.turn)||s.mode==='xiangqi'){record.rating='brilliant';record.explanation='This move ends the game with a win.';return end(next,winner(s.turn),inCheck(next,next.turn)?'Checkmate':'No legal moves');}return end(next,'1/2-1/2','Stalemate');}
 const key=positionKey(next);next={...next,positions:[...s.positions,key]};if(next.positions.filter(v=>v===key).length>=3)return end(next,'1/2-1/2','Threefold repetition');if(next.half>=100||next.history.length>=800)return end(next,'1/2-1/2','Move limit');if(next.chaos&&next.history.length%chaosInterval(next.chaos)===0)next={...next,chaos:{...next.chaos,pending:{owner:s.turn,face:0},message:'Dice time! The player who moved fifth in this cycle rolls.'}};return next;
}
// A category is visible during Secret Identity play, but not the hidden
// tactical line, exact material values, promotion kind, or piece identities.
function secretRatingExplanation(rating:RatingCategory|undefined):string{
 const descriptions:Partial<Record<RatingCategory,string>>={blunder:'A severe avoidable tactical loss.', 'semi-blunder':'A significant avoidable tactical loss.',mistake:'A less accurate move with a concrete cost.',neutral:'A sound or reasonably playable move.',good:'A strong move close to the best found.',brilliant:'A standout or winning move.',forced:'The only legal way to respond.',developing:'A useful early move.','well-known':'A familiar opening idea.'};
 return (rating?descriptions[rating]??'Move evaluated.':'Not rated yet.')+' Detailed analysis is revealed after the match.';
}
export function viewVariant(s:VariantState,color:Side,finished=false):VariantView{
 const secret=s.mode==='secret'&&!finished&&!s.result;const {castle,ep,half,positions,initialBoard,...data}=s;void castle;void ep;void half;void positions;void initialBoard;
 return {...data,chaosChoices:s.chaos?.pending?.face&&s.chaos.pending.owner===color?chaosEligible(s,color,s.chaos.pending.face):undefined,board:s.board.map(p=>secret&&p?.color!==color&&p?{color:p.color,kind:'?'}:p),history:s.history.map(m=>secret?{from:m.from,to:m.to,color:m.color,san:m.from+'–'+m.to,rating:m.rating,explanation:secretRatingExplanation(m.rating)}:m),legal:!finished&&s.turn===color&&!s.chaos?.pending?legalMoves(s):[],check:s.phase==='play'&&!s.result&&inCheck(s,color),checkedColor:!secret&&s.mode!=='secret'&&s.phase==='play'&&inCheck(s,s.turn)?s.turn:undefined};
}
export function variantStrength(elo:number){
 const t=Math.max(0,Math.min(1,(elo-200)/2200));
 return {depth:elo<650?1:elo<1700?2:3,randomChance:.92*Math.pow(1-t,2.1),temperature:Math.max(4,240*Math.pow(1-t,2)),nodes:elo<1700?4000:10000};
}
// Infer possible identities from public move geometry, then sample a legal
// inventory. The search never reads the opponent's true hidden piece kinds.
function hiddenHypothesis(s:VariantState,rng:()=>number):VariantState{
 const opponent=other(s.turn),home=opponent==='w'?56:0,pawns=opponent==='w'?48:8;
 type Token={possible:Kind[];kind?:Kind};
 const tokens:Token[]=Array.from({length:16},(_,i)=>({possible:i<8?['r','n','b','q','k']:['p']}));
 const bySquare=new Map<number,number>();for(let i=0;i<8;i++){bySquare.set(home+i,i);bySquare.set(pawns+i,8+i);}
 for(const r of s.history){
  const from=squareIndex(s.mode,r.from),to=squareIndex(s.mode,r.to),id=bySquare.get(from);
  if(r.color===opponent&&id!==undefined){
   bySquare.delete(from);bySquare.delete(to);bySquare.set(to,id);
   const dx=Math.abs(from%8-to%8),dy=Math.abs(Math.floor(from/8)-Math.floor(to/8));
   if(id<8){const allowed:Kind[]=[];if(dx===1&&dy===2||dx===2&&dy===1)allowed.push('n');if(dx===dy)allowed.push('b','q');if(dx===0||dy===0)allowed.push('r','q');if(Math.max(dx,dy)===1)allowed.push('k');const narrowed=tokens[id].possible.filter(k=>allowed.includes(k));if(narrowed.length)tokens[id].possible=narrowed;}
   else if(Math.floor(to/8)===(opponent==='w'?0:7))tokens[id].possible=['q','r','b','n'];
  }else if(r.color!==opponent){bySquare.delete(to);}
 }
 const remaining:Kind[]=['r','r','n','n','b','b','q','k'];
 const shuffle=<T,>(a:T[])=>a.map(v=>({v,roll:rng()})).sort((a,b)=>a.roll-b.roll).map(x=>x.v);
 const assign=(ids:number[],pool:Kind[]):boolean=>{if(!ids.length)return true;const id=ids[0];for(const k of shuffle([...new Set(pool)])){if(!tokens[id].possible.includes(k))continue;tokens[id].kind=k;const rest=[...pool];rest.splice(rest.indexOf(k),1);if(assign(ids.slice(1),rest))return true;}return false;};
 if(!assign(Array.from({length:8},(_,i)=>i).sort((a,b)=>tokens[a].possible.length-tokens[b].possible.length),remaining))for(let i=0;i<8;i++)tokens[i].kind=remaining[i];
 for(let i=8;i<16;i++)tokens[i].kind=tokens[i].possible[pick(tokens[i].possible.length,rng)];
 const board=s.board.map((p,i)=>{if(!p||p.color===s.turn)return p;const id=bySquare.get(i);return {color:opponent,kind:id===undefined?'p' as const:tokens[id].kind??'p'};});
 // En passant and unusual capture histories can remove a tracked token.
 // A hypothesis still needs exactly one opposing king.
 if(!board.some(p=>p?.color===opponent&&p.kind==='k')){const occupied=board.flatMap((p,i)=>p?.color===opponent?[i]:[]);if(occupied.length)board[occupied[pick(occupied.length,rng)]]={color:opponent,kind:'k'};}
 return {...s,board,castle:{w:[],b:[]}};
}
export function teddyVariantMove(s:VariantState,elo:number,rng=Math.random):VariantMove|undefined{
 let moves=legalMoves(s);if(!moves.length)return;const profile=variantStrength(elo);
 if(s.mode==='trapdoor'){
  const ply=s.history.length+1,remaining=12-s.history.length%12;
  const survivable=moves.filter(m=>{const n=transition(s,m,ply);return n.board.some(p=>p?.kind==='k'&&p.color===s.turn);});
  if(survivable.length)moves=survivable;
  const kingDistance=(n:VariantState)=>{const i=n.board.findIndex(p=>p?.kind==='k'&&p.color===s.turn);if(i<0)return -1;const [x,y]=coord(i,8);return Math.min(x,y,7-x,7-y)-n.ring;};
  // Evacuate the king as soon as the path opens, even at low Elo.
  if(kingDistance(s)===0&&remaining<=10){
   const inward=moves.filter(m=>kingDistance(transition(s,m,ply))>0);
   if(inward.length)moves=inward;
   else{
    const open=moves.filter(m=>{const n=transition(s,m,ply);if(n.result)return false;return legalMoves(n,s.turn).some(k=>n.board[k.from]?.kind==='k'&&kingDistance(applyBoard(n,k))>0);});
    if(open.length)moves=open;
   }
  }
 }
 if(rng()<profile.randomChance)return moves[pick(moves.length,rng)];
 // In Secret Identity only use visible locations; never inspect hidden piece values.
 let scores:Scored[];
 if(s.mode==='secret'){
  const samples=elo<650?1:elo<1500?2:4,totals=moves.map(move=>({move,score:0}));
  for(let n=0;n<samples;n++){
   const hypothetical=hiddenHypothesis(s,rng);
   for(const scored of scoreMoves(hypothetical,moves,elo<650?1:2,profile.nodes)){
    const item=totals.find(t=>sameMove(t.move,scored.move))!;item.score+=Math.max(-1800,Math.min(1800,scored.score))/samples;
   }
  }
  scores=totals.sort((a,b)=>b.score-a.score);
 }else scores=scoreMoves(s,moves,Math.min(profile.depth,2),profile.nodes);
 // At higher strengths deepen the promising root moves, but keep search bounded.
 if(s.mode!=='secret'&&profile.depth===3&&scores.length>1)scores=scoreMoves(s,scores.slice(0,10).map(a=>a.move),3,profile.nodes);
 const best=scores[0].score,weights=scores.map(c=>Math.exp(Math.max(-50,(c.score-best)/profile.temperature)));let roll=rng()*weights.reduce((a,b)=>a+b,0);
 for(let i=0;i<scores.length;i++){roll-=weights[i];if(roll<=0)return scores[i].move;}return scores[0].move;
}
