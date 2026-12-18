# Ultimate Teddy Chess

Ultimate Teddy Chess (UTC) is a chess web app for playing against Teddy, the owner's real dog, or another person online.

## Product

- **TeddyChess** is the first mode: the original chess rules, available against Teddy and in online rooms.
- **Play online** provides private room codes, a waiting room, assigned colors, synchronized moves, saved matches, and room recovery across refreshes/devices. Both players sign in and choose unique UTC usernames.
- Online matches are untimed. The server validates turns and legal moves, handles mate and draws, supports resignation and draw offers, and saves the result for both participants. Disconnecting does not resign a game. A very long game ends in a draw at 400 full moves.
- Online move history is available during play; engine review is available from the saved game after the match ends.
- Play White, Black, or a random color against Teddy at an estimated 200–2400 Elo target. The current game's target is separate from the next-game slider.
- Real local Stockfish 19 Lite WASM chooses legal moves and evaluates both sides. Opponent and review searches use separate workers.
- Every move receives a quick, provisional rating in the background. Hover, focus, or tap its board badge for the name and position-specific explanation. Only the most recent board move has a badge; prior ratings remain in the move list and PGN comments. Rating work never locks the board or the manual Teddy button.
- Simple original SVG pieces, click and drag movement, legal-move hints, promotion choice, castling, en passant, and game-ending rules through chess.js.
- Teddy offers playful contextual comments and a Boop interaction. Voice studio lets players choose a browser English voice and Playful, Drama king, or Chill delivery. Natural voices are preferred automatically when available. Speech remains independent of move sounds, remembers an explicit mute, and never overlaps queued comments.
- Every Teddy turn requires the player to press **Your turn, Teddy!**. He waits at least 1,000 ms after the button press before moving. This also applies when playing as Black, after reloading, and after reconnecting the engine. A synchronous action lock prevents duplicate requests.
- Live mood, clean-move streaks, brilliant counts, captures, and brief celebrations add personality without changing chess rules or move strength.
- Take back a turn, flip the board, navigate moves, resign, replay saved games, and export PGN.
- Independent UTC usernames and passwords. Profiles, sessions, completed games, and rooms persist in PostgreSQL; game ownership is enforced on the server.
- Upload a real photo of Teddy (JPG, PNG, WebP; maximum 5 MB), stored in an account-owned PostgreSQL photo record. No generated or unrelated dog image is included.
- Current practice position and sound preferences restore on the same browser. Completed signed-in games can be accessed across devices.
- Existing storage keys and legacy Knightline PGN files remain readable. Obsolete move grades are invalidated and freshly reviewed when opened; new exports only include grades from the current classifier.

## Implementation

Next.js 16 / React / Node.js 24 / PostgreSQL. `render.yaml` provisions a Render Node web service and its database in the same region. The database schema is in `db/schema.ts`; immutable PostgreSQL migrations are in `db/migrations/postgres/`. Historical Sites/SQLite migrations in `drizzle/` are retained as history and are never applied to PostgreSQL.

Anyone with the public URL can open UTC and play Teddy. Online rooms require a signed-in UTC account and a room code. Passwords are salted and hashed with scrypt; sessions use random opaque tokens in HTTP-only cookies, with token hashes stored in the database. Registration and recovery show a one-time recovery code: save it somewhere private. Recovery rotates that code and revokes older sessions. No email account or ChatGPT login is required.

This Render edition starts with its own accounts and database. Accounts, uploaded photos, and completed games from the existing Sites edition are not automatically copied. The original published site remains independent.

## Deploy on Render

See [docs/RENDER.md](docs/RENDER.md) for deployment settings, environment variables, and persistence details. The checked-in Blueprint selects free plans. **Render's free PostgreSQL database expires after 30 days**, so it is suitable for trying the app, not an indefinite home for accounts and saved games. A lasting database requires an explicit plan decision before expiry. Free web services can sleep when idle and need time to wake up.

