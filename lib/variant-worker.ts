import {playVariant,teddyVariantMove,legalMoves,type VariantState,type VariantMove} from './variant-rules.ts';
type Job={state:VariantState;move?:VariantMove;elo?:number};
const scope=self as unknown as {onmessage:((event:MessageEvent<Job>)=>void)|null;postMessage:(data:unknown)=>void};
scope.onmessage=({data})=>{
 try{
  const {state}=data;
  const move=data.move??teddyVariantMove(state,data.elo??400)??legalMoves(state)[0];
  if(!move)throw Error('No legal move remains.');
  scope.postMessage({move,next:playVariant(state,move)});
 }catch(e){scope.postMessage({error:e instanceof Error?e.message:String(e)});}
};
