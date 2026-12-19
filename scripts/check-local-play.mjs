import assert from 'node:assert/strict';
import {startLocalVariant,localContinue,localReady,localSwap,localMove,localChaos,localView} from '../lib/local-match.ts';
import {squareIndex,legalMoves} from '../lib/variant-rules.ts';
const idx=(s)=>squareIndex('secret',s);
let s=startLocalVariant('secret');
const visibility=(state,color)=>{
 const v=localView(state);assert(v);assert.equal(state.viewer,color);
 assert(v.board.every(p=>!p||(p.color===color?p.kind!=='?':p.kind==='?')));
};
visibility(s,'w');assert.throws(()=>localSwap(s,idx('a8'),idx('b8')));
s=localSwap(s,idx('a1'),idx('b1'));assert.equal(s.game.board[idx('a1')].kind,'n');
s=localReady(s);assert.equal(s.viewer,'b');assert(s.handoff);assert.equal(localView(s),null);assert.throws(()=>localReady(s));assert.throws(()=>localSwap(s,idx('a8'),idx('b8')));
s=localContinue(s);visibility(s,'b');s=localSwap(s,idx('a8'),idx('b8'));assert.equal(s.game.board[idx('a8')].kind,'n');
s=localReady(s);assert(s.handoff);assert.equal(s.viewer,'w');assert.equal(localView(s),null);assert.equal(s.game.phase,'play');
s=localContinue(s);visibility(s,'w');
s=localMove(s,{from:idx('e2'),to:idx('e4')},false);assert(s.handoff);assert.equal(s.viewer,'b');assert.equal(localView(s),null);
assert.throws(()=>localMove(s,{from:idx('e7'),to:idx('e5')},false));s=localContinue(s);visibility(s,'b');
s=localMove(s,{from:idx('e7'),to:idx('e5')},false);assert(s.handoff);s=localContinue(s);visibility(s,'w');
for(const mode of ['teddy960','trapdoor','chaotic']){
 let game=startLocalVariant(mode);for(let n=0;n<5&&!game.game.result;n++){
  let move=legalMoves(game.game)[0];game=localMove(game,move,false);assert.equal(game.handoff,false);
 }
 if(mode==='chaotic'&&!game.game.result){assert.equal(game.viewer,'w');assert.equal(game.game.chaos.pending.owner,'w');game=localChaos(game,{type:'roll'},()=>.9);assert.equal(game.viewer,'b');assert.equal(game.game.chaos.pending,null);}
}
console.log('PASS local private setup, handoffs, both colors, redacted boards, other variants and dice ownership');
