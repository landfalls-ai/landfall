# Implementation Plan: Main-Context Integrity

**Branch**: `20260904-095747-main-context-integrity` | **Date**: 2026-09-04 | **Spec**: [spec.md](spec.md)
**Input**: Feature specification from `/specs/20260904-095747-main-context-integrity/spec.md`

## Summary

Make "in the main context" mean one thing everywhere. Seven operator decisions from the
2026-09-04 verification: (1) an external agent's finding or hypothesis is staged through the real
admission write path and stays out of other agents' context until admitted; (2) an org admin can
admit a waiting item with a reason, behind an org setting that defaults on; (3) a member's vote
on their own claim is visibly ignored instead of silently; (4) the postmortem headlines only
admitted hypotheses and is built with the org's real gate and roster; (5) org memory extracts
only admitted claims, files them under real subjects, and downgrades what it already stored from
unadmitted ones; (6) a web-declared incident gets its declaration event; (7) the attention chip
counts only what needs the viewer's action and hosted-connector reads record a pull.

Technical approach (research.md R1–R7): reuse `AdmissionService.stage` / `override`, the
governance-settings route and audit row, `admittedOnly`, `buildPostmortem`'s existing claim
projection, the org-memory repository and downgrade service, `ContextPullService`, and the
existing Context-tab components. New: one column + migration, one admin route, one pure
`deriveSubject`, one one-shot backfill reactor, additive event fields.

## Technical Context

