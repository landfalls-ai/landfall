# Implementation Plan: Landfall Edge Organization Sign-In & Dashboard

**Branch**: `20260911-153730-org-signin-dashboard` | **Date**: 2026-09-11 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/20260911-153730-org-signin-dashboard/spec.md`

**Note**: This template is filled in by the `/speckit-plan` command. See `.specify/templates/plan-template.md` for the execution workflow.

## Summary

Wire up Landfall Edge's existing, unused browser-handoff sign-in (`apps/edge/src/daemon/control-plane/
auth.ts`'s `signIn()`) into daemon startup and the panel UI, add an org-wide dashboard (incidents,
postmortems, team directory) that matches what the web app already shows a signed-in user, and add a
combined account/org + OS-level Settings screen — all additive to the existing single-incident
`/j/<code>` join and harness-attach flows, which are untouched.

The core design finding from `research.md`: **no new credential mechanism is required.** The
`/auth/cli-handoff` + `/auth/cli-handoff/poll` pair Edge's `signIn()` already calls mints the exact
same plain account/org session the web app itself uses (`SessionIssuer.signSession()`) — not the
incident-scoped `aud: landfall-edge` token that name suggested. This new session is held daemon-side as
`OrgSession`, on its own field and its own `ControlPlaneClient` instance, deliberately never sharing
state with the existing incident-session machinery. Long-lived sessions reuse the existing
`CliRefreshService` (already serving the web app and the Go CLI) behind a third "thin sibling" refresh
endpoint, stored via a new Keychain-backed credential store. Org-wide dashboard data reuses one
fully-shipped endpoint (incidents) and adds two new ones (postmortems — a single "draft" status folded
from the one real postmortem event this codebase emits; team directory — name and role only, no email)
following patterns already established elsewhere in `core-api`. The panel never holds a token — every
org verb proxies through the daemon via a new, room-independent `ORG_VERBS` category, extending the
existing `TOOL_VERBS` transport pattern (not its room-joined precondition) to a new caller. This plan's
first draft was independently reviewed against live source (constitution v1.3.0's mandatory gate) and
corrected on 7 must-fix points, folded into the documents as written — see the Constitution Check's
review note and `research.md`'s outcome record for the full account.

## Technical Context

**Language/Version**: TypeScript (NestJS 10 / Node 20 on core-api; Electron 44 + React 18 on Edge) — matches the whole monorepo, no new language.
**Primary Dependencies**: Existing only — `@landfall/auth` (`SessionIssuer`, `CliRefreshService`, `OpenFgaService`), Prisma, Electron's built-in `app.setLoginItemSettings`. No new npm dependency introduced anywhere in this feature.
**Storage**: PostgreSQL (additive, nullable columns on the existing `IncidentMetrics` table only — see data-model.md §3); macOS Keychain via the existing `security`-CLI wrapper pattern (data-model.md §1); a small local JSON file for settings (data-model.md §5).
**Testing**: Jest unit tests throughout — both core-api (controllers/services, following the existing `IncidentsController`/`ScribeController`/`CliRefreshService` test patterns) and Edge (`apps/edge/test/`, run via `pnpm exec jest --config apps/edge/jest.config.ts --runInBand` per `apps/edge/project.json:45-50` — corrected after the senior review found the first draft wrongly named Vitest; matching the style of `us5-attach-modes.spec.ts` etc.).
**Target Platform**: macOS desktop (Edge), existing AWS EC2/Docker Compose deployment (core-api) — no new platform.
**Project Type**: Desktop app (Electron) + existing web-service backend — fits the monorepo's `apps/edge` + `apps/core-api` structure already in place; no new app.
**Performance Goals**: SC-001 (sign-in to dashboard under 2 minutes), SC-004 (locate an incident under 15s), SC-007 (org switch under 10s) — all achievable with the existing `Aged<T>` local-cache-first read pattern; no new performance engineering.
**Constraints**: Panel process MUST NEVER receive a raw token (binding, `contracts/panel-daemon-ipc.md`); refresh/session logic MUST reuse `CliRefreshService`, not fork it (Principle I); no change to the `aud: landfall-edge` incident credential's shape/TTL (spec's explicit out-of-scope).
**Scale/Scope**: Same tenant/org scale as the rest of the platform — no new scale dimension; dashboard reads are keyset-paginated like the existing incident list.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Evidence |
|---|---|---|
| I. Buy/adopt over build | PASS | No new infra plumbing anywhere. Credential mechanism reused as-is (research.md R1); refresh reuses `CliRefreshService` via a third precedented "thin sibling" endpoint, the same shape `session-refresh.controller.ts` already used to add the web app as a second client (R2); Keychain storage reuses `mirror/crypto.ts`'s existing pattern (R3); daemon-proxy reuses the existing `TOOL_VERBS` mechanism (R4); org-switch reuses `SwitchOrganizationService` as-is (R6); settings persistence reuses `windowStatePath()`'s existing file pattern instead of adding a settings library (R7). |
| II. Security & tenant isolation | PASS | Panel never holds a token — every org verb proxies through the daemon (R4), preserving `contracts/panel-daemon-ipc.md`'s existing invariant. New `GET /o/:slug/postmortems` and `GET /o/:slug/members` are gated by the same OpenFGA `member`-on-`organization` `PoliciesGuard` stack `IncidentsController`/`ScribeController` already use (R5) — deliberately the *stronger* of the two existing org-read patterns in this codebase, not the weaker plain-RBAC one `admins`/`invitations` use today. A redeemed `/j/<code>` guest ticket, which the `EDGE_SATISFIABLE_RELATIONS` set (`policies.guard.ts:72`) could in principle satisfy against `member`, is refused on both new routes anyway by `SessionAuthGuard`'s separate incidentId-param check (`session-auth.guard.ts:170-177`) — neither route carries that param, so an edge-ticket principal is refused before OpenFGA is reached; covered by an explicit test (R5). Refresh-token reuse/replay is already detected and chain-revoked by `CliRefreshService` (R2); Keychain storage fails closed (R3). |
| III. Stateless & N-up safe | PASS | No new in-process daemon state beyond the *shape* of the existing, already-accepted pattern — but on its **own** field: `orgAccessToken`, held in-memory per daemon instance, deliberately distinct from the existing incident-session field (`main.ts:276`'s `accessToken`) so the two credentials never conflate (corrected after the senior review flagged the first draft's data-model.md as pointing at the same field for both — see data-model.md §1). The durable half (refresh chain, revocation, org-pin generation) lives entirely in Postgres via infrastructure (`CliRefreshChain`, `sessionGeneration`) that already serves the web app and CLI N-up today — nothing new to make safe. |
| IV. Event-sourced truth & provenance | PASS | The one new derived read-model addition (`IncidentMetrics.postmortemStatus`) follows that table's own established contract exactly: computed by folding the timeline, maintained inside the same transaction as the timeline append, droppable/rebuildable, never authoritative (data-model.md §3). No new authoritative table. Team directory reads the existing `Membership` table (already the source of truth for org membership) — no provenance question, it's a live read, not an agent claim. |
| V. Suggest only, one approval | N/A | This feature is entirely read/sign-in surface — no remediation, no suggest/approve/execute path is touched or added. |
| VI. Monorepo & NestJS | PASS | All new code lands in existing monorepo apps: `apps/core-api` (new controllers/routes, NestJS Guards/decorators) and `apps/edge` (daemon + panel). No new service, no code outside the monorepo. |
| VII. Spec-driven, test-backed | PASS | This plan itself is produced by the SDD flow; `contracts/` defines the new REST endpoints and IPC verbs as the authoritative interface; `/speckit-tasks` will generate unit + integration coverage for both new core-api routes and the daemon's new verb handlers, matching the existing test-suite conventions cited in Technical Context. |

**Integration Definition of Done** — N/A. This feature adds no externally-facing integration (no new
telemetry source, cloud account type, comms/paging provider, auth provider, or source-control
provider) — it wires up sign-in to Landfall's *own* existing identity system for Landfall's *own*
desktop client. The four-part Integration DoD gate (Constitution v1.2.0) governs a materially
different class of feature and does not apply here.

| Requirement | Status | Evidence |
|---|---|---|
| 1. Docs-site setup guide + annotated screenshots | N/A | Not a third-party integration. |
| 2. Dynamic agent access via the signal catalog | N/A | Not a telemetry source. |
| 3. Can open an incident from its own signal | N/A | Not a trigger source. |
| 4. Shared "Integrations Architecture" page updated | N/A | Not an integration. |
| 5. Locally runnable with no real credentials | N/A | Not an integration; existing local-dev flow (`pnpm dev:up` + `pnpm nx serve core-api`) already covers testing this feature against a local org/user, no third-party credential involved at all. |

**Post-design re-check (after Phase 1)**: unchanged. Phase 1 (`data-model.md`, `contracts/`) confirmed
every decision from Phase 0 without introducing anything that shifts a Constitution Check row — no new
table beyond the additive `IncidentMetrics` columns, no new credential class, no new external
integration surfaced.

**Mandatory senior design review** (constitution v1.3.0): run 2026-09-11 (Opus, more capable than this
plan's Sonnet author), source-verified against live code rather than internal consistency alone. Found
7 must-fix errors and 12 minor issues; all 7 must-fix findings are fixed in `research.md`,
`data-model.md`, `contracts/*.md`, and this file (not deferred); the minor findings are addressed in
the same pass except three explicitly deferred with reason in `research.md`'s outcome-record section
(citation line-number drift, a `quickstart.md` procedure fix, and this file's Vitest→Jest correction —
none of which change a design decision). Full findings and resolutions: `research.md`'s "Senior design
review — outcome record" section.

## Project Structure

### Documentation (this feature)

```text
specs/20260911-153730-org-signin-dashboard/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output — R1-R8 decisions
├── data-model.md        # Phase 1 output
├── quickstart.md         # Phase 1 output
├── contracts/
│   ├── core-api-endpoints.md    # POST /auth/edge-refresh, /auth/edge-logout, GET /o/:slug/postmortems, GET /o/:slug/members
│   └── edge-org-verbs.md        # New panel-daemon IPC verb category: ORG_VERBS + settings.*
└── tasks.md              # Phase 2 output (/speckit-tasks command — NOT created by /speckit-plan)
```

### Source Code (repository root)

**Structure Decision**: No new app or package. Every change lands inside the two existing apps this
feature touches:

```text
apps/core-api/src/
├── tenant-idp/
│   ├── cli-refresh.controller.ts       # existing — pattern for the new edge-refresh sibling
│   ├── cli-refresh.service.ts          # existing — CliRefreshService, reused as-is
│   ├── session-refresh.controller.ts   # existing — the "thin sibling" precedent this feature repeats
│   └── edge-refresh.controller.ts      # NEW — POST /auth/edge-refresh, /auth/edge-logout
├── incidents/
│   ├── incidents.controller.ts         # existing — reused as-is for the incidents sub-view
│   ├── incident-metrics.store.ts       # EXTENDED — toRowData/toLibraryMetrics must stay exact inverses (FR-005) once postmortemStatus/postmortemUpdatedAt are added
│   └── incidents.service.ts            # EXTENDED — computeRollup (~:1050-1068) folds the new columns
├── scribe/                             # existing — untouched (per-incident postmortem draft/save/export)
├── postmortems/                        # NEW — GET /o/:slug/postmortems (org-wide list)
│   └── backfill-postmortem-status.ts   # NEW — one-time job folding scribe.postmortem.drafted for every
│                                        #       existing incident; without it, historical postmortems
│                                        #       stay invisible until their timeline next changes
└── organizations/
    ├── organizations.controller.ts     # existing — untouched (admins/invitations stay as-is)
    └── members.controller.ts           # NEW — GET /o/:slug/members (displayName + role only, no email)

libs/persistence/prisma/
├── schema.prisma                       # additive columns on IncidentMetrics: postmortemStatus, postmortemUpdatedAt
└── migrations/00XX_.../                # NEW migration (after 0057)

libs/org-metrics/src/
├── metrics.ts / types.ts               # EXTENDED — computeIncidentMetrics + IncidentMetrics type gain postmortemStatus/postmortemUpdatedAt
libs/org-metrics/test/
└── {metrics,rollup}.spec.ts            # EXTENDED — coverage for the new folded columns

apps/edge/src/daemon/
├── control-plane/auth.ts               # existing signIn() — wired up, not rewritten; needs webBase + openBrowser supplied by main.ts
├── control-plane/client.ts             # existing ControlPlaneClient — a SECOND, room-independent instance constructed for OrgSession (not the join/joinRoom-scoped one)
├── mirror/crypto.ts                    # existing Keychain PATTERN — a NEW KeychainCredentialStore class alongside KeychainMirrorKeyStore (not a literal extension: needs read/write/delete for a variable-length secret, which the existing class doesn't support)
├── ipc/protocol.ts                     # extended: new ORG_VERBS + settings.* category, AgedOrg<T> type, a comment on FORBIDDEN_VERBS explaining the org.session near-miss
├── ipc/read-verbs.ts / write-verbs.ts  # extended: org.* / settings.* handlers (room-independent — see contracts/edge-org-verbs.md)
├── main.ts                             # extended: webBase in DaemonOptions, openBrowser via execFile('/usr/bin/open', …), orgAccessToken field (distinct from accessToken), session lifecycle (refresh timer, expiry detection)
└── test/us7-daemon-verbs.spec.ts       # EXTENDED — mirror-image test asserting ORG_VERBS work with NO room joined (the opposite of TOOL_VERBS' existing room-gate assertion at :91)

apps/edge/src/panel/
├── self-register.ts                    # existing — untouched (daemon LaunchAgent, not user-facing)
├── main.ts                             # extended: app.setLoginItemSettings wiring, settings.json path, ORG_VERBS added to the preload-bridge Set (:314)
├── preload.ts                          # EXTENDED — its own separate ALLOWED set (:43-47) also needs ORG_VERBS
└── ui/
    ├── App.tsx                         # extended: dashboard/settings routing when signed in
    ├── Dashboard.tsx                   # NEW
    ├── Settings.tsx                    # NEW
    └── OrgSwitcher.tsx                 # NEW (Edge-side; mirrors apps/web/src/shell/OrgSwitcher.tsx's UX, not its code — different runtime; includes the org-mismatch error UX from research.md R6)

apps/edge/test/
└── panel-surface.spec.ts               # EXTENDED — its exact-text regex assertion on panel/main.ts's preload-bridge Set (:168) must be updated alongside main.ts, not left to fail
```

## Complexity Tracking

> No Constitution Check violations — table intentionally empty.
