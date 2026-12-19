import type { GameMode } from './game-modes.ts';

export type TeddyRating =
  | 'blunder' | 'semi-blunder' | 'mistake' | 'neutral' | 'good' | 'brilliant'
  | 'forced' | 'developing' | 'well-known';

export type TeddyMood = 'bright' | 'cheeky' | 'focused' | 'surprised' | 'warm';

type Actor = 'player' | 'teddy';
type Tactic = 'fork'|'pin'|'skewer'|'discovered'|'sacrifice'|'defense'|'tempo';
export type TeddyEvent = { mode?: GameMode } & (
  | { kind: 'start'; color?: 'w' | 'b'; elo?: number }
  | { kind: 'poke' }
  | { kind: 'setup'; stage: 'arrange' | 'swap' | 'ready' }
  | { kind: 'move'; actor: Actor; rating?: TeddyRating; check?: boolean; capture?: boolean; san?: string; ply?: number; tactic?: Tactic; special?: 'castle'|'promotion'|'en-passant'; piece?: string; trapdoor?: 'warning'|'drop'; removed?: number; capturedPiece?: string; remaining?: number; queensLeft?: number; username?: string }
  | { kind: 'result'; result: 'win' | 'loss' | 'draw'; resigned?: boolean; reason?: string }
);
export function commentTactic(explanation?:string):Tactic|undefined {
 const text=explanation??'';
 if(/^A sound sacrifice!/i.test(text))return 'sacrifice';
 if(/^A sound fork!/i.test(text))return 'fork';
 if(/^A (sound|useful relative) pin!/i.test(text))return 'pin';
 if(/^A sound skewer!/i.test(text))return 'skewer';
 if(/^(Discovered check!|A useful discovered attack!)/i.test(text))return 'discovered';
 if(/^Good defense!/i.test(text))return 'defense';
 if(/^A useful pawn attack!/i.test(text))return 'tempo';
 return undefined;
}

const PLAYER: Record<TeddyRating, readonly string[]> = {
  blunder: [
    'Oh! That gives me a chance. Ears up.',
    'I smell an opening. Can you close it?',
    'That move has a loose thread. I might tug it.',
    'Wait a second. I think you left me something.',
    'A wobble on the board. The game’s still moving.',
    'Ooh. Time for me to pay very close attention.',
  ],
  'semi-blunder': [
    'A little gap in the fence. Interesting.',
    'That’s a bit adventurous. I noticed.',
    'Hmm. You’ve given me an idea.',
    'Risky! Let me investigate that.',
    'There’s a little opening here. Nose to the board.',
  ],
  mistake: [
    'Almost! There’s a sharper idea hiding nearby.',
    'A tiny wobble. Nothing to bark about.',
    'Hmm. I’d sniff around that position once more.',
    'Close. A different square might have done more.',
    'Not quite the sharpest move. Let’s keep going.',
  ],
  neutral: [
    'Very sensible. Suspiciously sensible.',
    'Okay. Keeping your secrets, are you?',
    'Quiet move. I’m still watching.',
    'Nothing flashy. I respect the patience.',
    'Steady as you go. I’ve got my eye on you.',
    'A calm move. Before the chaos, perhaps?',
  ],
  good: [
    'Oh, I see the idea. Sneaky. I like it.',
    'Okay! Now you’ve got my ears up.',
    'That’s good. Annoyingly good.',
    'Nice move. I was enjoying being comfortable.',
    'A proper idea! Let me find a proper answer.',
    'Now we’re playing. Nicely done.',
  ],
  brilliant: [
    'Wait. WHAT? That’s a beautiful move!',
    'Okay, wow. Even my tail stopped for that.',
    'You found it! That is seriously good chess.',
    'Brilliant! Fine. You get the dramatic tail wag.',
    'That was outrageous. In the best possible way.',
    'Oh, you came to PLAY. What a move!',
  ],
  forced: [
    'One legal move. One very obvious decision.',
    'The board picked that one for you.',
    'Only one way through. You found the door.',
    'Forced move. No overthinking required.',
  ],
  developing: [
    'Another piece reporting for duty. I see you.',
    'Out of bed and into the game. Nice.',
    'Your little army is waking up.',
    'A new piece joins the party. Hello there.',
    'Getting the team together. Good plan.',
  ],
  'well-known': [
    'Ah, the classics. You’ve done your homework.',
    'I know this path. It’s one of my regular walks.',
    'A familiar opening. Let’s see your twist on it.',
    'Straight from the book. I only chewed the cover.',
    'Classic move. Can’t argue with that.',
  ],
};