**Language/Version**: TypeScript 5 / Node 22; NestJS 10 (core-api), React 18 + Vite (web), Go (CLI, untouched)
**Primary Dependencies**: `@landfall/vetting` (admission, governance, attention), `@landfall/scribe`, `@landfall/org-memory`, `@landfall/edge-consolidation`, `@landfall/mcp-gateway`, Prisma, NATS, OpenFGA (`@landfall/auth` guards), TanStack Query, zod (`@landfall/contracts`)
**Storage**: PostgreSQL (timeline events; `organizations` gains `admin_admit_enabled`; org-memory tables unchanged), pgvector as today
**Testing**: Jest unit (libs + core-api), core-api Testcontainers integration, warroom-ui/web Jest, Playwright e2e (`apps/web/test/e2e`)
**Target Platform**: Linux containers (AWS dev/prod), browser SPA
**Project Type**: monorepo web service + SPA
**Performance Goals**: staging an agent share adds one projection + one append to the contribution path (same cost as a human proposal, < 300 ms locally per the parent feature's SC-007); backfill runs once per tenant off the request path
**Constraints**: every write stays event-sourced and additive (no rewrite of existing events); admin route default-deny; no execution or writes to external systems
**Scale/Scope**: ~14 source files touched in core-api, 4 libs, 6 web/warroom-ui components; 1 migration; ~25 tests

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Assessment |
| --- | --- |
| I. Buy/adopt over build, core only | PASS. No new infrastructure; every mechanism reuses an existing service, route or lib (research R8). |
| II. Security & tenant isolation first | PASS. The admit route is a new declarative `@RequirePermission('admin')` guard plus a service-level setting check (default-deny when off); every read is tenant-scoped through existing services; the connector pull uses the grant's tenant and human. |
| III. Scale & statelessness | PASS. Staging rides the existing contribution request; extraction/backfill run on the reactors role with idempotent markers; nothing node-local. |
| IV. Event-sourced truth & audit | PASS. New facts are events (`claim.staged` for agent shares with provenance, `claim.admitted.reason`, `incident.opened` on declare, `governance.pulled` channel `connector`); the setting change writes the semantic `governance.settings.changed` audit row; memory downgrades are recorded through the existing entry-event path. |
| V. Agents suggest, humans apply | PASS. Nothing executes; an agent share is a suggestion that now waits for humans; admit is a human decision with a reason. |
| VI. Monorepo & NestJS discipline | PASS. Guards, pipes (zod), existing modules; CLI untouched (separate repo, out of scope). |
| VII. Spec-driven, test-backed | PASS. Contracts updated in `contracts/`; unit + integration + e2e tests enumerated in quickstart §10 and tasks. |

No deviations. Complexity Tracking is empty.

## Project Structure

### Documentation (this feature)

```text
specs/20260904-095747-main-context-integrity/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── agent-share-staging.md
│   ├── admin-admit.md
│   ├── postmortem-record.md
│   └── memory-and-pulls.md
├── checklists/requirements.md
└── tasks.md   # /speckit-tasks, after the senior design review
```

### Source Code (repository root)

```text
apps/core-api/src/
├── edge/edge.service.ts                    # gated marker on finding/hypothesis; hand off to staging (R1)
├── edge/edge-staging.service.ts            # NEW: stages via AdmissionService (ModuleRef), dedupe, skip when closed (R1)
├── vetting/context-filter.ts               # gated rows (R1)
├── realtime/realtime-vetting.filter.ts     # edge.finding/hypothesis become filterable (R1)
├── vetting/admission-gate.service.ts       # adminAdmitEnabled(slug) (R2)
├── vetting/admission.controller.ts         # POST claims/:seq/admit (R2)
├── vetting/admission.service.ts            # setting check on admit; reason on claim.admitted (R2)
├── vetting/governance.service.ts           # optionsFor(slug, incident) (R4)
├── organizations/governance-settings.controller.ts, organizations.service.ts  # adminAdmitEnabled (R2)
├── scribe/scribe.service.ts                # pass real gate + roster (R4)
├── org-memory/org-memory-extraction.service.ts   # admitted only + deriveSubject (R5)
├── org-memory/org-memory-backfill.service.ts     # NEW one-shot downgrade (R5)
├── incidents/incidents.service.ts          # incident.opened on manual create (R6)
├── mcp-gateway/incident-reader.ts          # sharedContext through agentVisible (R1); connector pulls (R7)
└── edge/context-pull.service.ts            # route/channel 'connector' (R7)
libs/
├── vetting/src/{events,claims,governance,admission,attention,types}.ts
├── scribe/src/{postmortem,export,types}.ts
├── org-memory/src/{subject,extraction,types}.ts   # subject.ts NEW
├── contracts/src/dto/governance.ts         # PULL_CHANNELS/PULL_ROUTES + governance-settings schema
├── persistence/prisma/{schema.prisma, migrations/0055_admin_admit_setting/}
└── warroom-ui/src/{governance/*,warroom/hooks/useAdmission.ts,api/*}
apps/web/src/{features/grandbo/GrandboPage.tsx, admin/*, api/governanceSettings.ts, test/e2e/governance.e2e.ts}
apps/docs/src/pages/architecture/{MainContext,OrgMemory}.tsx
```

**Structure Decision**: existing monorepo layout; no new app or lib, one new file in
`libs/org-memory/src` and one new reactor service in `apps/core-api/src/org-memory`.

## Phase 0 — Research

Complete: `research.md` R1–R8, every reuse claim checked against the tree at `2883230e`.
No NEEDS CLARIFICATION remained (the spec's decisions were taken by the operator).

## Phase 1 — Design

- `data-model.md`: the additive event fields, the new column, the subject derivation, the
  postmortem record fields, the pull channel.
- `contracts/`: four contract notes (agent-share staging and visibility; admin admit route +
  setting; postmortem record; memory extraction + connector pulls).
- `quickstart.md`: how to run each story locally and on the deployed app, and the test commands.
- Agent context: per the operator's standing rule, `CLAUDE.md`'s Active-plan pointer is updated
  only when a feature ships; nothing is changed there now.

## Post-design Constitution Check

Re-evaluated after Phase 1: unchanged, PASS on all seven; the admin route's guard and the
default-deny setting check are the two security-relevant additions and both are declarative.

## Risks and open verifications (carried into tasks)

1. Agent visibility has three chokepoints after this feature: `agentVisible` (frame, delta,
   events, routing, diagnosis, chat reaction), the realtime filter, and the connector's
   `sharedContext`. The senior review found the last two open; any new agent read path must go
   through `agentVisible` (a structural test asserts the connector does).
2. Connector-only members are not roster members today; the `members` input is extended (R7).
3. `create()` appends `incident.opened` for `source: 'manual'` only; demo appends `demo.marked`
   and triggers append `incident.triggered`, so nothing double-declares. `appendEventInTx` skips
   `appendEvent`'s post-commit fan-out (`postgres-context-driver.ts:202-205`): verify realtime
   still delivers the declaration or accept first-load visibility (R6).
6. Staging adds several timeline reads to the contribution path and is awaited inside the
   contribution request; measured on the deployed app at T048 (research "Implementation notes"
   item 8). If the p95 regresses, the staging call moves after the response.
7. Lazy `ModuleRef` resolution across modules must go through the Symbol tokens in
   `vetting/injection-tokens.ts`; a class-value import re-creates the boot-time ring
   (implementation notes item 1).
4. Changing the postmortem headline rule re-ranks existing records on read (the record is a
   fold): Landfall 148's headline becomes "no root cause was established" because its
   hypothesis is still waiting. Accepted by the operator's decision 4; called out in the docs.
5. Backfill downgrades run once per tenant on the reactors role; on dev `BACKGROUND_ROLES`
   includes `reactors` on the worker container only (`docker-compose.yml.tftpl:168`), which is
   where extraction already runs.

## Senior design review (constitution v1.3.0 gate)

Done 2026-09-04 (independent agent, live source at `8a834909`): 4 must-fix and 11 should-fix
findings, all applied; recorded at the end of `research.md` under "Review". Ready for
`/speckit-tasks`.
