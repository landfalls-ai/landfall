# Data Model: Landfall Edge Organization Sign-In & Dashboard

Derived from `spec.md`'s Key Entities and `research.md`'s R1-R8 decisions. No new source-of-truth
tables are introduced — every new piece of state is either a derived/rebuildable projection (Principle
IV) or client-local, non-authoritative state.

**Revision note**: the senior design review (research.md's outcome record) found this file's first
draft conflated the new session with the existing incident-session field and reused a name
(`EdgeSession`) already taken by a different type. Both are corrected below (§1), along with the
`Aged<T>` envelope mismatch (§2) and the postmortem/members shapes (§3, §4).

## 1. Organization Session (`OrgSession`, daemon-local; not a new DB table)

Represents a signed-in user's authenticated connection to their currently active organization, held
entirely by the Edge daemon — never by the panel (research.md R4). **Deliberately named `OrgSession`,
not `EdgeSession`** — that name is already taken by `control-plane/auth.ts:88-96`'s
`{accessToken, refreshToken?, expiresAt?}` interface, the raw handoff-poll response `OrgSession` is
built from. It is also distinct from `EdgeSessionGrant` (`control-plane/client.ts:70-79`), the
untouched 8-hour incident credential.

| Field | Type | Lives where | Notes |
|---|---|---|---|
| `orgAccessToken` | string (JWT) | In-memory only, daemon process, **its own field** — `private orgAccessToken?: string`, distinct from the existing `private accessToken?: string` (`apps/edge/src/daemon/main.ts:276`), which is the 8-hour incident session set by `joinRoom`. Conflating the two would make signing in to an org silently interfere with an active incident join, breaking FR-008. | 1h TTL, minted by the shared `SessionIssuer` (R1). Lost on daemon restart, re-derived from the refresh token. |
| `refreshToken` | string (opaque, `lf_refresh_`-prefixed) | macOS Keychain, service `ai.landfalls.edge`, account `org-session-refresh-token`, via a **new** `KeychainCredentialStore` class (research.md R3 — not a reuse of `KeychainMirrorKeyStore`, which is hardwired to a fixed-length key with no delete method) | ~30-day TTL server-side (`CLI_REFRESH_TOKEN_TTL`), rotated on every use, swapped wholesale on a successful org switch (research.md R6). |
| `userId` / `email` | string | Derived from the verified `orgAccessToken`'s claims | Never separately stored — read off the JWT each time it's needed. |
| `activeOrgSlug` | string \| null | In-memory, daemon process; re-derived from `tid` claim on session mint/switch | `null` only in the theoretical unpinned-session window before the first org is chosen; in practice R6's switch flow always leaves exactly one org pinned. |
| `expiresAt` | ISO timestamp | Derived from `orgAccessToken`'s `exp` claim | Drives the daemon's quiet-refresh timing (FR-003). |

**Its own `ControlPlaneClient` instance**: today `ControlPlaneClient` is constructed only inside the
`join` verb handler (unauthenticated) and `joinRoom` (closing over the incident-session
`this.accessToken`) — there is no room-independent client (research.md R4). `OrgSession`'s calls go
through a **second, independently-constructed** `ControlPlaneClient` instance, whose token closure
reads `this.orgAccessToken`, built once at daemon startup (or on first sign-in) rather than inside any
room-join path.

**What the panel ever sees**: never any of the above directly. It sees an `AgedOrg<OrgSessionSummary>`
(§2's corrected envelope) — `{ signedIn: boolean, email?: string, orgName?: string, orgSlug?: string,
expiresSoon?: boolean }` — returned by a new read verb (see `contracts/`). This satisfies the "no verb
returns a token or a credential" invariant (`contracts/panel-daemon-ipc.md:194`) exactly as every
existing verb already does.

**State transitions**:
```
signed-out --sign in (R1)--> signed-in (org A active)
signed-in (org A) --switch, compatible auth (R6)--> signed-in (org B active); refresh token swapped
signed-in (org A) --switch, incompatible auth (R6)--> fresh browser handoff; org verified post-hoc,
                                                        mismatch surfaced as an error rather than
                                                        silently accepted
signed-in --refresh fails / revoked (R8)--> signed-out, panel shows FR-011's re-auth prompt
signed-in --explicit sign out (FR-007)--> signed-out, refresh token revoked server-side + Keychain
                                            entry deleted via the new store's delete()
```

## 2. Dashboard (composed client-side view; no new aggregate table)

The dashboard is not itself a stored entity — it's the daemon's composition of three org-wide reads,
each independently fetched and independently subject to FR-010's staleness handling:

| Sub-view | Backed by | New or existing |
|---|---|---|
| Incidents | `GET /o/:slug/incidents` | Existing (research.md R5) |
| Postmortems | `GET /o/:slug/postmortems` (new) | New — derived projection, see §3 |
| Team directory | `GET /o/:slug/members` (new) | New — live `Membership` read, see §4 |

**`AgedOrg<T>` envelope (corrected)**: the existing `Aged<T>` (`protocol.ts:426-432`) carries
`asOfSeq: number`, a **timeline cursor** — meaningful for one incident's event log, not for an org-wide
list that has no timeline. Org-wide reads use a sibling, timestamp-based envelope instead:

```ts
interface AgedOrg<T> {
  value: T;
  fetchedAt: string;   // ISO timestamp of the underlying core-api call, not a timeline seq
  freshnessMs: number;
  stale: boolean;
}
```

Each dashboard sub-view is cached daemon-side with this envelope, independently, so one sub-view going
stale (e.g. postmortems unreachable) never blocks the others from showing fresh data. Empty-but-fresh
(FR-004's honest empty state) stays structurally distinct from stale (`stale: true`), matching how every
existing read verb already distinguishes the two.

## 3. Postmortem list projection (new derived column, extends `IncidentMetrics`)

**Corrected** (research.md R5a): the actual postmortem event vocabulary in this codebase is a single
entry, `SCRIBE_EVENT_TYPES.drafted = 'scribe.postmortem.drafted'` (`libs/scribe/src/types.ts:367-369`)
— there is no finalize/publish event. `postmortemStatus` therefore has exactly one non-null value today:

```
IncidentMetrics (existing model, extended)
  ...existing fields unchanged...
  postmortemStatus    String?   // null | "draft" — set when a scribe.postmortem.drafted event
                                 // appears on the incident's timeline; folded the same way every
                                 // other IncidentMetrics column already is
  postmortemUpdatedAt DateTime? // when postmortemStatus last changed
```

Following the exact precedent `IncidentMetrics` already establishes (`libs/persistence/prisma/
schema.prisma:952-997`): DERIVED, rebuildable from the timeline, maintained inside the same
transaction as the timeline append that changes it, never authoritative (Principle IV).

`GET /o/:slug/postmortems` lists incidents where `postmortemStatus IS NOT NULL`, ordered by
`postmortemUpdatedAt DESC`, gated by the same `PoliciesGuard` + `@RequirePermission('member', ...)`
stack `IncidentsController` already uses (research.md R5). Response shape mirrors the incident list
item shape (number, title, org-scoped id) plus `postmortemStatus`, so the dashboard can reuse the same
list-row rendering the incidents view already has.

**Blast radius** (research.md R5a — not just a schema column): `computeIncidentMetrics` and the
`IncidentMetrics` type in `libs/org-metrics/src/{metrics,types}.ts`; `incident-metrics.store.ts`'s
`toRowData`/`toLibraryMetrics` (required exact inverses, FR-005); `IncidentsService.computeRollup`
(`incidents.service.ts:1050-1068`); a new Prisma migration (after `0057`); `libs/org-metrics/test/
{metrics,rollup}.spec.ts`; and a **one-time backfill** for historical incidents, since folding only runs
on a fresh timeline append.

## 4. Team/member directory (new endpoint; existing `Membership` model, no schema change)

**Corrected** (research.md R5b): drops `email` from the response, matching the spec's own Assumptions
wording ("who is in the organization and their role") and the existing narrowing precedent
`organizations.controller.ts:29-33`'s admins route already applies ("exposes names only").

`GET /o/:slug/members` reads the existing `Membership` model filtered to `status = 'active'`, without
the admins-only restriction the existing admin/invitation routes apply. Response item:

```
{ userId, displayName, role }
```

`displayName` is nullable (`schema.prisma:307`) — a fallback is required (never falling back to the raw
email, since email is deliberately excluded from this response). `role` is resolved via
`roleId → Role.key` (`schema.prisma:492`), reusing the exact join `org-admin.ts:62` already performs
for the admins route.

Gated by the same OpenFGA `member`-on-`organization` relation as incidents/postmortems (research.md
R5) — not the weaker plain-RBAC check `organizations.controller.ts`'s existing admin/invitation routes
use, so the dashboard's three surfaces share one authorization story, matching FR-006. A guest
edge-ticket principal is refused on this route by `SessionAuthGuard`'s own incidentId-param check
before OpenFGA is even reached (research.md R5's authorization note) — implementation adds an explicit
test for this.

## 5. App Settings (client-local; new `settings.json`, extends existing `windowStatePath()` pattern)

| Field | Type | Notes |
|---|---|---|
| `launchAtLogin` | boolean | Mirrors Electron's own `app.getLoginItemSettings().openAtLogin`; `settings.json` is the daemon-independent record so the toggle's displayed state survives even if Electron's own settings read is momentarily unavailable. Default `false` (never silently opt a user into a login item). |

Stored at `join(app.getPath('userData'), 'settings.json')`, written via the same `mkdirSync` +
`writeFileSync`, fail-soft pattern as `saveWindowState()` (`apps/edge/src/panel/main.ts:107-115`). No
other fields are introduced by this feature — FR-009's "at minimum: whether the app starts
automatically" is the only concrete OS preference in scope; the settings screen's account/org cluster
reads live from the `OrgSession` above, not from this file.

## Explicitly unchanged

- `EdgeSessionGrant` (`control-plane/client.ts:70-79`) — the shipped `aud: landfall-edge`,
  `edge:{slug,incidentId}`, 8-hour incident credential — and `EdgeShareService` are untouched
  (research.md R1). The `/j/<code>` join flow and harness-attach flow read/write none of the entities
  above, and `OrgSession` is held on a field distinct from the incident session's field precisely so the
  two can never interfere with each other (§1).
- No new Prisma migration touches `Organization`, `Membership`, or `Incident` beyond the additive,
  nullable `IncidentMetrics` columns in §3 (a pure column-add matching every prior `IncidentMetrics`
  extension pattern in this codebase, plus the backfill task it requires).
