import assert from 'node:assert/strict';
import {Chess} from 'chess.js';
import {fallbackTeddyMove,boundedTurn} from '../lib/turn-recovery.ts';
for(const fen of [new Chess().fen(),'4k3/8/8/8/8/8/4r3/4K3 w - - 0 1','7k/P7/8/8/8/8/8/7K w - - 0 1']){
 const g=new Chess(fen),legal=g.moves({verbose:true}).map(m=>m.from+m.to+(m.promotion??''));
 for(const elo of [200,400,1200,2400])for(const sample of [.01,.45,.99])assert(legal.includes(fallbackTeddyMove(fen,elo,()=>sample)));
}
assert.equal(await boundedTurn(Promise.resolve('ok'),50),'ok');
await assert.rejects(boundedTurn(new Promise(()=>{}),10),/timed out/);
await assert.rejects(boundedTurn(Promise.reject(Error('failure')),50),/failure/);
const mate=new Chess('7k/6Q1/6K1/8/8/8/8/8 b - - 0 1');assert.equal(fallbackTeddyMove(mate.fen(),400),'');
console.log('PASS legal backup moves, mate handling, engine timeout and rejection');
