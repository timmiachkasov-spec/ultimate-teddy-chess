'use client';
import type {ReactNode} from 'react';
export default function KingArt({children,checked=false}:{children:ReactNode;checked?:boolean}){
 return <span className={`piece-art ${checked?'king-in-danger':''}`}>{children}{checked&&<span className="king-sweat" aria-hidden="true"><i/><i/><i/></span>}</span>;
}