const TEDDY: Record<TeddyRating, readonly string[]> = {
  blunder: [
    'I saw a squirrel. Absolutely my fault.',
    'Oh. That was… not the plan.',
    'My paws moved before my brain. Your chance.',
    'Well. That looked better in my head.',
    'Oops! I would like to blame the keyboard.',
    'A small announcement. I have made a large mistake.',
  ],
  'semi-blunder': [
    'Hmm. My confidence may have been premature.',
    'I may have left the gate open. Oops.',
    'That is a little more exciting than I intended.',
    'Risky choice, Teddy. Very risky.',
    'I might have handed you an idea there.',
  ],
  mistake: [
    'A little paw slip. Carry on.',
    'Not my finest work. I’ll admit it.',
    'I had a better idea a second ago. Where did it go?',
    'Hmm. Could have been sharper.',
    'A small miscalculation. Happens to the fluffiest of us.',
  ],
  neutral: [
    'Your move. I’ll be here. Looking innocent.',
    'Nothing suspicious about that. Probably.',
    'A quiet move. Even I can be sensible.',
    'Over to you. The ears are listening.',
    'Simple move. Complicated intentions.',
    'All yours. Show me what you’re thinking.',
  ],
  good: [
    'Oh, I like this one. Your move.',
    'Cute face. Serious intentions.',
    'A little pressure. From a very polite dog.',
    'I have an idea. You may find it inconvenient.',
    'Let’s make this interesting.',
    'That’s the plan. Let’s see your answer.',
  ],
  brilliant: [
    'Yes! That one deserves a biscuit.',
    'I am trying very hard not to look smug.',
    'Tiny paws. Big ideas.',
    'Oh, that is satisfying. Have a look.',
    'For my next trick… that move!',
    'I found the idea! The tail is officially wagging.',
  ],
  forced: [
    'One legal move. You’ve got me on a very short lead.',
    'Apparently, I don’t get a choice here.',
    'Fine. The only legal move it is.',
    'No choice for me. You made that easy.',
  ],
  developing: [
    'Another recruit for Team Teddy.',
    'Wake up, little piece. We have chess to play.',
    'Getting the gang together.',
    'Out you come. No hiding on the back rank.',
    'One more piece with a job to do.',
  ],
  'well-known': [
    'I know this one. Yes, I can read chess books.',
    'A classic. Excellent taste, Teddy.',
    'Taking the familiar path. For now.',
    'Straight from the book. The unchewed part.',
    'Old idea. Still a good one.',
  ],
};

const CHECK = {
  player: ['Oh! That’s my king you’re bothering.', 'Check? Alright. Ears up.', 'My king would like a little space, please.', 'You have my attention. And my king’s.'],
  teddy: ['Check! Special delivery for your king.', 'Excuse me, your majesty. Check.', 'Check. A little royal inconvenience.', 'Your king has an appointment. With this check.'],
};
const CAPTURE = {
  player: ['Hey! I was using that piece.', 'One of mine, gone. I noticed.', 'A little chess heist. Very sneaky.', 'That piece had plans, you know.'],
  teddy: ['Mine now. Thank you very much.', 'Fetch! I brought back a chess piece.', 'One for the collection. Your move.', 'I’ll just take that. Very politely.'],
};

const BOOPS = [
  'Boop accepted. Your move, human.',
  'Hey! This nose is concentrating.',
  'One boop. Zero free pawns.',
  'You may boop the opponent. You may not distract the opponent.',
  'Tail wag unlocked. Now where were we?',
  'Yes, I’m adorable. I’m also watching your queen.',
  'A tactical boop? I respect the creativity.',
  'I accept payment in treats. Just saying.',
];

