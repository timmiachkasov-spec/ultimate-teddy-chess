import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {startPostgresTestApp} from './postgres-test-harness.mjs';
const app=await startPostgresTestApp('rewards');
async function request(path,{method='POST',data={},cookie,origin=app.baseUrl}={}){
 const headers=new Headers();if(cookie)headers.set('Cookie',cookie);if(method!=='GET'){headers.set('Origin',origin);headers.set('Content-Type','application/json');}
 const res=await fetch(app.baseUrl+path,{method,headers,body:method==='GET'?undefined:JSON.stringify(data)});
 return {status:res.status,body:await res.json(),cookie:res.headers.get('set-cookie')?.split(';')[0]};
}
try{
 const name='Reward'+randomBytes(5).toString('hex'),other='Reward'+randomBytes(5).toString('hex');
 const register=async username=>{const r=await request('/api/auth/register',{data:{username,password:randomBytes(24).toString('hex')}});assert.equal(r.status,201);return r.cookie;};
 const cookie=await register(name),otherCookie=await register(other);
 const claim=(c,username)=>request('/api/rewards',{cookie:c,data:{username}});
 assert.equal((await claim(undefined,name)).status,401);
 assert.equal((await claim(cookie,other)).status,409);
 assert.equal((await request('/api/rewards',{cookie,origin:'https://example.invalid',data:{username:name}})).status,403);
 const concurrent=await Promise.all(Array.from({length:5},()=>claim(cookie,name)));
 assert(concurrent.every(r=>r.status===200&&r.body.xp===25&&r.body.streak===1));
 assert.equal(concurrent.filter(r=>r.body.awarded).length,1);
 assert.equal((await request('/api/rewards',{method:'GET',cookie:otherCookie})).body.xp,0);
 const today=new Date().toISOString().slice(0,10);
 await app.pool.query("UPDATE daily_rewards SET streak=6,xp=150,last_day=$2::date-1 WHERE user_id=(SELECT user_id FROM profiles WHERE username=$1)",[name,today]);
 const bonus=await claim(cookie,name);assert.equal(bonus.body.xp,250);assert.equal(bonus.body.streak,7);
 await app.restart();assert.equal((await request('/api/rewards',{method:'GET',cookie})).body.xp,250);
 await app.pool.query("UPDATE daily_rewards SET last_day=$2::date-3 WHERE user_id=(SELECT user_id FROM profiles WHERE username=$1)",[name,today]);
 const reset=await claim(cookie,name);assert.equal(reset.body.streak,1);assert.equal(reset.body.xp,275);
 console.log('PASS guest, origin, account isolation, atomic daily claim, seven-day bonus, restart persistence and missed-day streak reset');
}finally{await app.cleanup();}
