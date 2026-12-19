'use client';

import {useEffect,useRef,useState} from 'react';
import {Chess, type Color, type Move} from 'chess.js';
import {PawPrint,ChevronDown,ChevronLeft,ChevronRight,ChevronsLeft,ChevronsRight,RotateCcw,RefreshCw,Volume2,VolumeX,Flag,X,Camera,UserRound,Info,LoaderCircle,BookOpen,Trophy,Download,ArrowLeft,Plus,Play,Flame,Sparkles,Swords,SlidersHorizontal,House,Users,Target,Settings,Check,Palette} from 'lucide-react';
import Board from '@/components/Board';
import {scheduleCheckMelody} from '@/lib/check-sound';
import HomeDashboard from '@/components/HomeDashboard';
import PuzzleClub from '@/components/PuzzleClub';
import OnlinePlay from '@/components/OnlinePlay';
import LocalPlay from '@/components/LocalPlay';
import VariantReplay from '@/components/VariantReplay';
import VariantPractice,{type VariantSave} from '@/components/VariantPractice';
import AccountDialog,{type AccountProfile,type AccountOperation} from '@/components/AccountDialog';
import ChessPiece from '@/components/ChessPiece';
import MoveBadge,{RATINGS,type RatingCategory} from '@/components/MoveBadge';
import {KnightlineEngine,type MoveRating} from '@/lib/chess-engine';
import {MoveReviewQueue} from '@/lib/move-review-queue';
import {RATING_VERSION} from '@/lib/chess-rating';
import {fallbackTeddyMove,boundedTurn} from '@/lib/turn-recovery';
import {getStrengthProfile} from '@/lib/teddy-strength';
import {getTeddyComment,getTeddyMood,commentTactic,type TeddyEvent} from '@/lib/teddy-commentary';
import {useTeddyVoice} from '@/hooks/use-teddy-voice';
import {DEFAULT_GAME_MODE,GAME_MODES,isGameMode,modeName,type GameMode} from '@/lib/game-modes';

type HistoryMove={san:string;from:string;to:string;color:Color;piece:string;uci:string;fen:string;beforeFen:string;rating:MoveRating|null;playedAt?:number};
type GameResult='win'|'loss'|'draw';
type Session={id:string;elo:number;color:Color;playing:boolean;result:GameResult|null;resignation:boolean;mode:GameMode;opponentType:'teddy'|'online';opponentName:string};
type SavedGame={id:string;elo:number;color:Color;result:GameResult;pgn:string;moves:number;createdAt:string;opponentType?:'teddy'|'online';opponentName?:string|null;mode?:GameMode;roomId?:string|null};
type Account={authenticated:boolean;profile:null|{username:string;createdAt:string;teddyPhotoUrl:string|null};games:SavedGame[];stats:{played:number;wins:number;losses:number;draws:number}};
const EMPTY_ACCOUNT:Account={authenticated:false,profile:null,games:[],stats:{played:0,wins:0,losses:0,draws:0}};
const INITIAL_SESSION:Session={id:'',elo:800,color:'w',playing:false,result:null,resignation:false,mode:DEFAULT_GAME_MODE,opponentType:'teddy',opponentName:'Teddy'};
const SESSION_KEY='knightline.game.v1';
const START_FEN=new Chess().fen();
const TEDDY_REPLY_PAUSE_MS=1000;
const levelLabel=(elo:number)=>elo<=400?'Sleepy puppy':elo<=800?'Playful pup':elo<=1200?'Sneaky strategist':elo<=1600?'Tactical terrier':elo<=2000?'Boss dog':'Final boss Teddy';
const toHistory=(move:Move):HistoryMove=>({san:move.san,from:move.from,to:move.to,color:move.color,piece:move.piece,uci:move.from+move.to+(move.promotion??''),fen:move.after,beforeFen:move.before,rating:null});
const errorMessage=(e:unknown)=>e instanceof Error?e.message:'Something went wrong. Please try again.';
const ratingTooltip=(rating:MoveRating|null)=>rating?`${rating.explanation}${rating.quality&&rating.quality!==rating.category?` Quality: ${RATINGS[rating.quality].name}.`:''}${rating.bestSan?` Engine preference: ${rating.bestSan}.`:''}${rating.confidence==='low'?' This estimate is still uncertain; use Analyze deeper to check it.':''}`:undefined;
const moveReviewKey=(sessionId:string,index:number,move:HistoryMove)=>`${sessionId}:${index}:${move.uci}:${move.beforeFen}`;

class AccountRequestError extends Error {constructor(message:string,public status:number){super(message);}}

async function api(url:string,options?:RequestInit){
 const r=await fetch(url,{credentials:'same-origin',...options});
 let value:unknown;try{value=await r.json();}catch{throw new AccountRequestError('UTC could not reach your account. Please try again or sign in again.',r.status);}
 if(!r.ok)throw new AccountRequestError((value as {error?:string}).error??'Could not complete the request.',r.status);return value;
}

