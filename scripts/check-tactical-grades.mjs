import assert from 'node:assert/strict';
import {Chess} from 'chess.js';
import {KnightlineEngine} from '../lib/chess-engine.ts';
import {installNodeEngine} from './engine-test-harness.mjs';
import {createRoomState,startRoomGame,applyRoomAction,roomPosition} from '../lib/online-rules.ts';
import {createVariant,playVariant,squareIndex,viewVariant} from '../lib/variant-rules.ts';
const positive=r=>['good','brilliant'].includes(r);
const chess=new Chess();
for(const san of ['d4','g5','e4','Nc6'])chess.move(san);
const defense=chess.fen();
const opera=new Chess();for(const san of ['e4','e5','Nf3','d6','d4','Bg4','dxe5','Bxf3','Qxf3','dxe5','Bc4','Nf6','Qb3','Qe7','Nc3','c6','Bg5','b5','Nxb5','cxb5','Bxb5+','Nbd7','O-O-O','Rd8','Rxd7','Rxd7','Rd1','Qe6','Bxd7+','Nxd7'])opera.move(san);
const samples=[
 ['pin','4k3/8/2n5/8/2B5/8/8/4K3 w - - 0 1','c4b5',/pin/],
 ['skewer','4q3/4k3/8/8/8/8/8/R6K w - - 0 1','a1e1',/skewer/],
 ['discovered check','r3k3/8/8/8/4N3/8/8/4R2K w - - 0 1','e4g5',/discovered/i],
 ['queen sacrifice',opera.fen(),'b3b8',/sacrifice/],
 ['royal fork','3r3k/8/8/4N3/8/8/8/K7 w - - 0 1','e5f7',/fork/],
 ['defended pawn',defense,'c2c3',/defense/],
 ['pawn chases knight','4k3/8/8/3n4/8/2P5/8/4K3 w - - 0 1','c3c4',/pawn attack/],
];
const h=await installNodeEngine();const engine=new KnightlineEngine();
try{
 await engine.initialize();
 for(const [name,fen,move,reason] of samples){
  const start=performance.now();const r=await engine.rateMove(fen,move);
  console.log('standard',name,r.category,r.explanation,Math.round(performance.now()-start)+'ms');
  assert(positive(r.category));assert.match(r.explanation,reason);
 }
 const drop=await engine.rateMove('4k3/8/8/r7/8/8/8/3QK3 w - - 0 1','d1d5');assert.equal(drop.category,'blunder');
}finally{engine.destroy();await h.uninstall();}
function fixture(mode,pieces){
 let s=createVariant(mode);s={...s,phase:'play',board:s.board.map(()=>null),castle:{w:[],b:[]}};
 for(const [sq,color,kind] of pieces)s.board[squareIndex(mode,sq)]={color,kind};return s;
}
const pieces=fen=>new Chess(fen).board().flat().filter(Boolean).map(p=>[p.square,p.color,p.type]);
function verify(mode,name,board,move,reason){
 const s=fixture(mode,board);const t=performance.now();const next=playVariant(s,{from:squareIndex(mode,move.slice(0,2)),to:squareIndex(mode,move.slice(2))});
 const r=next.history.at(-1);console.log(mode,name,r.rating,r.explanation,Math.round(performance.now()-t)+'ms');
 assert(positive(r.rating));assert.match(r.explanation,reason);
 const room=startRoomGame(createRoomState(mode),{white:'QA White',black:'QA Black'});
 const playedRoom=applyRoomAction({...room,variant:s},'w',{type:'move',from:move.slice(0,2),to:move.slice(2),requestId:'tactics-qa-1',expectedRevision:0},'w');
 for(const side of ['w','b']){
  assert.equal(viewVariant(next,side).history.at(-1).rating,r.rating);
  assert.equal(roomPosition(playedRoom,side).variant.history.at(-1).rating,r.rating);
 }
 if(mode==='secret')assert(!viewVariant(next,'w').history.at(-1).explanation.includes(r.explanation));
}
for(const mode of ['teddy960','secret','trapdoor'])for(const [name,fen,move,reason] of samples)verify(mode,name,pieces(fen),move,reason);
verify('xiangqi','pin',[['d0','w','k'],['e9','b','k'],['d1','w','r'],['e6','b','n']],'d1e1',/pin/);
verify('xiangqi','skewer',[['d0','w','k'],['e8','b','k'],['d1','w','r'],['e9','b','r']],'d1e1',/skewer/);
verify('xiangqi','discovered check',[['d0','w','k'],['e9','b','k'],['e1','w','r'],['e5','w','n'],['a9','b','r']],'e5c4',/discovered/i);
verify('xiangqi','pawn sacrifice',[['d9','b','a'],['h9','w','r'],['d8','b','r'],['d7','w','p'],['f7','b','k'],['e6','b','n'],['f6','w','n'],['i5','w','r'],['c4','w','c'],['f1','w','k']],'d7e7',/sacrifice/);
verify('xiangqi','royal fork',[['d0','w','k'],['e9','b','k'],['g5','b','r'],['h6','w','n']],'h6f7',/fork/);
verify('xiangqi','pawn chases horse',[['d0','w','k'],['e9','b','k'],['c6','b','n'],['c4','w','p']],'c4c5',/pawn attack/);
console.log('PASS tactical grades shared across both colors of online variant views and standard engine');

// A horse's checking leg can be blocked by the very rook it attacks: not a proven fork.
const blocked=fixture('xiangqi',[['d0','w','k'],['e9','b','k'],['h8','b','r'],['h6','w','n']]);
const escaped=playVariant(blocked,{from:squareIndex('xiangqi','h6'),to:squareIndex('xiangqi','f7')});
assert(!/sound fork/.test(escaped.history.at(-1).explanation));
console.log('PASS escapable Xiangqi fork is not credited as guaranteed');
