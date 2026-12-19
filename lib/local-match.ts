import {createVariant,viewVariant,setupSwap,readyVariant,playVariant,applyChaosAction,type VariantState,type Side,type VariantMove,type ChaosChoice} from './variant-rules.ts';
import type {VariantMode} from './game-modes.ts';

export type LocalVariant={game:VariantState;viewer:Side;handoff:boolean};
export const localActor=(game:VariantState):Side=>game.phase==='setup'?(game.ready.includes('w')?'b':'w'):game.chaos?.pending?.owner??game.turn;
export function startLocalVariant(mode:VariantMode):LocalVariant{
 return {game:createVariant(mode),viewer:'w',handoff:false};
}
function requireTurn(s:LocalVariant){
 if(s.handoff||s.game.result||s.viewer!==localActor(s.game))throw Error('Pass the device to the next player first.');
}
function advance(s:LocalVariant,game:VariantState):LocalVariant{
 const viewer=localActor(game);
 return {game,viewer,handoff:game.mode==='secret'&&!game.result&&viewer!==s.viewer};
}
export function localContinue(s:LocalVariant):LocalVariant{
 return {...s,handoff:false};
}
export function localSwap(s:LocalVariant,from:number,to:number){
 requireTurn(s);return {...s,game:setupSwap(s.game,s.viewer,from,to)};
}
export function localReady(s:LocalVariant){
 requireTurn(s);if(s.game.phase!=='setup')throw Error('Setup is finished.');
 return advance(s,readyVariant(s.game,s.viewer));
}
export function localMove(s:LocalVariant,move:VariantMove,rate=true){
 requireTurn(s);return advance(s,playVariant(s.game,move,rate));
}
export function localChaos(s:LocalVariant,choice:ChaosChoice,rng=Math.random){
 requireTurn(s);return advance(s,applyChaosAction(s.game,s.viewer,choice,rng));
}
export function localView(s:LocalVariant){
 // No board, legal move list, or history is supplied to the UI during handoff.
 if(s.handoff)return null;
 return viewVariant(s.game,s.viewer);
}
