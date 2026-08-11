# Feature Specification: CLI Session Token Refresh (Seamless, OAuth2-Style)

**Feature Branch**: `104-cli-session-refresh`
**Created**: 2026-08-11
**Status**: Draft
**Input**: User description: "I want the refresh of the token to be managed seamlessly in the
background like oauth2" — following up on spec 103's fix to `landfall login`, which restored the
browser-handoff flow but left the resulting credential exactly as short-lived and un-refreshable
as it always was: a single stateless access-token JWT with a flat 1-hour expiry
(`TenantAuthService.mintCliSession`) and no refresh path. Today, once that hour is up, the only
recovery is the user noticing failures and manually running `landfall login` through a full
browser round trip again.

## Context Established During Specification

`SessionIssuer.signSession` — the access-token minter `mintCliSession` calls — is shared,
byte-identical, by every session-minting path in this codebase (magic-link, password login/
register, password-reset confirm, the tenant-OIDC callback, and the CLI handoff). Its 1-hour TTL
is deliberately uniform across all of them. This feature does **not** change that TTL or add
refresh to any of those other paths — it is scoped exactly to what the operator asked for: the
CLI's own credential, refreshed silently in the background. Widening refresh to interactive browser
sessions is a different, unscoped problem (a browser can always just redirect to sign-in again;
a CLI has no such fallback that doesn't interrupt a running script).

There is already a proven, in-repo precedent for exactly this shape: the MCP gateway's OAuth 2.1
authorization server (feature 042) mints `McpGrant` refresh tokens that are opaque, hashed at rest,
rotate on every use, and revoke the whole grant if a stale (already-rotated-away-from) token is
ever replayed (`mcp-token.service.ts`). This feature reuses that discipline for the CLI's own
session rather than inventing a second, competing refresh design.

## Clarifications

### Session 2026-08-11

- Q: Does the refresh token reuse the existing `Session` Prisma model, or get its own? → A: Its
  own new model. `Session` is not written by any session-minting path today (every one of them,
  including the CLI handoff, mints a stateless JWT and touches no `Session` row) — repurposing an
  apparently-vestigial table is a separate, riskier change than adding one new table that mirrors
  `McpGrant`'s already-proven shape.
- Q: Does a refresh silently succeed forever, or can it be cut off? → A: It can be cut off, the
  same way an org already cuts off access tokens today: the organization-wide "revoke all
  sessions" action (`Organization.sessionGeneration`, feature 043 FR-044) must also invalidate any
  outstanding CLI refresh token pinned to that organization, not just the access tokens already in
  flight. Silent, indefinite refresh with no way to force a re-authentication would be a real
  regression from today's forced-expiry-every-hour posture.
- Q: What happens to the refresh capability for a native (unpinned) CLI session — one not pinned
  to a single organization? → A: It refreshes the same way, just without a single organization's
  `sessionGeneration` to check (mirroring how the existing unpinned access token already carries no
  `tid`/`sgen` and is not subject to any one org's revocation). An organization-scoped user-removal
  (the person loses membership in one org among several) does not, by itself, invalidate an
  unpinned refresh token — that mirrors how an unpinned access token already behaves today; a
  regression here would be a new behavior this feature didn't ask for.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A long CLI session never visibly interrupts a person's work (Priority: P1)

Someone runs `landfall login` once, then works for hours or days — running `landfall note`,
joining incidents, using their coding agent's Landfall tools — without ever seeing a re-login
prompt, as long as they keep using the CLI at least occasionally within the refresh token's
validity window. The access token expiring after an hour is invisible to them: the CLI silently
exchanges it for a new one in the background before or when a command needs it.

**Why this priority**: This is the entire point of the request — the current hourly hard expiry
with no refresh path is the exact problem being fixed, and every other story in this spec exists
in service of doing that safely.

**Independent Test**: Sign in once. Wait past the 1-hour access-token expiry (or simulate it).
Run any authenticated CLI command. Confirm it succeeds with no browser prompt, and the locally
cached credential now reflects a freshly issued access token.

**Acceptance Scenarios**:

1. **Given** a signed-in CLI whose cached access token has expired, **When** the next command
   runs, **Then** the CLI silently exchanges its refresh token for a new access token and the
   command completes normally, with no visible prompt.
2. **Given** a signed-in CLI whose access token is still valid, **When** a command runs, **Then**
   no refresh call happens at all — refresh is triggered by actual need, not on every command.
3. **Given** repeated use over several refresh cycles, **When** each refresh happens, **Then** the
   locally cached refresh token is also replaced each time (rotation) — the same one is never
   reused twice.

---

### User Story 2 - A stolen or leaked refresh token is a detectable, contained event (Priority: P1)

If a CLI's cached credential file were ever copied by someone else and used, the legitimate user's
own next ordinary use of the CLI — which will present the SAME refresh token the thief already
rotated away from — is recognized as a replay of a stale token, and the whole refresh chain is
revoked immediately. Both the thief and the legitimate user are cut off, and the legitimate user
sees a clear, ordinary "please sign in again" rather than a confusing failure — a small cost
against silently letting a copied token work forever.

**Why this priority**: A refresh mechanism that trades hourly forced re-auth for months of
unmonitored, undetectable standing access on a stolen credential is a net security regression, not
an improvement — this story is what keeps it a net improvement instead.

**Independent Test**: Mint a session, refresh once (rotating the token), then attempt to refresh
again using the now-superseded (pre-rotation) refresh token value. Confirm that attempt is refused
AND that the current, valid refresh token is also revoked as a result — a subsequent refresh with
the correct current token also fails, and the CLI reports needing to sign in again.

**Acceptance Scenarios**:

1. **Given** a refresh token that has already been rotated away from (superseded by a newer one),
   **When** it is presented again, **Then** the exchange is refused AND the entire refresh chain
   (including the current, valid token) is revoked.
2. **Given** a revoked refresh chain, **When** the legitimate CLI next tries to refresh, **Then**
   it fails cleanly and the CLI falls back to prompting a fresh `landfall login`, not a confusing
   error.
3. **Given** a normal, non-replayed refresh, **When** it succeeds, **Then** the previous refresh
   token stops working immediately (single active token per chain, not a sliding window of several
   valid ones).

---

### User Story 3 - An organization-wide "revoke all sessions" actually stops a CLI from refreshing (Priority: P2)

An admin who has reason to believe a member's access is compromised (or who is offboarding them)
uses the existing "revoke all sessions" action. A CLI that member has signed in on, pinned to that
organization, stops being able to silently refresh from that moment — the same immediacy the
action already has for browser sessions and MCP grants.

**Why this priority**: Without this, "revoke all sessions" would quietly stop meaning what it
says the moment CLI refresh exists — the access token already in a script's memory would keep
renewing itself indefinitely, defeating the admin action's whole purpose. This is what makes
Story 1's silent renewal safe to ship at all, so it ships alongside it, not later.

**Independent Test**: Sign in a CLI pinned to an organization. Trigger that organization's
"revoke all sessions". Attempt a refresh. Confirm it is refused and the CLI falls back to
`landfall login`.

**Acceptance Scenarios**:

1. **Given** a CLI session pinned to one organization, **When** that organization's sessions are
   revoked, **Then** the next refresh attempt for that CLI fails, regardless of how much validity
   the refresh token would otherwise have had left.
2. **Given** the same setup, **When** the revocation has NOT happened, **Then** refresh continues
   to succeed normally — this story adds a refusal condition, it does not shorten normal validity.
3. **Given** an unpinned (native) CLI session spanning multiple organizations, **When** ONE of
   those organizations revokes its sessions, **Then** the CLI's refresh capability is unaffected —
   mirrors how an unpinned access token is already not scoped to any single organization today.

---

### Edge Cases

- What happens when the refresh token itself has expired (its own, longer-lived validity window
  has simply run out from disuse)? → Refused, same fallback as any other refresh failure: the CLI
  reports needing to sign in again, no confusing error.
- What happens when two commands run concurrently and both need to refresh at the same moment? →
  At most one exchange of a given refresh token can ever succeed (rotation + reuse detection makes
  the second one a "replay"); the CLI-side behavior for this — retry-safe queuing so a second
  concurrent command doesn't get spuriously logged out — is a CLI-implementation concern (research/
  planning), not a server-side contract change.
- What happens to `landfall logout`? → Continues to mean what it means today (clear the local
  credential) and additionally revokes the refresh token server-side, so a copy of the old
  credential file left on disk elsewhere can't keep refreshing after an explicit logout.
- What happens on a device that goes offline for longer than the refresh token's validity window
  and then comes back? → Refresh fails, falls back to `landfall login`, exactly like today's
  existing behavior when a session has expired — this feature narrows how OFTEN that happens, it
  does not promise it can never happen.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: `POST /auth/cli-handoff` MUST mint a refresh token alongside the existing access
  token, returned to the browser (and, via the existing loopback handoff, to the CLI) in the same
  response.
- **FR-002**: The refresh token MUST be opaque (not a JWT, not decodable/inspectable by the
  holder) and stored server-side only as a one-way hash, mirroring `McpGrant.refreshTokenHash` —
  a database read must never be able to reconstruct a usable token.
- **FR-003**: A new endpoint MUST let the CLI exchange a valid, current refresh token for a new
  access token AND a newly rotated refresh token in one call. The exchanged-away-from refresh
  token MUST stop working the instant the new one is issued.
- **FR-004**: Presenting a refresh token that has already been rotated away from (a replay of a
  stale token) MUST be refused AND MUST revoke the entire refresh chain, including whatever the
  current valid token is at that moment (Clarification, User Story 2).
- **FR-005**: A refreshed access token MUST carry the same authority as the one it replaces —
  same organization pin (or lack of one), same `amr` (how the person originally authenticated) —
  never wider. Refresh proves continuity of an already-established session; it is not a second
  chance to negotiate broader access.
- **FR-006**: For a refresh token pinned to one organization, refreshing MUST re-verify that
  organization's current `sessionGeneration` and refuse (as a revocation, not merely a declined
  renewal) if the organization's "revoke all sessions" action has since run (Clarification, User
  Story 3).
