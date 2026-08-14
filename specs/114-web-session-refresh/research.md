# Research: Web Session Silent Refresh

## R1 — Confirming the gap, exactly

**Finding**: `SessionIssuer.signSession()` (`apps/core-api/src/onboarding/session-issuer.service.ts:43-63`)
is the single mint point for every native session — `SESSION_TTL = '1h'`, no
refresh claim, no longer-lived companion token. Every native login path calls it
(confirmed by grep: `auth.service.ts`, `password-reset.service.ts`,
`switch-organization.service.ts`, `tenant-auth.service.ts`,
`keycloak-auth.service.ts`, `invitations.service.ts`,
`incident-share.service.ts`). `apps/web/src/api/client.ts` has no refresh
concept at all — `fetchJson`/`fetchVoid` attach whatever is in
`localStorage['landfall.accessToken']` and simply throw on any non-2xx,
including a 401 from expiry. Reproduced live this session (not hypothetical):
opening a shared artifact at minute ~65 of a session returned
`{"error":"authentication_failed"}`, and reloading the SPA hard-redirected to
`/` with `?returnTo=...` — full re-authentication, mid-task.

## R2 — Reuse `CliRefreshChain`/`CliRefreshService` directly; do not create a new table

**Decision**: The web session-refresh capability is minted, resolved, rotated,
and revoked through the **existing** `CliRefreshService`
(`apps/core-api/src/tenant-idp/cli-refresh.service.ts`) and its backing
`CliRefreshChain` Prisma model (`libs/persistence/prisma/schema.prisma:461+`).
No new table.

**Rationale**: Read `CliRefreshChain` in full — every field
(`userId`, `tenantId?`, `amr`, `sgen?`, `refreshTokenHash`,
`previousRefreshHash?`, `expiresAt`, `createdAt`, `lastUsedAt?`, `revokedAt?`)
is already exactly what a generic native-session refresh chain needs; there is
**zero** CLI-specific field (no device label, no CLI version, no redirect URI —
nothing that assumes a CLI caller). `CliRefreshService.mint()` already takes a
plain `{userId, tenantId?, amr?, sgen?}` — a web login call site can call it
exactly the way `mintCliSession` already does, as just another caller of a
generic mechanism. Duplicating this into a byte-identical `WebRefreshChain` /
`WebRefreshService` would be precisely the "second, parallel version of the
same mechanism" this codebase's own conventions warn against elsewhere (spec
113's FR-007, phrased for a different feature but the same principle) — same
reuse-detection logic, same rotate-on-use invariant, same audit shape, just
copy-pasted for no functional reason.

**Distinguished from spec 104's own precedent** (spec 104 deliberately did
NOT reuse feature 042's `McpGrant` table for its refresh chain, despite a
structurally similar rotate-on-use idea): `McpGrant` is OAuth-2.1-grant-shaped
— client-bound, scope-bound, tied to RFC 7591 dynamic client registration —
a genuinely different entity with different fields and a different protocol
context. `CliRefreshChain` and a hypothetical `WebRefreshChain` would instead
be **100% structurally and semantically identical**: both are "a native
Landfall session's own renewal capability," differing only in which client
happens to call it. That is not the same situation 104 faced, so departing
from that precedent here is the correct call, not an inconsistency with it.

**What changes, and what deliberately does not**: `CliRefreshService`,
`CliRefreshChain`, and the config var `CLI_REFRESH_TOKEN_TTL` keep their
existing names — a rename was considered and rejected as unforced churn (no
external contract references the Prisma model name; only a doc-comment
correction is needed to note the widened scope, which is far lower risk than
renaming a table spec 104's own passing test suite already references
throughout). The **existing** `POST /auth/cli-refresh` endpoint is untouched
byte-for-byte (regression, per spec.md SC-005) — the CLI keeps calling
exactly what it calls today. A **new**, honestly-named endpoint,
`POST /auth/session-refresh`, is added for the web SPA, backed by the exact
same `CliRefreshService.refresh()`/`resolveRefreshToken()` methods — avoiding
the confusing alternative of a browser calling something literally named
`cli-refresh`, while still sharing 100% of the underlying logic (zero
duplicated business logic; the two controllers are thin, near-identical
adapters over one shared service, mirroring how `cli-refresh.controller.ts`
is already a thin adapter today).

## R3 — Web login call sites mint a refresh token alongside the access token