// More short conversational reactions, deliberately grouped by actual event.
const EXTRA_PLAYER:Record<TeddyRating,readonly string[]>={
 blunder:[
  'Wait, is that a donation? I did not bring a receipt.',
  'I think your piece just booked a one-way holiday.',
  'Oh dear. That was a bit of a plot twist.',
  'I was not expecting a free opportunity today.',
  'The council of squeaky toys has noticed that.',
  'We have all made that face after a move.',
  'That might be expensive. Shall we see what happens?',
  'I just sat up straight. That tells you something.',
 ],
 'semi-blunder':['Oof. That gives my paws something to work with.','The position just got a little less comfortable for you.','Interesting choice. I would double-check the consequences.','My ears are doing the little radar thing.','A small crack in the plan. Let us see what I can do.','You are making this more dramatic than necessary.'],
 mistake:['Not disastrous. Just a little untidy.','I think there was a nicer square for that idea.','The chessboard is not going to file a complaint.','A small detour. The main road is still there.','That could be improved, but we have a whole game left.','Hmm. A little more precision next time.'],
 neutral:['The tension is building. I can feel it in my whiskers.','Okay. No fireworks yet.','A normal move. We are both acting very civilized.','I have absolutely no suspicious plans. Obviously.','Very professional. I should wear a tiny tie.','We are quietly making a very complicated mess.','All right, I am following.','A peaceful moment on an otherwise suspicious board.'],
 good:['Okay, that was clean.','My very important dog business has been interrupted.','I see what you did there. Respect.','That is a move I would put on the fridge.','You are making me do actual homework.','Nice! The position is getting interesting.','I had a plan. You have complicated it.','I am impressed, and slightly inconvenienced.'],
 brilliant:['EXCUSE ME? That was excellent!','Someone get this human a biscuit.','I need a moment. That was absurdly good.','The paws are speechless. Almost.','That move deserves its own little trophy.','What a move! I cannot even be mad.','I officially retract my smug expression.','That was cinema.'],
 forced:['Well, the menu only had one item.','That was less of a choice and more of an instruction.','One square or one move. No debate needed.','You found the emergency exit.'],
 developing:['The team meeting is underway.','Finally, someone got off the sofa.','Your pieces are clocking in for work.','Good morning to that piece.','The back rank is getting less crowded.','Building an army, one appointment at a time.'],
 'well-known':['Ah, a certified classic.','The chess textbook would approve.','That opening has been around longer than my favorite toy.','A familiar beginning. A mysterious ending.','I recognize this chapter.','Chess tradition lives on.'],
};
const EXTRA_TEDDY:Record<TeddyRating,readonly string[]>={
 blunder:['I would like to unsubscribe from that move.','That is not what the paw was supposed to do.','I have made an executive error.','My chess credentials are under review.','Pretend you did not see that. Actually, you definitely saw it.','I may have been thinking about lunch.','Oh no. I have become the tactic.','I request a moment of silence for my judgment.'],
 'semi-blunder':['That was a questionable decision by the management.','I have introduced unnecessary drama.','The plan has a minor structural issue.','Teddy, what are we doing?','That was ambitious. Perhaps too ambitious.','I will be taking notes on that one.'],
 mistake:['A little untidy from the dog department.','I could have played that more neatly.','The paws are still warming up.','Not my most elegant bit of chess.','Okay, reset the brain.','We learn. We move on. We have snacks.'],
 neutral:['Perfectly ordinary. Nothing to report.','I am just putting this here.','That square looks comfortable.','Your move, chief.','The board and I have reached a temporary agreement.','A little quiet plotting never hurt anyone.','I am currently employed as a chess dog.','The next decision belongs to you.'],
 good:['I quite like what I have done here.','A small step for Teddy, a useful step for my position.','The paperwork has been approved. Your move.','The dog department is open for business.','I think I found something useful.','There we go. A little bit of pressure.','My plan has survived another move.','This is why they pay me in biscuits.'],
 brilliant:['Oh YES. That felt good.','Please record this for the family group chat.','I would like to thank my paws.','The dog has cooked.','Even I surprised myself with that one.','Officially a very good boy moment.','Chess excellence, delivered by a dog.','I am putting that move on my résumé.'],
 forced:['The board has given me a very strict instruction.','One legal move? Fine, I will be punctual.','The options department is closed.','No clever speech. Just the necessary move.'],
 developing:['Welcome to the board, colleague.','Time for the morning shift.','Everyone out of bed. Chess is happening.','My team is assembling.','That piece has officially joined the meeting.','Off the back rank you go.'],
 'well-known':['Yes, I have studied. Please act surprised.','A little classical chess from the dog.','I know this chapter. The book is still mostly intact.','A familiar opening, performed by four paws.','This is in the manual.','Nothing wrong with a classic.'],
};
type ModeLines={
 start:readonly string[]; poke:readonly string[]; player:readonly string[]; teddy:readonly string[];
 good:readonly string[]; bad:readonly string[]; check?:readonly string[]; capture:readonly string[];
 win:readonly string[]; loss:readonly string[]; draw:readonly string[];
};
const MODES:Record<GameMode,ModeLines>={
 teddychess:{
  start:['Classic chess. Two kings, one board, one extremely employable dog.','The original TeddyChess! Let us make the opening count.','Welcome to my very official chess office. There is no dress code.','Standard chess. The pieces know their jobs. Do we?','A familiar board and a brand-new argument.','Eight by eight. Unlimited amounts of drama.'],
  poke:['Boop in classical chess. Approved by the referee.','You cannot castle your way out of a boop.','My nose is not an extra pawn.','I will accept a boop as a formal greeting.'],
  player:['The original eight-by-eight is keeping us busy.','A little classical chess never gets old.','I am watching the center. And you.','There is always another idea on this board.'],
  teddy:['Back to the classics. My turn is done.','A little traditional paw work.','Follow the standard rules, cause nonstandard drama.','Classic chess, freshly delivered.'],
  good:['That is proper classical chess!','The opening may be familiar, but that idea is nicely played.','Good move on the original battlefield.'],
  bad:['Even the original board has surprises.','Classic chess can be a very unforgiving little animal.','Take a breath. There is more chess to play.'],
  check:['The royal household has received a formal warning.','We are interrupting this classical game for a royal emergency.'],
  capture:['The exchange department is certainly busy.','Another piece has left the board. No refund policy.'],
  win:['You win the original TeddyChess crown! I demand a rematch.','The classic board belongs to you today. Well played.','A clean victory. Your army may now do their little victory dance.'],
  loss:['The original TeddyChess crown stays with me!','That was a proper classic match. Good game.','Teddy takes the classical board! Until next time.'],
  draw:['The classic chessboard refuses to choose a winner.','A traditional draw. Shared snacks.'],
 },
 teddy960:{
  start:['Welcome to Chess nine sixty! The back rank has been shuffled. Even my paws are confused.','The pieces have changed seats. Nobody told the king.','Same chess rules, unusual starting seats. My kind of chaos.','New back rank, new plan. The opening book can take a day off.','Chess nine sixty! I have misplaced my usual opening routine.','The board has rearranged the furniture. Let us improvise.'],
  poke:['Do not reshuffle me as well, please.','My nose was not included in the random back rank.','The bishops changed seats. I did not.','Boop accepted. The pieces stay where they are.'],
  player:['You seem very comfortable with this unusual arrangement.','The back rank is a puzzle before the game even starts.','No memorized opening schedule today.','Improvisation! A skill I use whenever I hear the snack bag.'],
  teddy:['A move from the shuffled department.','I am making this opening up as I go.','The pieces have found new jobs.','Unusual positions, usual Teddy confidence.'],
  good:['Nice! Making the most of this shuffled position.','Good idea. No opening script required.','You are adapting to the new arrangement rather well.'],
  bad:['The shuffle can be confusing. Stay sharp.','Unusual positions have unusual consequences.','That back rank is still playing tricks on both of us.'],
  check:['The king has had a strange day since move one. Now check enters the story.','The shuffled royal household is under pressure.'],
  capture:['A piece has left the shuffled seating chart.','One less employee in this unusual arrangement.'],
  win:['You conquered the shuffled board! The opening book is impressed.','You adapted better than my paws today. Well played.','The nine sixty crown is yours. I would like another random layout.'],
  loss:['Teddy wins the shuffled board! Random furniture, reliable paws.','I survived the unusual back rank. Good game.','A nine sixty victory for the dog department.'],
  draw:['We rearranged everything and still ended up even.','A draw! This random board refuses to pick a side.'],
 },
 secret:{
  start:['Welcome to Secret Identity. My army is disguised, and I am taking this very seriously.','Question marks everywhere! I am basically a detective with paws.','A mystery board! You arrange your pieces, and I will arrange my secrets.','Secret Identity chess. No peeking, no bribery, no interrogating the question marks.','Agent Teddy, reporting for duty. Our identities are classified.','Welcome to the mystery match. My detective badge is imaginary but very official.'],
  poke:['Agent Teddy cannot confirm or deny that boop.','That was a classified nose tap.','My nose is public information. My pieces are not.','Detective badge remains intact. Carry on.'],
  player:['Interesting. I am adding that move to the case file.','Another clue on the mystery board.','Very mysterious. I am watching the geometry.','The question marks have not submitted their reports yet.'],
  teddy:['Classified paw movement completed.','A mysterious move from Agent Teddy.','I will not be answering questions about that operation.','The case continues. Your turn, detective.'],
  good:['Nice detective work!','A clever decision with limited information.','The mystery is getting interesting. Well played.'],
  bad:['The mystery board can be tricky.','Even good detectives take a wrong turn.','Keep gathering clues. The case is not closed.'],
  capture:['A clue has disappeared from the board.','Mystery piece removed. Case file updated.'],
  win:['Case closed. Detective human wins! I demand a new mystery.','You solved the mystery board. Impressive detective work.','Agent Teddy has been defeated. Your clearance has been upgraded.'],
  loss:['Case closed! Agent Teddy solved this one.','The mystery crown goes to the paws. Good game.','My disguise department has earned a biscuit.'],
  draw:['The mystery remains unsolved. A draw!','Neither detective cracked the case. Good game.'],
 },
 trapdoor:{
  start:['Trapdoor chess! The floor is going to disappear. I would avoid the edges.','The board charges rent every twelve moves. The outside squares are evicted.','Welcome to the shrinking battlefield. Please mind the floor.','Apparently this chessboard has structural issues. Stay near the middle.','Every twelve individual moves, the outer ring falls away. This seems wildly unsafe.','Trapdoor TeddyChess. The board is literally running out of space.'],
  poke:['I am guarding the emergency exit. Boop later.','Do not boop me off the board!','My nose is still safely inside the boundary.','A boop will not delay the trapdoor, unfortunately.'],
  player:['The center of the board is getting more valuable by the move.','I would not sign a long-term lease on an edge square.','The floor is a third opponent in this match.','Space is a luxury. Every move matters.'],
  teddy:['I am plotting around the disappearing real estate.','A little paw work on an unstable floor.','The board and I are negotiating for more space.','My pieces have been warned about the building inspection.'],
  good:['Good move. This board makes space precious.','Smart! You are making the shrinking battlefield work for you.','Nice, a useful move under unusually stressful floor conditions.'],
  bad:['The trapdoor is already dangerous without extra mistakes.','Careful. The board will not give us more room.','A little setback on a disappearing battlefield.'],
  check:['The king has a chess problem and a flooring problem.','A royal emergency on an unstable board.'],
  capture:['One less tenant on the shrinking chessboard.','The piece removal department is very active today.'],
  win:['You survived the disappearing floor! I did not. Well played.','The shrinking battlefield belongs to you!','You win! Please return the pieces to the parts of the board that still exist.'],
  loss:['Teddy survived the trapdoor! Victory paw dance.','The shrinking kingdom is mine. Good game!','That was a very dramatic match. My paws made it through.'],
  draw:['Neither of us conquered the disappearing board. A draw!','Shared glory on whatever floor is left.'],
 },
 chaotic:{
  start:['Chaotic TeddyChess! The dice are ready. My sanity is not.','Welcome to chaos. Chess with unexpected paperwork.','Four sides on the dice, infinite possibilities for trouble.','May the dice be in my favor. I have snacks to bribe them.'],
  poke:['A boop is not a fifth dice outcome.','Please do not roll me instead of the dice.'],
  player:['Interesting move. The dice may have other plans.','The chaos continues!'],
  teddy:['One strategic paw, one unpredictable board.','My plan is currently subject to dice approval.'],
  good:['Nice! Even chaos cannot stop that move.','That is excellent chess in a deeply confusing situation.'],
  bad:['The dice are unpredictable enough without that move.','This game has quite enough drama already.'],
  check:['A royal emergency in the chaos department.'],
  capture:['One less piece to confuse the dice.'],
  win:['You survived the chaos! I demand a rematch.'],
  loss:['The chaos belongs to Teddy!'],
  draw:['Even the dice could not pick a winner.'],
 },
 xiangqi:{
  start:['Ni hao! Welcome to Xiangqi. My dog diploma in Chinese chess is very real in my imagination.','Ni hao! The river is open, the palaces are ready, and Teddy has arrived.','Welcome to Chinese chess! A horse, a cannon, and a dog walk into a palace.','Xiangqi time! Mind the river, the palace, and the cannon screens.','Ni hao! I have changed boards, but my snack requirements remain unchanged.','Welcome to the nine by ten battlefield. The generals are not allowed out of their palaces.'],
  poke:['The palace guards have approved that boop.','I am not a cannon screen. Please stop testing that theory.','Boop accepted at the river crossing.','A polite greeting from General Teddy.'],
  player:['Interesting. The river makes this position a very different puzzle.','The intersections are keeping me busy.','The palace guards are watching.','Chinese chess certainly has its own kind of drama.'],
  teddy:['A strategic paw on the intersections.','General Teddy is moving things around.','The river is not a swimming pool. I checked.','The palace has received my next instruction.'],
  good:['Good Xiangqi! The geometry is completely different here.','Nice work on the Chinese chess battlefield.','You are navigating the intersections rather well.'],
  bad:['Xiangqi can surprise even a dog with a plan.','Careful. The river and palaces change the geometry.','The generals do not like unnecessary adventures.'],
  check:['A royal warning in the palace!','The general has received an urgent chess appointment.'],
  capture:['Another piece has left the intersections.','The battlefield inventory has been updated.'],
  win:['You defeated General Teddy! Nicely played.','The Xiangqi victory is yours. The palace celebrates!','You mastered this battlefield today. Well played.'],
  loss:['General Teddy takes the victory! Good game.','The palace is celebrating. The paws are taking a bow.','I won Xiangqi! I would like a victory biscuit, please.'],
  draw:['The generals have agreed to a very awkward peace. A draw!','Nobody wins the river crossing today.'],
 },
};
const TACTICS:Record<Tactic,Record<Actor,readonly string[]>>={
 fork:{player:['A fork! Two threats with one piece. That is efficient.','Oh no, two threats and only one answer.','You found the fork. I would prefer a spoon.','That double threat is very inconvenient for me.'],teddy:['A fork! One move, multiple problems.','I have two threats and one very happy tail.','That is a tactical fork. No cutlery involved.','Two threats, one paw. Your move.']},
 pin:{player:['A pin! That piece is having a very restricted day.','You have pinned a piece. Nicely spotted.','That piece is practically glued to the board.','Ah, a pin. Very uncomfortable for my army.'],teddy:['A pin! That piece has a serious commitment now.','I have restricted an enemy piece with a little geometry.','The pin is in place. Your move.','That was a useful little restriction.']},
 skewer:{player:['A skewer! That is an excellent tactical idea.','Oof. One target in front, another behind it.','You found the skewer. My pieces are not enjoying it.','Very nice line tactic.'],teddy:['A skewer! There is something valuable behind that target.','One piece in front, another piece behind it in trouble.','That is the skewer I was looking for.','A useful line tactic from these paws.']},
 discovered:{player:['A discovered attack! I did not enjoy that surprise.','You opened the line and revealed the threat. Nice!','Aha, the other piece was waiting all along.','That discovered attack is very clever.'],teddy:['Surprise! A discovered attack from the piece behind it.','I moved one piece and opened the other attack.','That is a little tactical reveal.','The hidden line is now open. Your move.']},
 sacrifice:{player:['A sound sacrifice! That is genuinely impressive.','You gave up material for a reason. Great idea.','A sacrifice that actually works? Okay, respect.','The piece was not lost for nothing. Very clever.'],teddy:['A calculated sacrifice. There is a reason for that offer.','I am offering material, not giving it away for nothing.','That sacrifice has a tactical purpose.','Sometimes a piece must go so the plan can work.']},
 defense:{player:['Nice defense! You spotted the danger.','That is a good way to keep your pieces safe.','I was hoping you would miss that defense.','Good protection. The position is safer.'],teddy:['A useful defense. I like keeping my pieces.','That should make my position a little safer.','The defensive department is doing its job.','Protect the team, then make the plan.']},
 tempo:{player:['A pawn attacking something valuable. I see the idea.','Nice pawn move. A little threat can be very useful.','That pawn has a surprisingly important job.'],teddy:['A little pawn with a big assignment.','That pawn creates a useful threat.','Small piece, useful pressure.']},
};
const SPECIAL:Record<'castle'|'promotion'|'en-passant',Record<Actor,readonly string[]>>={
 castle:{player:['Castling! The royal relocation service has arrived.','Nice castle. King to safety, rook to work.','Your king has moved house.'],teddy:['Royal relocation complete.','I have moved the king into a new apartment.','Castling! My rook is finally on duty.']},
 promotion:{player:['Promotion! That pawn just got a career upgrade.','Your pawn made it all the way. Nicely done!','Congratulations to the newest member of your army.'],teddy:['My pawn has been promoted. A tiny employee has become management.','Promotion! That pawn put in the work.','A career upgrade for Team Teddy.']},
 'en-passant':{player:['En passant! The fancy pawn capture is here.','You remembered the unusual pawn rule. Nice.'],teddy:['En passant! I practiced saying that.','A very fancy pawn capture by a very ordinary dog.']},
};
const SECRET_SETUP:Record<'arrange'|'swap'|'ready',readonly string[]>={
 arrange:MODES.secret.start,
 swap:['A little undercover wardrobe change.','The mystery seating chart has been updated.','Agent human is rearranging the team.','Interesting. I am not going to ask who moved.','That arrangement is classified.'],
 ready:['Both sides locked in. The mystery match begins!','Clearance approved. Time to play, detective.','No more disguises to change. Case officially open.','Agent Teddy is ready. Let the mystery begin.'],
};
const TRAPDOOR={
 warning:['Floor inspection incoming! The outer ring is about to disappear.','Attention! The next shrink is getting very close.','The trapdoor is coming. Mind the outer squares.','The floor is about to get smaller. Check your pieces!'],
 drop:['WHOOSH! There goes the outer ring.','The board just lost a whole layer. Incredible.','There goes the real estate. Welcome to the smaller board.','The floor has officially been remodeled.','That was a very dramatic bit of furniture removal.'],
};
const MORE_BOOPS=['I am a serious professional. That was a serious boop.','The nose is not a move-rating button.','Boop received. Biscuit still pending.','You found the secret dog button.','I am now approximately one percent happier.','My nose has excellent customer service.','No pawns were harmed in that boop.','That is a five-star nose interaction.','Did you just boop a chess grandmaster? Allegedly.','A tiny moment of peace in the middle of chess chaos.'];
// These lines only trigger after an actual capture of Teddy's visible piece.
function captureLament(event:Extract<TeddyEvent,{kind:'move'}>):readonly string[]|undefined{
 if(event.actor!=='player'||event.mode==='secret'||!event.capturedPiece)return;
 const name=event.username||'human',n=event.remaining??-1;
 switch(event.capturedPiece){
 case 'p':return n===0?['NOOO! My entire pawn department has been eliminated!','Not a single pawn left. My tiny employees deserved better!']:n===1?[`NOOO! Please, ${name}, have mercy on my last little pawn!`,`ONE PAWN?! Please, ${name}, spare the little guy! He has a family!`]:n===2?['Two pawns left?! I take back EVERYTHING I said about not needing them.','Wait. Only two?! I formally apologize to the pawn department.']:['Pfft. I never needed that pawn anyway. Definitely.','That pawn was on vacation anyway. A very permanent vacation.','I have plenty of pawns! Right? RIGHT?!','Fine. Take my pawn. I was not emotionally attached.'];
 case 'r':return n===0?['BOTH TOWERS?! My real estate empire is in RUINS!','NOOO! My entire castle business has gone bankrupt!']:n===1?['Welp. There goes my walking tower.','MY TOWER! I just paid the mortgage on that thing!']:['That rook was conducting important tower business!','Oh no, a tower has fallen!'];
 case 'n':return n===0?['MY HORSES! BOTH OF THEM! Who is going to do the backflips now?!','No knights left?! My entire horse department has resigned!']:n===1?['NOT MY HORSE! He was practicing his victory backflip!','One knight left. Someone get that horse a helmet!']:['Hey! That horse had places to jump!'];
 case 'b':return n===0?['BOTH BISHOPS?! Diagonal travel has been CANCELLED!','My diagonal department is officially extinct!']:n===1?['NOOO! My diagonal wizard!','One bishop left. The other diagonal is now severely understaffed!']:['That bishop was very important to my diagonal business!'];
 case 'q':return n===0&&event.queensLeft===0?['NOOO, MY QUEEN! Wait... at least you do not have a queen either. We are both suffering.','MY QUEEN! Oh, yours is gone too. Welcome to the royal disaster club!']:n===0?['NOOOOO! NOT MY MOST POWERFUL PIECE! MY QUEEN! MY BEAUTIFUL QUEEN!','MY QUEEN?! THIS IS A NATIONAL EMERGENCY!','WHAT?! I need a moment. Nobody touch anything. MY QUEEN IS GONE!']:['MY QUEEN! At least one of the royal ladies survived!'];
 }
}
export function getTeddyMood(event: TeddyEvent): TeddyMood {
  if (event.kind === 'poke') return 'cheeky';
  if (event.kind === 'start' || event.kind === 'setup') return 'bright';
  if (event.kind === 'result') return event.result === 'win' ? 'bright' : event.resigned || event.result === 'draw' ? 'warm' : 'cheeky';
  if (captureLament(event)) return event.capturedPiece==='q'||(event.remaining??2)<=1?'surprised':'cheeky';
  if (event.trapdoor==='drop') return 'surprised';
  if (event.trapdoor==='warning') return 'focused';
  if (event.rating === 'brilliant') return event.actor === 'player' ? 'surprised' : 'bright';
  if (event.rating === 'blunder' || event.rating === 'semi-blunder') return event.actor === 'player' ? 'focused' : 'surprised';
  if (event.check || event.rating === 'forced') return 'focused';
  if (event.capture || event.rating === 'good') return 'cheeky';
  return event.rating === 'developing' ? 'bright' : 'warm';
}

