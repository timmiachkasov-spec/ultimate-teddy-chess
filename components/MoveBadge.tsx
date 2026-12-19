'use client';

import {useEffect,useId,useLayoutEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {Check,ThumbsUp,LockKeyhole,TrendingUp,BookOpen} from 'lucide-react';

export const RATINGS = {
 blunder:{name:'Blunder',symbol:'??',description:'A severe error with a concrete cost: losing material, allowing mate, throwing away a decisive win, or reaching a clearly losing position.'},
 'semi-blunder':{name:'Semi-blunder',symbol:'?',description:'A bad move with a clear cost, but less damaging than a blunder.'},
 mistake:{name:'Mistake',symbol:'•••',description:'A smaller error. There was a better way to play.'},
 neutral:{name:'Neutral',symbol:'',description:'A sound, natural move that keeps the position steady.'},
 good:{name:'Good',symbol:'',description:'A strong move that keeps the position close to the engine’s best choice.'},
 brilliant:{name:'Brilliant',symbol:'!',description:'The best move found consistently in the engine’s search, including a quiet move, or a move that gives checkmate.'},
 forced:{name:'Forced',symbol:'',description:'The king was in check, and this was the only legal move that could get it out of check.'},
 developing:{name:'Developing',symbol:'',description:'A knight or bishop makes its first useful move from its starting square into the game.'},
 'well-known':{name:'Well-known',symbol:'',description:'A recognized opening move from an established line, such as the Réti Opening or Sicilian Defense.'},
} as const;
export type RatingCategory=keyof typeof RATINGS;

type Props={category:RatingCategory;small?:boolean;interactive?:boolean;explanation?:string};

export default function MoveBadge({category,small=false,interactive=false,explanation}:Props){
 const r=RATINGS[category];
 const [open,setOpen]=useState(false);
 const [pinned,setPinned]=useState(false);
 const [position,setPosition]=useState({left:0,top:0});
 const trigger=useRef<HTMLButtonElement>(null),popup=useRef<HTMLDivElement>(null);
 const closeTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
 const id=useId();
 const details=explanation||r.description;
 const show=()=>{if(closeTimer.current)clearTimeout(closeTimer.current);setOpen(true);};
 const leave=()=>{if(!pinned)closeTimer.current=setTimeout(()=>setOpen(false),180);};
 useEffect(()=>()=>{if(closeTimer.current)clearTimeout(closeTimer.current);},[]);
 const content=category==='neutral'?<ThumbsUp size={small?12:16} strokeWidth={2.8}/>
  :category==='good'?<Check size={small?14:19} strokeWidth={3}/>
  :category==='forced'?<LockKeyhole size={small?12:16} strokeWidth={2.5}/>
  :category==='developing'?<TrendingUp size={small?13:18} strokeWidth={2.5}/>
  :category==='well-known'?<BookOpen size={small?12:17} strokeWidth={2.4}/>:r.symbol;
 useLayoutEffect(()=>{
  if(!open||!trigger.current||!popup.current)return;
  const anchor=trigger.current.getBoundingClientRect(),box=popup.current.getBoundingClientRect();
  const left=Math.max(10,Math.min(window.innerWidth-box.width-10,anchor.left+anchor.width/2-box.width/2));
  const above=anchor.top-box.height-11;
  const top=above>=10?above:Math.max(10,Math.min(window.innerHeight-box.height-10,anchor.bottom+11));
  setPosition({left,top});
 },[open,category,details]);
 useEffect(()=>{
  if(!open)return;
  const dismiss=()=>{setOpen(false);setPinned(false);};
  const outside=(e:PointerEvent)=>{if(!trigger.current?.contains(e.target as Node)&&!popup.current?.contains(e.target as Node))dismiss();};
  const key=(e:KeyboardEvent)=>{if(e.key==='Escape')dismiss();};
  window.addEventListener('scroll',dismiss,true);window.addEventListener('resize',dismiss);window.addEventListener('keydown',key);document.addEventListener('pointerdown',outside);
  return()=>{window.removeEventListener('scroll',dismiss,true);window.removeEventListener('resize',dismiss);window.removeEventListener('keydown',key);document.removeEventListener('pointerdown',outside);};
 },[open]);
 const className=`move-badge ${category}${small?' small':''}`;
 if(!interactive)return <span className={className} title={`${r.name}: ${details}`} aria-label={r.name}>{content}</span>;
 return <>
  <button type="button" className={`${className} rating-trigger`} ref={trigger} aria-label={`${r.name} — move explanation`} aria-describedby={open?id:undefined}
   onMouseEnter={show} onMouseLeave={leave}
   onFocus={()=>setOpen(true)} onBlur={()=>{setOpen(false);setPinned(false);}}
   onPointerDown={e=>e.stopPropagation()} onPointerUp={e=>e.stopPropagation()}
   onClick={e=>{e.stopPropagation();setPinned(!pinned);setOpen(!pinned);}}>{content}</button>
  {open&&createPortal(<div className={`rating-tooltip ${category}`} id={id} role="tooltip" ref={popup} style={position} onMouseEnter={show} onMouseLeave={leave}>
   <div className="rating-tooltip-heading"><span className={`${className} small`} aria-hidden="true">{content}</span><strong>{r.name}</strong></div>
   <p>{details}</p>
  </div>,document.body)}
 </>;
}
