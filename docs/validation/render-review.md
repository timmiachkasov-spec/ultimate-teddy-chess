# Render edition verification — 18 December 2026

## Result and scope

The independent Next.js/PostgreSQL edition builds successfully. All four targeted suites pass. These are local production-application and browser-preview checks. They do not establish that a Render service has been provisioned or published.

| Check | Result | Evidence |
| --- | --- | --- |
| Production build | Passed after the final account-dialog deadline change | `npm run build`, Next.js 16.5.3 with webpack, Node.js 24.24.0 |
| TypeScript | Passed in the production build and the focused UI check | `npm run typecheck -- --pretty false` |
| Password, token, cookie, recovery, work limits | 13 passed, 0 failed | `render-auth-security-results.json` |
| Real production authentication + PostgreSQL | 15 passed, 0 failed | `render-auth-integration-results.json` |
| PostgreSQL persistence, rooms, migrations, photos | 19 passed, 0 failed, including an unchanged-source gate | `render-persistence-results.json` |
| Authoritative chess room rules | 22 passed, 0 failed | `render-rules-results.json` |
| Whitespace/error check | Passed | `git diff --check` |

Reports record their source hashes and timestamps. Historical Sites and engine reports remain separate; this port does not rerun or claim new Elo calibration. The engine, strength policy, and move classifier are unchanged.

## Production account and room checks

The integration suites launched the actual production Next.js server through `scripts/start-render.mjs`, including migrations before startup. Each suite used a uniquely named temporary database on real PostgreSQL 18.7 and registered its own test accounts through the production API. No hosted database, real user account, forged authentication route, or authentication mock was used.

Authentication checks cover password hashing, case-insensitive unique usernames, rollback of conflicting registration, secure cookie attributes, incorrect credentials, logout revocation, expired sessions, and account persistence after a real application-process restart. Recovery rotates the code and password and revokes older sessions. Controlled concurrent tests confirm that one code can be redeemed only once and that an already-verified old password cannot create a session after recovery commits. Session pruning and persistent atomic throttling are also exercised.

Room tests cover competing joins, simultaneous moves, legality and revision checks, durable idempotency receipts, active-game recovery after restart, both players' saved history, and authoritative checkmate/draw/resignation handling. An intentional database failure confirms that a terminal room update, its action receipt, and both history writes all roll back together. The same kind of failure test verifies atomic photo bytes/profile metadata updates. Photo signatures, the size limit, ownership, expiry behavior, and retained Teddy-game compatibility are covered.

Migration checks verify concurrent advisory locks, idempotent application, refusal of modified applied history, and rollback of failed SQL. Test-only failure triggers and fixtures existed only in disposable databases, which were dropped after each suite.

## Browser checks

The managed Next.js preview was opened with the browser-control tool. Observed behavior:

- The main page, online account gate, and Login/Create account/Recover account tabs render and switch correctly.
- The new forms use UTC usernames/passwords and a saved recovery code; there is no ChatGPT sign-in link in the account flow.
- Choosing “Play Teddy without an account” closes the account dialog and returns to the game.
- Existing local practice state and the 400 target restored. In `1.e4 Na6 2.Nc3`, the knight move received Developing / Good, with a provisional-review explanation.
- The board released immediately while grading ran, and “Your turn, Teddy!” became available after the player moved. Clicking it produced a legal `...d5` reply. Exact latency was not instrumented in this port check.

The managed preview and the command-test runtime have separate loopback namespaces. Browser account submissions could therefore not reach the disposable PostgreSQL instance; they were not attempted. The authentication and two-account room paths above were exercised over HTTP against the real production server and database in a single test process tree. Browser cookie storage over deployed HTTPS and a match across two physical devices remain deployment checks.

The final UI-only change adds a 90-second deadline for account mutations, unlocks a stalled dialog, and clearly describes uncertain registration/recovery outcomes without automatic retries. It passed type checking and the final production build. The timeout itself was reviewed in source, not measured by waiting 90 seconds in the browser.

## Deployment state

The code includes `render.yaml`, a lockfile, a Node version pin, environment placeholders, a database health endpoint, a startup migration runner, and `docs/RENDER.md`. The Blueprint requests free web and PostgreSQL plans; the database's 30-day expiry is documented.

At preparation time, neither the Render nor GitHub connection was installed, and the CLI had no authenticated GitHub account. No Render resource, paid service, or new GitHub repository was created. Publication requires those account connections and a successful deployment result with the actual Render URL.

The previously published Sites version remains unchanged at source commit `dde8edf3b3867ee9147d5083a918e62c7a1d1db8`. Its existing accounts and data have not been copied to this separate database.

## Reproduce the targeted checks

Use Node.js 24 and a disposable local PostgreSQL server. The integration harness refuses non-loopback database hosts, creates a uniquely named database, starts the production app, and removes only its own test resources. Provide `TEST_POSTGRES_URL` through a private local environment without printing it.

```sh
npm ci --include=dev
npm run build
node scripts/check-render-auth.mjs
node scripts/check-render-auth-integration.mjs
node scripts/verify-render-persistence.mjs
npm run test:rules
```

In the managed execution environment, the database and test processes were launched in the same command invocation because loopback is isolated between commands. This is a test-runtime constraint, not a production network configuration change.