/** Local, contextual lines; never invents tactics or pretends to be a chat model. */
export function getTeddyComment(event: TeddyEvent, recent: readonly string[] = []): string {
  const mode=event.mode??'teddychess', lines=MODES[mode];
  let choices: readonly string[];
  if(event.kind==='setup'){
    choices=SECRET_SETUP[event.stage];
  }else if(event.kind==='poke'){
    choices=[...lines.poke,...BOOPS,...MORE_BOOPS];
  }else if(event.kind==='start'){
    const side=event.color==='b'?'My move first.':'Your move first.';
    choices=lines.start.map(line=>line+' '+side);
  }else if(event.kind==='result'){
    if(event.resigned)choices=['Thanks for the game. Ready whenever you are.','Good game! Let us try another board sometime.','Every game teaches us something.','All right, we will call that one finished.'];
    else choices=lines[event.result];
    if(mode==='trapdoor'&&event.reason?.includes('fell through'))choices=event.result==='draw'?['Both kings fell through! The floor won this match.','The trapdoor has defeated both armies. Shared biscuits.']:event.result==='win'?['Oh no! My king fell through the floor. You win!','The floor got my king! Your kingdom survives.']:['My king survived, yours fell through! The trapdoor has spoken.','The floor claimed your king. Good game!'];
  }else{
    const category=event.rating??'neutral',actor=event.actor;
    const good=category==='good'||category==='brilliant';
    const bad=category==='blunder'||category==='semi-blunder'||category==='mistake';
    const base=[...(actor==='player'?PLAYER:TEDDY)[category],...(actor==='player'?EXTRA_PLAYER:EXTRA_TEDDY)[category]];
    // Secret mode cannot expose hidden identities, checks, tactics or promotions.
    const hidden=mode==='secret';
    const lament=captureLament(event);
    if(lament)choices=lament;
    else if(mode==='trapdoor'&&event.trapdoor==='drop'){
      choices=event.removed?TRAPDOOR.drop.map(line=>line+' '+event.removed+' piece'+(event.removed===1?'':'s')+' fell.'):TRAPDOOR.drop;
    }else if(mode==='trapdoor'&&event.trapdoor==='warning')choices=TRAPDOOR.warning;
    else if(!hidden&&good&&event.tactic)choices=TACTICS[event.tactic][actor];
    else if(!hidden&&!bad&&event.special)choices=SPECIAL[event.special][actor];
    else if(hidden){
      // These are based only on the public rank and movement, not identities.
      choices=good?[...lines.good,...lines[actor]]:bad?[...lines.bad,...base.filter(line=>!(/king|queen|pawn|knight|rook|bishop|squirrel/i.test(line)))]:event.capture?lines.capture:category==='forced'?base:category==='developing'||category==='well-known'?base:[...lines[actor],...lines.poke];
    }else if(bad){
      // Mode-specific bad lines are neutral about who erred, so keep actor-specific reactions too.
      choices=[...base,...lines.bad];
    }else if(event.check&&category!=='brilliant'){
      choices=[...CHECK[actor],...(lines.check??[]),...(good?base:[])];
    }else if(event.capture&&category!=='brilliant'){
      choices=[...CAPTURE[actor],...lines.capture,...(good?base:[])];
      if(mode==='xiangqi'&&event.piece==='c')choices=[...choices,'Cannon capture! One screen makes all the difference.','The cannon found its screen. That is classic Xiangqi.','A little cannon geometry on the Chinese chessboard.'];
    }else if(good)choices=[...base,...lines.good];
    else if(category==='neutral')choices=[...base,...lines[actor]];
    else choices=base;
  }
  // Prefer a line not used in the last 24 comments, then relax the window
  // for small context-specific pools while still preventing immediate repeats.
  const unused=choices.filter(line=>!recent.slice(-24).includes(line));
  const lessRecent=choices.filter(line=>!recent.slice(-5).includes(line));
  const notLast=choices.filter(line=>line!==recent.at(-1));
  const pool=unused.length?unused:lessRecent.length?lessRecent:notLast.length?notLast:choices;
  return pool[Math.floor(Math.random()*pool.length)];
}