export default function Knightline(){
 const chess=useRef(new Chess());
 const reviewQueue=useRef<MoveReviewQueue|null>(null);
 const opponentEngine=useRef<KnightlineEngine|null>(null);
 const reviewedMoves=useRef(new Set<string>());
 const reviewRequests=useRef(new Map<string,number>());
 const reviewSequence=useRef(0);
 const pendingReviewKeys=useRef(new Map<string,boolean>());
 const revision=useRef(0);
 const actionLock=useRef(false);
 const recentComments=useRef<string[]>([]);
 const lastCommentAt=useRef(0);
 const teddyVoice=useTeddyVoice();
 const teddyVoiceRef=useRef(teddyVoice);
 teddyVoiceRef.current=teddyVoice;
 const movesRef=useRef<HistoryMove[]>([]);
 const sessionRef=useRef<Session>({...INITIAL_SESSION});
 const accountRef=useRef<Account>(EMPTY_ACCOUNT);
 const accountRequest=useRef(0);
 const accountEpoch=useRef(0);
 const accountMutation=useRef(false);
 const photoUpload=useRef(false);
 const audioRef=useRef<AudioContext|null>(null);
 const heardCheck=useRef('');
 const soundRef=useRef(true);
 const fileRef=useRef<HTMLInputElement>(null);
 const moveListRef=useRef<HTMLDivElement>(null);
 const [fen,setFen]=useState(START_FEN);
 const [history,setHistory]=useState<HistoryMove[]>([]);
 const [session,setSession]=useState<Session>({...INITIAL_SESSION});
 const [ready,setReady]=useState(false);
 const [engineError,setEngineError]=useState('');
 const [busy,setBusy]=useState<'thinking'|null>(null);
 const [pendingReviews,setPendingReviews]=useState<Array<{key:string;deep:boolean}>>([]);
 const [reviewErrors,setReviewErrors]=useState<Record<string,string>>({});
 const [elo,setElo]=useState(800);
 const [mode,setMode]=useState<GameMode>(DEFAULT_GAME_MODE);
 const [initialRoomCode,setInitialRoomCode]=useState<string>();
 const [side,setSide]=useState<'w'|'b'|'random'>('w');
 const [flipped,setFlipped]=useState(false);
 const [sound,setSound]=useState(true);
 const [view,setView]=useState<number|null>(null);
 const [account,setAccount]=useState<Account>(EMPTY_ACCOUNT);
 const [accountLoading,setAccountLoading]=useState(true);
 const [olderLoading,setOlderLoading]=useState(false);
 const [tab,setTab]=useState<'home'|'play'|'online'|'local'|'games'|'puzzles'|'settings'>('home');
 const [theme,setTheme]=useState<'lavender'|'forest'|'ocean'|'classic'>('lavender');
 const [onlineMode,setOnlineMode]=useState<GameMode>(DEFAULT_GAME_MODE);
 const [localVisited,setLocalVisited]=useState(false);
 function openLocal(){setLocalVisited(true);setTab('local');}
 const [practiceVisited,setPracticeVisited]=useState(false);
 const [gameFilter,setGameFilter]=useState<'all'|'teddy'|'online'>('all');
 useEffect(()=>{if(tab==='play')setPracticeVisited(true);},[tab]);
 useEffect(()=>{try{const saved=localStorage.getItem('utc.board-theme');if(saved==='lavender'||saved==='forest'||saved==='ocean'||saved==='classic')setTheme(saved);}catch{}},[]);
 function chooseTheme(value:typeof theme){setTheme(value);try{localStorage.setItem('utc.board-theme',value);}catch{}}
 function openPractice(value?:GameMode){if(value&&value!==mode){if(mode!=='teddychess'&&practiceVisited&&!window.confirm('Switch practice mode? An unfinished variant game will close.'))return;setMode(value);}setReviewing(false);setView(null);setPracticeVisited(true);setTab('play');}
 function openGames(){setVariantReplay(null);setTab('games');}
 const [modal,setModal]=useState<'account'|'guide'|'new'|'resign'|null>(null);
 const [photoBusy,setPhotoBusy]=useState(false);
 const [notice,setNotice]=useState('');
 const [savedStatus,setSavedStatus]=useState('');
 const [variantSaveStates,setVariantSaveStates]=useState<Record<string,string>>({});
 const [variantReplay,setVariantReplay]=useState<SavedGame|null>(null);
 const variantQueue=useRef<Array<{owner:string|null;game:VariantSave}>>([]);
 const receipts=useRef<Record<string,string>>({});
 const sendingVariants=useRef(false);
 const queueLoaded=useRef(false);
 const VARIANT_QUEUE_KEY='utc.pending-variant-games.v1';
 function loadVariantQueue(){if(queueLoaded.current)return;queueLoaded.current=true;try{const saved=JSON.parse(localStorage.getItem(VARIANT_QUEUE_KEY)??'[]');if(Array.isArray(saved))variantQueue.current=saved.filter(item=>item&&item.game&&typeof item.game.id==='string');const stored=JSON.parse(localStorage.getItem('utc.saved-practice-receipts.v1')??'{}');if(stored&&typeof stored==='object'&&!Array.isArray(stored))receipts.current=stored;}catch{}}
 function persistVariantQueue(){try{localStorage.setItem(VARIANT_QUEUE_KEY,JSON.stringify(variantQueue.current));localStorage.setItem('utc.saved-practice-receipts.v1',JSON.stringify(Object.fromEntries(Object.entries(receipts.current).slice(-600))));}catch{setNotice('Device storage is full. Keep UTC open until your match saves.');}}
 function queueVariantGame(game:VariantSave){loadVariantQueue();const owner=accountRef.current.profile?.username??null;if(receipts.current[game.id]){setVariantSaveStates(old=>({...old,[game.id]:receipts.current[game.id]===owner?'Saved to your games':'Saved to your previous account'}));return;}const queued=variantQueue.current.find(item=>item.game.id===game.id);if(queued?.owner&&queued.owner!==owner){setVariantSaveStates(old=>({...old,[game.id]:'Pending in your previous account'}));return;}if(!queued)variantQueue.current.push({owner,game});persistVariantQueue();setVariantSaveStates(old=>({...old,[game.id]:owner?'Saving your game…':'Sign in to save this game'}));void flushVariantGames();}
 async function flushVariantGames(){
  loadVariantQueue();const owner=accountRef.current.profile?.username;if(!owner||sendingVariants.current||accountMutation.current)return;
  sendingVariants.current=true;const epoch=accountEpoch.current;let changed=false;
  try{for(const item of [...variantQueue.current]){
    if(epoch!==accountEpoch.current||accountMutation.current)break;
    if(item.owner&&item.owner!==owner)continue;item.owner=owner;persistVariantQueue();setVariantSaveStates(old=>({...old,[item.game.id]:'Saving your game…'}));
    try{await api('/api/games',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...item.game,expectedUsername:owner})});receipts.current[item.game.id]=owner;variantQueue.current=variantQueue.current.filter(q=>q.game.id!==item.game.id);persistVariantQueue();changed=true;setVariantSaveStates(old=>({...old,[item.game.id]:'Saved to your games'}));}
    catch(e){setVariantSaveStates(old=>({...old,[item.game.id]:'Could not save. Retry saving.'}));if(e instanceof AccountRequestError&&e.status===401)break;}
   }}finally{sendingVariants.current=false;if(changed)void refreshAccount();}
 }
 useEffect(()=>{loadVariantQueue();if(account.profile)void flushVariantGames();},[account.profile?.username,accountLoading]);
 useEffect(()=>{const retry=()=>void flushVariantGames();window.addEventListener('online',retry);return()=>window.removeEventListener('online',retry);},[]);

 const [reviewing,setReviewing]=useState(false);
 const replayView=useRef(false);replayView.current=reviewing;
 const [accountError,setAccountError]=useState('');
 const [teddyComment,setTeddyComment]=useState('The board is ready. My paws are ready. Are you?');
 const [voiceSettings,setVoiceSettings]=useState(false);
 const [boopCount,setBoopCount]=useState(0);
 const liveView=useRef(true);
 const selectedModeRef=useRef(mode);selectedModeRef.current=mode;
 liveView.current=(mode!=='teddychess'||view===null)&&!reviewing&&tab==='play';

 function currentInvite(){
  return new URLSearchParams(window.location.search).get('room')?.trim().toUpperCase().replace(/[\s-]/g,'').slice(0,32)||undefined;
 }
 function openOnline(){setInitialRoomCode(currentInvite());setTab('online');}
 function openAccount(){if(tab==='online')setInitialRoomCode(currentInvite());setModal('account');}

 function sayTeddy(event:TeddyEvent){
  const now=Date.now();
  if(event.kind==='poke'&&now-lastCommentAt.current<900)return;
  const contextual={...event,mode:event.mode??selectedModeRef.current,...(event.kind==='move'?{username:accountRef.current.profile?.username}: {})};
  const text=getTeddyComment(contextual,recentComments.current);
  recentComments.current=[...recentComments.current.slice(-23),text];lastCommentAt.current=now;
  setTeddyComment(text);try{if(!document.hidden&&(event.kind==='start'||liveView.current))teddyVoiceRef.current.speak(text,{mood:getTeddyMood(contextual),interrupt:event.kind==='result'});}catch{}
 }
 function updateSession(value:Session){sessionRef.current=value;setSession(value);}
 function updateHistory(value:HistoryMove[]){movesRef.current=value;setHistory(value);}
 function positionHistory(index=movesRef.current.length){
  const first=movesRef.current[0]?.beforeFen;
  return {playedMoves:movesRef.current.slice(0,index).map(m=>m.uci),startFen:first&&first!==START_FEN?first:undefined};
 }
 function annotatedPgn(){
  const headers=chess.current.getHeaders();
  const replay=new Chess(movesRef.current[0]?.beforeFen??headers.FEN??START_FEN);
  for(const [name,value] of Object.entries(headers))replay.setHeader(name,value);
  for(const move of movesRef.current){
   replay.move({from:move.from,to:move.to,promotion:move.uci[4]});
   if(move.rating?.version===RATING_VERSION)replay.setComment(`Ultimate Teddy Chess v${RATING_VERSION}: ${RATINGS[move.rating.category].name}`);
  }
  return replay.pgn();
 }
 function persist(){
  try{localStorage.setItem(SESSION_KEY,JSON.stringify({session:sessionRef.current,pgn:annotatedPgn(),history:movesRef.current}));}catch{}
 }
 function cancelReviews(){
  reviewQueue.current?.cancelAll();reviewedMoves.current.clear();reviewRequests.current.clear();setReviewErrors({});
 }
 function enqueueReview(index:number,deep=false,announce?:{capture:boolean;check:boolean;special?:'castle'|'promotion'|'en-passant';capturedPiece?:string;remaining?:number;queensLeft?:number}){
  const queue=reviewQueue.current,move=movesRef.current[index];if(!queue||!move)return;
  const sessionId=sessionRef.current.id,token=revision.current,key=moveReviewKey(sessionId,index,move);
  if(pendingReviewKeys.current.has(key))return;
  const requestId=++reviewSequence.current;reviewRequests.current.set(key,requestId);reviewedMoves.current.add(key);
  setReviewErrors(errors=>{if(!errors[key])return errors;const next={...errors};delete next[key];return next;});
  const matches=()=>{
   const current=movesRef.current[index];
   return token===revision.current&&sessionId===sessionRef.current.id&&reviewRequests.current.get(key)===requestId
    &&current?.uci===move.uci&&current.beforeFen===move.beforeFen&&current.fen===move.fen;
  };
  queue.enqueue({key,beforeFen:move.beforeFen,uci:move.uci,context:positionHistory(index),deep,priority:announce?'live':'history',
   onResult:rating=>{
    if(!matches())return;
    updateHistory(movesRef.current.map((item,i)=>i===index?{...item,rating}:item));
    if(!replayView.current)persist();
    if(announce&&index===movesRef.current.length-1&&liveView.current&&selectedModeRef.current==='teddychess'&&!sessionRef.current.result){
     sayTeddy({kind:'move',actor:move.color===sessionRef.current.color?'player':'teddy',mode:'teddychess',rating:rating.category,check:announce.check,capture:announce.capture,san:move.san,ply:index+1,tactic:commentTactic(rating.explanation),piece:move.piece,special:announce.special,capturedPiece:announce.capturedPiece,remaining:announce.remaining,queensLeft:announce.queensLeft,username:accountRef.current.profile?.username});
    }
   },
   onError:error=>{if(matches())setReviewErrors(errors=>({...errors,[key]:errorMessage(error)}));},
  });
 }
 async function refreshAccount(recoverGame=false){
  if(accountMutation.current)return;
  const requestId=++accountRequest.current;
  try{const a=await api('/api/me') as Account;if(requestId!==accountRequest.current)return;if(a.authenticated!==accountRef.current.authenticated||a.profile?.username!==accountRef.current.profile?.username){accountEpoch.current++;setVariantReplay(null);}accountRef.current=a;setAccount(a);setAccountError('');if(recoverGame&&a.profile&&sessionRef.current.result&&movesRef.current.length)void saveFinishedGame();}
  catch(e){if(requestId===accountRequest.current){setAccountError(errorMessage(e));if(e instanceof AccountRequestError&&e.status===401){accountEpoch.current++;accountRef.current=EMPTY_ACCOUNT;setAccount(EMPTY_ACCOUNT);}}}finally{if(requestId===accountRequest.current)setAccountLoading(false);}
 }
 async function loadOlderGames(){
  if(olderLoading||!accountRef.current.profile)return;setOlderLoading(true);const epoch=accountEpoch.current,offset=accountRef.current.games.length;
  try{const a=await api('/api/me?offset='+offset) as Account;if(epoch!==accountEpoch.current)return;const current=accountRef.current;if(a.profile?.username!==current.profile?.username)return;const merged={...current,games:[...current.games,...a.games.filter(g=>!current.games.some(old=>old.id===g.id))],stats:a.stats};accountRef.current=merged;setAccount(merged);}catch(e){setNotice(errorMessage(e));}finally{setOlderLoading(false);}
 }
 function accountBusyChanged(value:boolean){
  accountMutation.current=value;
  if(value){accountRequest.current++;accountEpoch.current++;setAccountError('');}
  else void refreshAccount(true).then(()=>flushVariantGames());
 }
 function receiveProfile(profile:AccountProfile,operation:AccountOperation){
  accountRequest.current++;
  const updated:Account={...(operation==='profile'?accountRef.current:EMPTY_ACCOUNT),authenticated:true,profile};
  accountRef.current=updated;setAccount(updated);setAccountLoading(false);setAccountError('');
  if(operation==='login')setNotice(`Welcome back, ${profile.username}.`);
 }
 function signedOut(){
  setVariantReplay(null);
  accountRequest.current++;accountRef.current=EMPTY_ACCOUNT;setAccount(EMPTY_ACCOUNT);setAccountLoading(false);setAccountError('');
  setNotice('Signed out of your UTC account.');
  if(sessionRef.current.result&&!replayView.current)setSavedStatus('Sign in to save this game.');
 }
 function unlockMoveAudio(){
  if(!soundRef.current)return;
  try{const ctx=audioRef.current??(audioRef.current=new AudioContext());if(ctx.state==='suspended')void ctx.resume().catch(()=>{});}catch{}
 }
 useEffect(()=>{
  window.addEventListener('pointerdown',unlockMoveAudio,{capture:true,passive:true});
  window.addEventListener('keydown',unlockMoveAudio,true);
  return()=>{window.removeEventListener('pointerdown',unlockMoveAudio,true);window.removeEventListener('keydown',unlockMoveAudio,true);};
 },[]);
 function playCheckSound(key:string){
  if(heardCheck.current===key)return;
  heardCheck.current=key;
  if(!soundRef.current||document.hidden)return;
  try{
   const ctx=audioRef.current;
   if(ctx?.state==='running')scheduleCheckMelody(ctx);
  }catch{}
 }
 function playSound(capture=false,end=false){
  if(!soundRef.current)return;
  try{
   if(!audioRef.current)audioRef.current=new AudioContext();
   const ctx=audioRef.current;if(ctx.state==='suspended')void ctx.resume();
   const osc=ctx.createOscillator(),gain=ctx.createGain();
   osc.type='sine';osc.frequency.setValueAtTime(end?520:capture?250:390,ctx.currentTime);
   osc.frequency.exponentialRampToValueAtTime(end?780:capture?120:220,ctx.currentTime+.085);
   gain.gain.setValueAtTime(0,ctx.currentTime);gain.gain.linearRampToValueAtTime(.035,ctx.currentTime+.006);gain.gain.exponentialRampToValueAtTime(.001,ctx.currentTime+.12);
   osc.connect(gain);gain.connect(ctx.destination);osc.start();osc.stop(ctx.currentTime+.14);
  }catch{}
 }
 async function initialize(){
  const token=++revision.current;
  actionLock.current=true;
  setReady(false);setEngineError('');
  reviewQueue.current?.destroy();opponentEngine.current?.destroy();reviewedMoves.current.clear();reviewRequests.current.clear();setReviewErrors({});
  const queue=new MoveReviewQueue({onPendingChange:jobs=>{pendingReviewKeys.current=new Map(jobs.map(job=>[job.key,job.deep]));setPendingReviews(jobs);}});
  const opponent=new KnightlineEngine();reviewQueue.current=queue;opponentEngine.current=opponent;
  void queue.initialize().catch(()=>undefined);
  try{
   await boundedTurn(opponent.initialize(),8000);if(opponentEngine.current!==opponent||token!==revision.current)return;
   const index=movesRef.current.length-1,last=movesRef.current[index];
   setReady(true);setBusy(null);
   if(last&&!last.rating)enqueueReview(index);
   if(sessionRef.current.result&&accountRef.current.profile)void saveFinishedGame();
   if(sessionRef.current.playing&&!sessionRef.current.result)finishIfNeeded(false);
  }
  catch(err){if(opponentEngine.current===opponent&&token===revision.current){opponent.destroy();opponentEngine.current=new KnightlineEngine();setReady(true);setEngineError('');setNotice('Teddy is using backup moves while his engine reconnects.');if(sessionRef.current.playing)finishIfNeeded(false);}}
  finally{if(token===revision.current){actionLock.current=false;setBusy(null);}}
 }
 useEffect(()=>{
  const params=new URLSearchParams(window.location.search);
  const invitedCode=params.get('room')?.trim().toUpperCase().replace(/[\s-]/g,'').slice(0,32);
  if(invitedCode){setInitialRoomCode(invitedCode);setTab('online');}
  else if(params.get('online')==='1')setTab('online');
  void refreshAccount(true);
  try{
   const preferences=JSON.parse(localStorage.getItem('knightline.preferences')??'{}');
   if(typeof preferences.sound==='boolean'){setSound(preferences.sound);soundRef.current=preferences.sound;}
   const saved=JSON.parse(localStorage.getItem(SESSION_KEY)??'null');
   if(saved?.session?.id&&typeof saved.pgn==='string'&&['w','b'].includes(saved.session.color)){
    const restored=new Chess();restored.loadPgn(saved.pgn);chess.current=restored;
    const old=saved.history??[];const items=restored.history({verbose:true}).map((m,i)=>({...toHistory(m),playedAt:old[i]?.playedAt,rating:old[i]?.uci===toHistory(m).uci&&old[i]?.rating?.version===RATING_VERSION&&RATINGS[old[i]?.rating?.category as RatingCategory]?old[i].rating:null}));
    updateHistory(items);updateSession({...INITIAL_SESSION,...saved.session,mode:isGameMode(saved.session.mode)?saved.session.mode:DEFAULT_GAME_MODE});setFen(restored.fen());setElo(saved.session.elo);setSide(saved.session.color);setFlipped(saved.session.color==='b');
   }
  }catch{try{localStorage.removeItem(SESSION_KEY);}catch{}}
  void initialize();
  return()=>{
   revision.current++;reviewQueue.current?.destroy();opponentEngine.current?.destroy();
   const audio=audioRef.current;audioRef.current=null;
   if(audio&&audio.state!=='closed')void audio.close().catch(()=>undefined);
  };
  // The engine and persisted game are initialized once per mounted app.
  // eslint-disable-next-line react-hooks/exhaustive-deps
 },[]);
 useEffect(()=>{
  const refresh=()=>{if(!document.hidden)void refreshAccount();};
  window.addEventListener('focus',refresh);document.addEventListener('visibilitychange',refresh);
  return()=>{window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh);accountRequest.current++;accountEpoch.current++;};
 },[]);
 useEffect(()=>{if(view!==null||reviewing||tab!=='play')teddyVoiceRef.current.stop();},[view,reviewing,tab]);
 useEffect(()=>{if(moveListRef.current&&view===null)moveListRef.current.scrollTop=moveListRef.current.scrollHeight;},[history.length,view]);
 useEffect(()=>{if(!notice)return;const t=setTimeout(()=>setNotice(''),4500);return()=>clearTimeout(t);},[notice]);
 useEffect(()=>{
  const key=(e:KeyboardEvent)=>{if((e.target as HTMLElement).matches('input,textarea,select'))return;if(modal){if(e.key==='Escape'&&modal!=='account')setModal(null);return;}if(tab!=='play')return;if(e.key==='ArrowLeft'){e.preventDefault();setView(v=>Math.max(0,(v??movesRef.current.length)-1));}if(e.key==='ArrowRight'){e.preventDefault();setView(v=>v===null||v+1>=movesRef.current.length?null:v+1);}};
  window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);
 },[tab,modal]);
 async function saveFinishedGame(){
  const s=sessionRef.current;
  if(replayView.current||s.opponentType==='online'||!s.result||!movesRef.current.length||s.mode!=='teddychess')return;
  queueVariantGame({id:s.id,elo:s.elo,color:s.color,result:s.result,pgn:annotatedPgn(),resignation:s.resignation,mode:s.mode});
 }
 useEffect(()=>{if(!reviewing&&session.result&&variantSaveStates[session.id])setSavedStatus(variantSaveStates[session.id]);},[variantSaveStates,session.id,session.result,reviewing]);
 function finishIfNeeded(announce=true){
  if(!chess.current.isGameOver())return false;
  const s=sessionRef.current;
  const result:GameResult=chess.current.isCheckmate()?(chess.current.turn()===s.color?'loss':'win'):'draw';
  updateSession({...s,result,playing:false});setBusy(null);playSound(false,true);persist();if(announce)sayTeddy({kind:'result',mode:'teddychess',result});void saveFinishedGame();return true;
 }
 function commitMove(from:string,to:string,promotion:string|undefined,token:number){
  if(token!==revision.current)return false;
  const m=chess.current.move({from,to,promotion});
  if(!m)return false;
  const item={...toHistory(m),playedAt:Date.now()};const index=movesRef.current.length;
  updateHistory([...movesRef.current,item]);setFen(chess.current.fen());setView(null);playSound(Boolean(m.captured));persist();
  const immediateCapture=!!m.captured&&m.color===sessionRef.current.color;
  if(immediateCapture&&!chess.current.isGameOver())sayTeddy({kind:'move',actor:'player',mode:'teddychess',capture:true,check:chess.current.isCheck(),capturedPiece:m.captured,remaining:chess.current.board().flat().filter(p=>p?.color!==m.color&&p?.type===m.captured).length,queensLeft:chess.current.board().flat().filter(p=>p?.type==='q').length,ply:index+1,san:m.san});
  try{enqueueReview(index,false,immediateCapture?undefined:{capture:!!m.captured,check:chess.current.isCheck(),capturedPiece:m.captured,remaining:m.captured?chess.current.board().flat().filter(p=>p?.color!==m.color&&p?.type===m.captured).length:undefined,queensLeft:chess.current.board().flat().filter(p=>p?.type==='q').length,special:m.isKingsideCastle()||m.isQueensideCastle()?'castle':m.isPromotion()?'promotion':m.isEnPassant()?'en-passant':undefined});}catch{}
  finishIfNeeded();
  return true;
 }
 async function runBot(token:number){
  if(actionLock.current||token!==revision.current||!opponentEngine.current||!ready||engineError||!sessionRef.current.playing||sessionRef.current.result||chess.current.turn()===sessionRef.current.color||!liveView.current)return;
  actionLock.current=true;
  setBusy('thinking');
  const sessionId=sessionRef.current.id,beforeFen=chess.current.fen(),beforePly=movesRef.current.length;
  try{
   try{teddyVoiceRef.current.activate();}catch{}
   let uci:string;
   try{[uci]=await Promise.all([boundedTurn(opponentEngine.current.chooseMove(beforeFen,sessionRef.current.elo,positionHistory()),6000),new Promise(resolve=>setTimeout(resolve,TEDDY_REPLY_PAUSE_MS))]);}
   catch{if(token!==revision.current)return;opponentEngine.current?.destroy();opponentEngine.current=new KnightlineEngine();uci=fallbackTeddyMove(beforeFen,sessionRef.current.elo);setNotice('Teddy recovered from a slow engine.');}
   const legal=chess.current.moves({verbose:true}).some(m=>m.from+m.to+(m.promotion??'')===uci);
   if(!legal)uci=fallbackTeddyMove(beforeFen,sessionRef.current.elo);
   if(token!==revision.current||sessionRef.current.id!==sessionId||chess.current.fen()!==beforeFen||movesRef.current.length!==beforePly||chess.current.turn()===sessionRef.current.color)return;
   if(!uci){finishIfNeeded();setBusy(null);return;}
   commitMove(uci.slice(0,2),uci.slice(2,4),uci[4],token);
  }catch(e){if(token===revision.current){setBusy(null);setEngineError('');setNotice('Teddy could not finish that move. Click his turn button to retry.');}}
  finally{if(token===revision.current){actionLock.current=false;setBusy(null);}}
 }
 function makeMove(from:string,to:string,promotion?:string){
  if(actionLock.current||busy||!ready||!sessionRef.current.playing||sessionRef.current.result||chess.current.turn()!==sessionRef.current.color||view!==null||reviewing)return;
  actionLock.current=true;
  const token=revision.current;
  try{try{teddyVoiceRef.current.activate();}catch{}commitMove(from,to,promotion,token);}
  catch(e){if(token===revision.current){setBusy(null);setNotice('That move is not legal. Try another square.');}}
  finally{if(token===revision.current){actionLock.current=false;setBusy(null);}}
 }
 function startGame(){
  if(!ready)return;
  if(sessionRef.current.playing&&movesRef.current.length){updateSession({...sessionRef.current,playing:false,result:'loss',resignation:true});void saveFinishedGame();}
  teddyVoiceRef.current.stop();teddyVoiceRef.current.activate();
  revision.current++;actionLock.current=false;cancelReviews();const color=side==='random'?(Math.random()<.5?'w':'b'):side;
  const s:Session={id:crypto.randomUUID(),elo,color,playing:true,result:null,resignation:false,mode:'teddychess',opponentType:'teddy',opponentName:'Teddy'};
  chess.current=new Chess();
  chess.current.header('Event','Ultimate Teddy Chess','White',color==='w'?(accountRef.current.profile?.username??'You'):'Teddy','Black',color==='b'?(accountRef.current.profile?.username??'You'):'Teddy','BlackElo',color==='w'?String(elo):'?','WhiteElo',color==='b'?String(elo):'?');
  chess.current.setHeader('UTCMode','TeddyChess');
  setReviewing(false);updateSession(s);updateHistory([]);setFen(chess.current.fen());setView(null);setFlipped(color==='b');setModal(null);setBusy(null);setSavedStatus('');setTab('play');persist();sayTeddy({kind:'start',mode:'teddychess',color,elo});
 }
 function newGame(){if(session.playing&&history.length){setModal('new');return;}startGame();}
 function undo(){
  if(actionLock.current||busy||history.length<=(session.color==='b'?1:0)||session.result||reviewing)return;
  teddyVoiceRef.current.stop();
  revision.current++;actionLock.current=false;cancelReviews();chess.current.undo();let n=1;
  if(chess.current.turn()!==session.color&&chess.current.history().length){chess.current.undo();n++;}
  updateHistory(movesRef.current.slice(0,-n));setFen(chess.current.fen());setView(null);persist();setNotice('Taken back. Try a different idea.');
 }
 function resign(){
  revision.current++;actionLock.current=false;cancelReviews();updateSession({...sessionRef.current,playing:false,result:'loss',resignation:true});setBusy(null);setModal(null);persist();sayTeddy({kind:'result',mode:'teddychess',result:'loss',resigned:true});void saveFinishedGame();
  const index=movesRef.current.length-1;
  if(index>=0&&!movesRef.current[index].rating)enqueueReview(index);
 }
 async function uploadPhoto(file:File|undefined){
  if(!file||photoUpload.current||accountMutation.current)return;
  if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>5*1024*1024){setNotice('Choose a JPG, PNG, or WebP photo under 5 MB.');return;}
  if(!accountRef.current.profile){openAccount();return;}
  const epoch=accountEpoch.current;
  photoUpload.current=true;setPhotoBusy(true);const body=new FormData();body.append('photo',file);
  try{await api('/api/teddy',{method:'POST',body});if(epoch!==accountEpoch.current)return;await refreshAccount();if(epoch===accountEpoch.current)setNotice('There he is. Teddy’s photo is ready.');}
  catch(e){if(epoch===accountEpoch.current)setNotice(errorMessage(e));}finally{photoUpload.current=false;setPhotoBusy(false);if(fileRef.current)fileRef.current.value='';}
 }
 function photoClick(){if(!account.profile){openAccount();return;}if(!photoUpload.current&&!accountMutation.current)fileRef.current?.click();}
 function reviewGame(saved:SavedGame){
  if(saved.mode&&saved.mode!=='teddychess'){setVariantReplay(saved);setTab('games');return;}
  if(!ready){setNotice(engineError?'Reconnect Teddy before opening a saved game.':'Teddy is still loading. Open that game again in a moment.');return;}
  if(sessionRef.current.playing&&movesRef.current.length){setNotice('Finish your current game before opening a saved one.');return;}
  teddyVoiceRef.current.stop();
  revision.current++;actionLock.current=false;const game=new Chess();game.loadPgn(saved.pgn);chess.current=game;
  cancelReviews();
  const items=game.history({verbose:true}).map(toHistory);
  updateHistory(items);updateSession({id:saved.id,elo:saved.elo,color:saved.color,playing:false,result:saved.result,resignation:false,mode:saved.mode??DEFAULT_GAME_MODE,opponentType:saved.opponentType??'teddy',opponentName:saved.opponentName??'Teddy'});setFen(game.fen());setFlipped(saved.color==='b');setBusy(null);setReviewing(true);setView(0);setTab('play');setSavedStatus('Saved game');
 }
 function exportPgn(){
  const blob=new Blob([annotatedPgn()],{type:'application/x-chess-pgn'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='ultimate-teddy-chess.pgn';a.click();URL.revokeObjectURL(url);
 }
 function recheckMove(index:number,deep=true){
  if(!ready||!reviewQueue.current)return;
  enqueueReview(index,deep);
 }
 const ply=view??history.length;
 const displayFen=view===null?fen:(view===0?(history[0]?.beforeFen??START_FEN):history[view-1]?.fen??fen);
 const last=ply>0?history[ply-1]:null;
 const currentRating=last?.rating??null;
 const isQuickEstimate=!!currentRating?.quickReview&&currentRating.confidence!=='high';
 const currentReviewKey=last?moveReviewKey(session.id,ply-1,last):'';
 const currentReview=pendingReviews.find(job=>job.key===currentReviewKey);
 const currentReviewError=reviewErrors[currentReviewKey];
 useEffect(()=>{
  const index=ply-1;
  if(ready&&tab==='play'&&last&&!last.rating&&!reviewedMoves.current.has(moveReviewKey(session.id,index,last)))recheckMove(index,false);
  // Missing ratings are queued once; an error requires a deliberate retry.
  // eslint-disable-next-line react-hooks/exhaustive-deps
 },[ready,tab,view,reviewing,ply,session.id,last?.uci,last?.rating]);
 const photo=account.profile?.teddyPhotoUrl;
 const playerName=account.profile?.username??'You';
 const isOnlineReplay=reviewing&&session.opponentType==='online';
 const opponentName=isOnlineReplay?session.opponentName:'Teddy';
 const teddyTurn=session.playing&&!session.result&&chess.current.turn()!==session.color;
 const canCallTeddy=teddyTurn&&ready&&!busy&&!reviewing;
 const status=reviewing?'Game replay':session.result?(session.result==='win'?'You beat Teddy!':session.result==='loss'?'Teddy takes the crown.':'An even match!'):view!==null?'Reviewing the board':busy==='thinking'?'Teddy is plotting…':teddyTurn?'Teddy is waiting for your button.':session.playing?(chess.current.isCheck()?'Check! Protect your king.':'Your move. Make it count.'):'Ready for a showdown?';
 const playerMoves=history.slice(0,ply).filter(m=>m.color===session.color);
 let cleanStreak=0;
 for(let i=playerMoves.length-1;i>=0;i--){const rating=playerMoves[i].rating;if(!rating)break;if(['blunder','semi-blunder','mistake'].includes(rating.category))break;cleanStreak++;}
 const brilliantCount=playerMoves.filter(m=>m.rating?.quality==='brilliant'||m.rating?.category==='brilliant').length;
 const captures=chess.current.history({verbose:true}).slice(0,ply).filter(m=>m.color===session.color&&m.captured).length;
 const celebrate=!reviewing&&view===null&&(session.result==='win'||last?.color===session.color&&currentRating?.category==='brilliant');
 const teddyMood=busy==='thinking'?'Plotting something':session.result==='win'?'Demanding a rematch':session.result==='loss'?'Victory zoomies':last?.color===session.color&&currentRating?.category==='brilliant'?'Actually impressed':teddyTurn?'Paws on standby':session.playing?'Game face: on':'Accepting challengers';
 const visibleSide=flipped?'b':'w';
 const activeElo=session.playing||session.result?session.elo:elo;
 const strengthProfile=getStrengthProfile(elo);
 const movePairs=Array.from({length:Math.ceil(history.length/2)},(_,i)=>[history[i*2],history[i*2+1]]);
 const turnControl=(location:string)=><div className={`turn-dock ${location} ${teddyTurn?'teddy-waiting':''}`}>
  <div><span className="turn-dock-kicker">{teddyTurn?'YOU CONTROL THE PACE':'YOUR TURN'}</span><strong>{busy==='thinking'?'One paw on the chessboard…':teddyTurn?'Ready for his next move?':'Find a move Teddy won’t see coming.'}</strong></div>
  <button className="teddy-turn-button" onClick={()=>{if(view!==null){setView(null);return;}void runBot(revision.current);}} disabled={!canCallTeddy&&!(view!==null&&!reviewing&&!busy)} aria-label="Your turn, Teddy!">{busy?<LoaderCircle className="spin" size={18}/>:<PawPrint size={19}/>}<span>{busy==='thinking'?'Teddy is thinking…':view!==null?'Resume live game':'Your turn, Teddy!'}</span><Play size={13} fill="currentColor"/></button>
 </div>;
 const TeddyAvatar=({large=false}:{large?:boolean})=><span className={`teddy-avatar ${large?'large':''}`}>{photo?<img src={photo} alt="Teddy, your dog"/>:<PawPrint size={large?36:20} strokeWidth={1.6}/>}</span>;
 const playerRow=(color:Color,playerColor=session.color,strength=activeElo,activeTurn:Color|null=session.playing?chess.current.turn():null,onlineReplay=isOnlineReplay,otherName=opponentName)=><div className={`player-row ${activeTurn===color?'active-player':''}`}>
  <div className="player-identity">{color!==playerColor&&!onlineReplay?<TeddyAvatar/>:<span className="person-avatar">{color!==playerColor?otherName.slice(0,1).toUpperCase():account.profile?playerName.slice(0,1).toUpperCase():<UserRound size={20}/>}</span>}<div><div className="player-name">{color!==playerColor?otherName:playerName}{color!==playerColor&&!onlineReplay&&<span className="bot-tag">BOT</span>}{color===playerColor&&!account.profile&&<span className="guest-tag">Guest</span>}</div><div className="player-caption">{color!==playerColor?(onlineReplay?'Online · TeddyChess':`${strength} · ${levelLabel(strength)}`):color==='w'?'Playing white':'Playing black'}</div></div></div><span className={`color-token ${color==='w'?'white-token':'black-token'}`} title={color==='w'?'White':'Black'}/>
 </div>;

 const renderTeddyCard=({playing,result,gameElo,mood,dock,start,available=true,failure='',reconnect,experimental=false}:{playing:boolean;result:unknown;gameElo:number;mood:string;dock:React.ReactNode;start:()=>void;available?:boolean;failure?:string;reconnect?:()=>void;experimental?:boolean})=><section className="opponent-card">
      <div className="card-kicker"><span>THE DOG. THE LEGEND.</span><PawPrint size={16}/></div>
      <div className={`teddy-intro ${teddyVoice.status==='speaking'?'teddy-speaking':''}`}><button className="photo-button" onClick={photoClick} aria-label={photo?'Change Teddy’s photo':'Add Teddy’s real photo'}><span key={boopCount} className={boopCount?'boop-bounce':''}><TeddyAvatar large/></span><span className="camera-badge">{photoBusy?<LoaderCircle size={12} className="spin"/>:<Camera size={12}/>}</span></button><div><h2>Teddy<span className="teddy-dot">.</span></h2><p className="teddy-mood"><span/>{mood}</p><button className="photo-link" onClick={photoClick}>{photo?'Change photo':'Add Teddy’s real photo'}</button></div></div>
      <div className="teddy-commentary">
       <div className="teddy-commentary-heading"><span><PawPrint size={13}/> TEDDY SAYS</span><button className={`voice-toggle ${teddyVoice.enabled?'voice-enabled':''}`} onClick={()=>{teddyVoice.toggle();}} aria-label={teddyVoice.enabled?'Mute Teddy’s voice':'Enable Teddy’s voice'} aria-pressed={teddyVoice.enabled} title={teddyVoice.statusText} disabled={teddyVoice.supported===false}>{teddyVoice.enabled?<Volume2 size={14}/>:<VolumeX size={14}/>}<span>{teddyVoice.enabled?'Voice on':'Voice off'}</span></button></div>
       <p key={teddyComment} className="teddy-comment" aria-live="polite">“{teddyComment}”</p>
       <span className="voice-status" role="status">{teddyVoice.statusText}</span>
       <div className="teddy-interactions"><button className="boop-button" onClick={()=>{setBoopCount(n=>n+1);teddyVoice.activate();sayTeddy({kind:'poke'});}}><PawPrint size={14}/>Boop Teddy</button><button className="voice-settings-button" onClick={()=>setVoiceSettings(v=>!v)} aria-expanded={voiceSettings} aria-controls="teddy-voice-settings"><SlidersHorizontal size={14}/>Voice studio<ChevronDown size={12}/></button></div>
       {voiceSettings&&<div id="teddy-voice-settings" className="voice-settings">
        <label htmlFor="teddy-voice-choice">Teddy’s voice</label><select id="teddy-voice-choice" value={teddyVoice.selectedVoiceId} onChange={e=>teddyVoice.selectVoice(e.target.value)}><option value="">Automatic · best available</option>{teddyVoice.voices.map(voice=><option key={voice.id} value={voice.id}>{voice.name}{voice.natural?' · Natural':''}</option>)}</select>
        <span className="voice-setting-label">His energy</span><div className="delivery-options">{(['playful','dramatic','calm'] as const).map(mode=><button key={mode} className={teddyVoice.delivery===mode?'selected':''} aria-pressed={teddyVoice.delivery===mode} onClick={()=>teddyVoice.setDelivery(mode)}>{mode==='playful'?'Playful':mode==='dramatic'?'Drama king':'Chill'}</button>)}</div>
        <button className="preview-voice" onClick={()=>teddyVoice.preview()} disabled={teddyVoice.supported===false}><Volume2 size={14}/>Hear Teddy</button><p>Voices come from your browser. Natural voices sound best when available.</p>
       </div>}
      </div>
      {playing&&dock}
      <div className="opponent-divider"/>
      <div className="utc-mode-picker"><label htmlFor="teddy-mode">Game mode</label><div><select id="teddy-mode" value={mode} onChange={event=>{if(isGameMode(event.target.value))setMode(event.target.value);}}>{GAME_MODES.map(choice=><option key={choice.id} value={choice.id}>{choice.name}</option>)}</select><ChevronDown size={16}/></div><p>{GAME_MODES.find(choice=>choice.id===mode)?.description}</p></div>
      <div className="difficulty-label"><label htmlFor="elo-range">{playing?'Next game strength':'Choose his strength'}</label><span className="elo-number">{elo}<small>ELO TARGET</small></span></div>
      <input id="elo-range" className="elo-slider" type="range" min="200" max="2400" step="100" value={elo} style={{'--range-progress':`${(elo-200)/2200*100}%`} as React.CSSProperties} onChange={e=>setElo(Number(e.target.value))}/>
      <div className="range-labels"><span>200 · Sleepy pup</span><span>2400 · Final boss</span></div>
      <div className="level-choice"><PawPrint size={14}/><span>{levelLabel(elo)}</span><span className="approx-label">Practice estimate</span></div>
      <p className="strength-description">{experimental?(elo<=500?'Beginner: frequent oversights, mostly simple moves.':elo<=1000?'Learning: finds basic tactics and still makes mistakes.':elo<=1600?'Intermediate: compares replies and avoids more traps.':'Advanced: deeper tactical calculation and fewer errors.'):strengthProfile.description}</p>
      {playing&&<p className="current-strength">This game: <strong>{gameElo} Elo target</strong>{elo!==gameElo&&<span>Your new selection starts with a new game.</span>}</p>}
      <div className="choose-side"><span>Play as</span><div className="side-picker"><button className={side==='w'?'chosen':''} aria-label="Play as white" aria-pressed={side==='w'} onClick={()=>setSide('w')}><span className="mini-piece white-piece"/>White</button><button className={side==='random'?'chosen':''} aria-label="Random color" aria-pressed={side==='random'} onClick={()=>setSide('random')}><span className="mini-piece random-piece"/>Random</button><button className={side==='b'?'chosen':''} aria-label="Play as black" aria-pressed={side==='b'} onClick={()=>setSide('b')}><span className="mini-piece black-piece"/>Black</button></div></div>
      <button className="primary-button start-button" onClick={start} disabled={!available||!!failure}>{!available&&!failure?<LoaderCircle size={18} className="spin"/>:<ChessPiece type="n" color="b"/>}{!available?'Getting Teddy ready…':playing?'Start a new game':result?'Play again with Teddy':'Play with Teddy'}</button>
      <p className="opponent-note">{playing?'New strength and color apply to your next game.':'You control when Teddy makes his move.'}</p>
      {failure&&<div className="inline-error">{failure}<button onClick={reconnect}>Reconnect Teddy</button></div>}
     </section>;

 return <div className="app-shell" data-board-theme={theme}>
  <header className="site-header"><div className="header-inner">
   <button className="brand" onClick={()=>setTab('home')} aria-label="Ultimate Teddy Chess home"><span className="brand-mark"><PawPrint size={26}/></span><span className="brand-title"><small>ULTIMATE</small><strong>Teddy Chess<span className="brand-period">!</span></strong></span></button>
   <nav aria-label="Main navigation" className="club-nav"><button className={tab==='home'?'nav-active':''} onClick={()=>setTab('home')}><House size={17}/>Home</button><button className={tab==='play'?'nav-active':''} onClick={()=>openPractice()}><PawPrint size={17}/>Play Teddy</button><button className={tab==='online'?'nav-active':''} onClick={openOnline}><Users size={17}/>Play online</button><button className={tab==='local'?'nav-active':''} onClick={openLocal}><Swords size={17}/>Two-player</button><button className={tab==='puzzles'?'nav-active':''} onClick={()=>setTab('puzzles')}><Target size={17}/>Puzzles</button><button className={tab==='games'?'nav-active':''} onClick={openGames}><Trophy size={17}/>My games</button><button className={tab==='settings'?'nav-active':''} onClick={()=>setTab('settings')} aria-label="Settings"><Settings size={19}/></button></nav>
   <button className={`account-button ${account.profile?'signed-in':''}`} onClick={openAccount}><UserRound size={17}/><span>{accountLoading?'Account…':account.profile?.username??'Log in / Sign up'}</span>{account.profile&&<ChevronDown size={14}/>}</button>
  </div></header>
  <main className="main-content">
   <nav className="utc-mobile-nav" aria-label="Mobile navigation">{([['home','Home',House],['play','Teddy',PawPrint],['online','Online',Users],['local','Two-player',Swords],['puzzles','Puzzles',Target],['games','Games',Trophy],['settings','Settings',Settings]] as const).map(([id,label,Icon])=><button key={id} className={tab===id?'selected':''} onClick={()=>id==='play'?openPractice():id==='online'?openOnline():id==='local'?openLocal():id==='games'?openGames():setTab(id)}><Icon size={16}/>{label}</button>)}</nav>
   {tab!=='home'&&<div className="page-heading club-page-heading"><div><button className="club-back" onClick={()=>setTab('home')}><ArrowLeft size={15}/> Home</button><h1>{tab==='online'?'Play online':tab==='local'?'Two-player':tab==='play'?(isOnlineReplay?'Game replay':'Play Teddy'):tab==='puzzles'?'Chess puzzles':tab==='settings'?'Settings':'My games'}</h1><p>{tab==='online'?'Create a room or join a friend with their code.':tab==='local'?'Play together on the same device.':tab==='play'?modeName(mode):tab==='puzzles'?'Find the checkmate in one move.':tab==='settings'?'Make the board your own.':'All your saved Teddy and multiplayer matches.'}</p></div></div>}
   {mode!=='teddychess'&&!reviewing&&practiceVisited&&<div hidden={tab!=='play'}><VariantPractice key={mode} mode={mode} saveGame={queueVariantGame} saveStates={variantSaveStates} openAccount={openAccount} elo={elo} side={side} renderTeddyCard={renderTeddyCard} renderPlayer={(color,playerColor,strength,turn)=>playerRow(color,playerColor,strength,turn,false,'Teddy')} sayTeddy={sayTeddy} activateVoice={()=>teddyVoice.activate()} playSound={playSound} onCheckSound={tab==='play'?playCheckSound:undefined} sound={sound} toggleSound={()=>{setSound(!sound);soundRef.current=!sound;localStorage.setItem('knightline.preferences',JSON.stringify({sound:!sound}));}} openGuide={()=>setModal('guide')}/></div>}
   {localVisited&&<LocalPlay visible={tab==='local'} playSound={playSound} onCheckSound={playCheckSound} sound={sound} toggleSound={()=>{setSound(!sound);soundRef.current=!sound;localStorage.setItem('knightline.preferences',JSON.stringify({sound:!sound}));}} openGuide={()=>setModal('guide')}/>}
   {tab==='local'?null:tab==='home'?<HomeDashboard username={account.profile?.username} photo={photo} stats={account.stats} games={account.games} onPlay={openPractice} onOnline={openOnline} onLocal={openLocal} onGames={openGames} onPuzzle={()=>setTab('puzzles')} onAccount={openAccount} onReplay={id=>{const game=account.games.find(g=>g.id===id);if(game)reviewGame(game);}} hasPractice={session.playing||practiceVisited&&mode!=='teddychess'}/>:tab==='puzzles'?<PuzzleClub/>:tab==='settings'?<div className="settings-grid"><section className="club-card"><div className="club-card-heading"><span className="club-icon lilac"><Palette size={22}/></span><div><h2>Board theme</h2><p>Applies to your practice and online boards on this device.</p></div></div><div className="theme-grid">{(['lavender','forest','ocean','classic'] as const).map(t=><button key={t} className={'theme-option '+(theme===t?'chosen':'')} onClick={()=>chooseTheme(t)} aria-pressed={theme===t}><span className={'theme-preview '+t}>{Array.from({length:16},(_,i)=><i key={i}/>)}</span><strong>{t[0].toUpperCase()+t.slice(1)} {theme===t&&<Check size={16}/>}</strong></button>)}</div></section><section className="club-card settings-sounds"><div className="club-card-heading"><span className="club-icon mint"><Volume2 size={22}/></span><div><h2>Sound & voice</h2><p>Control your Teddy experience.</p></div></div><button className="setting-toggle" onClick={()=>{setSound(!sound);soundRef.current=!sound;localStorage.setItem('knightline.preferences',JSON.stringify({sound:!sound}));}} aria-pressed={sound}><span>Move sounds</span><i className={sound?'on':''}/></button><button className="setting-toggle" onClick={()=>teddyVoice.toggle()} disabled={teddyVoice.supported===false} aria-pressed={teddyVoice.enabled}><span>Teddy’s voice</span><i className={teddyVoice.enabled?'on':''}/></button><button className="secondary-button" onClick={()=>setModal('guide')}><Info size={17}/> Move ratings guide</button><button className="secondary-button" onClick={openAccount}><UserRound size={17}/> Account settings</button></section></div>:tab==='play'&&mode!=='teddychess'&&!reviewing?null:tab==='play'?<div className="play-layout">
    <section className="board-column" aria-label="Chess game">
     {playerRow(visibleSide==='w'?'b':'w')}
     {view!==null&&!reviewing&&<button className="return-live freeze-resume" onClick={()=>setView(null)}><ArrowLeft size={15}/> Live game paused · Resume playing</button>}
     <div className={`board-frame ${celebrate?'celebrating':''}`}><Board winner={view===null&&!reviewing?(session.result==='win'?session.color:session.result==='loss'?(session.color==='w'?'b':'w'):null):null} onCheckSound={view===null&&!reviewing?key=>playCheckSound(session.id+':'+key):undefined} key={session.id+String(flipped)} fen={displayFen} flipped={flipped} enabled={session.playing&&!teddyTurn&&!busy&&ready&&!engineError&&view===null&&!reviewing} playerColor={session.color} lastMove={last?{from:last.from,to:last.to,category:last.rating?.category,explanation:ratingTooltip(last.rating)}:null} onMove={makeMove}/>{celebrate&&<div className="board-sparkles" key={`${history.length}-${session.result}`} aria-hidden="true">{Array.from({length:12},(_,i)=><i key={i} style={{'--spark':i} as React.CSSProperties}/>)}</div>}</div>
     {playerRow(visibleSide as Color)}
     {session.playing&&!reviewing&&turnControl('board-turn-dock')}
     <div className="board-toolbar"><div className="turn-status" role="status">{busy?<LoaderCircle className="spin" size={15}/>:session.result?<Trophy size={15}/>:<span className={`turn-marker ${session.playing?'live':''}`}/>}<span>{status}</span></div><div className="board-actions"><button className="icon-button" title="Flip board" aria-label="Flip board" onClick={()=>setFlipped(!flipped)}><RefreshCw size={17}/></button><button className="icon-button" title="Take back a turn" aria-label="Take back a turn" disabled={!!busy||history.length<=(session.color==='b'?1:0)||!!session.result||reviewing} onClick={undo}><RotateCcw size={17}/></button><button className="icon-button" aria-label={sound?'Mute sounds':'Enable sounds'} title={sound?'Mute sounds':'Enable sounds'} onClick={()=>{setSound(!sound);soundRef.current=!sound;localStorage.setItem('knightline.preferences',JSON.stringify({sound:!sound}));}}>{sound?<Volume2 size={17}/>:<VolumeX size={17}/>}</button><span className="toolbar-divider"/><button className="icon-button" aria-label="Resign game" title="Resign game" disabled={!session.playing||!history.length||!!busy} onClick={()=>setModal('resign')}><Flag size={16}/></button></div></div>
     {view!==null&&<button className="return-live" onClick={()=>setView(null)}><ArrowLeft size={15}/>{reviewing?'Jump to final position':'Return to current position'}</button>}
     <div className="board-footnote"><span>Drag a piece to move</span><button onClick={()=>setModal('guide')}><Info size={13}/> Every move tells a story</button></div>
     <div className="game-pulse" aria-label="Your game highlights">
      <div title="Your consecutive rated moves without a mistake, semi-blunder, or blunder"><Flame size={18}/><strong>{cleanStreak}</strong><span>Clean streak</span></div>
      <div title="Brilliant moves earned in this game"><Sparkles size={18}/><strong>{brilliantCount}</strong><span>Brilliants</span></div>
      <div title="Your opponent’s pieces you have captured"><Swords size={18}/><strong>{captures}</strong><span>Captures</span></div>
     </div>
    </section>
    <aside className="side-column">
     {isOnlineReplay?<section className="utc-replay-summary"><span className="card-kicker">ONLINE GAME · TEDDYCHESS</span><h2>{playerName} vs. {opponentName}</h2><p>Review the finished game and check the moves. Analysis is available after an online match ends.</p><button className="primary-button" onClick={openOnline}>Play online</button></section>:renderTeddyCard({playing:session.playing,result:session.result,gameElo:session.elo,mood:teddyMood,dock:!reviewing&&turnControl('side-turn-dock'),start:newGame,available:ready,failure:engineError,reconnect:()=>void initialize()})}
     <section className="moves-card"><div className="section-title"><h3>Moves</h3><span>{history.length?`${Math.ceil(history.length/2)} ${Math.ceil(history.length/2)===1?'turn':'turns'}`:'A fresh board'}</span></div>
      <div className="move-table-head"><span>#</span><span>White</span><span>Black</span></div>
      <div className={`moves-scroll ${!history.length?'empty':''}`} ref={moveListRef}>
       {!history.length?<div className="moves-empty"><BookOpen size={23} strokeWidth={1.4}/><p>Every rivalry starts somewhere.</p><span>Both sides’ moves appear here.</span></div>:movePairs.map((pair,i)=><div className="move-row" key={i}><span>{i+1}.</span>{pair.map((move,j)=>move?<button key={j} data-played-at={move.playedAt} className={ply===i*2+j+1?'viewed':''} onClick={()=>setView(i*2+j+1===history.length?null:i*2+j+1)} aria-label={`View ${move.color==='w'?'white':'black'} move ${i+1}: ${move.san}`}><span>{move.san}</span>{move.rating&&<MoveBadge category={move.rating.category} small/>}</button>:<span key={j}/>)}</div>)}
      </div>
      <div className="move-navigation"><button className="icon-button" aria-label="First position" disabled={!history.length||ply===0} onClick={()=>setView(0)}><ChevronsLeft size={18}/></button><button className="icon-button" aria-label="Previous move" disabled={!history.length||ply===0} onClick={()=>setView(Math.max(0,ply-1))}><ChevronLeft size={18}/></button><span>{history.length?`${ply} / ${history.length}`:'—'}</span><button className="icon-button" aria-label="Next move" disabled={ply>=history.length} onClick={()=>setView(ply+1>=history.length?null:ply+1)}><ChevronRight size={18}/></button><button className="icon-button" aria-label="Latest position" disabled={ply>=history.length} onClick={()=>setView(null)}><ChevronsRight size={18}/></button></div>
     </section>
     <section className={`analysis-card move-review ${currentRating?currentRating.category:''}`} aria-live="polite">
      {currentRating?<><MoveBadge category={currentRating.category}/><div>
       <h3>{RATINGS[currentRating.category].name}<span>{last?.san}</span></h3>
       {currentRating.quality&&currentRating.quality!==currentRating.category&&<div className="quality-context"><MoveBadge category={currentRating.quality} small/><span>Move quality: {RATINGS[currentRating.quality].name}</span></div>}
       <p>{currentRating.explanation}</p>
       {currentRating.bestSan&&<div className="move-comparison"><div><span>Played</span><strong>{currentRating.playedSan??last?.san}</strong></div><div><span>Engine preference</span><strong>{currentRating.bestSan}</strong></div></div>}
       <details className="review-evidence"><summary>Why this rank?</summary>
        {currentRating.bestLine?.length?<p><strong>Best line:</strong> {currentRating.bestLine.join(' · ')}</p>:null}
        {currentRating.playedLine?.length?<p><strong>Your line:</strong> {currentRating.playedLine.join(' · ')}</p>:null}
        <p>Depth {currentRating.depth??'—'} · {isQuickEstimate?'Quick estimate':currentRating.quickReview?'Confirmed by board rules':currentRating.confidence==='high'?'Stable evaluation':currentRating.confidence==='medium'?'Reasonable estimate':'Still uncertain'}. Lines assume strong replies from both sides.</p>
        {isQuickEstimate&&<p>This first estimate can change after a deeper look.</p>}
        {currentRating.boundaryReviewed&&!currentRating.quickReview&&<p>Close call: the rank includes an extra uncertainty margin.</p>}
        {currentRating.opening&&<p>Opening: {currentRating.opening}</p>}
       </details>
       {currentReviewError&&<p role="status">Couldn’t update this rating: {currentReviewError} You can keep playing.</p>}
       <button className="deeper-review" onClick={()=>recheckMove(ply-1)} disabled={!!currentReview||!ready}>{currentReview?<LoaderCircle className="spin" size={14}/>:<Sparkles size={14}/>} {currentReview?(currentReview.deep?'Checking more deeply…':'Rating this move…'):currentReviewError?'Retry deeper review':'Analyze deeper'}</button>
       {currentReview&&<p>You can keep playing while this is checked.</p>}
      </div></>:<><span className="analysis-icon">{currentReview?<LoaderCircle className="spin" size={19}/>:<Info size={19}/>}</span><div><h3>{currentReview?(currentReview.deep?'Checking more deeply…':'Rating this move…'):last?'Review this move':'Nine ranks. Real chess ideas.'}</h3><p>{currentReview?'You can keep playing or call Teddy while the badge is checked.':currentReviewError?`Couldn’t rate this move: ${currentReviewError} Your game can continue.`:last?'Get a fresh rating and see the strongest continuation.':'Hover or tap the badge on the last moved piece to see why it earned that rank.'}</p>{last&&<button className="deeper-review" onClick={()=>recheckMove(ply-1)} disabled={!!currentReview||!ready}>{currentReview?<LoaderCircle className="spin" size={14}/>:<Sparkles size={14}/>} {currentReview?'Review in progress…':currentReviewError?'Retry review':'Analyze this move'}</button>}</div></>}
     </section>
     {session.result&&<section className="result-card"><Trophy size={22}/><h3>{session.result==='win'?(isOnlineReplay?'You won this game!':'You beat the boss!'):session.result==='loss'?(isOnlineReplay?`${opponentName} won this game.`:'Teddy claims the crown.'):'An even match.'}</h3><p>{reviewing?'Revisit the game one move at a time.':session.resignation?'You resigned. A fresh board is waiting.':chess.current.isCheckmate()?'Checkmate. Ready for another round?':'Draw. Every game is a little practice.'}</p>{savedStatus&&<span className="save-status">{savedStatus}</span>}<div><button className="secondary-button" onClick={()=>isOnlineReplay?openOnline():startGame()}>{isOnlineReplay?'Play online':'Play again'}</button><button className="icon-button" aria-label="Download PGN" title="Download PGN" onClick={exportPgn}><Download size={17}/></button>{savedStatus.includes('Retry')&&<button className="text-button" onClick={()=>void saveFinishedGame()}>Retry saving</button>}</div></section>}
    </aside>
   </div>:tab==='online'?<OnlinePlay authenticated={account.authenticated} profile={account.profile} accountLoading={accountLoading} onAccount={openAccount} onFinished={()=>void refreshAccount()} onCheckSound={playCheckSound} initialCode={initialRoomCode} mode={onlineMode} onMode={setOnlineMode}/>:<section className="games-section">
    {account.profile&&variantReplay&&variantReplay.mode&&variantReplay.mode!=='teddychess'?<VariantReplay key={variantReplay.id} pgn={variantReplay.pgn} mode={variantReplay.mode} color={variantReplay.color} result={variantReplay.result} opponent={variantReplay.opponentName??'Teddy'} onBack={()=>setVariantReplay(null)}/>:!account.profile?<div className="empty-account"><span className="empty-account-icon"><UserRound size={30}/></span><h2>Make your next move yours.</h2><p>Sign in to your UTC account to create online rooms, keep your games, and revisit your moves on any device.</p><button className="primary-button" onClick={openAccount}>Create your account</button></div>:<><div className="stats-row"><div><span>Games played</span><strong>{account.stats.played}</strong></div><div><span>Won</span><strong>{account.stats.wins}</strong></div><div><span>Drawn</span><strong>{account.stats.draws}</strong></div><div><span>Win rate</span><strong>{account.stats.played?Math.round(account.stats.wins/account.stats.played*100):0}<small>%</small></strong></div></div><div className="games-list"><div className="section-title"><h3>Recent games</h3><select className="club-filter" aria-label="Filter games" value={gameFilter} onChange={e=>setGameFilter(e.target.value as typeof gameFilter)}><option value="all">All games</option><option value="teddy">Teddy</option><option value="online">Online</option></select><button className="text-button" onClick={()=>setTab('play')}><Plus size={16}/> Play a game</button></div>{account.games.filter(game=>gameFilter==='all'||(game.opponentType??'teddy')===gameFilter).length?account.games.filter(game=>gameFilter==='all'||(game.opponentType??'teddy')===gameFilter).map(game=><button className="saved-game" key={game.id} onClick={()=>reviewGame(game)}><span className={`result-token ${game.result}`}>{game.result==='win'?<Trophy size={19}/>:game.result==='loss'?<PawPrint size={19}/>:<span>½</span>}</span><div><strong>You vs. {game.opponentType==='online'?(game.opponentName??'Player'):'Teddy'}</strong><span>{game.opponentType==='online'?'Online · '+modeName(game.mode??DEFAULT_GAME_MODE):`${game.elo} Elo · ${modeName(game.mode??DEFAULT_GAME_MODE)}`} · {game.color==='w'?'White':'Black'} · {Math.ceil(game.moves/2)} turns</span></div><div className="game-result"><strong>{game.result==='win'?'Won':game.result==='loss'?'Lost':'Draw'}</strong><span>{new Date(game.createdAt).toLocaleDateString(undefined,{month:'short',day:'numeric'})}</span></div><ChevronRight size={18}/></button>):<div className="no-games"><BookOpen size={28}/><h3>A clean scorecard.</h3><p>No games match this filter. Finished games are saved here.</p><button className="secondary-button" onClick={()=>setTab('play')}>Meet Teddy at the board</button></div>}</div>{account.games.length<account.stats.played&&<button className="secondary-button" disabled={olderLoading} onClick={()=>void loadOlderGames()}>{olderLoading?'Loading…':'Load older games'}</button>}</>}
    {account.profile&&Object.values(variantSaveStates).some(status=>status.includes('Retry'))&&<div className="inline-error">Some practice games are waiting to be saved.<button onClick={()=>void flushVariantGames()}>Retry saving</button></div>}
    {accountError&&<div className="inline-error">{accountError}<button onClick={()=>void refreshAccount()}>Try again</button></div>}
   </section>}
  </main>
  <footer className="site-footer"><span><span className="footer-wordmark">Ultimate Teddy Chess!</span> All paws on deck.</span><button onClick={()=>setModal('guide')}>The nine shades of a move <span className="rating-dots">{Object.keys(RATINGS).map(c=><i key={c} className={c}/>)}</span></button></footer>
  <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden-file" onChange={e=>void uploadPhoto(e.target.files?.[0])}/>
  {notice&&<div className="toast" role="status">{notice}<button aria-label="Dismiss message" onClick={()=>setNotice('')}><X size={16}/></button></div>}
  {modal==='account'&&<AccountDialog authenticated={account.authenticated} profile={account.profile} loading={accountLoading} accountError={accountError} photoBusy={photoBusy} onClose={()=>setModal(null)} onBusyChange={accountBusyChanged} onProfile={receiveProfile} onLoggedOut={signedOut} onRefresh={()=>void refreshAccount()} onPhoto={()=>{setModal(null);fileRef.current?.click();}} onGames={()=>{setModal(null);setTab('games');}} onGuest={()=>{setModal(null);setTab('play');}}/>}
  {modal&&modal!=='account'&&<div className="modal-backdrop" onClick={()=>setModal(null)}><section className={`modal ${modal==='guide'?'guide-modal':''}`} role="dialog" aria-modal="true" aria-label={modal==='guide'?'Move rating guide':modal==='new'?'Start a new game':'Resign this game'} onClick={e=>e.stopPropagation()}><button className="modal-close icon-button" aria-label="Close dialog" onClick={()=>setModal(null)}><X size={19}/></button>
   {modal==='guide'?<><div className="eyebrow">EVERY MOVE TELLS A STORY</div><h2>Nine shades of a move.</h2><p>A badge appears at the top-right of the piece just moved — yours or Teddy’s. The next move replaces it.</p><div className="rating-guide">{(Object.entries(RATINGS) as [RatingCategory,typeof RATINGS[RatingCategory]][]).map(([category,r])=><div key={category}><MoveBadge category={category}/><div><h3>{r.name}</h3><p>{r.description}</p></div></div>)}</div><div className="guide-note"><Info size={17}/><p>Quick ratings let you keep playing; Analyze deeper gives the position more time. A fair trade can still give up an advantage, but losing an advantage alone does not automatically earn a red blunder. Brilliant means a best move found consistently, including a quiet move. Forced requires the only legal escape from check. Book and development badges also show move quality in the review. Teddy’s Elo is a practice target; it is not a measured Chess.com, Lichess, or FIDE rating.</p></div><a className="credits-link" href="/engine/NOTICE.md" target="_blank" rel="noreferrer">Powered by Stockfish · Engine credits and license</a></>:
   modal==='new'?<><span className="modal-emblem"><RefreshCw size={25}/></span><h2>A fresh board?</h2><p>This match will count as a resignation and be saved. Start a new one with Teddy at {elo} Elo.</p><button className="primary-button" onClick={startGame}>Start a new game</button><button className="text-button" onClick={()=>setModal(null)}>Keep playing this game</button></>:
   <><span className="modal-emblem"><Flag size={25}/></span><h2>Give this one to Teddy?</h2><p>This game will count as a loss. You can start another whenever you like.</p><button className="primary-button" onClick={resign}>Resign game</button><button className="text-button" onClick={()=>setModal(null)}>Keep playing</button></>}
  </section></div>}
 </div>;
}