Run `npm ci --include=dev`, copy `.env.example` to `.env.local`, configure a PostgreSQL connection plus a random `AUTH_SECRET`, and set `APP_ORIGIN` to the actual local origin. Run `npm run db:migrate` and `npm run dev`. Production uses `npm run build` followed by `npm start`; startup applies pending database migrations before listening on Render's `PORT`.

## Online rooms and account ownership

Online positions live in PostgreSQL. The browser stores only a remembered room code and device preferences; it does not invent an authenticated account or decide the authoritative match result. Players can resume their own rooms from another device using the same account. Waiting invitations last seven days; active rooms have a 30-day activity window. Expiry never awards an opponent a disconnect win.

Each accepted action uses a server revision and a request ID. PostgreSQL transactions lock the room while checking membership and revisions, applying an action, recording its request ID, and saving any terminal result for both players. Retries are idempotent. Same-origin writes, bounded request bodies, and private noncached responses protect room state. Room codes are generated randomly, and there is no public room directory. Shared board data contains public usernames and chess moves, not internal account IDs or password information.

The mode, online opponent, and result are stored with finished games. Existing Teddy games retain their previous data. Schema changes append generated Drizzle migrations instead of rewriting deployed history.

## Rating semantics

Reference searches use Stockfish's full strength separately from Teddy's selected difficulty. The played move and alternatives are compared from the same root position and completed MultiPV depth. Incomplete, bound, duplicate, and mixed-depth output is discarded. Both workers receive the complete legal move history, so repetition draws and the fifty-move rule affect the result. Analysis caches also distinguish histories.

Version 6 gives a quick review a single 900 ms deadline, including worker readiness and all search passes. Candidate discovery uses up to 300 ms; a necessary same-root comparison receives the remaining time. Both time and node limits are sent to Stockfish. There are at most two searches, with no automatic third refinement. A review-only watchdog terminates an unresponsive review worker after a short 150 ms stop grace. The board and opponent worker stay available even when a review fails.

**Analyze deeper** is an explicit request with a 4,000 ms total deadline, up to 1,500 ms for discovery, and the remaining time for a candidate comparison when needed. These are processing budgets, not guaranteed displayed latency or depth: startup, browser scheduling, or suspension can affect delivery. The UI shows actual depth, confidence, the played move, engine preference, and short legal continuations. Quick estimates are labeled and cannot claim high search confidence; exact board-rule outcomes remain authoritative.

A separate review queue prioritizes the latest live move, retains older work for idle backfill, and preempts an active deep review when a new live move needs a quick badge. Undo, new game, and replay changes invalidate old callbacks. Only one review is dispatched at a time. Version 5's automatic multi-million-node boundary pass is removed from live play; uncertainty near thresholds is handled conservatively, with deeper calculation available on request. A deeper review also checks its final comparison for boundary proximity and retains at least a 1.5-point uncertainty margin there, without launching another search. Obsolete grades are invalidated without deleting moves or games.

