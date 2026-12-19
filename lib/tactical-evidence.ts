// Shared by standard chess and all four variant rulesets. All gains and
// defenses are checked with legal moves, not just geometric attack patterns.
export type TacticalMove = {from:string|number;to:string|number};
export type TacticalEvidence = {kind:'fork'|'defense'|'tempo'; explanation:string};
type Target = {square:string|number;value:number;king:boolean};
export type TacticalRules<S,M extends TacticalMove> = {
 moves:(state:S)=>M[];
 captures:(state:S)=>M[];
 play:(state:S,move:M)=>S;
 balance:(state:S)=>number;
 targets:(state:S,move:M)=>Target[];
 pawn:(state:S,move:M)=>boolean;
 opponentTurn:(state:S)=>S|null;
 terminal:(state:S)=>boolean;
};
// Credit a capture only after the opponent's strongest immediate recapture.
function captureValue<S,M extends TacticalMove>(s:S,m:M,r:TacticalRules<S,M>){
 const after=r.play(s,m);
 let value=r.balance(after);
 if(!r.terminal(after))for(const rec of r.captures(after)){
  if(rec.to===m.to)value=Math.min(value,r.balance(r.play(after,rec)));
 }
 return value;
}
// Worst legal capture by the opponent, including the mover's best immediate
// countercapture. Baseline is the material BEFORE the candidate move.
function danger<S,M extends TacticalMove>(s:S,r:TacticalRules<S,M>){
 let worst=r.balance(s);
 if(r.terminal(s))return worst;
 for(const reply of r.captures(s)){
  const after=r.play(s,reply);
  let recovered=r.balance(after);
  if(!r.terminal(after))for(const response of r.captures(after)){
   recovered=Math.max(recovered,captureValue(after,response,r));
  }
  worst=Math.min(worst,recovered);
 }
 return worst;
}
export function tacticalEvidence<S,M extends TacticalMove>(before:S,move:M,r:TacticalRules<S,M>):TacticalEvidence|null{
 const initial=r.balance(before),after=r.play(before,move);
 if(r.terminal(after))return null;
 const targets=r.targets(after,move),valuable=targets.filter(t=>t.king||t.value>=300);
 if(valuable.length>=2){
  // A fork must survive every legal answer, including capturing the attacker,
  // moving both targets with a countercheck or sacrificing a pawn with tempo.
  const replies=r.moves(after);
  if(replies.length&&replies.every(reply=>{
   const position=r.play(after,reply);
   if(r.terminal(position))return r.balance(position)>initial+90;
   return r.captures(position).some(capture=>capture.from===move.to&&
    valuable.some(t=>!t.king&&t.square===capture.to)&&captureValue(position,capture,r)>=initial+90);
  }))return {kind:'fork',explanation:'A sound fork! The moved piece attacks multiple valuable targets, and every legal reply leaves a profitable capture.'};
 }
 const prior=r.opponentTurn(before);
 const pawnThreat=r.pawn(before,move)&&valuable.some(t=>!t.king);
 // Only a move that actually reduces immediate material danger gets defense
 // credit, and a pawn attack must not leave new material hanging.
 const safe=danger(after,r);
 if(pawnThreat&&safe>=initial)return {kind:'tempo',explanation:'A useful pawn attack! It threatens a more valuable piece without allowing an immediate material loss.'};
 if(prior){
  const old=danger(prior,r);
  // A second defender can be useful even if the piece was already guarded.
  // Check that the newly placed piece itself can legally recapture the attack.
  const reinforces=safe>=initial&&r.captures(after).some(attack=>{
   const response=r.play(after,attack);
   const newGuard=r.captures(response).some(rec=>rec.from===move.to&&rec.to===attack.to&&captureValue(response,rec,r)>=initial);
   if(!newGuard)return false;
   return r.captures(prior).some(oldAttack=>oldAttack.to===attack.to&&oldAttack.from===attack.from&&
    !r.captures(r.play(prior,oldAttack)).some(rec=>rec.from===move.from&&rec.to===attack.to));
  });
  if(reinforces)return {kind:'defense',explanation:'Good defense! The moved piece adds a legal defender to a threatened piece and can recapture the attacker.'};
  if(old<=initial-90&&safe>=initial&&safe-old>=90)return {kind:'defense',explanation:'Good defense! This move prevents a previously available profitable capture without leaving material hanging.'};
 }
 return null;
}
