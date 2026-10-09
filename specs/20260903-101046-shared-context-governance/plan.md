# Implementation Plan: Main-Context Governance Visibility

**Branch**: `20260903-101046-shared-context-governance` | **Date**: 2026-09-03 | **Spec**: [spec.md](spec.md)
**Input**: Feature specification from `/specs/20260903-101046-shared-context-governance/spec.md`

## Summary

Make the war room's **main context** governable in plain sight. A protected widget at the top of the
canvas shows the main-context status, every item waiting to join (findings awaiting corroboration
and proposals awaiting a majority, in one list, with kind, confidence, bar and tally), lets any joined
human vote from there, and opens each item's full history: how it entered, who voted, who verified,
who pulled it, and, if it was later voted out, who did that and why. A compact timeline strip marks
the declaration, stage changes and every main-context transition.

Technically the feature is a **read model plus one new event family** over mechanisms that already
exist. The governance projection composes the shipped claim admission, quarantine and proposal
projections (`libs/vetting`); a new durable `governance.pulled` event records when an agent session or
Edge companion receives the main context, appended server-side at the three read paths those
clients already use; retraction delivery adds one rule to the existing routing ladder, selected by a
new organization setting; the admission gate becomes enforcing for every organization by migration
and default. Three small reachability gaps are closed deliberately: staged-claim and verdict events
become flaggable, removal votes carry a required reason, and the protected widget lane is added to
the canvas wall. No new service, table, token family or delivery channel.

## Technical Context

**Language/Version**: TypeScript 5.x on Node 22 (NestJS 10 for `core-api`, React 18 + Vite for `web`)
**Primary Dependencies**: `@landfall/vetting`, `@landfall/context-frame`, `@landfall/edge-consolidation`,
`@landfall/scribe`, `@landfall/edge-redaction`, `@landfall/contracts` (zod DTOs), `@landfall/warroom-ui`,
`@socket.io/redis-adapter` (already in use), Prisma
**Storage**: PostgreSQL `timeline_events` (event store, RLS under `withTenant`), two columns on
`organizations` (`admission_policy` JSONB existing, `retraction_delivery_mode` new). No new tables.
**Testing**: Jest unit per lib/app; Testcontainers integration (`pnpm nx run core-api:test:integration`);
`libs/warroom-ui` render tests via `renderToStaticMarkup` (repo convention, `BeaconSettings.test.tsx:1-15`);
pure-function specs for routing (`libs/context-frame/test/route.spec.ts`) and scribe determinism
**Target Platform**: the existing deployables only: `core-api`, `web`; `apps/edge` companion gains
one request header
**Project Type**: web application inside the Nx monorepo (backend `apps/core-api`, frontend
`apps/web` + `libs/warroom-ui`, shared libs)
**Performance Goals**: SC-002 vote visible to every member ≤ 3 s (rides the existing realtime push,
measured at sub-second today); SC-007 50 waiting items render without perceptible lag; pull
appends bounded to transitions × agent sessions (R4 dedupe), not reads
**Constraints**: Principle IV: everything shown is a fold over the timeline; FR-018 pulls never reach
agents; FR-026 live view and record agree; no CLI change (submodule is Go and stale in this checkout,
R0); the frozen interrupt allow-list may grow only with a test asserting its new length
**Scale/Scope**: ~30 files touched across 8 libs/apps; one migration; one new REST read route, one
new settings route; five new React components; one new event type

**Prerequisites (before `/speckit.tasks` marks anything done):**
- **P1** Confirm no `ADMISSION_GATE_ENABLED` SSM parameter forces `false` on AWS `dev`/`prod`; if
  one exists, flip it with the targeted `redeploy_compose` apply only (`CLAUDE.md`, AWS section).
- **P2** The mandatory senior design review below has run and its findings are applied.

## Constitution Check

*GATE: evaluated against `.specify/memory/constitution.md` v1.5.0 before Phase 0, re-checked after
Phase 1.*

