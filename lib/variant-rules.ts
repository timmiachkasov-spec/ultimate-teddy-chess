import type { VariantMode } from './game-modes.ts';
import type { RatingCategory } from './chess-rating.ts';
export type Side='w'|'b';
export type Kind='p'|'n'|'b'|'r'|'q'|'k'|'a'|'c';
export type Piece={color:Side;kind:Kind};
export type Board=(Piece|null)[];
export type VariantMove={from:number;to:number;promotion?:Kind};
export type VariantRecord={from:string;to:string;color:Side;san:string;rating?:RatingCategory;explanation?:string};
export type VariantState={mode:VariantMode;board:Board;turn:Side;ring:number;phase:'setup'|'play';ready:Side[];castle:{w:number[];b:number[]};ep:number|null;half:number;history:VariantRecord[];positions:string[];result:string|null;reason:string|null};
export type VariantView=Omit<VariantState,'castle'|'ep'|'half'|'positions'|'board'>&{board:(Piece|{color:Side;kind:'?'}|null)[];legal:VariantMove[];check:boolean};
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
 const s:VariantState={mode,board,turn:'w',ring:0,phase:mode==='secret'?'setup':'play',ready:[],castle:{w:mode==='secret'||mode==='xiangqi'?[]:rooks('w'),b:mode==='secret'||mode==='xiangqi'?[]:rooks('b')},ep:null,half:0,history:[],positions:[],result:null,reason:null};s.positions=[positionKey(s)];return s;
}
function positionKey(s:VariantState){return s.board.map(p=>p?p.color+p.kind:'--').join('')+s.turn+s.ring+JSON.stringify(s.castle)+s.ep;}
function inside(s:VariantState,x:number,y:number){const {w,h}=size(s.mode);return x>=s.ring&&x<w-s.ring&&y>=s.ring&&y<h-s.ring;}
const palace=(c:Side,x:number,y:number)=>x>=3&&x<=5&&(c==='w'?y>=7&&y<=9:y>=0&&y<=2);
function pseudo(s:VariantState,from:number,attack=false):VariantMove[]{
 const p=s.board[from];if(!p)return [];const {w,h}=size(s.mode),[x,y]=coord(from,w),dir=p.color==='w'?-1:1,out:VariantMove[]=[];
 const at=(a:number,b:number)=>inside(s,a,b)?s.board[b*w+a]:null;
 const add=(a:number,b:number,onlyCapture=false,onlyEmpty=false)=>{if(!inside(s,a,b))return;const target=at(a,b);if(target?.color===p.color||onlyCapture&&!target||onlyEmpty&&target)return;if(!attack&&target?.kind==='k')return;const to=b*w+a;if(p.kind==='p'&&s.mode!=='xiangqi'&&(b===s.ring||b===h-1-s.ring)){for(const promotion of ['q','r','b','n'] as const)out.push({from,to,promotion});}else out.push({from,to});};
 const line=(dx:number,dy:number,cannon=false)=>{let blocked=false;for(let a=x+dx,b=y+dy;inside(s,a,b);a+=dx,b+=dy){const target=at(a,b);if(cannon){if(!blocked){if(target)blocked=true;else if(!attack)add(a,b);}else if(target){add(a,b,true);break;}}else{add(a,b);if(target)break;}}};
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
   if(!attack){if(inside(s,x,y+dir)&&!at(x,y+dir)){add(x,y+dir,false,true);if(y===(p.color==='w'?h-2:1)&&!at(x,y+2*dir))add(x,y+2*dir,false,true);}}
   for(const dx of [-1,1]){const a=x+dx,b=y+dir;if(inside(s,a,b)){if(attack){out.push({from,to:b*w+a});}else if(at(a,b))add(a,b,true);else if(s.ep===b*w+a)out.push({from,to:b*w+a});}}break;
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
function castleChoices(s:VariantState,from:number):VariantMove[]{const p=s.board[from];if(p?.kind!=='k'||s.ring||s.mode==='secret'||s.mode==='xiangqi'||inCheck(s,p.color))return [];const y=Math.floor(from/8),result:VariantMove[]=[];for(const rook of s.castle[p.color]){if(s.board[rook]?.kind!=='r'||s.board[rook]?.color!==p.color||Math.floor(rook/8)!==y)continue;const kingEnd=y*8+(rook>from?6:2),rookEnd=y*8+(rook>from?5:3);const path=(a:number,b:number)=>Array.from({length:Math.abs(a-b)+1},(_,i)=>Math.min(a,b)+i);const occupied=[...path(from,kingEnd),...path(rook,rookEnd)];if(occupied.some(i=>i!==from&&i!==rook&&s.board[i]))continue;const transit=path(from,kingEnd);if(transit.some(i=>{const b=[...s.board];b[from]=null;if(i===rook)b[rook]=null;b[i]=p;return attacked({...s,board:b},i,other(p.color));}))continue;const next=applyBoard(s,{from,to:rook});if(!inCheck(next,p.color))result.push({from,to:rook});}return result;}
function applyBoard(s:VariantState,m:VariantMove):VariantState{
 const board=[...s.board],p=board[m.from]!;const {w}=size(s.mode),old=board[m.to];const castle=p.kind==='k'&&old?.kind==='r'&&old.color===p.color;const rights={w:[...s.castle.w],b:[...s.castle.b]};rights[p.color]=p.kind==='k'?[]:rights[p.color].filter(i=>i!==m.from);rights[other(p.color)]=rights[other(p.color)].filter(i=>i!==m.to);
 board[m.from]=null;if(castle){board[m.to]=null;const y=Math.floor(m.from/w);board[y*w+(m.to>m.from?6:2)]=p;board[y*w+(m.to>m.from?5:3)]=old;}else{if(s.mode!=='xiangqi'&&p.kind==='p'&&m.to===s.ep&&!old)board[m.to+(p.color==='w'?w:-w)]=null;board[m.to]=m.promotion?{...p,kind:m.promotion}:p;}
 return {...s,board,castle:rights,turn:other(p.color),ep:s.mode!=='xiangqi'&&p.kind==='p'&&Math.abs(m.from-m.to)===2*w?(m.from+m.to)/2:null,half:p.kind==='p'||old?0:s.half+1};
}
export function legalMoves(s:VariantState,color=s.turn):VariantMove[]{if(s.result||s.phase!=='play')return [];return s.board.flatMap((p,i)=>p?.color===color?[...pseudo(s,i).filter(m=>!inCheck(applyBoard(s,m),color)),...castleChoices(s,i)]:[]);}
export function setupSwap(s:VariantState,color:Side,from:number,to:number){if(s.phase!=='setup'||s.ready.includes(color)||from===to||s.board[from]?.color!==color||s.board[to]?.color!==color||Math.floor(from/8)!==(color==='w'?7:0)||Math.floor(to/8)!==(color==='w'?7:0))throw Error('Swap two pieces on your own back rank before locking in.');const board=[...s.board];[board[from],board[to]]=[board[to],board[from]];return {...s,board};}
export function readyVariant(s:VariantState,color:Side){if(s.phase!=='setup'||s.ready.includes(color))throw Error('Your arrangement is already locked.');const ready=[...s.ready,color];const next={...s,ready,phase:ready.length===2?'play' as const:'setup' as const};return {...next,positions:[positionKey(next)]};}
const winner=(c:Side)=>c==='w'?'1-0':'0-1';
function end(s:VariantState,result:string,reason:string){return {...s,result,reason};}
export function playVariant(s:VariantState,m:VariantMove):VariantState{
 const legal=legalMoves(s);const chosen=legal.find(v=>v.from===m.from&&v.to===m.to&&v.promotion===m.promotion);if(!chosen)throw Error('That move is not legal.');
 const p=s.board[m.from]!,captured=s.board[m.to],forced=inCheck(s,s.turn)&&legal.length===1;
 let next=applyBoard(s,m);const record:VariantRecord={color:s.turn,from:squareName(s.mode,m.from),to:squareName(s.mode,m.to),san:squareName(s.mode,m.from)+'–'+squareName(s.mode,m.to)+(m.promotion?'='+m.promotion.toUpperCase():''),rating:forced?'forced':captured&&captured.color!==p.color&&val[captured.kind]>=val[p.kind]?'good':'neutral',explanation:forced?'The only legal way out of check.':captured&&captured.color!==p.color&&val[captured.kind]>=val[p.kind]?'A favorable-looking capture. Variant ratings are a quick material estimate.':'Legal move. Variant ratings are provisional, not Stockfish analysis.'};
 next={...next,history:[...s.history,record]};if(s.mode==='trapdoor'&&next.history.length%12===0){const ring=next.ring+1;const {w}=size(s.mode);next={...next,ring,ep:null,castle:{w:[],b:[]},board:next.board.map((v,i)=>{const [x,y]=coord(i,w);return inside({...next,ring},x,y)?v:null;})};const wKing=next.board.some(p=>p?.color==='w'&&p.kind==='k'),bKing=next.board.some(p=>p?.color==='b'&&p.kind==='k');if(!wKing||!bKing)return end(next,wKing?'1-0':bKing?'0-1':'1/2-1/2',wKing||bKing?'A king fell through the trapdoor':'Both kings fell through the trapdoor');}
 const replies=legalMoves(next);if(!replies.length){if(inCheck(next,next.turn)||s.mode==='xiangqi'){record.rating='brilliant';record.explanation='This move ends the game with a win.';return end(next,winner(s.turn),inCheck(next,next.turn)?'Checkmate':'No legal moves');}return end(next,'1/2-1/2','Stalemate');}
 const key=positionKey(next);next={...next,positions:[...s.positions,key]};if(next.positions.filter(v=>v===key).length>=3)return end(next,'1/2-1/2','Threefold repetition');if(next.half>=100||next.history.length>=800)return end(next,'1/2-1/2','Move limit');return next;
}
export function viewVariant(s:VariantState,color:Side,finished=false):VariantView{
 const secret=s.mode==='secret'&&!finished&&!s.result;const {castle,ep,half,positions,...data}=s;void castle;void ep;void half;void positions;
 return {...data,board:s.board.map(p=>secret&&p?.color!==color&&p?{color:p.color,kind:'?'}:p),history:s.history.map(m=>secret?{from:m.from,to:m.to,color:m.color,san:m.from+'–'+m.to,rating:'neutral',explanation:'Piece identities are hidden until the match ends.'}:m),legal:!finished&&s.turn===color?legalMoves(s):[],check:s.phase==='play'&&!s.result&&inCheck(s,color)};
}
export function teddyVariantMove(s:VariantState,elo:number):VariantMove|undefined{const moves=legalMoves(s);if(!moves.length)return;const random=elo<=500?.7:elo<=1000?.35:.1;if(s.mode==='secret'||Math.random()<random)return moves[pick(moves.length,Math.random)];const score=(m:VariantMove)=>{const next=applyBoard(s,m),target=s.board[m.to],p=s.board[m.from]!;const capture=target&&target.color!==p.color?val[target.kind]:0;const reply=legalMoves(next);const risk=reply.some(r=>r.to===m.to)?val[p.kind]*.7:0;return capture-risk+(m.promotion?6:0)+(inCheck(next,next.turn)?.35:0)+Math.random()*.4;};return moves.map(m=>({m,score:score(m)})).sort((a,b)=>b.score-a.score)[0].m;}
