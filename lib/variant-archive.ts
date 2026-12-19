import {applyChaosAction,type ChaosLog,createVariant,readyVariant,playVariant,squareIndex,positionKey,type Board,type Kind,type Side,type VariantRecord,type VariantState} from './variant-rules.ts';
import {isGameMode,type VariantMode} from './game-modes.ts';
import type {RatingCategory} from './chess-rating.ts';

const categories:RatingCategory[]=['blunder','semi-blunder','mistake','neutral','good','brilliant','forced','developing','well-known'];
const kinds:Kind[]=['p','n','b','r','q','k','a','c'];
const results=['1-0','0-1','1/2-1/2'];
const isVariant=(m:unknown):m is VariantMode=>isGameMode(m)&&m!=='teddychess';
type Archive={version:1;mode:VariantMode;initialBoard?:Board;board:Board;history:VariantRecord[];ring:number;result:string;reason:string|null;chaosEvents?:ChaosLog[];chaosRules?:2};
export function encodeVariantArchive(game:VariantState){
 return JSON.stringify({version:1,mode:game.mode,initialBoard:game.phase==='setup'?game.board:game.initialBoard,board:game.board,history:game.history,ring:game.ring,result:game.result,reason:game.reason,chaosEvents:game.chaos?.events,chaosRules:game.chaos?.rulesVersion});
}
function boardValid(board:unknown,mode:VariantMode):board is Board{
 return Array.isArray(board)&&board.length===(mode==='xiangqi'?90:64)&&board.every(p=>p===null||p&&typeof p==='object'&&['w','b'].includes(p.color)&&kinds.includes(p.kind));
}
const key=(board:Board)=>board.map(p=>p?p.color+p.kind:'--').join('');
function initialState(mode:VariantMode,board:Board):VariantState{
 const standard=createVariant(mode,()=>.5);
 if(!boardValid(board,mode))throw Error('Invalid starting layout.');
 if(mode==='secret'||mode==='teddy960'){
  const middle=board.slice(8,56);if(key(middle)!==key(standard.board.slice(8,56)))throw Error('Invalid starting pawns.');
  const ranks=[board.slice(56),board.slice(0,8)];
  for(const [i,rank] of ranks.entries()){
   if(rank.some(p=>!p||p.color!==(i===0?'w':'b'))||rank.map(p=>p?.kind).sort().join('')!=='bbknnqrr')throw Error('Invalid starting pieces.');
  }
  if(mode==='teddy960'){
   const rank=ranks[0].map(p=>p!.kind),black=ranks[1].map(p=>p!.kind);if(rank.join('')!==black.join('')||rank.indexOf('b')%2===rank.lastIndexOf('b')%2||rank.indexOf('r')>rank.indexOf('k')||rank.lastIndexOf('r')<rank.indexOf('k'))throw Error('Invalid Chess960 layout.');
   const rooks=(c:Side)=>board.flatMap((p,i)=>p?.color===c&&p.kind==='r'?[i]:[]);
   const state={...standard,board,initialBoard:board,castle:{w:rooks('w'),b:rooks('b')},positions:[] as string[]};state.positions=[positionKey(state)];return state;
  }
  return readyVariant(readyVariant({...standard,board,initialBoard:board},'w'),'b');
 }
 if(key(board)!==key(standard.board))throw Error('Invalid starting layout.');
 return standard;
}
function archiveFrom(text:string):Archive{
 const raw=JSON.parse(text);
 if(!raw||!isVariant(raw.mode)||!boardValid(raw.board,raw.mode)||!results.includes(raw.result)||!Array.isArray(raw.history)||raw.history.length>800)throw Error('Invalid variant game.');
 const history:VariantRecord[]=raw.history.map((entry:unknown)=>{
  // Older online archives contain coordinates and colors only.
  const r=Array.isArray(entry)?{from:entry[0],to:entry[1],color:entry[2]}:entry as Record<string,unknown>;
  if(!r||typeof r.from!=='string'||typeof r.to!=='string'||squareIndex(raw.mode,r.from)<0||squareIndex(raw.mode,r.to)<0||(r.color!=='w'&&r.color!=='b'))throw Error('Invalid move record.');
  const x=r as Record<string,unknown>,promotion=typeof x.promotion==='string'&&['q','r','b','n'].includes(x.promotion)?x.promotion as Kind:undefined;
  const rating=categories.includes(x.rating as RatingCategory)?x.rating as RatingCategory:undefined;
  return {from:r.from,to:r.to,color:r.color,san:r.from+'–'+r.to+(promotion?'='+promotion.toUpperCase():''),promotion,rating,explanation:typeof x.explanation==='string'?x.explanation.slice(0,400):undefined};
 });
 const ring=raw.mode==='trapdoor'?Math.min(4,Math.floor(history.length/12)):0;
 const chaosRules=raw.chaosRules===2?2 as const:undefined;
 const interval=chaosRules===2?5:7;
 const chaosEvents:ChaosLog[]|undefined=raw.mode==='chaotic'?raw.chaosEvents:undefined;
 if(raw.mode==='chaotic'&&(!Array.isArray(chaosEvents)||chaosEvents.length>320||chaosEvents.some((e,i)=>!e||!Number.isInteger(e.ply)||e.ply<interval||e.ply>history.length||e.ply%interval!==0||(i>0&&e.ply<chaosEvents[i-1].ply)||!e.choice||!['roll','gamble','skip','treaty-all','treaty-piece'].includes(e.choice.type)||!Array.isArray(e.random)||e.random.length>6||e.random.some(v=>!Number.isFinite(v)||v<0||v>=1))))throw Error('Invalid dice history.');
 return {version:1,mode:raw.mode,chaosEvents,chaosRules,initialBoard:boardValid(raw.initialBoard,raw.mode)?raw.initialBoard:undefined,board:raw.board,history,ring,result:raw.result,reason:typeof raw.reason==='string'?raw.reason.slice(0,150):null};
}
export function replayVariantArchive(text:string,requireInitial=false){
 const archive=archiveFrom(text),positions:VariantState[]=[];
 if(!archive.initialBoard){
  if(requireInitial)throw Error('The saved game needs a valid starting layout.');
  const final:VariantState={...createVariant(archive.mode),board:archive.board,initialBoard:undefined,history:archive.history,ring:archive.ring,result:archive.result,reason:archive.reason,phase:'play',turn:archive.history.length%2?'b':'w'};
  return {archive,positions,final};
 }
 // Replay legal moves without re-searching every historical position. Ratings
 // stored in this private record are preserved, while moves and results are validated.
 let s=initialState(archive.mode,archive.initialBoard);
 if(s.chaos){s.chaos={...s.chaos,rulesVersion:archive.chaosRules};s.positions=[positionKey(s)];}
 let eventIndex=0;
 function resolveEvents(){
  while(archive.chaosEvents?.[eventIndex]?.ply===s.history.length){
   const event=archive.chaosEvents[eventIndex++];let cursor=0;
   if(!s.chaos?.pending)throw Error('Unexpected dice event.');
   s=applyChaosAction(s,s.chaos.pending.owner,event.choice,()=>{if(cursor>=event.random.length)throw Error('Missing dice randomness.');return event.random[cursor++];});
   if(cursor!==event.random.length)throw Error('Extra dice randomness.');
  }
 }
 for(const r of archive.history){
  resolveEvents();
  if(s.turn!==r.color)throw Error('Move colors do not alternate.');
  positions.push(s);
  s=playVariant(s,{from:squareIndex(s.mode,r.from),to:squareIndex(s.mode,r.to),promotion:r.promotion},false);
  const last=s.history.at(-1)!;
  s={...s,history:[...s.history.slice(0,-1),{...last,rating:last.rating??r.rating,explanation:last.explanation??r.explanation}]};
 }
 resolveEvents();
 if(key(s.board)!==key(archive.board)||s.ring!==archive.ring)throw Error('Final board does not match the moves.');
 if(s.result&&s.result!==archive.result)throw Error('The recorded result does not match the game.');
 return {archive,positions,final:{...s,result:archive.result,reason:s.reason??archive.reason},naturalResult:s.result};
}
export function validatePracticeArchive(text:string,mode:VariantMode,color:Side,result:'win'|'loss'|'draw',resignation:boolean){
 const replay=replayVariantArchive(text,true);
 if(replay.archive.mode!==mode||!replay.final.history.length)throw Error('Play a move before saving this game.');
 const wanted=result==='draw'?'1/2-1/2':(result==='win')===(color==='w')?'1-0':'0-1';
 if(replay.archive.result!==wanted||(!replay.naturalResult&&!(resignation&&result==='loss')))throw Error('Only finished games or resignations can be saved.');
 return {pgn:encodeVariantArchive(replay.final),moves:replay.final.history.length};
}
