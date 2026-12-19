import {Chess,type Move} from 'chess.js';
/** A legal, lightweight emergency player when the primary engine is unavailable. */
export function fallbackTeddyMove(fen:string,elo:number,rng=Math.random):string{
 const game=new Chess(fen),moves=game.moves({verbose:true});
 if(!moves.length)return '';
 const uci=(m:Move)=>m.from+m.to+(m.promotion??'');
 if(rng()<Math.max(.15,1-elo/2200))return uci(moves[Math.floor(rng()*moves.length)]);
 const values={p:1,n:3,b:3,r:5,q:9,k:0};
 const ranked=moves.map(m=>({m,score:(m.captured?values[m.captured]:0)+(m.promotion?values[m.promotion]:0)+(m.san.includes('#')?100:m.san.includes('+')?.3:0)+rng()*.5}));
 ranked.sort((a,b)=>b.score-a.score);return uci(ranked[0].m);
}
export function boundedTurn<T>(work:Promise<T>,limit:number):Promise<T>{
 return new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>reject(new Error('Teddy’s engine timed out.')),limit);
  work.then(value=>{clearTimeout(timer);resolve(value);},error=>{clearTimeout(timer);reject(error);});
 });
}
