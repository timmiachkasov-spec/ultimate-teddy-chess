# UTC online play — version 7 validation

Date: 18 December 2026. Existing bot-strength and move-rating sources are unchanged from v6.

## Server and rules

- `online-rules-v7-results.json`: 22 focused rule groups passed, including both colors, king safety, special moves, promotion choice, checkmate, draws, resignation, waiting-room cancellation, repeated requests, terminal immutability, malicious action fields, and bounded history.
- `online-rooms-v7-results.json`: 17 checks passed against the built production Worker, including a source-stability gate. Tests used temporary persistent Miniflare D1 and R2 bindings, never the hosted database or managed preview database.
- The integration run preserves an existing profile and Teddy game through the appended migration, creates separate fixture accounts, races joins and moves, checks durable retries and conflicting payloads, restarts the Worker, and verifies both participants' history after draws, mate, and resignation.
- A deliberate local database trigger rejects the second participant's history save. The test verifies that the room transition, request ledger, and first save all roll back, then removes the fixture trigger and confirms that retry saves exactly two records.
- Waiting-room expiry blocks joining without declaring a winner. Existing finished history remains available.
- An independent review found a create/join consistency race: a freshly reloaded joined row could be paired with the original waiting state. The fix always serializes the persisted row's own state and was included in the tested build.

Fixture identities are injected only into the isolated harness at its trusted upstream boundary. No production debug login, alternate identity endpoint, fake guest account, or authentication bypass was added.

## Browser checks

The managed Sites preview was opened through the browser at its returned URL. The following were observed:

1. Main navigation exposes Play Teddy, Play online, My games, and the move guide.
2. The signed-out online page requires an account and explains TeddyChess, untimed play, and the 400-full-move resource limit.
3. An invitation query selects online play, displays the code, and carries that same code through the ordinary ChatGPT sign-in link's same-origin `return_to` parameter.
4. Account copy distinguishes first-time username setup from returning to the same account.
5. Switching to Teddy keeps the explicit TeddyChess mode selector and the restored local practice game.
6. Playing e4 makes the manual Teddy button available while the rating is pending. Pressing it delivers a legal ...Na6 reply, updates move history, and returns control to White.
7. Returning to online play preserves the invitation. The desktop account/invitation screen renders without clipped controls or overlapping text.

The sign-in link was inspected; an actual ChatGPT login for two real people was not completed in this browser session. Signed-in room behavior is covered by the isolated production-route tests and client lifecycle review. Physical-device network latency and mobile viewport rendering were not measured.

## Client lifecycle review

The client uses server-confirmed boards, one polling request at a time, revision checks, a synchronous mutation lock, and retained request IDs when an action response is uncertain. Polling pauses while hidden or offline and recovers on focus/visibility/network changes. Identity changes hide previous room data before effects run. A typed invitation is preserved in the URL before joining, and root navigation reads the latest selected room rather than an obsolete initial invitation.

A final read-only lifecycle pass found one recoverable case: an uncertain action from an expired room could leave a newly selected room disabled. Room-unavailable handling and confirmed room selection now both clear the obsolete pending action. The correction passed the final type check and production build. It does not change the tested server routes or rules.

## Build and migration

Type checking and the production Worker/client build passed. The local preview database was empty, so the existing migration was applied first, followed by the new append-only migration. No hosted database changes were made by the validation commands. Deployment uses the normal Sites migration pipeline.

The backend report records the exact source hashes and Worker hash tested. Later client lifecycle refinements require the final build but do not change the tested backend source. Sharing is a separate Sites audience setting; a room code does not override an owner-only Site audience.
