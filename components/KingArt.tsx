'use client';
import type {ReactNode} from 'react';
export default function KingArt({children,checked=false,mated=false,celebrate=false,knight=false}:{children:ReactNode;checked?:boolean;mated?:boolean;celebrate?:boolean;knight?:boolean}){
 return <span className={`piece-art ${mated?'king-mated':checked?'king-in-danger':celebrate?knight?'victory-backflip':'victory-jump':''}`}>{children}{checked&&!mated&&<span className="king-sweat" aria-hidden="true"><i/><i/><i/></span>}</span>;
}
