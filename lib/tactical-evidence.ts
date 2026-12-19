// Shared by standard chess and all four variant rulesets. All gains and
// defenses are checked with legal moves, not just geometric attack patterns.
export type TacticalMove = {from:string|number;to:string|number};
export type TacticalEvidence = {kind:'fork'|'defense'|'tempo'|'pin'|'skewer'|'discovered'|'sacrifice'; explanation:string};
type Target = {square:string|number;value:number;king:boolean};
type Piece = Target & {own:boolean;kind:string;x:number;y:number};
export type TacticalRules<S,M extends TacticalMove> = {
 moves:(state:S)=>M[];
 captures:(state:S)=>M[];
 play:(state:S,move:M)=>S;
 balance:(state:S)=>number;
 targets:(state:S,square:TacticalMove['to'])=>Target[];
 pieces:(state:S)=>Piece[];
 wins:(state:S,moves:M[])=>boolean;
 pawn:(state:S,move:M)=>boolean;
 opponentTurn:(state:S)=>S|null;
 ownTurn:(state:S)=>S|null;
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
// A new line tactic must be geometrically real: western sliders and Xiangqi
// rooks/cannons use their own ray rules, while elephants never slide.
function lineIdeas<S,M extends TacticalMove>(s:S,r:TacticalRules<S,M>){
 const pieces=r.pieces(s),ideas:{kind:'pin'|'skewer';attacker:Piece;front:Piece;back:Piece}[]=[];
 for(const a of pieces.filter(p=>p.own&&['r','q','b','c'].includes(p.kind))){
  const dirs=a.kind==='b'?[[1,1],[1,-1],[-1,1],[-1,-1]]:a.kind==='q'?[[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]]:[[1,0],[-1,0],[0,1],[0,-1]];
  for(const [dx,dy] of dirs){
   const ray=pieces.filter(p=>p.square!==a.square&&((dx===0?p.x===a.x:Math.sign(p.x-a.x)===dx)&&(dy===0?p.y===a.y:Math.sign(p.y-a.y)===dy))&&(!dx||!dy||Math.abs(p.x-a.x)===Math.abs(p.y-a.y))).sort((p,q)=>Math.max(Math.abs(p.x-a.x),Math.abs(p.y-a.y))-Math.max(Math.abs(q.x-a.x),Math.abs(q.y-a.y)));
   const [front,back]=ray.slice(a.kind==='c'?1:0);
   if(!front||!back||front.own||back.own)continue;
   if(!r.targets(s,a.square).some(t=>t.square===front.square))continue;
   if(back.king||!front.king&&back.value>front.value&&back.value>a.value)ideas.push({kind:'pin',attacker:a,front,back});
   else if(front.king||front.value>back.value)ideas.push({kind:'skewer',attacker:a,front,back});
  }
 }
 return ideas;
}
function newLineIdea<S,M extends TacticalMove>(before:S,after:S,move:M,r:TacticalRules<S,M>,initial:number){
 const old=lineIdeas(before,r);
 for(const idea of lineIdeas(after,r)){
  const {kind,attacker,front,back}=idea;
  if(old.some(i=>i.kind===kind&&i.attacker.square===(attacker.square===move.to?move.from:attacker.square)&&i.front.square===front.square&&i.back.square===back.square))continue;
  if(kind==='pin'){
   // An absolute pin genuinely restricts moves of the front piece. A relative
   // pin threatens a higher-value piece, not an illegal-move restriction.

   return {kind,explanation:back.king?'A sound pin! The enemy piece shields its king from the attacking piece.':'A useful relative pin! Moving the front piece exposes a more valuable piece behind it.'} as TacticalEvidence;
  }
  const replies=r.moves(after);
  if(replies.length&&replies.every(reply=>{
   const pos=r.play(after,reply);
   return r.wins(pos,r.moves(pos))||r.captures(pos).some(c=>c.from===attacker.square&&(c.to===front.square||c.to===back.square)&&captureValue(pos,c,r)>=initial+90);
  }))return {kind,explanation:'A sound skewer! The valuable front target must respond, leaving a profitable capture behind it.'} as TacticalEvidence;
 }
 return null;
}
// A sacrifice must actually offer material. Ordinary trades do not count.
export function sacrificeOffer<S,M extends TacticalMove>(before:S,move:M,r:TacticalRules<S,M>){
 const after=r.play(before,move),initial=r.balance(before);
 return r.captures(after).some(reply=>{
  if(reply.to!==move.to)return false;
  const pos=r.play(after,reply);
  let recovered=r.balance(pos);
  if(!r.terminal(pos))for(const response of r.captures(pos))recovered=Math.max(recovered,captureValue(pos,response,r));
  return recovered<=initial-90;
 });
}
// For variants without a full-strength engine, prove compensation in a small
// legal minimax tree. Exhaustion is inconclusive, never positive evidence.
export function provenSacrifice<S,M extends TacticalMove>(before:S,move:M,r:TacticalRules<S,M>){
 if(!sacrificeOffer(before,move,r))return false;
 const initial=r.balance(before),after=r.play(before,move);
 let budget=2200;
 function wins(pos:S,own:boolean,depth:number):boolean{
  if(--budget<0)return false;
  const legal=r.moves(pos);
  if(r.wins(pos,legal))return true;
  if(!legal.length||r.terminal(pos))return false;
  if(depth===0)return r.balance(pos)>=initial+90;
  if(own){
   // Try captures first, but include quiet and checking moves.
   const captures=r.captures(pos);
   const options=[...captures,...legal.filter(m=>!captures.some(c=>c.from===m.from&&c.to===m.to))];
   return options.some(m=>wins(r.play(pos,m),false,depth-1));
  }
  return legal.every(m=>wins(r.play(pos,m),true,depth-1));
 }
 // Depth five ends after the mover's second follow-up and an opponent reply.
 return wins(after,false,5);
}
export function tacticalEvidence<S,M extends TacticalMove>(before:S,move:M,r:TacticalRules<S,M>):TacticalEvidence|null{
 const initial=r.balance(before),after=r.play(before,move);
 if(r.terminal(after))return null;
 const targets=r.targets(after,move.to),valuable=targets.filter(t=>t.king||t.value>=300);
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
 if(safe>=initial){
  const line=newLineIdea(before,after,move,r,initial);
  if(line)return line;
  // A different piece gains a new attack because the moved piece clears a
  // line, a horse leg, or a cannon screen. Check or a profitable threat only.
  const oldPieces=r.pieces(before);
  for(const piece of r.pieces(after).filter(p=>p.own&&p.square!==move.to&&p.square!==move.from)){
   if(!oldPieces.some(p=>p.own&&p.square===piece.square&&p.kind===piece.kind))continue;
   const previous=r.targets(before,piece.square);
   const fresh=r.targets(after,piece.square).filter(t=>(t.king||t.value>piece.value&&t.value>=300)&&!previous.some(old=>old.square===t.square));
   const own=r.ownTurn(after);
   const actual=fresh.filter(t=>t.king||own&&r.captures(own).some(c=>c.from===piece.square&&c.to===t.square&&captureValue(own,c,r)>=initial+90));
   if(actual.length)return {kind:'discovered',explanation:actual.some(t=>t.king)?'Discovered check! Moving this piece opens an attack on the king from another piece.':'A useful discovered attack! Moving this piece opens an attack on a more valuable target from another piece.'};
  }
 }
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
