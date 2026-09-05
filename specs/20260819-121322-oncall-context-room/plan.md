# Implementation Plan: On-Call Context In The Room — Schedules & Handoff Awareness

**Branch**: `20260819-121322-oncall-context-room` | **Date**: 2026-08-19 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/20260819-121322-oncall-context-room/spec.md` (GitHub epic #193, stories #212 + #213)

## Summary

Extend the read-only PagerDuty adapter (`libs/integrations/src/pagerduty-adapter.ts`) with two new
operations — `readSchedules` (`GET /schedules/{id}`, `since`/`until`) and `readEscalationPolicy`
(`GET /escalation_policies/{id}`) — through the exact same injectable-client, fail-closed-credential,
throw-on-error contract `readOnCall` already uses. Add two new pure projection modules to
`libs/oncall` (`schedule.ts`, `handoff.ts`) that fold the incident timeline into the
already-shipped-but-unconsumed `ScheduleResolution`/`HandoffWarning`/`HandoffRecord` types
(`libs/oncall/src/types.ts`, landed by a prior, unimplemented pass at this same epic). Add an
on-demand schedule-resolution read path in `OnCallService`/`OnCallController` (mirroring
`resolveOnCall`/`getRoster`) for the room's live view, and a new `@Cron`-based
`OnCallHandoffSweepService` (mirroring `apps/core-api/src/edge/provisional-sweep.service.ts`) for the
durable, once-only handoff timeline event. Surface the result in a new, self-fetching `OnCallPanel`
room component (mirroring `StagingPanel`'s "returns null when the surface doesn't apply" pattern) and
fold the same projected facts into the manager brief (`libs/mcp-gateway/src/brief.ts`) as one new
`recordedFact()`-wrapped field, populated in-place inside `incident-reader.ts`'s existing single
bounded timeline read — never via a new cross-module service call.

Because nothing in the platform maps an open incident to a PagerDuty service today (verified — see
the CLOSED DECISION section below), the adapter's `configSchema` also gains one new optional field,
an org-level default `escalationPolicyIds`, so the room/sweep/brief have something real to resolve
against without a manual step. This is the one respect in which the adapter's config surface is NOT
"explicitly unchanged" — its two new READ methods are additive-only, but this one config field is a
genuine, deliberate addition, closed out with its own FR and docs update (see below).

This feature supersedes two prior, unimplemented specs for the same epic
(`specs/058-pd-schedules-escalation`, merged as docs only; `origin/059-oncall-room-surface`, an
unmerged and now-stale branch) — see research.md's "Reconciliation" section for exactly what from
each is reused vs. corrected.

## CLOSED DECISION — reachability (senior design review, 2026-08-19; closed autonomously, same day, per operator authorization to run this pipeline end-to-end without a pause)

**Nothing in the product supplies a PagerDuty schedule id or escalation-policy id to this feature,
so as drafted every surface it adds would have shipped DORMANT.** This is not a citation error — it
is a reachability hole the plan inherited from research.md R6 without carrying R6's own instruction
to "state that plainly in plan.md". Verified against live source during the senior review (see the
review's own findings, unchanged): `model Incident` has no service field; `resolveOnCall` has no
real caller; a PagerDuty-opened incident's `IncidentTriggeredPayload` carries a service *name*, not
an id, and never lands `rawPayload` on the timeline at all.

**Decision: closure (A) — an org-level default on the existing PagerDuty integration config.** Add
one optional field, `escalationPolicyIds` (comma-separated PagerDuty escalation policy ids), to
`PagerDutyIntegrationAdapter.configSchema` (`pagerduty-adapter.ts` lines 62-74). That schema already
drives the connection wizard generically (`libs/integrations/src/types.ts` line 20), so this is one
array entry, no new UI component, no migration — and it makes the room and brief self-configuring
for every open incident in a PagerDuty-configured org (US1/US2/US3 all become reachable, not just
`curl`-reachable).

**Why (A) over the alternatives**: (B) — shipping dormant — was rejected because it leaves the
epic's own stated premise ("the room cannot answer who's next") completely unmet; a feature whose
only demonstrable path is a manual API call is not what stories #212/#213 asked for. (C) — carrying
PagerDuty's service id through the trigger pipeline to map service→policy→schedule automatically per
incident — is the structurally more complete answer and is recorded as a named, real follow-up (see
research.md R6's own note that `PdIncidentData.serviceId` is already parsed and sitting unused in
`normalized.raw.event.data`), but it touches `libs/triggers` + `TriggersService.ingest` +
`IncidentTriggeredPayload` with a blast radius the epic's "Effort: S" sizing does not budget for.
(A) is the smallest change that makes every user story in spec.md actually demonstrable without a
manual step, at the accepted cost below.

**Trade-off accepted explicitly, and closed out immediately, not left dangling:**
- This **does** materially change the PagerDuty integration's connection flow, so constitution
  v1.2.0 item 1 (docs setup guide) re-applies. **FR-012 and FR-013 have been added to spec.md** to
  carry this: the new field ships with a docs-page text update explaining what it is and where to
  find a policy id in PagerDuty's own UI (`apps/docs/src/pages/integrations/PagerDuty.tsx`, added to
  its existing "1. On-call" section).
  **Honest, recorded gap**: the constitution's stronger requirement — *annotated screenshots* of the
  connection flow — is not met for this one new field in this pass. Every existing screenshot on that
  page is a real capture from a live PagerDuty account browsing session (see PR #1925); this feature
  has no PagerDuty test-account browser session available to capture a new one showing "where to
  find your escalation policy id," and fabricating one would violate this repo's own bar for that
  docs site. The text-only addition (which PagerDuty page and URL segment the id comes from) ships
  instead, and the screenshot is tracked as a follow-up — the same class of gap as T057 in the
  Grandbo feature (a live-browser walkthrough step not executed for lack of a live session), not
  glossed over.
- `contracts/pagerduty-adapter-reads.md`'s "Explicitly unchanged" section and research.md R1's
  "Neither method changes … `configSchema`" claim are **both revised** — see the correction note in
  each — to reflect that `configSchema` gains this one new optional field, while `capabilities`,
  `verify()`, and `readOnCall()` genuinely stay untouched, as originally claimed.
- spec.md's Assumption about "the existing incident→service mapping" is struck and replaced with an
  honest statement: there is no such mapping; this feature reads an **org-level default** escalation
  policy set, not a per-incident-resolved one. SC-001 is revised to say "for an org with a default
  escalation policy configured" rather than implying automatic per-service resolution.

## Technical Context

**Language/Version**: TypeScript 5.9 (Node 20+), matching the rest of the monorepo.
**Primary Dependencies**: `@pagerduty/pdjs` (already a dependency of `libs/integrations`, no version
change — research.md R1); `@nestjs/schedule` (`ScheduleModule.forRoot()`, already imported by six
other core-api modules — research.md R5); no new npm dependency anywhere in this feature.
**Storage**: PostgreSQL via Prisma (`libs/persistence`) for the event-sourced `timeline_events` table
this feature appends to (`oncall.schedule.resolved`, `oncall.handoff.occurred`); reads the existing
`Organization.onCallHandoffWarningMinutes` column (migration `0033`, already on `dev`) — **no new
migration**.
**Testing**: Jest across every touched project — contract-spec convention for the adapter
(`libs/integrations/test/*.contract-spec.ts`), pure-fold unit specs for `libs/oncall`
(`libs/oncall/test/*.spec.ts`), Nest unit specs beside source for `apps/core-api/src/oncall/*.spec.ts`,
`libs/mcp-gateway/test/brief.spec.ts`, and `renderToStaticMarkup`-based component specs for
`apps/web` (no jsdom in this project — research.md R10).
**Target Platform**: existing core-api (NestJS) service + existing web SPA (React/Vite), no new
deployable.
**Project Type**: web application (monorepo backend service + frontend SPA), extending existing apps.
**Performance Goals**: no new goal beyond the existing `oncall-read` capability's — a room-load
schedule resolution is a single bounded external HTTP call, same cost class as the existing on-call
roster read; the sweep runs at most once per 10 minutes per org, bounded by open-incident count.
**Constraints**: read-only, no PagerDuty write, ever (FR-001/FR-002); fail-closed on missing
credentials; every append idempotent (FR-006); a brief/room with no on-call data renders byte-identical
to today (FR-008/FR-010).
**Scale/Scope**: two adapter methods, two `libs/oncall` modules, two new event types, one new
core-api service method pair + one new `@Cron` sweep service, one new brief field, one new web panel.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design below.*

- **I. Buy/Adopt Over Build.** Uses the already-adopted `@pagerduty/pdjs` official client and the
  already-adopted `@nestjs/schedule` for the sweep — no new dependency evaluated or needed. PASS.
- **II. Security & Multi-Tenant Isolation.** All new reads/writes go through the existing
  `SessionAuthGuard`/`PoliciesGuard`/`@RequirePermission` stack already on `OnCallController`
  (`oncall.controller.ts` lines 11-13) and the existing tenant-scoped, RLS-enforced
  `timeline_events` table via `withTenant`/`resolveTenantIdBySlug` (never a bare
  `organization.findUnique`, per the repo's drift-alarm test — research.md R7). No new credential
  type: the same PagerDuty REST API token already configured for `oncall-read`. PASS.
- **III. Built for Scale & Statelessness.** The sweep is a stateless `@Cron` handler reading/writing
  only through Postgres (no in-memory timers, no per-instance state — research.md R5 explicitly
  rejects an in-memory `setTimeout` for this reason) and is safe under N replicas via OCC + a
  re-check-inside-the-retry-loop idempotency pattern already used by `appendAckIfAbsent`. PASS.
- **IV. Event-Sourced Truth & Auditability.** Both new facts (`oncall.schedule.resolved`,
  `oncall.handoff.occurred`) are immutable, actor-stamped timeline events, each carrying provenance
  (`lookupSeq`/`sourceLookupSeq`) back to the PagerDuty read that produced them, exactly like the
  existing `oncall.resolved` event. PASS.
- **V. Human-in-the-Loop.** Nothing in this feature writes to PagerDuty or to any external system —
  it is a pure read+record+display feature. N/A (no state-changing action to gate).
- **VI. Monorepo & NestJS Discipline.** All new backend code lives in existing NestJS apps/libs
  (`apps/core-api`, `libs/oncall`, `libs/integrations`, `libs/mcp-gateway`) using the framework's own
  building blocks (`@Cron`, existing Guards, existing module DI). PASS.
- **VII. Spec-Driven, Test-Backed Delivery.** Following this SDD pipeline; test plan in research.md
  R10, task-level detail in tasks.md.
- **Integration requirements (constitution v1.2.0, Development Workflow & Quality Gates).** This
  feature extends an ALREADY-integrated, already-documented provider (PagerDuty: docs page live at
  `apps/docs/src/pages/integrations/PagerDuty.tsx`, incident-triggering already live via the existing
  PagerDuty webhook guard pattern in `libs/triggers` — verified live: `POST /triggers/pagerduty/:slug`
  in `apps/core-api/src/triggers/pagerduty.controller.ts` line 49, guarded by
  `pagerduty-signature.guard.ts`) with two new **read-only** operations consumed **internally** (the
  war room + the manager brief). It does not add a new externally-facing provider.

  **Correction (senior design review, 2026-08-19): `get_signal_catalog`/`query_signals` do not
  exist and must not be cited as a live mechanism.** They are names from design documents
  (`EDGE_AGENT_INTEGRATION.md` §9.1, `docs/strategy/PRODUCT_PLAN.md` §4.6) for a never-built MCP surface — a
  correction this repo already recorded in
  `specs/20260818-github-repo-integration/research.md` (D3/D10) and
  `contracts/github-signal-plugin.md`. A repo-wide grep finds zero occurrences in `apps/` or
  `libs/`. The real dynamic-discovery mechanism the constitution's item 2 refers to is
  `libs/signals`' `PluginRegistry` (`libs/signals/src/{plugins,registry}`) surfaced by
  `GET /o/:slug/plugins` and `POST /o/:slug/incidents/:id/plugins/:source/invoke`
  (`apps/core-api/src/signals/signals.controller.ts`), whose registered sources today are
  `cloudwatch` / `coralogix` / `datadog` / `github`.

  Restated on the correct mechanism: PagerDuty is not a `SourcePlugin` at all, and the `oncall-read`
  capability has sat outside the plugin registry since feature 028 — this feature does not change
  that either way, so it introduces no *new* gap against item 2. **Recorded honestly rather than
  claimed as an exemption:** "who is on call now / who is next" is genuinely useful to the
  investigator agent, and the reason it stays unreachable to the agent is inherited scope, not a
  principled boundary. Bringing `oncall-read` into the plugin registry is a named follow-up (the
  same class as story #320's `TriggerSource` reconciliation), deliberately not built here.

  **Resolved (reachability decision closed above, option A):** item 1 re-applies because the new
  `escalationPolicyIds` config field changes the connection flow. Satisfied via FR-012 (the field)
  and FR-013 (a docs-page text update naming it and where to find a policy id) — with one honest,
  recorded gap: the annotated-*screenshot* half of item 1 is not met for this one field (no
  PagerDuty test-account browser session available to capture it this pass; see the CLOSED DECISION
  section above). Items 3 and 4 need no new work — incident-triggering already exists for PagerDuty
  and is unchanged by this feature; the Integrations Architecture page describes the shared
  connector model, which this feature does not alter.
- **Mandatory senior design review (v1.3.0).** Performed 2026-08-19 (see the CLOSED DECISION section
  above and the per-item corrections applied throughout this document, research.md, data-model.md,
  and contracts/pagerduty-adapter-reads.md). All must-fix findings resolved same-day; none deferred
  without a recorded reason.

**Result: PASS**, with one explicitly recorded, non-blocking documentation gap (see above). No
Complexity Tracking entries required.

## Project Structure

### Documentation (this feature)

```text
specs/20260819-121322-oncall-context-room/
├── plan.md              # This file
├── research.md          # Phase 0 output (already written by the Opus research pass)
├── data-model.md         # Phase 1 output
├── quickstart.md         # Phase 1 output
├── contracts/
│   └── pagerduty-adapter-reads.md
├── checklists/
│   └── requirements.md
└── tasks.md              # Phase 2 output (/speckit-tasks — not this command)
```

### Source Code (repository root)

This is the monorepo's existing NestJS-backend + React-SPA layout (`apps/` + `libs/`) — no new
project, no new deployable. Concrete paths touched by this feature:

```text
libs/integrations/src/
├── pagerduty-adapter.ts            # + readSchedules, readEscalationPolicy; + configSchema.escalationPolicyIds (CLOSED DECISION)
libs/integrations/test/
├── pagerduty-schedules.contract-spec.ts        # new
├── pagerduty-escalation-policy.contract-spec.ts # new

libs/oncall/src/
├── types.ts                         # unchanged (types already present)
├── events.ts                        # + oncall.schedule.resolved, oncall.handoff.occurred
├── schedule.ts                      # new — pure fold: timeline -> ScheduleResolution
├── handoff.ts                       # new — pure: ScheduleResolution + window -> HandoffWarning
└── index.ts                         # + new exports
libs/oncall/test/
├── schedule.spec.ts                 # new
├── handoff.spec.ts                  # new
└── schedule-events.spec.ts          # new (builder tests, matches <family>-events.spec.ts convention)

libs/mcp-gateway/src/
├── types.ts                         # + BriefInput.onCallSchedule, ManagerBriefView.onCallSchedule
└── brief.ts                         # + recordedFact()-wrapped emission
libs/mcp-gateway/test/
└── brief.spec.ts                    # + cases

apps/core-api/src/oncall/
├── oncall.service.ts                # + resolveSchedule, getScheduleResolution
├── oncall.controller.ts             # + GET/POST schedule-resolution routes
├── oncall.module.ts                 # + ScheduleModule.forRoot(), OnCallHandoffSweepService provider
├── oncall-handoff-sweep.service.ts  # new — @Cron sweep, mirrors provisional-sweep.service.ts
└── *.spec.ts                        # new unit specs beside each new/changed file
apps/core-api/src/integrations/
└── integrations.service.ts          # + readSchedules/readEscalationPolicy passthroughs
apps/core-api/src/mcp-gateway/
└── incident-reader.ts               # + in-place fold of oncall.schedule.resolved into managerBrief()
apps/core-api/test/integration/
└── (extend existing oncall + mcp-connector integration specs)

apps/web/src/api/
└── oncall.ts                        # + client functions for the new routes
apps/web/src/features/warroom/
├── OnCallPanel.tsx                  # new — self-fetching, mirrors StagingPanel
├── onCallDisplay.ts                 # new — pure display/countdown helpers (jsdom-free testable)
├── onCallDisplay.test.ts            # new — co-located, per apps/web's testMatch (see below)
├── OnCallPanel.test.tsx             # new — renderToStaticMarkup shape assertions
└── hooks/useOnCallSchedule.ts       # new
apps/web/src/pages/
└── WarRoomPage.tsx                  # + mount OnCallPanel in the existing CanvasPanel `extra` slot

apps/docs/src/pages/integrations/
└── PagerDuty.tsx                    # + text note on the new optional escalationPolicyIds field (CLOSED DECISION)
```

**Two web-layer path corrections made by the senior design review (2026-08-19), both verified
against the worktree:**

1. `WarRoomPage.tsx` lives at **`apps/web/src/pages/WarRoomPage.tsx`** (405 lines), NOT under
   `features/warroom/`. The `features/warroom/` directory holds the panels it composes
   (`CanvasPanel.tsx`, `StagingPanel.tsx`, `VettingPanel.tsx`, …); the page imports them by
   relative path (`../features/warroom/CanvasPanel`, line 30). The `CanvasPanel` `extra` slot is
   at `WarRoomPage.tsx` line 371, with `DemoWizard`/`StagingPanel`/`VettingPanel` at lines 376-378
   (`extra?: React.ReactNode` is declared at `CanvasPanel.tsx` line 228).
2. **There is no `test/` directory anywhere under `apps/web/src`.** `apps/web/jest.config.ts`
   `testMatch` is `['<rootDir>/src/**/*.test.ts', '<rootDir>/src/**/*.test.tsx']`, and every
   existing web spec is **co-located beside its source** (`CardActions.test.tsx`,
   `WarRoomHeader.test.tsx`, `remediationStatus.test.ts`, …). New specs follow that, not a
   `test/` subdirectory. Note the suffix differs from every backend project in this feature: web
   uses `*.test.ts(x)`, `libs/oncall` and `libs/mcp-gateway` use `*.spec.ts`, and
   `libs/integrations` uses `*.contract-spec.ts`.

**Structure Decision**: no new app, library, or top-level directory. Every change lands inside the
five existing units the epic's own scope already names (`libs/integrations`, `libs/oncall`,
`libs/mcp-gateway`, `apps/core-api`, `apps/web`), following each unit's own established internal
convention (verified file-by-file in research.md) rather than introducing a new one.

## Complexity Tracking

*No entries — Constitution Check passed with no violations requiring justification.*