Move quality uses the [Lichess comparative winning-chance model](https://lichess.org/page/accuracy), which treats an evaluation change near equality differently from the same change in an already won or lost position. Conservative impact thresholds of 5, 10, and 15 percentage points are candidates for Mistake, Semi-blunder, and Blunder, with an uncertainty margin and agreement between completed search iterations. Version 6 additionally requires a severe consequence before assigning red: material loss supported by a legal continuation, newly allowed mate, a lost forced or decisive win, or a clearly losing resulting position. Merely surrendering an ordinary positional advantage while remaining roughly equal is capped at Semi-blunder. This scale is a comparison tool, **not the user's actual probability of winning**. Centipawns are normalized evaluations, not a literal count of lost pawns.

Material evidence comes from legal continuations and actual piece counts, separately from engine evaluation. Unfinished exchanges do not establish a material loss. Captures and trades receive no blanket exemption: an unfavorable trade or a missed tactical reply can still deserve red. Balanced exchanges get an explanation distinguishing equal material from the positional opportunity given up.

Mate is kept as a typed outcome rather than converted to a huge artificial pawn loss. A slower forced mate remains a win; a forced loss already present is not a new blunder. Immediate checkmate and terminal draws are checked against the actual rules. Throwing away a forced win by stalemate or repetition receives a loss rating.

Brilliant follows the requested meaning: the best move found consistently as search deepens, including quiet moves. It does not require a sacrifice or a full-pawn gap over the second choice. Immediate checkmate also qualifies. Good covers strong near-best choices; Neutral covers sound routine moves. Finite engine searches can still change their assessment, which is why the deeper-review control and confidence display are available.

The user's requested symbols/colors are red `??`, orange `?`, yellow `…`, green thumbs-up, turquoise checkmark, blue `!`, light-green lock (Forced), beige development arrow (Developing), and light-beige book (Well-known).

Forced requires pre-move check and exactly one legal move overall. Well-known recognizes 8,192 position-and-move entries from 3,865 legal named opening lines in the [Lichess CC0 opening database](https://github.com/lichess-org/chess-openings/tree/48a8c0e733facfdc9a3723fe882e51ec28014074). Positions are matched across transpositions; this is recognition of named theory, not a fabricated popularity statistic. Developing requires a verified history showing the original knight or bishop has not moved before. Repeated shuffling and returning to the starting square do not earn it again. Error ratings override book/development labels. Context badges also show a separate quality rating.

## Difficulty and its limits

The bundled engine advertises native `UCI_Elo` settings from 1320 to 3190. Teddy uses that limiter from 1320 upwards, explicitly resetting strength options for each search and allowing enough depth for Stockfish's weakened move selection. Lower targets use a separate beginner policy with purposeful candidate moves and level-dependent oversights. They do not mix a perfect move with an unexamined random legal move. Easy levels can miss a mate or a defensive resource.

Targets below 800 are deliberately more forgiving in response to the owner's experience at 400: lower levels often overlook attacks on their pieces, miss immediate mates, and choose plausible but costly moves. This tapers toward the unchanged 800-and-up profiles. Separate full-strength analysis still gives those moves their actual review grades; lowering Teddy's level does not make the review easier on either player.

All displayed numbers are practice estimates. Stockfish's [documented Elo calibration](https://official-stockfish.github.io/docs/stockfish-wiki/UCI-Protocol-and-Stockfish-Commands.html) uses a particular engine pool and time control; the smaller Lite network, browser budgets, and custom beginner policy are not calibrated against human Chess.com, Lichess, or FIDE players. Small self-play samples can expose reversed difficulty or obvious faults, but cannot certify exact human Elo.

## Validation

Render port checks are documented in `docs/validation/render-review.md`. The reports below describe earlier, separately identified engine and Sites revisions; they are not claims of a deployed Render service.

Historical version 7 added online play without changing the engine or rating policy. Its pure room-rules suite passed 22 groups, and its production-Worker suite passed 17 checks. The old Worker harnesses `scripts/verify-accounts.mjs` and `scripts/verify-online-rooms.mjs` are preserved as historical tools and are not the PostgreSQL/Next.js validation commands. See `docs/validation/online-v7-review.md`.

The engine regression suite covers mirrored White/Black tactics, stalemate versus rook underpromotion, missed mate while retaining a win, already-lost positions, only-legal check escapes, fifty-move mate precedence, history-sensitive repetition, malformed history, complete MultiPV batches, and review isolation after weakened searches. It uses a separate UCI reference runner and chess-rule outcomes as ground truth. Reports record the exact revision and passing checks, so earlier counts should not be read as measurements of a later build.

For version 6, the actual-WASM regression passes 37 checks, the targeted performance suite passes 18, the pure classifier suite passes 27 groups, and the asynchronous review queue passes 16 controlled scenarios. Three quick-mode material-loss spot checks also retain genuine blunders. The e5 screenshot's normal review measured 925 ms on this machine versus 6,495 ms on v5; explicit deeper review measured 4,053 ms. Browser verification confirmed that move grading leaves play and Teddy's manual button available. See `docs/validation/README.md` for exact reports, limits, and the preserved intermediate failure.

Seven additional actual-WASM checks cover the reported knight-development concern. Initial Nf3/Nc3 and Black's ...Nf6/...Nc6 after 1.e4 or 1.d4 all receive sound opening ratings and preserve their development metadata. The tactical counterexample `1.e4 e5 2.Bc4 Nc6 3.Qh5 Nf6??` correctly receives Blunder because `4.Qxf7#` is actual checkmate. A browser game also verifies `1.e4 Nh6 2.Nf3` as Developing / Good, its tooltip, manual Teddy turns, restored games, and standard/deeper analysis.

Reports and strength comparisons are kept in `docs/validation/`; their source hashes distinguish policy revisions, and capped games are distinguished from completed draws. See the validation notes for the limits of the small comparison samples.

The c3 regression reproduces the owner's earlier screenshot, `1.e4 Nc6 2.d4 g5 3.c3`, including the alternate e4/d4 order and the color-reversed position. The queen already defends d4; `...Nxd4 Qxd4` is legal. Historical v5 reports document automatic boundary verification; the v6 check covers bounded quick review and an explicit deeper review.

The later trading screenshot is reconstructed by `1.e4 Na6 2.d4 Nh6 3.Nc3 d6 4.e5`. Its highlighted move is e4–e5. The intended continuation `...dxe5 dxe5 Qxd1+ Nxd1` is legal and leaves material equal. Independent deeper searches prefer Bf4 and rate the exchange line roughly equal: its criticism is surrendering a positional advantage, not losing material. The classifier correction is general and includes counterexamples where trading really does lose material or allow mate.

## Commands

- `npm run dev`: Next.js local development.
- `npm run build`: production Next.js server and client build.
- `npm start`: apply PostgreSQL migrations, then start the production server.
- `npm run typecheck`: type checking.
- `npm run db:migrate`: apply pending PostgreSQL migrations with an advisory lock and checksum ledger.
- `node scripts/check-render-auth.mjs`: password, cookie, token, and recovery primitives.
- `node scripts/check-render-auth-integration.mjs`: production login/session/recovery checks against an isolated local PostgreSQL database (`TEST_POSTGRES_URL` required).
- `node scripts/verify-render-persistence.mjs`: production database, room, concurrency, restart, history, and photo checks against an isolated local PostgreSQL database.
- `node scripts/check-online-rules.mjs`: legal online moves, outcomes, action permissions, and bounded state.
- `node --experimental-strip-types scripts/verify-chess-engine.mjs --output=docs/validation/engine-regression-v6-results.json`: tests against the actual WASM engine, preserving the historical v5 report.
- `node --experimental-strip-types scripts/check-move-ratings.mjs`: adversarial classification and opening-book checks.
- `node --experimental-strip-types scripts/check-knight-development.mjs`: normal knight development and its tactical counterexample against the shipped WASM.
- `node --experimental-strip-types scripts/verify-c3-boundary.mjs`: the screenshot's close-call grade, both move orders and both colors.
- `node --experimental-strip-types scripts/verify-review-performance.mjs`: quick/deep deadlines, worker failure recovery, the two screenshot positions, and true tactical losses.
- `node --experimental-strip-types scripts/check-move-review-queue.mjs`: review priority, deduplication, cancellation, preemption, and stale-callback suppression.
- `node --experimental-strip-types scripts/check-teddy-strength.mjs`: difficulty policy, history, and native-limit checks.
- `node --experimental-strip-types scripts/benchmark-teddy.mjs`: independent move-quality and paired-game diagnostics; see the script's options for focused runs.
- `node scripts/check-teddy-voice.mjs`: speech scheduler, voice selection, delivery, and commentary checks.
- `npm run db:generate`: generate migrations after schema changes.

See `public/engine/NOTICE.md` and `COPYING.txt` for Stockfish source and GPL licensing.