| Principle | Status | Evaluation |
|---|---|---|
| **I. Buy/Adopt Over Build** | **PASS** | No infrastructure introduced (research R13). Every capability is intra-repo reuse: timeline append + idempotency, `/realtime`, the routing ladder, admission/quarantine/proposal projections, scribe fold, redaction boundary, OpenFGA guards, zod pipe, audit interceptor and service. The one new mechanism, `governance.pulled` with its dedupe rule, is application logic. |
| **II. Security & Multi-Tenant Isolation** | **PASS, with two in-scope obligations** | All routes reuse `SessionAuthGuard + PoliciesGuard` (member for reads and votes, admin for settings). Votes remain human-only through `assertHumanDecision` (`participant-actor.service.ts:92-96`); agent signals are structurally excluded from every tally (unchanged). **Obligation 1**: `governance.pulled` must never reach an agent (FR-018). Two chokepoints, not one: `excludeBookkeeping` is composed at the timeline chokepoint (`context-filter.ts:20`, four production call sites plus `room-state.port.ts` `visible()`), and a `BOOKKEEPING_TYPES` deny-list is added to `RealtimeVettingFilter.isVisibleToEdge` (`apps/core-api/src/realtime/realtime-vetting.filter.ts:90-96`), which today passes any type outside `FILTERABLE_TYPES` straight to edge sockets. A structural test asserts every production call site uses the composed filter, and `realtime-vetting-filter.integration-spec.ts` gains a pull-never-pushed case. **Obligation 2**: the new read route returns pull data across members of one incident; it runs under `withTenant` and gets its own cross-tenant isolation integration test, following `addressed-delivery-isolation.integration-spec.ts`. The `x-landfall-client` header labels only and grants nothing. |
| **III. Scale & Statelessness** | **PASS** | No new service, no in-memory state. Pull dedupe is a fold over the timeline the read already loaded, plus the driver's durable idempotency (`edge.service.ts:447-482`), so concurrent replicas cannot double-append. The governance projection is computed per request like every sibling projection. |
| **IV. Event-Sourced Truth** | **PASS** | Pulls, vote reasons, stated confidence and transitions are all timeline events or folds; nothing mutable is introduced for incident state. The post-incident section is built from the same fold and stays under the whole-draft determinism test (`libs/scribe/test/postmortem.spec.ts:102`). Settings changes are audited both by the interceptor and by a semantic `governance.settings.changed` record. |
| **V. Human-in-the-Loop** | **PASS** | Only human votes change main-context membership; the gate flip and the retraction mode are administrator decisions; retraction delivery informs agents, it never acts. No forcing function is added to any vote (the Edge decision that a stalled proposal rests open is preserved). |
| **VI. Monorepo & NestJS Discipline** | **PASS** | New controller/service pairs live in `apps/core-api/src/vetting` and `src/edge` next to their siblings; shared logic in `libs/vetting`, `libs/context-frame`, `libs/scribe`; contracts in `libs/contracts`. Guards, pipes, interceptors reused. |
| **VII. Spec-Driven, Test-Backed** | **PASS** | Contracts published under `contracts/`; each FR maps to a test in the tasks phase; the routing change is a pure function so the deterministic scenario suite (`apps/edge/test/scenarios`) can assert it. |
| **Integration requirements (v1.2.0 / v1.4.0)** | **N/A** | No externally-facing integration is added or changed. Recorded, not skipped. |

**Result**: no violation; Complexity Tracking is empty. Two Principle II obligations are carried into
`tasks.md` as explicit tasks.

**Mandatory senior design review (constitution v1.3.0)**: see the section at the end of this plan.
It must be recorded there, with findings applied, before `/speckit.tasks`.

## Project Structure

### Documentation (this feature)

```text
specs/20260903-101046-shared-context-governance/
├── plan.md              # this file
├── spec.md
├── research.md          # R0–R13, source-verified decisions
├── data-model.md        # projection shapes, events, settings, routing input
├── quickstart.md        # end-to-end local verification
├── contracts/
│   ├── governance-view.md
│   ├── events.md
│   └── governance-settings.md
└── tasks.md             # /speckit.tasks output
```

### Source Code (repository root)

