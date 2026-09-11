# Research: Landfall Edge Organization Sign-In & Dashboard

**Feature**: `specs/20260911-153730-org-signin-dashboard/spec.md`
**Purpose**: Resolve every open design question the spec deliberately deferred to planning — chiefly
the credential/scope decision for org-wide data — against the live source, not assumption.

All findings below are grounded in three source-verified research passes against this repo (paths,
symbols, and line-level facts cited throughout), one targeted grep for the postmortem data model, and
a full senior design review (2026-09-11, a more capable model, source-verified against this same
repo). **Revision note**: that review found 7 must-fix errors and 12 minor issues in the first draft of
this document — every finding is folded into the text below (not just listed), and each correction is
marked `[REVIEWED]` where it materially changed a decision. See the bottom of this file for the review's
own verdict on what it confirmed outright.

---

## R1: What credential should Edge use for org-wide sign-in?

**Decision**: No new credential *mechanism*. Wire up the existing, unused `signIn()` browser-handoff in
`apps/edge/src/daemon/control-plane/auth.ts`, which already calls the shipped `/auth/cli-handoff` +
`/auth/cli-handoff/poll` pair — and that pair already mints a **plain account/org session**, not an
incident-scoped one. This is the single most load-bearing decision in this plan — the senior review
independently re-verified every line/symbol cited below against live source and confirmed it in full.

**Rationale**: Reading the actual mint path (not the doc comments) shows the flow is already the right
shape:

- `POST /auth/cli-handoff/poll` (`apps/core-api/src/tenant-idp/cli-handoff.controller.ts:109`) redeems
  the nonce and calls `TenantAuthService.mintCliSession()`
  (`apps/core-api/src/tenant-idp/tenant-auth.service.ts:411`), which delegates to
  `SessionIssuer.signSession()` (`apps/core-api/src/onboarding/session-issuer.service.ts:39-63`) — the
  **exact same session minter the web app itself uses**.
- The resulting token carries `sub`, `email`, `amr`, optional `tid` (org pin — present only if the
  authorizing browser session was itself pinned), optional `sgen`. **No `aud` claim, no `edge` claim.**
- This is a *different* credential from the one `specs/20260831-105509-landfall-edge/contracts/
  control-plane.md` §1 and `EdgeShareService.redeem()` (`apps/core-api/src/edge/edge-share.service.ts:
  141-220`) describe — that one is `aud: landfall-edge`, `edge:{slug,incidentId}`, 8h, minted only by
  redeeming a `/j/<code>` short-link ticket. The two credential families already coexist in the shipped
  system and serve different purposes: the short-link ticket → 8h incident session is for a
  single-incident guest/member joining one war room by link (untouched by this feature, per the spec's
  explicit out-of-scope). The browser-handoff → plain session is for "sign in as yourself," exactly
  what User Story 1 needs.
