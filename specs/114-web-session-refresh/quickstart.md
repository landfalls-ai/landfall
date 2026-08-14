# Quickstart: Web Session Silent Refresh

## Automated verification

**Backend** (`apps/core-api`, mirrors spec 104's own `cli-refresh`/
`cli-refresh-org-revocation` integration suites, pointed at the new endpoint):

1. Sign in via any native path → response carries both `accessToken` and
   `refreshToken` (SC-001 precondition).
2. `POST /auth/session-refresh` with the minted `refreshToken` → 200, a NEW
   `accessToken`/`refreshToken` pair, old access token still independently
   valid until its own natural expiry (renewal doesn't revoke what hasn't
   expired yet).
3. Replay the ORIGINAL (already-rotated-away-from) `refreshToken` → 401
   `authentication_failed`, AND the rotated-to token from step 2 is now ALSO
   refused (whole-chain revocation on reuse — SC-003).
4. Org-pinned chain: bump `Organization.sessionGeneration` (simulating
   "revoke all sessions"), then attempt refresh with the still-valid-by-
   expiry refresh token → refused (SC-002).
5. Unpinned (native multi-org) chain: bump a DIFFERENT organization's
   `sessionGeneration` → refresh still succeeds (FR-005 regression guard).
6. Explicit sign-out, then attempt refresh with the same token → refused
   (SC-004).
7. Regression: `apps/core-api`'s existing `cli-refresh`/
   `cli-refresh-org-revocation` integration specs pass UNMODIFIED (SC-005) —
   run them before and after, diff the two runs.

**Frontend** (`apps/web`, unit-level, no browser needed for the dedup logic
itself — mock `fetch`/`navigator.locks`):

8. A single 401 triggers exactly one `POST /auth/session-refresh` call, then
   retries the original request once and succeeds.
9. Ten concurrent `fetchJson` calls that all 401 at once trigger exactly ONE
   `POST /auth/session-refresh` call (same-tab dedup) — assert the mock fetch
   was called once for the refresh endpoint, ten times for the retried
   original requests.
10. A failed refresh (mocked 401 from `/auth/session-refresh`) clears both
    stored tokens and lets the original error propagate — no infinite retry
    loop.

## Manual verification (live, matches how this gap was originally found)

1. Sign into `app.landfalls.ai`, open a war room, and leave the tab open and
   idle past the access token's ~1-hour lifetime (or, once implemented,
   temporarily shorten `SESSION_TTL` in a local/dev build to make this fast
   to observe).
2. Perform any authenticated action (open an artifact, post a note). It must
   succeed with no visible error and no redirect — the exact action that
   failed with `authentication_failed` earlier this session.
3. Open two tabs to the same incident, both left idle past expiry, then
   trigger an action in both within a few seconds of each other — both must
   succeed; neither should show a sign-in redirect (Edge Case 1 / R4's
   concurrency design).
4. Sign out from one tab; confirm a second tab holding the same (now-revoked)
   refresh token cannot silently refresh once its access token expires (SC-004).

## Regression check

Run `apps/core-api`'s full existing auth-adjacent suite
(`cli-handoff`, `cli-refresh`, `cli-refresh-org-revocation`, `org-signin`,
`tenant-idp`, `mcp-connector`) before and after — every one must remain
green and behaviorally unchanged, since this feature only ADDS a new
endpoint and new call-site fields, per SC-005 and the "unmodified pre-
existing suite passes" discipline used throughout this codebase's history.
