'use client';

import {useEffect,useRef,useState,type FormEvent,type KeyboardEvent} from 'react';
import {BookOpen,Camera,Check,Copy,Eye,EyeOff,KeyRound,LoaderCircle,LogOut,UserRound,X} from 'lucide-react';

export type AccountProfile={username:string;createdAt:string;teddyPhotoUrl:string|null};
export type AccountOperation='login'|'register'|'recover'|'profile';
type AuthTab='login'|'register'|'recover';
type Props={
 authenticated:boolean;
 profile:AccountProfile|null;
 loading:boolean;
 accountError:string;
 photoBusy:boolean;
 onClose:()=>void;
 onBusyChange:(busy:boolean)=>void;
 onProfile:(profile:AccountProfile,operation:AccountOperation)=>void;
 onLoggedOut:()=>void;
 onRefresh:()=>void;
 onPhoto:()=>void;
 onGames:()=>void;
 onGuest:()=>void;
};

async function postAccount(path:string,body:Record<string,string>,signal:AbortSignal){
 const response=await fetch(path,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal});
 let data:{error?:string;profile?:AccountProfile;recoveryCode?:string};
 try{data=await response.json();}
 catch{throw new Error('The account service did not respond clearly. Please check your connection and try signing in.');}
 if(!response.ok){
  const wait=Number(response.headers.get('Retry-After'));
  const retry=response.status===429&&Number.isFinite(wait)&&wait>0?` Try again in ${Math.max(1,Math.ceil(wait/60))} minute${wait>60?'s':''}.`:'';
  throw new Error((data.error??'Could not complete the request. Please try again.')+retry);
 }
 return data;
}