- **FR-007**: An unpinned (native) refresh token's ability to refresh MUST NOT depend on any single
  organization's session-generation state (Clarification) — matching how an unpinned access token
  already behaves today.
- **FR-008**: `landfall logout` MUST revoke the refresh token server-side (not merely delete the
  local credential file), so a stray copy of the old credential elsewhere cannot keep refreshing
  after an explicit sign-out.
- **FR-009**: Every mint, refresh, reuse-detected-revocation, and explicit revocation of a CLI
  refresh token MUST be captured in the existing audit trail, consistent with how `auth.cli_handoff`
  is already audited today.
- **FR-010**: The CLI (a separate public repository, `landfalls-ai/landfall-cli` — cross-repo
  follow-up, tracked but not implemented by this monorepo feature, mirroring spec 103's T041)
  MUST attempt a silent refresh whenever its cached access token is expired or about to expire,
  before running a command that needs authentication, with no visible prompt on success. It MUST
  fall back to today's `landfall login` browser prompt only when refresh itself fails.
- **FR-011**: Every refusal reason on the refresh endpoint (expired, revoked, reused, malformed,
  organization-revoked) MUST produce a uniform response shape indistinguishable to the caller —
  the specific reason lives only in the audit record and server logs, matching this codebase's
  existing uniform-authentication-refusal convention (`authentication_failed`).

### Key Entities *(include if feature involves data)*

- **CLI Refresh Chain** (new entity, mirrors `McpGrant`'s shape): one row per `landfall login`,
  holding the current refresh token's hash, the immediately-prior hash (for reuse detection), the
  organization pin (nullable, for an unpinned/native session), the owning user, the `amr` the
  original session carried, a validity window, and a revoked-at marker. Rotates in place on every
  successful refresh; never accumulates a growing history of past tokens beyond the one prior hash
  needed for reuse detection.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A person using the CLI continuously across a multi-hour or multi-day working session
  never sees a re-login prompt, as long as they use it at least once within the refresh token's
  validity window.
- **SC-002**: A replayed (already-superseded) refresh token is refused 100% of the time, and that
  refusal always revokes the entire chain — verified by an automated test, not manual inspection.
- **SC-003**: Triggering an organization's "revoke all sessions" stops that organization's pinned
  CLI refresh tokens from succeeding on their very next refresh attempt — no delay, no grace
  window.
- **SC-004**: Every refresh-token mint, rotation, reuse-detection revocation, and explicit
  revocation produces exactly one corresponding audit record — zero silent state changes to this
  credential family.
- **SC-005**: The existing (pre-feature) `landfall login` handoff and every existing
  `tenant-idp`/`cli-handoff`/`mcp-connector` integration suite continues to pass with zero
  assertions changed — this feature is additive to the credential, not a redesign of the handoff
  that produces it.

## Assumptions

- Access-token TTL stays at 1 hour, unchanged — this feature adds a refresh path around the
  existing token, it does not change the token's own lifetime or touch `SessionIssuer`'s shared
  1-hour constant used by every other session-minting path in the codebase.
- Refresh token validity window: 30 days, sliding (each successful refresh resets the window),
  matching the order of magnitude common to comparable CLI tools (e.g. cloud-provider CLIs) and
  giving "used at least a few times a month" as the practical bar for staying signed in — an
  explicit, tunable configuration value in `research.md`/`plan.md`, not hard-coded without a name.
  A person who doesn't touch the CLI for 30 straight days sees one more `landfall login`, not a
  silent failure.
- The refresh endpoint is unauthenticated by session (it authenticates the caller BY the refresh
  token itself, the same way the MCP token endpoint does) — matching OAuth2's own token-endpoint
  shape and `McpTokenService`'s already-proven pattern.
- CLI-side concurrent-refresh handling (two commands racing to refresh at once) is a CLI-repo
  implementation detail sequenced into that repo's own release, not a server-contract change this
  monorepo feature needs to solve — the server's job is just that at most one exchange of a given
  token can ever succeed, which it already guarantees by design.
