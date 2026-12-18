# Chess validation record — 18 December 2026

These are bounded diagnostics of this app and its bundled engine. They do **not** establish a human, FIDE, Chess.com, or Lichess Elo rating. The reports preserve unsuccessful intermediate versions as well as the final targeted check.

## Which version was measured?

Times below are the UTC run-start timestamps saved in the JSON reports. A source hash identifies the actual measured file; an earlier report must not be presented as a fresh run of the final file.

| Stage | Time on 2026-12-18 (UTC) | Identity / reports |
| --- | --- | --- |
| Published v3 control | Baseline used by both comparison runs | Git commit `96626ed944ceb2ecc64e8b95f4910b6b31a858f2`; `lib/chess-engine.ts` SHA256 `b7791322a7019a5e4ba18d04efe52e3692fc62c51c6db23a2d9511cb9b8523fc` |
| First new prototype, with a strength inversion | 10:21:50 | `teddy-benchmark-before-fix-games.json` and `teddy-benchmark-before-fix-positions.json`. File hashes were not captured in these first runs. This prototype is distinct from the published v3 control. |
| Floor-fixed policy, before the user-specific 400 softening | 10:30:20–10:32:26 | Strength source SHA256 `a9b18222e7da49701f98361e42314d49e8d6da69bb2c1750672b7d0254918997`; broad position suite, focused games, and the preserved `*-before-softening.json` reports described below |
| Final targeted low-level softening | 10:35:18 | `teddy-published-vs-current-400.json`; strength source SHA256 `7975ee8f8063a6677fd293fa0673286898b5785415cddaee910afc4e524266b9` |
| v5 screenshot rank-boundary fix | 11:04:16 | `c3-boundary-after-fix.json`; engine source SHA256 `5029ea8c78625e9569a0945d0f9a5bb6a78352819138cc8212d30560729ca74f`; classifier source SHA256 `61d901e58891051a57d969a79f6db9877b006f22a859600a9331480c9735bc61` |
| v6 nonblocking, bounded review and trade semantics | 16:24:51 | `review-performance-v6-results.json`; exact source hashes are in the report, with sources unchanged during measurement. |

The 10:35 low-level revision leaves the 800+ profiles unchanged. The custom policy covers values below 1320; native Stockfish weakening starts at 1320. Whole-file hashes nevertheless differ after the low-level edits. The earlier broad suite was **not rerun after the final softening**, and its 200/400 observations are historical. The later v5 rank-boundary work changes review, not the strength policy; no strength benchmarks were repeated for it.

## v6: trading screenshot, latency, and independent play

`review-performance-v6-results.json` records **18 passed, 0 failures**. Normal ratings have a 900 ms request deadline, two searches at most, and a short stop/termination grace. Explicit deeper reviews have a 4,000 ms deadline. These measurements include review dispatch overhead on this machine; they are not latency guarantees for every browser or CPU.

| Case | Quick review | Explicit deeper review |
| --- | --- | --- |
| e5 trading screenshot | Semi-blunder / medium, 925 ms | Semi-blunder / medium, 4,053 ms |
| c3 screenshot, White | Mistake / medium, 923 ms | Mistake / medium, 4,050 ms |
| c6 color mirror | Mistake / medium, 921 ms | Mistake / medium, 4,047 ms |

The e5 screenshot is reproduced by `1.e4 Na6 2.d4 Nh6 3.Nc3 d6 4.e5`. Its intended `...dxe5 dxe5 Qxd1+ Nxd1` exchange is legal and materially even. The review prefers Bf4 and explains that e5 permits equality. Red now needs a serious consequence in addition to the impact threshold; giving back an ordinary advantage while remaining roughly equal is not enough. Material evidence is obtained from legal continuations and actual piece counts, with unfinished recaptures rejected as settled losses.

The v5 baseline took **6,495 ms** for the same move on this machine, including a 4,048 ms automatic third search. The user's approximately 20-second observation was on their device. Both the baseline and its three commands are retained in `e5-review-v5-baseline.json`; v6 removes the automatic third search and releases play independently of review.