export default function AccountDialog({authenticated,profile,loading,accountError,photoBusy,onClose,onBusyChange,onProfile,onLoggedOut,onRefresh,onPhoto,onGames,onGuest}:Props){
 const dialogRef=useRef<HTMLDialogElement>(null);
 const codeField=useRef<HTMLTextAreaElement>(null);
 const activeRequest=useRef<AbortController|null>(null);
 const sequence=useRef(0);
 const locked=useRef(false);
 const mounted=useRef(false);
 const issuedRef=useRef<string|null>(null);
 const acknowledgedRef=useRef(false);
 const [tab,setTab]=useState<AuthTab>('login');
 const [username,setUsername]=useState(profile?.username??'');
 const [password,setPassword]=useState('');
 const [recoveryInput,setRecoveryInput]=useState('');
 const [showPassword,setShowPassword]=useState(false);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [success,setSuccess]=useState('');
 const [issuedCode,setIssuedCode]=useState<string|null>(null);
 const [issuedUsername,setIssuedUsername]=useState('');
 const [replacedCode,setReplacedCode]=useState(false);
 const [acknowledged,setAcknowledged]=useState(false);
 const [copyStatus,setCopyStatus]=useState('');

 useEffect(()=>{
  mounted.current=true;
  const dialog=dialogRef.current;
  if(dialog&&!dialog.open)dialog.showModal();
  return()=>{mounted.current=false;sequence.current++;activeRequest.current?.abort();dialog?.close();};
 },[]);
 useEffect(()=>{if(!locked.current)setUsername(profile?.username??'');},[profile?.username]);

 function clearEnteredSecrets(){setPassword('');setRecoveryInput('');setShowPassword(false);}
 function leave(action:()=>void){
  if(locked.current||(issuedRef.current&&!acknowledgedRef.current))return;
  issuedRef.current=null;clearEnteredSecrets();setIssuedCode(null);dialogRef.current?.close();action();
 }
 function close(){leave(onClose);}
 function changeTab(next:AuthTab){
  if(locked.current)return;
  clearEnteredSecrets();setError('');setSuccess('');setTab(next);
 }
 function navigateTabs(event:KeyboardEvent<HTMLButtonElement>){
  if(locked.current||!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
  event.preventDefault();
  const tabs:AuthTab[]=['login','register','recover'],index=tabs.indexOf(tab);
  const next=event.key==='Home'?tabs[0]:event.key==='End'?tabs[2]:tabs[(index+(event.key==='ArrowRight'?1:2))%tabs.length];
  changeTab(next);dialogRef.current?.querySelector<HTMLButtonElement>(`#account-tab-${next}`)?.focus();
 }
 async function run(operation:AccountOperation|'logout',body:Record<string,string>){
  if(locked.current||photoBusy)return;
  locked.current=true;setBusy(true);setError('');setSuccess('');onBusyChange(true);
  const id=++sequence.current,controller=new AbortController();activeRequest.current=controller;
  let timedOut=false;
  const deadline=window.setTimeout(()=>{timedOut=true;controller.abort();},90_000);
  let dismiss=false;
  try{
   const data=await postAccount(operation==='profile'?'/api/profile':`/api/auth/${operation}`,body,controller.signal);
   if(!mounted.current||id!==sequence.current)return;
   clearEnteredSecrets();
   if(operation==='logout'){onLoggedOut();dismiss=true;}
   else{
    if(!data.profile)throw new Error('Your account was updated, but its details could not be loaded. Please try signing in.');
    if(operation==='register'||operation==='recover'){
     if(!data.recoveryCode)throw new Error('Your account was updated, but the recovery code was not received. Please keep your password safe and try signing in.');
     issuedRef.current=data.recoveryCode;acknowledgedRef.current=false;
     setIssuedCode(data.recoveryCode);setIssuedUsername(data.profile.username);setReplacedCode(operation==='recover');setAcknowledged(false);setCopyStatus('');
    }
    onProfile(data.profile,operation);
    if(operation==='login')dismiss=true;
    if(operation==='profile')setSuccess('Username saved. Use this name the next time you log in.');
   }
  }catch(err){
   if(mounted.current&&id===sequence.current){
    if(timedOut){
     const next=operation==='register'
      ? 'Your account may already have been created. Try logging in with the password you just chose before trying to create it again.'
      : operation==='recover'
        ? 'Your password may already have been reset. Try logging in with your new password before retrying recovery.'
        : operation==='logout'
          ? 'Your session may still be active. Check your connection and try signing out again.'
          : operation==='profile'
            ? 'Your username may already have changed. Check your account details before trying again.'
            : 'Check your connection and try logging in again.';
     setError(`The account request took too long, so we could not confirm what happened. ${next}`);
    }else if(!controller.signal.aborted)setError(err instanceof Error?err.message:'Could not complete the request. Please try again.');
   }
  }finally{
   window.clearTimeout(deadline);
   if(mounted.current&&id===sequence.current){
    clearEnteredSecrets();locked.current=false;setBusy(false);activeRequest.current=null;onBusyChange(false);
    if(dismiss)onClose();
   }
  }
 }
 function submit(event:FormEvent){
  event.preventDefault();if(locked.current)return;
  const name=username.trim();
  if(!/^[A-Za-z0-9_]{3,20}$/.test(name)){setError('Choose a username with 3–20 letters, numbers, or underscores.');return;}
  if(authenticated){void run('profile',{username:name});return;}
  const passwordLength=[...password].length;
  if(passwordLength<15||passwordLength>128){setError('Use a password or passphrase with 15–128 characters. Spaces are welcome.');return;}
  if(tab==='recover'&&!recoveryInput.trim()){setError('Enter the recovery code you saved when you created your account.');return;}
  void run(tab,{username:name,password,...(tab==='recover'?{recoveryCode:recoveryInput.trim()}:{})});
 }
 async function copyCode(){
  if(!issuedRef.current)return;
  try{
   if(!navigator.clipboard)throw new Error('Clipboard unavailable');
   await navigator.clipboard.writeText(issuedRef.current);
   if(mounted.current)setCopyStatus('Copied. Save it somewhere private.');
  }catch{
   codeField.current?.focus();codeField.current?.select();
   if(mounted.current)setCopyStatus('Select and copy the code above, then save it somewhere private.');
  }
 }

 return <dialog ref={dialogRef} className="modal account-dialog" aria-labelledby="account-title" onCancel={event=>{event.preventDefault();close();}} onClick={event=>{
  if(event.target!==event.currentTarget)return;
  const box=event.currentTarget.getBoundingClientRect();
  if(event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom)close();
 }}>
  <button type="button" className="modal-close icon-button" aria-label="Close account dialog" disabled={busy||!!issuedCode&&!acknowledged} onClick={close}><X size={19}/></button>
  <span className="modal-emblem">{issuedCode?<KeyRound size={25}/>:<UserRound size={25}/>}</span>
  <div className="eyebrow">YOUR PLACE AT THE BOARD</div>
  {issuedCode?<>
   <h2 id="account-title">Save your recovery code.</h2>
   <p className="account-intro">Your UTC account, <strong>{issuedUsername}</strong>, is ready. You’ll need this code to reset a forgotten password. It won’t be shown again.</p>
   <label className="account-field-label" htmlFor="utc-issued-recovery">Your private recovery code</label>
   <textarea ref={codeField} id="utc-issued-recovery" className="account-recovery-code" value={issuedCode} readOnly rows={3} spellCheck={false} onFocus={event=>event.target.select()}/>
   <button type="button" className="secondary-button full-width account-copy-code" onClick={()=>void copyCode()}><Copy size={16}/> Copy recovery code</button>
   <p className="account-code-status" role="status">{copyStatus||'Keep this code private, just like your password.'}</p>
   {replacedCode&&<p className="account-small-note">This replaces your previous recovery code. The old code no longer works.</p>}
   <label className="account-code-ack"><input type="checkbox" checked={acknowledged} onChange={event=>{acknowledgedRef.current=event.target.checked;setAcknowledged(event.target.checked);}}/><span>I’ve saved my recovery code.</span></label>
   <button type="button" className="primary-button" disabled={!acknowledged||busy} onClick={close}><Check size={17}/> Continue to UTC</button>
  </>:<>
   <h2 id="account-title">{authenticated?'Your UTC account':tab==='register'?'A seat for you.':tab==='recover'?'Back to your board.':'Welcome back.'}</h2>
   <p className="account-intro">{authenticated?'Your username, online matches, and Teddy games stay with your account.':tab==='register'?'Create your own UTC username and password to save games and play friends across devices.':tab==='recover'?'Use your saved recovery code to choose a new password. You’ll get a new recovery code afterward.':'Log in with your UTC username and password to pick up where you left off.'}</p>
   {loading?<div className="account-loading" role="status"><LoaderCircle size={20} className="spin"/> Loading your account…</div>:<>
    {!authenticated&&<div className="account-tabs" role="tablist" aria-label="Account access">{([['login','Log in'],['register','Create account'],['recover','Recover account']] as const).map(([value,label])=><button key={value} type="button" role="tab" id={`account-tab-${value}`} tabIndex={tab===value?0:-1} aria-selected={tab===value} aria-controls="account-form-panel" disabled={busy} onKeyDown={navigateTabs} onClick={()=>changeTab(value)}>{label}</button>)}</div>}
    <div id="account-form-panel" role={authenticated?undefined:'tabpanel'} aria-labelledby={authenticated?undefined:`account-tab-${tab}`}>
     <form className="account-form" onSubmit={submit}>
      <label htmlFor="utc-username">UTC username</label>
      <input id="utc-username" name="username" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoFocus required maxLength={20} value={username} disabled={busy} onChange={event=>setUsername(event.target.value)} placeholder="Your name at the board" aria-describedby="utc-username-help"/>
      <small id="utc-username-help">3–20 letters, numbers, or underscores.</small>
      {!authenticated&&<>
       {tab==='recover'&&<><label htmlFor="utc-recovery">Saved recovery code</label><input id="utc-recovery" name="recoveryCode" className="account-recovery-input" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} required value={recoveryInput} disabled={busy} onChange={event=>setRecoveryInput(event.target.value)} placeholder="UTC-…"/><small>Enter it exactly as saved. Capital letters matter.</small></>}
       <label htmlFor="utc-password">{tab==='recover'?'New password or passphrase':'Password or passphrase'}</label>
       <div className="account-password"><input id="utc-password" name="password" type={showPassword?'text':'password'} autoComplete={tab==='login'?'current-password':'new-password'} required value={password} disabled={busy} onChange={event=>setPassword(event.target.value)} aria-describedby="utc-password-help"/><button type="button" className="icon-button" disabled={busy} aria-label={showPassword?'Hide password':'Show password'} aria-pressed={showPassword} onClick={()=>setShowPassword(value=>!value)}>{showPassword?<EyeOff size={17}/>:<Eye size={17}/>}</button></div>
       <small id="utc-password-help">15–128 characters. A memorable phrase works well; spaces are allowed.</small>
      </>}
      {error&&<div className="inline-error" role="alert">{error}</div>}
      {success&&<p className="account-success" role="status"><Check size={15}/>{success}</p>}
      <button className="primary-button" disabled={busy||photoBusy}>{busy?<LoaderCircle className="spin" size={17}/>:<Check size={17}/>} {busy?'One moment…':authenticated?'Save username':tab==='register'?'Create my UTC account':tab==='recover'?'Reset password':'Log in'}</button>
     </form>
    </div>
    {authenticated?<div className="account-actions">
     <button type="button" className="secondary-button full-width" disabled={busy||photoBusy} onClick={()=>leave(onPhoto)}><Camera size={17}/>{photoBusy?'Uploading photo…':profile?.teddyPhotoUrl?'Change Teddy’s photo':'Add Teddy’s real photo'}</button>
     <button type="button" className="text-button full-width" disabled={busy} onClick={()=>leave(onGames)}><BookOpen size={16}/> My games</button>
     <button type="button" className="signout-link" disabled={busy||photoBusy} onClick={()=>void run('logout',{})}><LogOut size={15}/> Sign out</button>
    </div>:<>
     <p className="auth-explainer">Your UTC account has its own username and password. {tab==='register'?'You’ll receive a recovery code to save after creating your account.':tab==='recover'?'Without your password or saved recovery code, this account cannot be recovered.':'Forgot your password? Open Recover account and use your saved recovery code.'}</p>
     <button type="button" className="text-button full-width" disabled={busy} onClick={()=>leave(onGuest)}>Play Teddy without an account</button>
    </>}
   </>}
   {accountError&&!busy&&<div className="inline-error" role="alert">{accountError}<button type="button" onClick={onRefresh}>Retry account connection</button></div>}
  </>}
 </dialog>;
}