```text
libs/vetting/src/
├── governance.ts                 # NEW: projectGovernance, buildMainContextSection, GOVERNANCE_EVENT_TYPES
├── events.ts                     # context.voted reason; claim.staged confidence
├── types.ts                      # Vote.reason, WrongContextSummaryEntry.voters[].reason, ContextItemKind 'verdict'
└── index.ts                      # exports
libs/vetting/test/governance.spec.ts                       # NEW

libs/context-frame/src/
├── route.ts                      # RouteParticipant.pulledThroughSeq, RoomRoutingContext.mainContextEntries, 5th rule (before rung-0 for derived vetting events)
└── brief.ts                      # awaitingDecision section; AssembleFrameOptions.joinedHumanCount
libs/context-frame/test/route.spec.ts (4→5 rules), brief.spec.ts

libs/contracts/src/dto/
├── governance.ts                 # NEW: GovernanceSettingsPatchSchema, RETRACTION_DELIVERY_MODES, ContextPulledPayloadSchema
└── edge-routing.ts               # INTERRUPT_TRIGGERS += 'pulled-item-retracted'; InterruptPolicy.retractionMode (+ default/merge); Delivery.retraction block

libs/mcp-gateway/src/                                    # hosted connector's awaiting-corroboration section repointed at projectGovernance
libs/mcp-gateway/test/awaiting-corroboration.spec.ts

libs/scribe/src/{types.ts,postmortem.ts,export.ts}        # mainContext section
libs/scribe/test/postmortem.spec.ts, export.spec.ts      # extended

libs/persistence/prisma/
├── schema.prisma                 # Organization.retractionDeliveryMode
└── migrations/0053_governance_defaults/migration.sql     # NEW

libs/config/src/config.schema.ts                          # ADMISSION_GATE_ENABLED default 'true'
.env.example

apps/core-api/src/vetting/
├── governance.controller.ts      # NEW: GET …/governance
├── governance.service.ts         # NEW: loads timeline + roster + settings, runs projectGovernance, resolves names
├── vetting.service.ts            # FLAGGABLE_TYPES += claim.staged, proposal.decided; vote() loads target, reason rule; kind mapping 'verdict' (:118)
├── vetting.controller.ts         # VoteBody.reason
├── admission.controller.ts       # stage body confidence
├── admission-gate.service.ts     # resolveGateMode(null) → 'on'
├── admission-policy.controller.ts# semantic audit on mode change
├── context-filter.ts             # excludeBookkeeping + agentVisible composition
└── vetting.module.ts
apps/core-api/src/edge/
├── context-pull.service.ts       # NEW: record(scope, grant, route, headSeq, channel) with dedupe; injects CONTEXT_DRIVER
├── room-state.port.ts            # readFrame(slug, incidentId, humanActorId?, agentInstanceId?) + readDelta call the recorder; visible() composes excludeBookkeeping
├── edge.controller.ts            # contextFrame gains @Req() + ?agentInstanceId; passes x-landfall-client into the read
├── edge-routing.service.ts       # UNROUTABLE_TYPES += governance.pulled; pull fold; mainContextEntries; retractionMode from org column
└── edge.module.ts
apps/core-api/src/incidents/incidents.controller.ts       # getTimeline: optional ?agentInstanceId, verified; record pull only then
apps/core-api/src/organizations/organizations.service.ts # seed admissionPolicy on create; get/setGovernanceSettings + semantic audit
apps/core-api/src/organizations/governance-settings.controller.ts   # NEW: GET/PATCH /o/:slug/governance-settings (beside guest-join)
apps/core-api/src/organizations/organizations.module.ts  # register the controller
apps/core-api/src/realtime/realtime.publisher.ts         # edge copy uses agentVisible
apps/core-api/src/realtime/realtime-vetting.filter.ts    # BOOKKEEPING_TYPES deny-list (FR-018 on sockets)
apps/core-api/src/diagnosis/{diagnosis.service,chat-reaction.service}.ts   # use agentVisible
apps/core-api/test/integration/
├── governance-view.integration-spec.ts                   # NEW (incl. cross-tenant isolation)
├── context-pull.integration-spec.ts                      # NEW: frame/delta/events record + dedupe
├── governance-settings.integration-spec.ts               # NEW
└── admission.integration-spec.ts                         # gate-on default, migration 0053

apps/edge/src/daemon/control-plane/client.ts             # x-landfall-client header; agentInstanceId on frame + events reads
apps/edge/test/scenarios/gate-off.spec.ts                 # keep block 1; replace block 2 with a config-schema-default assertion

libs/warroom-ui/src/
├── api/governance.ts             # NEW: getGovernance, voteProposal
├── api/vetting.ts                # voteContext(reason); ContextItemKind unions (:35, :93, :156) += 'verdict'
├── api/admission.ts              # setAdmissionPolicy mode; stageClaim confidence
├── warroom/hooks/useVetting.ts   # kind unions (:28, :60)
├── warroom/hooks/useLiveRoom.ts  # keyFor += 'governance'
├── governance/                   # NEW
│   ├── GovernanceWidget.tsx      # status line + sections; protected
│   ├── WaitingList.tsx           # one kind-labeled list, vote controls adapt to kind
│   ├── ItemHistory.tsx           # entry trail, removal trail, verifications, pulls
│   ├── PullRoster.tsx            # current / behind / no agent bound
│   ├── TimelineStrip.tsx         # declaration, stages, transitions
│   ├── useGovernance.ts          # query + realtime invalidation
│   └── *.test.tsx
├── warroom/CanvasWall.tsx        # protected lane: WallItem.protected, rendered outside SortableContext/SortableCard with no-op chrome
├── warroom/CanvasPanel.tsx       # mounts GovernanceWidget as protected
├── warroom/vettingRealtime.ts    # VettingCache += 'governance'; prefix map incl. governance.
└── warroom/StagingPanel.tsx      # retired from the canvas extra slot (its affordances move into the widget)

apps/web/src/
├── pages/WarRoomPage.tsx         # pass governance props; StagingPanel removed from extra
├── pages/OrgDashboardPage.tsx    # 'governance' settings tab
├── admin/AdmissionPolicyConfig.tsx     # three-state mode control
├── admin/RetractionDeliveryConfig.tsx  # NEW
├── api/governanceSettings.ts     # NEW
└── pages/PostmortemPage.tsx      # Main context section
```