- `specs/20260831-105509-landfall-edge/research.md:1457` already flagged this seam ("reuse
  `SignalsProxyGrant` as-is or generalize it to an `EdgeSessionGrant`... do not create a second
  parallel grant table") as unresolved — this research resolves it: **do not generalize the incident
  ticket grant at all**. The plain session `signIn()` already obtains is the right credential family;
  the two must stay separate, not merged.
- An unpinned session (no `tid`) legitimately "spans every organization the user belongs to"
  (`session-issuer.service.ts:20-24`) — this is exactly the substrate FR-006a's org-switching needs:
  one session, one active org pin at a time, switchable without re-authenticating from scratch when
  the target org's auth method allows it (see R6).
- **`[REVIEWED]` naming correction**: this feature's own local session type must **not** reuse the name
  `EdgeSession` — that identifier is already taken by `control-plane/auth.ts:88-96`'s
  `{accessToken, refreshToken?, expiresAt?}` interface (the raw handoff-poll response shape, which this
  feature builds directly on and extends). The *incident-scoped* credential's actual type name in code
  is `EdgeSessionGrant` (`control-plane/client.ts:70-79`, whose own doc comment reads "the SHIPPED
  8-hour edge session (`aud: landfall-edge`…)"). Everywhere this document and its siblings need to refer
  to "the new org-wide session held by the daemon," the name is **`OrgSession`** — deliberately distinct
  from both `EdgeSession` (the handoff-poll wire shape it's built from) and `EdgeSessionGrant` (the
  untouched incident credential) so no document or task description can conflate the three. See R4 and
  data-model.md §1 for the concrete shape.
- **`[REVIEWED]` new wiring this decision requires, not previously listed**: `signIn()`'s
  `SignInOptions` (`control-plane/auth.ts:99-108`) requires a `webBase` (the URL to open `/cli-auth`
  against) and an `openBrowser(url)` callback. Today, `DaemonOptions`
  (`apps/edge/src/daemon/main.ts:125-193`) carries `apiBase`/`realtimeUrl` but **no `webBase`**, and no
  `openBrowser` implementation exists anywhere in `apps/edge/src` outside `auth.ts`'s own parameter
  declaration. This is genuinely new, small code, not existing wiring: (a) add `webBase` to
  `DaemonOptions`, sourced the same way `apiBase` already is (an env var, `LANDFALL_WEB_BASE`, mirroring
  `LANDFALL_API_BASE`'s existing convention); (b) implement `openBrowser` as
  `execFile('/usr/bin/open', [url])` (macOS-only, matching this codebase's existing `execFileSync`-only,
  never-a-shell discipline used elsewhere in the daemon, e.g. `mirror/crypto.ts`'s Keychain calls) —
  the daemon process cannot assume Electron's `shell.openExternal` is available to it (`ELECTRON_RUN_AS_
  NODE=1`).

**Alternatives considered**:
- *Widen `aud: landfall-edge` to also carry org-wide scope*: rejected. That token's entire design
  (control-plane.md §1, `EdgeShareService`) is deliberately single-incident and single-use-ticket
  derived; widening it would blur an already-audited security boundary (control-plane.md §7
  distinguishes "ORG-WIDE" admin-session writes from "one-incident" edge-ticket scope as a **deliberate**
  boundary) for no benefit, since a correct credential already exists one call away.
- *Mint a brand-new `aud: landfall-edge-org` token type*: rejected as unnecessary build — the plain
  session already has the right shape and the right minting code path, and Principle I (buy/adopt over
  build) argues against a third credential family when the second one already fits.

---

## R2: How should the session stay "long-lived (weeks)" per FR-003?

**Decision**: Reuse `CliRefreshService` exactly as-is, behind a **third "thin, honestly-named sibling"**
endpoint pair — `POST /auth/edge-refresh` and `POST /auth/edge-logout` — following the precedent already
established twice. Re-verified line-for-line by the senior review with no corrections.

**Rationale**:
- `CliRefreshService` (`apps/core-api/src/tenant-idp/cli-refresh.service.ts`) already serves both the
  CLI (`POST /auth/cli-refresh`, `cli-refresh.controller.ts:25`) and the web app (`POST
  /auth/session-refresh`, `session-refresh.controller.ts:33` — its own header comment literally reads
  "A thin, honestly-named sibling of `cli-refresh.controller.ts`", not a rename). A third sibling for
  Edge is exactly this codebase's established pattern for adding a new client to shared refresh
  infrastructure, not a new mechanism.
- Refresh-token TTL is `CLI_REFRESH_TOKEN_TTL`, default **2,592,000 seconds = 30 days**
  (`libs/config/src/config.schema.ts:115`) — squarely inside FR-003's "on the order of weeks" and
  SC-002's "every normal working day" requirement, with zero new configuration needed.
- Rotation + reuse detection (`resolveRefreshToken()`, `cli-refresh.service.ts:90-115`) and org-pin
  revalidation against live `sessionGeneration` on every refresh (lines 144-151) come for free — this is
  exactly what makes "sign out on one machine has zero effect elsewhere" (SC-005) and "revoked access
  signs the user out" (FR-011) already true of the mechanism, not new work this feature has to invent.
- Access-token TTL stays 1 hour (`SESSION_TTL`, `session-issuer.service.ts:8`) — the daemon refreshes
  quietly in the background well before expiry, matching FR-003's "refresh quietly while the app is in
  active use."
- **`[REVIEWED]` note, not a decision change**: `TenantAuthService.mintCliSession()` already returns a
  `refreshToken` on every path (`tenant-auth.service.ts:433-446`), so the *very first* sign-in
  (`/auth/cli-handoff/poll`'s response) already bootstraps the refresh chain — `POST /auth/edge-refresh`
  is only needed for every call *after* the first, not for initial mint.

**Alternatives considered**:
- *A longer-lived access token issued directly to Edge*: rejected — would special-case Edge's token TTL
  outside the shared `SessionIssuer`, adding a second TTL policy to reason about for no gain over the
  existing refresh-chain design.
- *Re-run `signIn()`'s full browser-handoff on every expiry*: rejected — defeats FR-003 and SC-002
  outright (re-authentication every session), and ignores infrastructure that already solves this for
  two other clients.

---

## R3: Where does the daemon keep this credential?

**Decision `[REVIEWED — corrected]`**: A **new** Keychain-backed store class, sharing the daemon's
existing `execFileSync('/usr/bin/security', …)` convention and service name (`ai.landfalls.edge`), but
**not** a literal extension of `KeychainMirrorKeyStore` as first drafted.

**What the senior review corrected**: `KeychainMirrorKeyStore` (`apps/edge/src/daemon/mirror/crypto.ts`)
is hardwired to a 32-byte secret — `read()` returns `undefined` for anything whose decoded length isn't
exactly `KEY_BYTES` (lines 121-124), `write()` is `private`, and the only public surface is
`getOrCreateKey(): Buffer` (generate-if-absent; no delete). A variable-length bearer refresh token
cannot go through this class unmodified, and sign-out (FR-007) needs to *delete* the stored credential,
which this class has no method for. The file's own comment describing a `safeStorage`-backed panel-side
alternative is **aspirational, not shipped** — a repo-wide grep found `safeStorage` only in that
comment's prose, never in working code; today there is exactly one real implementation
(`KeychainMirrorKeyStore`) plus an in-memory test double.

**Revised design**: a new class, `KeychainCredentialStore` (or similar), living beside
`KeychainMirrorKeyStore` in `apps/edge/src/daemon/mirror/crypto.ts` or a new sibling file, sharing the
same `KEYCHAIN_SERVICE = 'ai.landfalls.edge'` and the same `execFileSync`-only, never-a-shell
implementation pattern, but with its own account key (`org-session-refresh-token`, distinct from
`mirror-encryption-key`) and a public `read()` / `write(value)` / `delete()` surface sized for an
arbitrary string secret, not a fixed 32-byte key. This is a new, small class following a precedented
*pattern* (OS Keychain via `/usr/bin/security`, never a shell, fail-closed on unavailability) — not code
reuse of the existing class.

- The access token itself follows the *existing* edge-session convention exactly: **in-memory only** on
  the daemon instance, re-derived from the Keychain-held refresh token on daemon startup and silently
  refreshed thereafter. The refresh token is the only thing that needs to survive a restart. (See R4 for
  exactly which in-memory field holds it — this was also corrected by the review.)

**Alternatives considered**:
- *Plain file, `0600`, matching the Go CLI's `~/.config/landfall/credentials.json`*: rejected as a step
  down in protection from a mechanism the daemon already uses for a comparable secret (the mirror key);
  no reason to introduce a weaker pattern for a new secret when a stronger one is one line away.
- *Store nothing, require sign-in every daemon restart*: rejected — directly violates FR-003's "remember
  a signed-in user across restarts."

---

## R4: How does the panel see org data without ever holding a token?

**Decision**: Extend the daemon's already-precedented "call core-api over HTTPS, return JSON over the
socket" pattern — currently used only by the MCP-tool-server caller — to a new panel-callable verb
category, **`ORG_VERBS`**.

**Rationale**:
- `protocol.ts:267` already defines `TOOL_VERBS` (`search`, `contribute`, `signals.catalog`,
  `signals.query`) as network reads/writes the daemon performs on a caller's behalf via
  `ControlPlaneClient` (`apps/edge/src/daemon/control-plane/client.ts`), and line 251-253 states in so
  many words that neither is panel-callable — gated to the MCP tool-server process
  (`apps/edge/src/mcp-serve/main.ts`) instead. The underlying mechanism (`ControlPlaneClient.request()`,
  bearer header attached from an in-memory token closure, `ControlPlaneUnreachableError` vs
  `ControlPlaneHttpError` distinction for graceful degradation) already exists and is fit for purpose —
  it is the mechanism FR-010's "show stale data when unreachable" needs, verbatim.
- **`[REVIEWED]` correction — a second `ControlPlaneClient` instance is required, not a shared one**:
  today `ControlPlaneClient` is constructed in exactly two places, both room-scoped — once inside the
  `join` verb handler (unauthenticated, `daemon/main.ts:1062`), and once inside `joinRoom`
  (`daemon/main.ts:1381`, whose token closure reads `this.accessToken` — the field at
  `main.ts:276`, which is the 8-hour **incident** session set by `joinRoom` at `main.ts:1380`). There is
  no room-independent client today. `OrgSession`'s access token (R1/R3) must live on its **own** field
  (e.g. `private orgAccessToken?: string`, distinct from `accessToken`) and its own `ControlPlaneClient`
  instance, constructed independently of any incident join, with a token closure reading
  `this.orgAccessToken`. Conflating the two — which the first draft of `data-model.md` did, by pointing
  at `main.ts:276` as the field the new session "mirrors" — would make signing in to an org silently
  overwrite (or be overwritten by) whatever incident session is separately active, breaking FR-008 and
  the spec's own "signed in while mid-incident via a link" edge case. Corrected in data-model.md §1.
- **`[REVIEWED]` correction — `ORG_VERBS` is not room-gated, unlike `TOOL_VERBS`**: every existing
  `TOOL_VERBS` handler assumes a room is already joined — `us7-daemon-verbs.spec.ts:91` asserts the
  daemon "refuses every tool verb before a room is joined." `ORG_VERBS` is the opposite: it must work
  with **no** room joined at all (a user should be able to sign in and see the dashboard without ever
  joining an incident). This means `ORG_VERBS` follows `TOOL_VERBS`'s *transport* precedent (outbound
  HTTPS, proxied result over the socket) but explicitly does **not** inherit its room-joined
  precondition — implementation must add an equivalent guard/test asserting the opposite
  (`ORG_VERBS` work with no room joined), not assume the existing room-gate check applies.
- **`[REVIEWED]` correction — two allow-lists, not one, plus an exact-match test**: `apps/edge/src/
  panel/main.ts:314` builds its preload bridge as `new Set([...READ_VERBS, ...WRITE_VERBS,
  ...LIFECYCLE_VERBS])`, but `apps/edge/src/panel/preload.ts:43-47` independently builds its **own**
  `ALLOWED` set from the same three constants — both need `...ORG_VERBS` added, not just `main.ts`. In
  addition, `apps/edge/test/panel-surface.spec.ts:168` hard-asserts the exact source expression
  `/\[\.\.\.READ_VERBS, \.\.\.WRITE_VERBS, \.\.\.LIFECYCLE_VERBS\]/` against `panel/main.ts`'s literal
  text — this test must be updated in the same change, not left to break.
- **`[REVIEWED]` correction — `Aged<T>`'s `asOfSeq` doesn't fit org-wide data**: `protocol.ts:426-432`
  defines `asOfSeq: number` as a **timeline cursor** — meaningful for one incident's event log, not for
  an org-wide list with no timeline. Org verbs need a sibling envelope, not literal `Aged<T>`: a
  timestamp-based `AgedOrg<T> = { value: T; fetchedAt: string; freshnessMs: number; stale: boolean }`,
  serving the same purpose (FR-010's staleness marking) without a `seq` that doesn't exist for this
  data. See data-model.md §2 and `contracts/edge-org-verbs.md` for the corrected shape.
- **`[REVIEWED]` note on the forbidden-verb list**: `protocol.ts:298` lists `'session'` in
  `FORBIDDEN_VERBS`. The dotted verb name `org.session` (contracts/edge-org-verbs.md) is a distinct
  string and passes today's exact-match check, but `protocol.ts`'s own documented rule is that any
  widening of what's allowed near a forbidden name needs its rationale recorded in the same place —
  implementation should add a one-line comment on `FORBIDDEN_VERBS` (or the new `ORG_VERBS` block)
  explaining why `org.session` is fine despite the bare `session` prohibition (it is never the panel
  receiving a session/token — see the hard invariant below), rather than relying on the exact-match
  check passing silently.
- Every value returned to the panel keeps flowing through the (corrected) `Aged`-style envelope so
  "stale, clearly marked" (FR-010) is structural, not a new convention invented for this feature. The
  hard invariant is unchanged and re-verified: **no `ORG_VERBS` response ever includes `accessToken`,
  `refreshToken`, or any other credential material** — every response is a display-shaped summary the
  daemon derives from its own, panel-invisible `OrgSession` state.

**Alternatives considered**:
- *Give the panel a scoped, read-only token directly*: rejected outright — contradicts the shipped
  contract (`contracts/panel-daemon-ipc.md`: "No verb returns a token or credential", line 194; panel
  authenticates to daemon by filesystem permission only) and this session's own binding directive that
  org-wide data must keep flowing through the daemon as a proxy.

---

## R5: Org-wide dashboard data — what already exists, what's new

Reusing the existing, OpenFGA-gated pattern used by `IncidentsController`/`ScribeController`
(`@UseGuards(SessionAuthGuard, PoliciesGuard)` + `@RequirePermission('member', {objectType:
'organization', param: 'slug'})`, verified at `incidents.controller.ts:54-56`) is the target shape for
every new org-wide route this feature adds, matching FR-006's "must match exactly what that user can
see in the web app" requirement precisely, since that's the same guard stack the web app's own
incident/postmortem reads already go through.

| Dashboard need | Status | Detail |
|---|---|---|
| **Incidents list** | **Exists — reuse directly.** | `GET /o/:slug/incidents` (`apps/core-api/src/incidents/incidents.controller.ts:90`), already OpenFGA `member`-gated, already tenant-wide keyset-paginated. No new backend work. |
| **Postmortems list** | **Gap — new endpoint.** | See R5a below — corrected after the senior review found the first-draft design invented a status value with no backing event. |
| **Team/member directory** | **Gap — new endpoint.** | See R5b below — corrected after the senior review found the first-draft response shape exceeded the spec's own stated scope. |
| **Active org list + switch** | **Exists — reuse directly.** | `GET /me/organizations` (`apps/core-api/src/onboarding/me.controller.ts:45`) and `POST /auth/switch-organization` (`apps/core-api/src/auth/auth.controller.ts:60`, `SwitchOrganizationService.switchTo()`) already implement exactly FR-006a's "one active org, explicit switch." See R6 for the desktop-specific adaptation this needs. |

**`[REVIEWED]` on authorization reasoning for II (security)**: `libs/auth/src/policies.guard.ts:72`
defines `EDGE_SATISFIABLE_RELATIONS = new Set(['member'])` — meaning a redeemed `/j/<code>` guest
ticket *can* satisfy an OpenFGA `member` check in principle. The new org-wide routes stay safe from a
guest ticket regardless, but for a more precise reason than "OpenFGA-gated" alone: `SessionAuthGuard`
(`session-auth.guard.ts:170-177`) separately refuses any edge-scoped principal whenever the route's
`incidentId`/`id` param doesn't match the token's own scoped incident — and the new org-wide routes
(`/o/:slug/postmortems`, `/o/:slug/members`) have neither param, so an edge-ticket principal is refused
before the OpenFGA check is even reached. Implementation should add an explicit test asserting a guest
edge-ticket token is refused on both new routes, rather than relying on this interaction implicitly.

### R5a: Postmortems list — corrected design

**`[REVIEWED — corrected]`**: the first draft invented a `"finalized"` status with no backing event.
The actual postmortem event vocabulary in this codebase is a single entry:
`SCRIBE_EVENT_TYPES = { drafted: 'scribe.postmortem.drafted' }` (`libs/scribe/src/types.ts:367-369`,
emitted by `draftedEvent`, `libs/scribe/src/postmortem.ts:754`) — **no finalize/publish event exists
anywhere**, and the event prefix is `scribe.postmortem.*`, not the bare `postmortem.*` the first draft
used.

**Revised decision**: `postmortemStatus` is a nullable string with exactly one non-null value today,
`"draft"`, set the first time a `scribe.postmortem.drafted` event appears on an incident's timeline
(folded the same way every other `IncidentMetrics` column already is). A "finalized"/published state is
real future product surface but does not exist in this codebase yet — adding it here would be new
timeline vocabulary and a bigger change than "an additive column," out of this feature's scope. The
dashboard's postmortems list therefore shows "has a draft postmortem, last updated at ___" rather than
a draft/finalized distinction; this still fully satisfies FR-004's "postmortems" requirement — the spec
never asked for a finalize concept, only for postmortems to be visible.

**`[REVIEWED]` blast radius, not previously listed**: adding a folded `IncidentMetrics` column touches
more than the Prisma schema. Concretely: `computeIncidentMetrics` and the `IncidentMetrics` type in
`libs/org-metrics/src/{metrics,types}.ts`; `apps/core-api/src/incidents/incident-metrics.store.ts`'s
`toRowData`/`toLibraryMetrics` (documented as required *exact inverses* of each other, FR-005);
`IncidentsService.computeRollup` (`incidents.service.ts:1050-1068`); a new Prisma migration (last
shipped is `0057`); `libs/org-metrics/test/{metrics,rollup}.spec.ts`; and, critically, **a backfill**.
`refreshProjections`-style folding only runs on a fresh timeline append — without a one-time backfill
job, every *historical* incident's already-drafted postmortem would be invisible on the new list until
its timeline happens to receive a new event. `/speckit-tasks` must include this backfill as an explicit
task, not assume it falls out of the column addition for free.

### R5b: Team/member directory — corrected design

**`[REVIEWED — corrected]`**: the first draft's response shape (`{userId, displayName, email, role}`)
both exceeded the spec's own stated scope and reversed a deliberate narrowing already present in this
codebase. `spec.md`'s own Assumptions section defines "team/member directory" as "who is in the
organization and their role" — not email. `organizations.controller.ts:29-33`'s existing `GET
/o/:slug/admins` route deliberately "exposes names only," on purpose. The revised `GET /o/:slug/members`
response drops `email` to match both the spec's own wording and this existing precedent:

```
{ userId, displayName, role }
```

`displayName` is nullable on the `User` model (`schema.prisma:307`) — implementation needs an explicit
fallback (e.g. falling back to a redacted/local-part-only form, never the raw email, consistent with
dropping email from the response entirely). `role` is not a flat column — it's resolved via
`roleId → Role.key` (`schema.prisma:492`, the same join `org-admin.ts:62` already performs for the
admins route) — the new endpoint reuses that exact resolution, not a new one.

---

## R6: Multi-organization switching on a desktop app (FR-006a, SC-007)

**Decision `[REVIEWED — corrected]`**: For the compatible-auth case, call `POST
/auth/switch-organization` as originally planned. For the case where the target org requires a
different, incompatible auth branch, **the "reuse the poll" idea from the first draft does not work as
stated** and is replaced with a verified-safe alternative below.

**What the senior review corrected**: `SwitchOrganizationService.switchTo()`
(`apps/core-api/src/auth/switch-organization.service.ts:46-103`) does have the two outcomes the first
draft described (in-place re-mint at lines 71-86; a `startUrl` at lines 88-102) — but a **third**
outcome also exists and was missed: `startUrl` can itself be `undefined` when the resolver has no
sign-in path to offer at all (lines 96-102, "sign-in is unavailable for that organization") — the daemon
must handle this as a clear, terminal "can't switch to that org from here" error, not assume a URL is
always present.

More importantly, the first draft's plan for the `startUrl` case — "open it in the system browser, poll
`/auth/cli-handoff/poll` again" — cannot work: a pollable grant only exists because the browser POSTs
`/auth/cli-handoff` **with the nonce** (`cli-handoff.controller.ts:88-96`), and the only page that does
that is `/cli-auth` (`apps/web/src/features/auth/CliAuthHandoff.tsx`) — `startUrl` (an SSO start route)
never visits that page or stores a grant, so a poll against it would simply time out. Compounding this,
even routing through `/cli-auth?nonce=…&org=<slug>` instead does not reliably switch orgs either:
`mintCliSession` gives `inheritedTid` (the org the browser session is *already* pinned to) strict
precedence over an explicit `orgSlug` query param (`tenant-auth.service.ts:392-409`) — so if the user's
default browser is currently signed into org A's web session, a fresh `/cli-auth?org=B` handoff can
still come back pinned to A.

**Revised decision**: on the `startUrl` outcome, the daemon runs a **fresh `signIn()` cycle** (new
nonce, opening `/cli-auth?nonce=…&org=<slug>` — the CLI's own `--org` flag, per
`external/landfall-cli/internal/auth/login.go:119-129`, already threads this exact query param, so this
is a precedented, not invented, URL shape) rather than trying to resume the switch endpoint's own
`startUrl`. Because `inheritedTid` precedence means this can legitimately still come back pinned to the
wrong org when the browser already carries a session elsewhere, the daemon **verifies the result**:
after the fresh handoff completes, compare the returned session's `tid`/org against the requested
`slug`; on a mismatch, surface a clear, actionable message ("your browser is still signed in to
`<org A>`; switch it to `<org B>` first, then retry") rather than silently activating the wrong org.
This is a real, honestly-scoped limitation of the underlying browser-session-pin design, not swept
under a false claim of a clean mechanism — and it fails safe (a mismatch is surfaced, never silently
accepted).

**`[REVIEWED]` note, not previously listed**: a successful re-mint (either outcome) issues a **new**
refresh chain (`switch-organization.service.ts:79-85`), so on any successful switch the daemon must
swap its Keychain-held refresh token for the new one and let the old chain lapse — this is a concrete
step the daemon's switch handler needs, not implicit in "call the endpoint."

**Alternatives considered**: *Build a bespoke org-switch flow for Edge*: rejected — the existing
service's outcomes already cover every case a desktop client needs once the `startUrl` case is routed
through a fresh handoff (above) instead of an unworkable poll-resume; the genuinely new work is that
routing plus the mismatch check, not a new backend mechanism.

---

## R7: Settings — launch at login and persistence (FR-009, US3)

**Decision**: Two separate, already-distinguishable things, kept separate:

1. **The daemon's own LaunchAgent self-registration** (`apps/edge/src/panel/self-register.ts`) stays
   exactly as it is — unconditional, invisible infrastructure required for the daemon to exist
   independently of the panel process on a DMG install with no postinstall script. It is **not** the
   user-facing "launch at login" preference FR-009 describes, and this feature does not add a toggle
   for it — turning it off would break the app (no daemon, nothing works).
2. **The user-facing "launch at login" toggle** governs the **panel/GUI app itself**, via Electron's
   standard `app.setLoginItemSettings({ openAtLogin })` API. The senior review re-verified this with a
   broad grep across `apps/edge/src`, `apps/edge/test`, and `deploy/` — zero hits for
   `setLoginItemSettings`/`getLoginItemSettings`/`openAtLogin` anywhere — confirming this really is
   unused today, not merely under-documented.

**Persistence**: the panel currently has exactly two narrow, single-purpose persistence points —
`localStorage`'s `landfall-edge:first-run-complete` flag (`apps/edge/src/panel/ui/App.tsx:96-111`) and
`windowStatePath()`'s `window-state.json` under `app.getPath('userData')` (`apps/edge/src/panel/
main.ts:62-115`) — but no general settings store, both re-verified exact by the senior review. This
feature adds the first one: a small `settings.json` under the same `userData` directory (matching
`windowStatePath()`'s existing pattern exactly: `mkdirSync` + `writeFileSync`, fail-soft, validated on
read), holding `{ launchAtLogin: boolean }` at first (extensible for future machine-level preferences
named in FR-009, e.g. tray visibility, update channel — out of this feature's explicit scope beyond
launch-at-login, which is the only OS preference the spec names as a concrete minimum).

**Alternatives considered**: *A settings framework/library (e.g. `electron-store`)*: rejected per
Principle I read narrowly — the existing `windowStatePath()` pattern already solves this exact problem
(a small JSON file under `userData`, fail-soft) with zero new dependencies; introducing a library for a
single boolean would be build-over-reuse for no benefit.

---

## R8: Detecting expiry/revocation while the dashboard is open (FR-011)

**Decision**: The daemon detects this the same way `ControlPlaneClient` already distinguishes failure
modes — a 401/expired-session response from any `ORG_VERBS` call surfaces as a distinct daemon-side
state, which the panel's existing verb-polling/refresh cycle (already used for `status`/`frame`) picks
up and renders as the sign-in prompt described in FR-011 and the "session expires while dashboard is
open" edge case. `CliRefreshService`'s reuse-detection and org-pin revalidation (R2) already produce a
clean, distinguishable failure (refresh call itself fails) rather than silently continuing to serve
stale-but-valid-looking data — the daemon's job is simply to route that failure to a "not signed in"
panel state instead of an ambient error.

**Alternatives considered**: *A dedicated push/webhook for revocation*: rejected as unnecessary
build — the existing refresh-cycle failure is already a reliable, low-latency signal (refresh happens
well inside the 1-hour access-token window), and Principle III's async-messaging guidance doesn't apply
to a client-initiated poll/refresh loop that already exists.

---

## Summary of what is genuinely new work

- Two new core-api endpoints: `GET /o/:slug/postmortems` (org-wide, derived-projection backed, single
  `"draft"` status — R5a) and `GET /o/:slug/members` (active roster, name + role only, OpenFGA-gated —
  R5b) — both following precedented patterns, with the blast radius each actually carries (R5a) made
  explicit for `/speckit-tasks`.
- One new core-api endpoint pair: `POST /auth/edge-refresh` / `POST /auth/edge-logout`, a thin sibling
  of the two that already exist, delegating entirely to `CliRefreshService`.
- Daemon: wire the existing, unused `signIn()` into startup/panel-triggered flow, including the
  previously-unlisted `webBase` config and `openBrowser` implementation (R1); hold the resulting
  `OrgSession` on its own field and its own `ControlPlaneClient` instance, never conflated with the
  incident-session field (R4); add a new (not extended) Keychain-backed credential store for the
  refresh token (R3); add a new, room-independent `ORG_VERBS` panel-callable verb category with its own
  `AgedOrg<T>` envelope, updating both `panel/main.ts` and `panel/preload.ts` allow-lists and the
  existing test that hard-asserts the old list (R4); add a `settings.json` store (R7).
- Panel: a dashboard surface, a Settings screen, an org-switcher (including the mismatch-detection UX
  from R6's corrected design), and Electron's stock `setLoginItemSettings` wiring for the one concrete
  OS preference the spec names.
- **Nothing** about the shipped `aud: landfall-edge` / `EdgeSessionGrant` incident-session credential,
  the `/j/<code>` join flow, or the harness-attach flow changes — confirmed unaffected by every finding
  above, matching the spec's explicit out-of-scope boundary, and independently re-checked by the senior
  review at the document level.

## Senior design review — outcome record

Run 2026-09-11, a more capable model (Opus) than this document's Sonnet author, per constitution
v1.3.0's mandatory gate. Verified every cited file/line/symbol against live source rather than trusting
the citations. Findings: 7 must-fix (all folded into R1/R3/R4/R5/R6 above, none deferred), 12 minor
(addressed in the same pass except where noted below as deferred). The review explicitly confirmed
R1's central claim, R2, R4's `TOOL_VERBS` structure, R5's guard citations, R6's `switchTo()` shape
(before the third-outcome correction), R7, and the Constitution Check's citation accuracy, each against
live source, not just internal consistency.

**Deferred minor items** (recorded with reason, not silently dropped):
- *Citation line-number drift* (e.g. `mintCliSession` at `:361-447` not `:361-441`; `IncidentMetrics` at
  `schema.prisma:952-997` not `:955-1004`) — corrected where this document cites those ranges above;
  not separately tracked as a task, since it carries no design consequence.
- *`quickstart.md`'s local-vs-deployed comparison mismatch* (§2 comparing a local build against
  `app.landfalls.ai`) — corrected directly in `quickstart.md` rather than here, since it's a
  verification-procedure fix, not a design decision.
- *`plan.md` naming Vitest where `apps/edge` actually uses Jest* — corrected directly in `plan.md`'s
  Technical Context, not a research decision.