Every one of the 8 confirmed `setAccessToken(` call sites
(`LoginForm.tsx`, `RegisterForm.tsx`, `ResetPasswordConfirmForm.tsx`,
`OrgSwitcher.tsx`, `SwitchOrgMenu.tsx`, `SsoCompletePage.tsx`,
`RedeemSharePage.tsx`, `invitations/AcceptInvite.tsx`) corresponds to a
backend path that already calls `SessionIssuer.signSession()`. Each of those
backend paths additively calls `CliRefreshService.mint({userId, tenantId,
amr, sgen})` right alongside the existing `signSession()` call (exactly
mirroring `mintCliSession`'s own existing shape) and returns the new
`refreshToken` in the response body next to the existing `accessToken`. No
response shape is removed or renamed — this is additive on every one of
these endpoints, so any consumer not yet updated to read the new field is
unaffected (FR requires nothing of API consumers that don't opt in).

## R4 — Frontend: one storage helper, one refresh trigger, and the concurrency hazard this MUST resolve

**Storage**: `apps/web/src/api/client.ts` gains `landfall.refreshToken`
alongside the existing `landfall.accessToken` key, and a new `setSession({
accessToken, refreshToken })` convenience helper that writes both. Each of
the 8 call sites changes one line (`setAccessToken(result.accessToken)` →
`setSession(result)`) — mechanical, not logic-bearing.

**Trigger**: `fetchJson`/`fetchVoid` — the ONE shared chokepoint every domain
module already calls — gain: on a 401, if a stored refresh token exists,
attempt exactly one `POST /auth/session-refresh`, and on success store the
new pair and retry the ORIGINAL request once before surfacing any error. On
refresh failure, clear both tokens and let the original 401 propagate exactly
as it does today (the existing redirect-to-sign-in behavior is UNCHANGED —
only now reached when refresh genuinely cannot succeed, e.g. an actually
revoked or expired chain, not merely an expired access token).

**The concurrency hazard this design must not introduce** (spec.md's first
Edge Case, "two tabs notice expiry around the same moment," made concrete by
reading `CliRefreshService.resolveRefreshToken()`): the refresh token is
**single-use** — a second `refresh()` call presenting the same
already-rotated-away-from token is `resolveRefreshToken`'s **reuse-detected**
path, which revokes the ENTIRE chain as a side effect. If two near-simultaneous
requests in the SAME tab both hit a 401 and both independently call refresh
with the same stored token, the second call would revoke the very chain the
first call just successfully rotated — a self-inflicted lockout, not a
security event, and exactly the failure mode spec.md's edge case says must
not happen.

**Resolution — two layers**:
1. **Same-tab**: a module-level in-flight promise in `client.ts`. The first
   401 to arrive starts the refresh call and stores the pending promise;
   every other concurrent caller in the same tab awaits that SAME promise
   instead of starting a second one. Zero new dependency — plain JS.
2. **Cross-tab**: the Web Locks API (`navigator.locks.request(...)`,
   supported in every browser this product already targets — Chrome/Edge/
   Firefox and Safari 16.4+ — zero new dependency) serializes the refresh
   across every tab of the same origin. Inside the lock, **re-read the
   stored access token first** — if another tab already refreshed while this
   one was waiting for the lock, the stored token is already fresh and no
   network call is made at all (double-checked locking, avoiding a second,
   redundant rotation even in the successful case). Recorded, not hidden:
   in a browser without Web Locks support, only the same-tab dedup applies —
   a genuine multi-tab simultaneous race in that case could trigger one
   avoidable full-chain revocation, which self-corrects via a normal
   re-login and is not a security gap (the reuse detection did its job
   correctly; it just cost an avoidable logout). This is an accepted,
   explicitly-recorded limitation, not an oversight.

## R5 — Sign-out revokes the chain server-side

The web app's existing sign-out action must call
`CliRefreshService.revokeByRefreshToken()` (already generic, already used by
the CLI's own logout) with the stored refresh token, then clear both tokens
client-side — mirroring the exact shape spec 104 already proved for
`landfall logout`. The web app's current sign-out call site needs to be
located during planning (Phase 1) to confirm whether it already hits a
backend endpoint that can be extended, or needs a new thin one; either way,
zero new revocation LOGIC is introduced — only a new caller of the existing
`revokeByRefreshToken`.

## R6 — Constitution & buy-vs-build

No new dependency (Principle I) — the Web Locks API is a browser built-in
already broadly supported; the entire backend mechanism is reused, not built.
No new event type. One additive Prisma nullability consideration only if
`amr`/`sgen` semantics need a web-specific default — resolved in plan.md by
confirming the same defaults `mintCliSession` already uses apply unchanged.
No change to tenant isolation (Principle II) — `sgen` re-verification and the
unpinned/pinned distinction are inherited byte-for-byte from the already-
audited `CliRefreshService.refresh()`, not re-implemented. No change to
Principle V (human-in-the-loop) — this is pure session plumbing, no agent or
automation surface.