**Structure Decision**: web application within the existing monorepo; no new deployable and no new
lib. The governance projection sits in `libs/vetting` beside the quorum functions it composes (R1);
the pull recorder sits in `apps/core-api/src/edge` beside the read paths it instruments (R4);
routing changes stay in the pure `libs/context-frame` ladder (R5).

## Complexity Tracking

No constitution violations; table intentionally empty.

## Phase 0: Research — DONE

`research.md` R0–R13. Every unknown from the Technical Context is resolved; three first-draft
assumptions were corrected against source and recorded (R0 stale CLI checkout; R2 claims are not
flaggable today; R7 grandfathering needs a stamped timestamp).

## Phase 1: Design & Contracts — DONE

- `data-model.md`: Context Item (one shape for findings and proposals), status/roster/transitions,
  `governance.pulled`, vote reason, stated confidence, settings columns + migration `0053`, routing
  extensions, scribe section, awaiting-decision brief, protected wall item, state transitions.
- `contracts/governance-view.md`, `contracts/events.md`, `contracts/governance-settings.md`.
- `quickstart.md`: US1–US5 and the record, verified with real MCP tools and two browsers.
- Agent context: `CLAUDE.md`'s Active-plan pointer is updated **only when the feature ships**
  (operator rule recorded in memory, 2026-08-24); not touched by this phase.

**Constitution re-check after Phase 1**: unchanged, PASS. The design added no table, service, token
family or delivery channel during Phase 1.

## Phase 2: Task planning approach (executed by `/speckit.tasks`, not here)

Suggested build order, each slice independently testable and shippable:

1. **Substrate** (no UI): `governance.ts` projection + tests; `FLAGGABLE_TYPES` widening; vote
   reason (event, type, route rule); stated confidence; `excludeBookkeeping` + `agentVisible`
   composition and the structural call-site test; `governance.pulled` recorder + dedupe + integration
   tests on frame/delta/events; `UNROUTABLE_TYPES`.
2. **Read route + realtime**: `GET …/governance`, name resolution, isolation test, realtime cache
   mapping, web client functions.
3. **US1 + US2 widget**: protected lane in `CanvasWall`, `GovernanceWidget`, `WaitingList`,
   `ItemHistory`; retire `StagingPanel` from the extra slot; awaiting-decision brief for agents.
4. **US3 pulls**: `PullRoster`, per-item pulled-by, companion header.
5. **US4 removal + retraction**: flag/vote-out/restore controls with required reason; routing rule,
   `pulledThroughSeq`, `mainContextEntries`, `retractionMode`; settings column, route, admin panel,
   semantic audit.
6. **US5 timeline strip**.
7. **Gate default**: migration `0053`, `resolveGateMode(null)`, org-create seed, config default,
   `.env.example`, scenario test inversion, mode control in the admin panel, P1 SSM check.
8. **Record**: scribe section, page, export, determinism test.

## Implementation deviations (recorded during `/speckit.implement`, 2026-09-03)

