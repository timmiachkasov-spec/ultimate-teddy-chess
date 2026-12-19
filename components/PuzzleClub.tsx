'use client';
import {useEffect,useState} from 'react';
import {Chess,type Square} from 'chess.js';
import {ArrowRight,CheckCircle2,Lightbulb,RotateCcw,Target,Trophy} from 'lucide-react';
import Board from './Board';
const PUZZLES=[
 {name:'Back-rank finish',fen:'6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1'},
 {name:'Queen and king',fen:'7k/5Q2/6K1/8/8/8/8/8 w - - 0 1'},
 {name:'Fool’s mate',fen:'rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2'},
 {name:'Scholar’s mate',fen:'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4'},
 {name:'Rook and bishop',fen:'6k1/5ppp/8/8/2B5/8/5PPP/3R2K1 w - - 0 1'},
 {name:'Queen strikes',fen:'6k1/5ppp/8/8/8/8/5PPP/3Q2K1 w - - 0 1'},
];
const KEY='utc.puzzles.v1';
export default function PuzzleClub(){
 const [index,setIndex]=useState(0),[fen,setFen]=useState(PUZZLES[0].fen),[solved,setSolved]=useState<number[]>([]),[success,setSuccess]=useState(false),[message,setMessage]=useState('Find a legal move that gives checkmate.'),[last,setLast]=useState<{from:string;to:string;category:'brilliant'}|null>(null);
 useEffect(()=>{try{const saved=JSON.parse(localStorage.getItem(KEY)??'[]');if(Array.isArray(saved))setSolved(saved.filter((i:unknown)=>typeof i==='number'&&i>=0&&i<PUZZLES.length));}catch{}},[]);
 const puzzle=PUZZLES[index],color=new Chess(puzzle.fen).turn();
 function select(i:number){setIndex(i);setFen(PUZZLES[i].fen);setSuccess(false);setLast(null);setMessage('Find a legal move that gives checkmate.');}
 function move(from:string,to:string,promotion?:string){try{const c=new Chess(puzzle.fen),m=c.move({from:from as Square,to:to as Square,promotion});if(!c.isCheckmate()){setMessage('Not quite — the king can still escape. Try another move.');return;}setFen(c.fen());setLast({from:m.from,to:m.to,category:'brilliant'});setSuccess(true);setMessage('Checkmate! Nicely done.');const next=[...new Set([...solved,index])];setSolved(next);try{localStorage.setItem(KEY,JSON.stringify(next));}catch{}}catch{}}
 function hint(){const c=new Chess(puzzle.fen),m=c.moves({verbose:true}).find(m=>m.san.endsWith('#'));setMessage(m?'Hint: move the piece on '+m.from+'.':'Try a forcing move.');}
 return <div className="puzzle-layout"><section><div className="puzzle-player"><span><Target size={19}/> {color==='w'?'White':'Black'} to move</span><strong>Mate in one</strong></div><div className="board-frame"><Board key={index} fen={fen} flipped={color==='b'} enabled={!success} playerColor={color} lastMove={last} onMove={move}/></div></section><aside className="club-card puzzle-info"><span className="club-icon gold"><Trophy size={25}/></span><h2>{puzzle.name}</h2><p>{solved.length} of {PUZZLES.length} puzzles solved on this device</p><div className="xp-track"><i style={{width:solved.length/PUZZLES.length*100+'%'}}/></div><div className={'puzzle-feedback '+(success?'success':'')} role="status">{success?<CheckCircle2 size={20}/>:<Lightbulb size={20}/>}<span>{message}</span></div><div className="puzzle-actions"><button className="secondary-button" onClick={()=>select(index)}><RotateCcw size={17}/> Retry</button><button className="secondary-button" onClick={hint} disabled={success}><Lightbulb size={17}/> Hint</button></div><button className="primary-button" onClick={()=>select((index+1)%PUZZLES.length)}>Next puzzle <ArrowRight size={17}/></button><div className="puzzle-list">{PUZZLES.map((p,i)=><button key={p.name} className={index===i?'current':''} onClick={()=>select(i)}><span>{i+1}. {p.name}</span>{solved.includes(i)?<CheckCircle2 size={17}/>:<span>→</span>}</button>)}</div></aside></div>;
}
