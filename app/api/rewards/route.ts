import {getCurrentUser} from '@/lib/auth';
import {getPool} from '@/db';
import {ApiError,apiError,privateJson,requireSameOrigin,readJson} from '@/lib/server-validation';
export const dynamic='force-dynamic';
type Row={xp:number;streak:number;last_day:string};
async function state(userId:string){
 const {rows}=await getPool().query<Row>("SELECT xp,streak,last_day::text FROM daily_rewards WHERE user_id=$1",[userId]);
 const today=new Date().toISOString().slice(0,10),yesterday=new Date(Date.now()-86400000).toISOString().slice(0,10);
 const row=rows[0],claimed=row?.last_day===today,streak=row&&(claimed||row.last_day===yesterday)?row.streak:0;
 const nextStreak=claimed?streak:streak+1;
 return {xp:row?.xp??0,streak,claimed,day:today,nextXp:nextStreak%7===0?100:25};
}
export async function GET(){
 try{const user=await getCurrentUser();if(!user)throw new ApiError(401,'Sign in to claim rewards.');return privateJson(await state(user.userId));}catch(e){return apiError(e);}
}
export async function POST(request:Request){
 try{
  requireSameOrigin(request);const user=await getCurrentUser();if(!user)throw new ApiError(401,'Sign in to claim rewards.');
  const body=await readJson(request);if(body.username!==user.username)throw new ApiError(409,'Your account changed. Refresh and try again.');
  const today=new Date().toISOString().slice(0,10);
  // One atomic row per account: concurrent requests cannot award the same day twice.
  const result=await getPool().query(`INSERT INTO daily_rewards(user_id,xp,streak,last_day) VALUES($1,25,1,$2::date)
   ON CONFLICT(user_id) DO UPDATE SET
     xp=daily_rewards.xp+CASE WHEN daily_rewards.last_day=EXCLUDED.last_day-1 AND (daily_rewards.streak+1)%7=0 THEN 100 ELSE 25 END,
     streak=CASE WHEN daily_rewards.last_day=EXCLUDED.last_day-1 THEN daily_rewards.streak+1 ELSE 1 END,
     last_day=EXCLUDED.last_day
   WHERE daily_rewards.last_day<EXCLUDED.last_day RETURNING xp`,[user.userId,today]);
  return privateJson({...await state(user.userId),awarded:result.rowCount===1});
 }catch(e){return apiError(e);}
}
