# Version 6 browser verification

Verified the managed development preview in Chrome on 2026-12-18. These are observations of the app UI, not claims about every device's analysis speed. Engine timing and classifier coverage are recorded separately.

## Nonblocking play

- Began a fresh White game at a 400 Elo target.
- After `1.e4`, the review panel said **Rating this move…** while both responsive-layout instances of **Your turn, Teddy!** had `disabled: false`.
- Double-clicked Teddy's manual button. Exactly one Black move appeared, `...Nh6`. Its rendered move timestamp was **1,034 ms** after the pre-click browser timestamp, preserving the minimum one-second reply pause.
- Played `2.Nf3`. It received **Developing / Good**, with the first-development explanation and quick-review qualification.
- Pressed **Analyze deeper** for Nf3. The deeper-review status was visible while Teddy's button remained enabled.
- Called Teddy during that review. After `...g5`, the new move's panel said **Rating this move…**, and the board's interactive state was already enabled for White.

## Cancellation and display ownership

- Played Nc3 and immediately took it back. The move list returned to four plies, and the board/review showed Black's g5; the removed knight move did not retain the current badge.
- Started a fresh game after requesting a deeper check of g5. The fresh board, empty move list, and introductory review panel remained free of an old move's badge.
- The locally restored prior practice game loaded without losing its moves. Its stale grades were replaced with version-6 reviews.

The focused queue suite separately exercises delayed results, errors, old completion handlers, cancellation, preemption, and same-key quick/deep ordering with controlled promises. The browser check does not simulate unavailable accounts, production sign-in, or a measured human Elo rating. Existing account and strength policies were not changed for this correction.
