import assert from 'node:assert/strict';
import {createVariant,readyVariant,setupSwap,legalMoves,playVariant,squareIndex,viewVariant,teddyVariantMove,variantStrength} from '../lib/variant-rules.ts';
import {encodeVariantArchive,replayVariantArchive,validatePracticeArchive} from '../lib/variant-archive.ts';
const modes=['teddy960','secret','trapdoor','xiangqi'];
const move=(s,from,to,rate=true)=>playVariant(s,{from:squareIndex(s.mode,from),to:squareIndex(s.mode,to)},rate);
let s=createVariant('trapdoor');
for(const [a,b] of [['d2','d4'],['g7','g5'],['e2','e4'],['b8','c6']])s=move(s,a,b,false);
assert.equal(move(s,'c2','c3').history.at(-1).rating,'neutral');
assert.equal(move(s,'g1','f3').history.at(-1).rating,'developing');
s=createVariant('trapdoor');
for(const [a,b] of [['e2','e4'],['g8','h6'],['d2','d4'],['b8','a6'],['b1','c3'],['d7','d6']])s=move(s,a,b,false);
assert(!['blunder','semi-blunder'].includes(move(s,'e4','e5').history.at(-1).rating));
console.log('PASS defended pawn, development, and ordinary pawn exchange regressions');
for(const mode of modes){
 let s=createVariant(mode);
 if(mode==='secret'){s=setupSwap(s,'w',56,57);s=readyVariant(readyVariant(s,'w'),'b');assert(!('initialBoard' in viewVariant(s,'w')));}
 const start=performance.now();s=playVariant(s,legalMoves(s)[0]);const ms=performance.now()-start;
 assert(s.history[0].rating);assert(ms<2500,'rank took too long');
 for(const elo of [200,400,800,1200,1600,2000,2400]){const pick=teddyVariantMove(s,elo,()=>.99);assert(legalMoves(s).some(m=>m.from===pick.from&&m.to===pick.to&&m.promotion===pick.promotion));}
 s={...s,result:'0-1',reason:'You resigned.'};const text=encodeVariantArchive(s),saved=validatePracticeArchive(text,mode,'w','loss',true),replay=replayVariantArchive(saved.pgn);
 assert.equal(replay.final.result,'0-1');assert.equal(replay.positions.length,1);assert.deepEqual(replay.final.board,s.board);assert.equal(replay.final.history[0].rating,s.history[0].rating);
 assert.throws(()=>validatePracticeArchive(text,mode,'w','win',true));assert.throws(()=>validatePracticeArchive(text,mode,'w','loss',false));
 const tampered=JSON.parse(text);tampered.board[tampered.board.findIndex(Boolean)]=null;assert.throws(()=>validatePracticeArchive(JSON.stringify(tampered),mode,'w','loss',true));
 console.log('PASS '+mode+' levels, ratings, archive replay and result validation (rating '+ms.toFixed(1)+' ms)');
}
for(let elo=300;elo<=2400;elo+=100)assert(variantStrength(elo).randomChance<variantStrength(elo-100).randomChance);
for(const mode of ['teddy960','trapdoor','secret']){
 let s=createVariant(mode);s={...s,phase:'play',board:s.board.map(()=>null),castle:{w:[],b:[]}};
 for(const [sq,color,kind] of [['e1','w','k'],['e8','b','k'],['d1','w','q'],['a5','b','r']])s.board[squareIndex(mode,sq)]={color,kind};
 const hang=move(s,'d1','d5');assert.equal(hang.history.at(-1).rating,'blunder');
 if(mode==='secret'){const view=viewVariant(hang,'b');assert.equal(view.history.at(-1).rating,'blunder');assert(!view.history.at(-1).explanation.includes('d1'));assert.equal(view.checkedColor,undefined);}
}
console.log('PASS severe material loss and secret rating redaction');
for(const mode of ['secret','trapdoor','teddy960']){
 let s=createVariant(mode);s={...s,phase:'play',board:s.board.map(()=>null),castle:{w:[],b:[]}};
 for(const [sq,color,kind] of [['e1','w','k'],['h8','b','k'],['e8','b','r']])s.board[squareIndex(mode,sq)]={color,kind};
 for(const viewer of ['w','b'])assert.equal(viewVariant(s,viewer).checkedColor,mode==='secret'?undefined:'w');
}
console.log('PASS checked king visible to both players except Secret Identity');