The timing suite also checks ignored time limits, ignored stop commands, stuck initialization/readiness, late messages from a terminated worker, queued-review expiry without interrupting an opponent search, distinct quick/deep caches, both c3 move orders and colors, actual queen loss, allowed mate, and delivered checkmate. A first run caught a deeper c6 comparison near the rank boundary that had not received the intended uncertainty margin. Its failed report and diagnostic remain in `review-performance-v6-before-final-boundary-check.json`; the final check covers the last comparison itself without adding another search.

The pure classifier suite passes **27 groups**, including balanced exchanges, unfinished exchanges, real losing trades, mate/draw outcomes, and exact-rule confidence overrides. The scheduler suite passes **16 delayed-promise scenarios** covering priority, cancellation, preemption, deduplication, and stale callbacks. `v6-browser-review.md` records manual-button availability during analysis, board availability while Teddy's badge was pending, the 1,034 ms observed manual reply, and undo/new-game display ownership. The 400 Elo policy was not changed or recalibrated for v6.

`engine-regression-v6-results.json` records **37 passed, 0 failed** with the shipped WASM after the final boundary-metadata correction. `material-loss-v6-results.json` adds three bounded quick-mode spot checks: a hanging queen, a losing queen-for-rook trade, and a hanging knight all retain Blunder. These ran in 921–938 ms on this machine. A line ending with an unfinished capture is described as a losing position instead of falsely presenting settled material proof.

## v5: exact c3 screenshot regression

The supplied position after `1.e4 Nc6 2.d4 g5`, before `3.c3`, reproduced the complaint on published v4. The equivalent `1.d4 Nc6 2.e4 g5` history produced the same result. Standard review gave **Semi-blunder / high confidence**, comparing d5 at +273 cp with c3 at +138 cp. Its decision impact was only 0.2714 points above the 10-point boundary. Explicit deep review instead gave **Mistake / medium confidence**, at +255 versus +143 cp. These original measurements, source hashes, and independent raw-engine comparisons are preserved in `c3-boundary-before-fix.json`, tied to v4 commit `908410e3a67d6a3ec1bb7efdbd2e0d415862f02c`.

The final regression covers both histories and their color-reversed counterparts: **4 passed, 0 failures**, with sources unchanged during the run. Each standard review issued an additional `go depth 25 nodes 2500000 searchmoves ...` command, set `boundaryReviewed`, and retained a favorable evaluation for the mover.

| Standard review after the final fix | Grade / confidence | Depth | Best / played evaluation | Decision impact after uncertainty |
| --- | --- | ---: | --- | ---: |
| White c3, either history | Mistake / medium | 20 | d5 +255 cp / c3 +143 cp | 7.5208 |
| Black mirror c6, either mirrored history | Mistake / medium | 21 | d4 +250 cp / c6 +155 cp | 6.1218 |

The test independently verifies that Qd1 already defends d4 before c3, and that `c3 Nxd4 Qxd4` is legal; the corresponding queen defense and recapture are also checked in the Black mirror. The explanation now explicitly says that the mover still has an advantage. The engine consistently finds the active pawn advance stronger; this fix does not declare c3 a best move or equate evaluation loss with material lost.

The mirror exposed a useful gap in the first attempted fix: its decision impact was 9.2483, just **below** 10, so a rule checking only newly entered harsher grades left high confidence there. The final generic rule checks distance to any 5/10/15 boundary from **either side** and caps the confirmed borderline assessment at medium confidence. Production code has no screenshot-FEN or c3 exception. `c3-boundary-initial-test-assumptions.json` preserves the first failed assertions, and `c3-boundary-one-sided-trigger.json` preserves the intermediate measurements. The latter flags a source change at run end and is historical diagnostic evidence, not final verification.

## Final 400 result

The final check played two games from the same six-ply Italian opening, with colors exchanged, the same per-player seeds as the earlier comparison, and the exact published v3 chooser as the opponent. Games were sequential, without another benchmark workload, because v3 used a wall-clock search budget.

| Current 400 side | Observed outcome |
| --- | --- |
| White | Published 400 delivered checkmate after 66 total plies. |
| Black | The game reached the cap of 140 additional plies. The independent final search found mate in 5 for published White. This is recorded as **censored**, not a win. |

There were no illegal moves or runtime failures. App/strength/binary sources were unchanged during the run. The result supports an easier direction in this small comparison; it does not prove a particular Elo or guarantee every game will be easier.

