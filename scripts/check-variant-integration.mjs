import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {createVariant,readyVariant,playVariant,legalMoves} from '../lib/variant-rules.ts';
import {encodeVariantArchive,replayVariantArchive} from '../lib/variant-archive.ts';
import {startPostgresTestApp} from './postgres-test-harness.mjs';
let app;
try{
 app=await startPostgresTestApp('variants');
 const names=['VariantA','VariantB'];const pass=randomBytes(24).toString('hex');
 async function request(path,{method='GET',body,cookie,status=200}={}){
  const res=await fetch(app.baseUrl+path,{method,headers:{Origin:app.baseUrl,'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},body:body===undefined?undefined:JSON.stringify(body)});
  const data=await res.json();assert.equal(res.status,status,JSON.stringify(data).slice(0,200));return {data,cookie:res.headers.get('set-cookie')?.split(';')[0]};
 }
 const [a,b]=await Promise.all(names.map(async username=>(await request('/api/auth/register',{method:'POST',body:{username,password:pass},status:201})).cookie));
 async function get(code,cookie){return (await request('/api/rooms/'+code,{cookie})).data.room;}
 async function act(room,cookie,type,fields={},status=200){return (await request('/api/rooms/'+room.code,{method:'POST',cookie,status,body:{type,...fields,expectedRevision:room.revision,requestId:randomUUID()}})).data.room;}
 for(const mode of ['teddy960','secret','trapdoor','xiangqi']){
  let room=(await request('/api/rooms',{method:'POST',cookie:a,status:201,body:{mode,color:'w'}})).data.room;
  assert.equal(room.mode,mode);assert.equal(room.status,'waiting');
  let guest=(await request('/api/rooms/join',{method:'POST',cookie:b,body:{code:room.code}})).data.room;
  assert.equal(guest.status,'playing');assert.equal(guest.yourColor,'b');room=await get(room.code,a);
  if(mode==='secret'){
   assert(guest.variant.board.every(p=>!p||p.color==='b'||p.kind==='?'));
   await act(room,a,'swap',{from:'a1',to:'b1'});room=await get(room.code,a);
   guest=await get(room.code,b);await Promise.all([act(room,a,'ready'),act(guest,b,'ready')]);room=await get(room.code,a);
   assert.equal(room.variant.phase,'play');assert.equal(room.pgn,'');
  }
  const [from,to]=mode==='xiangqi'?['a3','a4']:['e2','e4'];
  room=await act(room,a,'move',{from,to});guest=await get(room.code,b);assert.equal(guest.variant.history.length,1);assert.equal(guest.moves[0].from,from);
  assert.equal(guest.variant.turn,'b');assert.equal(room.variant.turn,'b');
  if(mode==='secret'){assert.equal(guest.variant.board.filter(p=>p?.color==='w'&&p.kind!=='?').length,0);assert.equal(guest.pgn,'');}
  guest=await act(guest,b,'resign');room=await get(room.code,a);assert.equal(room.status,'finished');assert.equal(room.result,'1-0');assert.equal(guest.result,'1-0');
  if(mode==='secret')assert(guest.variant.board.some(p=>p?.color==='w'&&p.kind==='k'));
  console.log('PASS production API: '+mode+' room, join, move sync and saved result');
 }
 for(const mode of ['teddy960','secret','trapdoor','xiangqi']){
  let game=createVariant(mode);if(mode==='secret')game=readyVariant(readyVariant(game,'w'),'b');
  game=playVariant(game,legalMoves(game)[0]);game={...game,result:'0-1',reason:'You resigned.'};
  const body={id:randomUUID(),mode,elo:400,color:'w',result:'loss',pgn:encodeVariantArchive(game),resignation:true,expectedUsername:names[0]};
  await request('/api/games',{method:'POST',cookie:b,body,status:403});
  const bad={...body,result:'win'};await request('/api/games',{method:'POST',cookie:a,body:bad,status:400});
  const saved=(await request('/api/games',{method:'POST',cookie:a,body,status:201})).data.game;
  assert.equal(saved.mode,mode);assert.equal(replayVariantArchive(saved.pgn).positions.length,1);
  assert((await request('/api/games',{method:'POST',cookie:a,body,status:200})).data.duplicate);
  console.log('PASS production API: '+mode+' practice game persisted, validated, owner-safe and idempotent');
 }
 for(const cookie of [a,b]){const data=(await request('/api/me',{cookie})).data;assert.equal(data.games.filter(g=>g.opponentType==='online'&&g.mode!=='teddychess').length,4);}
 const mine=(await request('/api/me',{cookie:a})).data;assert.equal(mine.games.filter(g=>g.opponentType==='teddy').length,4);assert(mine.games.filter(g=>g.opponentType==='online').every(g=>replayVariantArchive(g.pgn).positions.length===1));console.log('PASS both account histories contain the four variant matches, and all four practice matches are saved.');
}finally{await app?.cleanup();}