- **No metrics counter (T014b).** `libs/observability` registers a trace exporter only; there is no
  meter or counter registry, and `apps/core-api/src/edge/edge-telemetry.ts` already records the
  decision not to add a write path with no reader. Both the governance read and the pull recorder
  are wrapped in `withSpan` (`governance.view`, `governance.pull.record`) with the outcome as a span
  attribute (`governance.pull.outcome = appended | deduped`). A counter is a follow-up if a metrics
  registry is ever added.
- **Settings route lives in the organizations module**, not the vetting module (the guest-join
  precedent; the vetting module was being extended concurrently). Contract updated.
- **Routing reads the retraction mode directly** through Prisma under `withTenant` rather than
  injecting `OrganizationsService`, because importing `OrganizationsModule` into `EdgeModule`
  closes a module cycle the edge module's header already warns about.
- **The Go CLI drops `awaitingDecision`** (verified against the pinned binary, research R10): FR-010
  holds for the Edge companion and the hosted connector; for CLI-hosted agents it needs the CLI
  follow-up PR, sequenced after this lands.
- **`scribe.service.ts` folds the record with gate `on` and an empty roster** (no module import was
  allowed there); an organization whose gate is `off`/`shadow` sees `bar-met`-style entry reasons in
  the record where the widget says `gate-off`. One-line follow-up once `ScribeModule` can reach the
  gate service.
- **Migration 0053 preserves `enabledAt` for organizations already enforcing** (a review finding
  during implementation): moving their grandfathering line forward would have admitted every claim
  the gate was holding.

## Verification status (2026-09-03)

| Check | Result |
|---|---|
| Typecheck + lint, 13 touched projects | green |
| Unit suites, 12 touched projects (core-api 1626, warroom-ui 305, vetting 341, contracts 158, context-frame 67, mcp-gateway 294, scribe 76, edge 711, web 137) | green |
| Integration (Testcontainers): governance-view 5, context-pull 8, governance-vote-flow 5, governance-history 4, governance-removal 6, retraction-delivery 3, governance-settings 6, admission 14, realtime-vetting-filter 5, scribe 2, postmortem-redaction 11, edge-vetting-quorum 8, attention 11, edge-context-frame 5 | green |
| Migration replay (persistence suite, 0053 included) | 12/12 |
| Web bundle (`nx build web`) | green |
| Pre-existing failures, unrelated: `edge-context-enforcement` + `incident-lifecycle` (spawn the v0.1.1 Node CLI bridge), `org-memory` 2 LLM-driven cases | not caused here |
| Local stack (`PORT=3002 ADMISSION_GATE_ENABLED=true`, migration 0053 applied to the local DB) | API and web boot clean |
| Browser walkthrough (quickstart §3–§9), SC-007 timing, Playwright e2e | **not done**: the Chrome extension could not render `localhost:5173` in this session (error page on three attempts while curl returned 200); T074–T076 remain open for a session with a working browser |

## Risks and open items (stated, not hidden)

- **Behavior change for every customer (FR-027)**: the gate turns enforcing everywhere. Existing
  rooms are grandfathered by `enabledAt`; new findings wait. Mitigation: release note, the admin
  mode control shipping in the same PR, and the product kill switch remaining available.
- **Pull volume in very active rooms** is bounded by transitions × agent sessions, not reads. A
  room with 50 transitions and 20 agents writes ≤ 1,000 small events over its life. If that proves
  too many for the feed folds, the recorder can fold a coarser transition cursor; the payload shape
  does not change.
- **"Depends on" for urgency routing** is defined by durable facts (held line subject, authorship,
  corroboration, verification). It will under-interrupt an investigator who quietly built on a
  retracted finding. That is the same trade the routing ladder already made for FR-019 and is
  recorded as accepted.
- **Widening `FLAGGABLE_TYPES`** lets a staged (not yet admitted) claim be flagged too. The
  governance projection only treats quarantine of an *admitted* item as removal; a quarantined
  staged claim simply stays out. A test asserts that.
- **Presence lease**: `foldRoster` refreshes a human's lease from durable human-actor events and
  skips rows whose payload kind is `agent` (`joined-humans.service.ts:256-257`). `governance.pulled`
  is written with the human as row actor (the only shape the driver produces) and `payload.kind:
  'agent'`, so it does not refresh the lease; a roster test asserts that. The roster's `leaseLive`
  is shown as-is.