Before this last softening, current 400 had won the White game and reached the reverse-color cap with a decisive reference advantage. That failure to demonstrate easier 400 remains in `teddy-published-vs-current-400-before-softening.json`. The separate earlier 400 position sample is preserved in `teddy-benchmark-400-positions-before-softening.json`; the unsuffixed `teddy-benchmark-400-positions.json` is the same historical sample, not a final rerun. `teddy-400-targeted-before-softening.json` is an additional policy inspection using its own guard scores, not an independent reference evaluation.

## Earlier floor investigation

The first prototype's deep-scored beginner policy let 1200 defeat native 1320 in both color-swapped games. Those results are kept in the `before-fix` reports. The first position run also reused identical RNG streams across every fixture, correlating oversight decisions; its means must not be used as strong calibration evidence. The actual-game RNG streams did not have that reset issue.

After the floor fix, `teddy-benchmark-positions.json` sampled 12 positions (six base positions and color mirrors), two fixture-salted seeds, and seven levels. Mean reference expected-score loss was:

| Requested level | Mean loss in this sample |
| --- | ---: |
| 200 | 0.39873 |
| 800 | 0.38206 |
| 1200 | 0.30762 |
| 1320 | 0.12575 |
| 1600 | 0.00735 |
| 2000 | 0.00694 |
| 2400 | 0.00663 |

These are engine WDL expected-score losses, not observed human win probabilities. Several adjacent-level descriptive intervals overlap zero, especially at the strong end. Quiet Italian, Queen's Gambit, isolated-pawn, and Sicilian positions supplement the promotion and sacrifice cases.

In `teddy-benchmark-after-fix-focused-games.json`, 800 won all four games against 200. Both 1200-versus-1320 games hit the ply cap with a forced mate available to 1320 in the independent final search. Neither capped game is counted as a win or draw. `teddy-benchmark-games.json` remains an alias of the original pre-fix game report, not this later focused run.

## Rating and transport regression

`engine-regression-results.json` records **37 passed, 0 failed**, completed at 11:05:14 UTC after the final v5 boundary rule. It covers both colors, typed winning/losing mate outcomes, stalemate, promotion choices, sole check escapes, alternatives while checked, a sole legal move without check, repeated-position history, the fifty-move rule, development false positives, quiet alternatives, mixed-depth/bound/duplicate UCI output, and full-strength review isolation after weakened bot searches. The earlier 10:25:54 run is preserved in `engine-regression-before-boundary-fix.json`; an intermediate one-sided-trigger run is in `engine-regression-one-sided-trigger.json`. The final rerun was limited to this existing suite because the general rating/review path changed.

The shared harness executes the shipped binary. Its identification is `Stockfish 19 Lite WASM`, with native `UCI_Elo` range 1320–3190 and one thread. The binary SHA256 is `ee4f115bdb2d32cadf96cada104a05b5ec257d7ad6f57582190b49bc71f096de`. The reference client is independent of the app parser, classifier, cache, and chooser, but uses the same binary and evaluation network. Native Stockfish weakening has internal randomness; it is not bitwise reproducible from the custom policy seed.

## Reproduce the bounded checks

From the project root:

```sh
node --experimental-strip-types scripts/verify-chess-engine.mjs --output=docs/validation/engine-regression-v6-results.json
node --experimental-strip-types scripts/verify-review-performance.mjs
node --experimental-strip-types scripts/check-move-review-queue.mjs
node --experimental-strip-types scripts/verify-c3-boundary.mjs
node scripts/benchmark-teddy.mjs --phase=positions
node scripts/benchmark-teddy.mjs --phase=games --matchups=1200:1320,200:800
node scripts/compare-published-beginner.mjs --elo=400 --baseline=96626ed944ceb2ecc64e8b95f4910b6b31a858f2
```

The comparison command defaults to that fixed v3 commit, so publishing a new HEAD will not silently change its control. The `--baseline` option/default was added after the recorded final run; it resolves to the same commit already measured, and the game logic is unchanged. Therefore the report's recorded harness-file hash predates this argument-only edit. The temporary legacy module lives under ignored `work/` and is deleted afterward. No duplicate legacy engine is shipped. Reports contain source hashes, profiles, seeds, full moves, terminal outcomes, and uncensored-versus-capped status wherever available.
