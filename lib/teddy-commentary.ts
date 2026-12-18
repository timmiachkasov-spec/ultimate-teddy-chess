export type TeddyRating =
  | 'blunder' | 'semi-blunder' | 'mistake' | 'neutral' | 'good' | 'brilliant'
  | 'forced' | 'developing' | 'well-known';

export type TeddyMood = 'bright' | 'cheeky' | 'focused' | 'surprised' | 'warm';

export type TeddyEvent =
  | { kind: 'start'; color?: 'w' | 'b'; elo?: number }
  | { kind: 'poke' }
  | { kind: 'move'; actor: 'player' | 'teddy'; rating?: TeddyRating; check?: boolean; capture?: boolean; san?: string; ply?: number }
  | { kind: 'result'; result: 'win' | 'loss' | 'draw'; resigned?: boolean };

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

export function getTeddyMood(event: TeddyEvent): TeddyMood {
  if (event.kind === 'poke') return 'cheeky';
  if (event.kind === 'start') return 'bright';
  if (event.kind === 'result') return event.result === 'win' ? 'bright' : event.resigned || event.result === 'draw' ? 'warm' : 'cheeky';
  if (event.rating === 'brilliant') return event.actor === 'player' ? 'surprised' : 'bright';
  if (event.rating === 'blunder' || event.rating === 'semi-blunder') return event.actor === 'player' ? 'focused' : 'surprised';
  if (event.check || event.rating === 'forced') return 'focused';
  if (event.capture || event.rating === 'good') return 'cheeky';
  return event.rating === 'developing' ? 'bright' : 'warm';
}

/** Local, contextual lines; never invents tactics or pretends to be a chat model. */
export function getTeddyComment(event: TeddyEvent, recent: readonly string[] = []): string {
  let choices: readonly string[];
  if (event.kind === 'poke') {
    choices = BOOPS;
  } else if (event.kind === 'start') {
    choices = event.color === 'b'
      ? ['I’m up first! Watch the paws.', 'White pieces. Big plans. Let’s go!', 'I get the first move. You get the suspense.', 'The board is set. Team Teddy moves first.', 'Alright! I’ll start the trouble.']
      : ['Your move! Don’t let the cute face fool you.', 'Ears up. Board ready. Show me what you’ve got!', 'A new game! I promise to look innocent.', 'You go first. I’ll be plotting politely.', 'Alright, human. Let’s make some chess happen!'];
  } else if (event.kind === 'result') {
    choices = event.result === 'win'
      ? ['You got me! I demand a very friendly rematch.', 'A win for you! The tail wag is sincere.', 'Well played! I’m going to pretend that was my plan.', 'You win! Fine. I’ll share the victory biscuits.', 'That was YOUR game. Nicely done!']
      : event.result === 'draw'
        ? ['A draw! Shared glory. Shared treats.', 'Neither of us budged. Respect.', 'Dead even! That calls for a rematch.', 'A draw. The biscuits are split down the middle.']
        : event.resigned
          ? ['Good game. A new board, a new adventure?', 'Alright. We’ll call that one finished. Rematch?', 'Thanks for the game! I’m ready whenever you are.', 'Board reset? I’ll bring the enthusiasm.']
          : ['Team Teddy! Good game. Fancy a rematch?', 'I got this one! Celebratory tail wag incoming.', 'That’s a win for the paws. Your revenge game next?', 'Good game! I’ll try not to look too pleased.', 'Yes! Biscuit earned. Rematch?'];
  } else {
    const category = event.rating ?? 'neutral';
    // Checks/captures do not override the warning on a bad move or a special rating.
    choices = category === 'neutral' && event.check ? CHECK[event.actor]
      : category === 'neutral' && event.capture ? CAPTURE[event.actor]
      : (event.actor === 'player' ? PLAYER : TEDDY)[category];
  }
  const unused = choices.filter(line => !recent.slice(-8).includes(line));
  const pool = unused.length ? unused : choices.filter(line => line !== recent.at(-1));
  const available = pool.length ? pool : choices;
  return available[Math.floor(Math.random() * available.length)];
}