- **Pulls from the Go CLI's `get_brief`** are recorded only after the CLI sends `agentInstanceId`
  on the frame read (a CLI-repo PR sequenced after this lands, per the spec's Out of Scope);
  `get_updates` pulls are recorded from day one because the delta route already carries it. The
  roster labels such members from their delta pulls, so the gap is a missed frame-only read, not a
  missing member.

## Mandatory senior design review (constitution v1.3.0) — DONE, findings applied

**Reviewer**: a fresh-context review on the same model tier as the author (Fable 5.1), which is the
most capable model available in this environment; the constitution asks for a *more* capable one,
and that deviation is recorded here rather than implied. The review was instructed to verify every
cited mechanism against the live source, not internal consistency, and it opened every citation.
Verdict: **PROCEED AFTER FIXES**. All six must-fix and twelve should-fix findings were applied
before `/speckit.tasks`:

| # | Finding | Where it landed |
|---|---|---|
| M1 | The frame route carries no agent identity (`readFrame(slug, incidentId)`, `edge.controller.ts:119-122`), so a frame pull could not be attributed | research R4 attribution-per-route; contracts/events.md route changes; plan file tree (`edge.controller.ts`, `room-state.port.ts`, `apps/edge` client); Risks |
| M2 | An unqualified `/events` read by an edge principal has no `agentInstanceId` and would count a human guest's browser read as a pull, violating FR-014 | same as M1: optional verified `?agentInstanceId`, absent = human read |
| M3 | No append path writes `actorType:'agent'` (`postgres-context-driver.ts:272-279`); lease safety was mis-attributed to the actor column | contracts/events.md actor shape; data-model §3; research R4 actor shape; Risks (roster test) |
| M4 | `WallItem` is `{id, render(chrome)}` and every item goes through `SortableCard` | research R6; data-model §10; plan file tree |
| M5 | `RouteRoom`/`RoutePolicy` do not exist; the room type is `RoomRoutingContext`, the policy `InterruptPolicy`; `INTERRUPT_TRIGGERS` is a closed list feeding the delivered-payload schema | research R5; data-model §7; contracts/events.md; plan file tree (`libs/contracts/src/dto/edge-routing.ts`) |
| M6 | The realtime edge copy is gated by `RealtimeVettingFilter`, which passes any non-claim, non-vetting type, so pulls would leak to edge sockets | Constitution Check Obligation 1; research R4 exclusions; plan file tree (`realtime-vetting.filter.ts`) |
| S1 | `context.` prefix would invalidate every viewer's vetting caches per pull; `VettingCache`/`keyFor` unlisted | event renamed `governance.pulled`; research R4/R11; contracts/governance-view.md; file tree |
| S2 | `'verdict'` kind wiring points unlisted (`vetting.service.ts:118`, client unions) | research R11; data-model §4; file tree |
| S3 | `vote()` never loads the target event, which the reason rule needs | research R11; data-model §4; file tree |
| S4 | `gate-off.spec.ts` inversion described wrongly (block 2 reads process env) | research R7 step 3; file tree |
| S5 | `EdgeService.append` is private | research R4; data-model §3; file tree |
| S6 | `AuditService.record` requires `tenantId`, `actorType`, `actorId`, `outcome` | research R8; contracts/governance-settings.md |
| S7 | Rung-0 author suppression would hide the retraction from the deciding voter's agents | research R5; data-model §7; contracts/events.md |
| S8 | Whether the Go CLI renders `awaitingDecision` is unverifiable here | research R10; a verification task in Phase 2 |
| S9 | `assembleFrame` lacks the proposal denominator | research R10; data-model §9; file tree (`AssembleFrameOptions`) |
| S10 | A client-asserted channel header contradicts a recorded rule for votes | research R4 tension recorded |
| S11 | `libs/mcp-gateway` has its own awaiting-corroboration section | research R10; file tree |
| S12 | Citation drift (`FLAGGABLE_TYPES :48-54`, `before` at `:46`, roster shape) | corrected in research R2/R6 and data-model §2 |
| FR-022 | `status` lacked `declaredAt`/`stage` | data-model §2; contracts/governance-view.md |

Verified without deviation: a, b, g, h, k, l, m, p, r (the quarantine-then-admission composition is
safe because every `claim.*` fold handler breaks on a missing accumulator, `claims.ts:177-236`;
`libs/scribe` already depends on `@landfall/vetting` with no cycle; `governance.pulled` is not
human-only-guarded and the guard only covers the POST route).
