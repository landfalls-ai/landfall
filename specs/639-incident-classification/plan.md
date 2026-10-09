# Implementation Plan: Incident classification — security vs. infra/app "color"

**Branch**: `639-incident-classification` | **Date**: 2026-09-10 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/639-incident-classification/spec.md` (GitHub epic
[#639](https://github.com/landfalls-ai/landfall/issues/639), stories
[#642](https://github.com/landfalls-ai/landfall/issues/642)/
[#643](https://github.com/landfalls-ai/landfall/issues/643))

## Summary

Add a fourth event-sourced read-model field, `category` (`security` | `infra` | `app` | unset),
to the `Incident` projection, alongside the existing `status`/`severity`/`title`. It is
auto-suggested at trigger-ingest time from an explicit, checked-in `TriggerSource → category`
mapping in `libs/contracts` (a companion `categoryConfirmed` flag distinguishes an unreviewed
suggestion from a human decision), displayed as a badge in the war-room header and the incident
list (existing badge/slot composition, no new UI surface), and confirmed or overridden by a human
in one action via a new `category.changed` human-only timeline event — mirroring the resolve
control's existing `useHumanEvent`-based pattern. The mapping and the read shape are published as
a formal contract (`contracts/incident-category-read-contract.md`) for two later, out-of-scope
sibling epics (#640 routing, #641 Cortex XDR) to build against without re-deriving anything.

## Technical Context

**Language/Version**: TypeScript (NestJS backend, React frontend) — matches the rest of the
monorepo; no new language.
**Primary Dependencies**: `@nestjs/*` (existing), `zod` (existing, for the new
`IncidentCategorySchema`/payload schemas), `@prisma/client` (existing), `@tanstack/react-query`
(existing, for the new `useCategoryOverride` hook) — no new dependency is introduced.
**Storage**: PostgreSQL via Prisma — two new nullable/defaulted columns on the existing
`incidents` table (migration `0060`); no new table.
**Testing**: Jest unit tests (`incident-events.spec.ts`, contracts-package mapping test,
`triggers.service` provider specs, web component tests) — matches existing patterns exactly; no
new integration (Testcontainers) surface is introduced beyond what the existing incident-append
integration suite already covers, since this reuses the existing append/fold/refresh pipeline.
**Target Platform**: Same as every other incident-timeline feature — `apps/core-api` (NestJS,
containerized) + `apps/web` (React SPA), no new deployable unit.
**Project Type**: Web application (existing monorepo structure) — this feature touches
`libs/contracts`, `libs/persistence`, `apps/core-api`, `libs/warroom-ui`, `apps/web`; no new
app/lib is created.
**Performance Goals**: No new performance target — one additional column read/write per existing
incident-append transaction, one additional (optional) event append per trigger-ingest call;
negligible relative to the existing per-append cost.
**Constraints**: Must not retroactively classify existing incidents (FR-012); must not introduce
a new permission model (FR-015); must not add a new endpoint where the existing state/list reads
already cover the field (FR-013).
**Scale/Scope** (post-review, matches the file list above exactly — M1 added the two files that
make the feature actually reach a consumer): Backend: 1 new contracts file, 2 new event types, 2
new Prisma columns, 4 touched files (`incident-events.ts`, `incidents.service.ts`
[`toIncidentView`+`refreshProjections`+`IncidentView`+`listIncidents`'s select],
`triggers.service.ts`, `dto/incidents.ts`'s human-only-events list). Frontend: 1 new label-map
file (in `libs/warroom-ui`, not `apps/web`), 1 new badge component, 1 new override-control
component + hook + 1 new api function, plus edits to `WarRoomHeader.tsx`,
`hooks/useIncidentMeta.ts` (the actual war-room data source), `WarRoomPage.tsx`, and
`OrgDashboardPage.tsx`. No `NEEDS CLARIFICATION` remains — every open question was resolved in
`spec.md`'s Clarifications section or in `research.md`.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Evidence |
|---|---|---|
| I. Buy/adopt over build | PASS | No new infrastructure plumbing introduced — this is a domain read-model field using the exact existing event-sourcing/Prisma/zod stack. Nothing here is a candidate for an OSS/provider adoption decision. |
| II. Security & tenant isolation | PASS | `category`/`categoryConfirmed` live on the existing `Incident` row, inheriting its existing tenant scoping (`tenantId` FK, RLS/explicit-predicate posture already documented at `incidents.service.ts`'s `listIncidents`). `category.changed` is gated by the existing `HUMAN_ONLY_EVENT_TYPES` check (refuses edge/guest principals) — no new route, no new secret, no new cross-tenant read surface. |
| III. Stateless & N-up safe | PASS | No new background/worker path. The `category.suggested` append happens synchronously inside the existing `TriggersService.ingest()` transaction-adjacent flow (same as `severity.proposed` today); the human override goes through the existing `appendEventInTxImpl` → `refreshProjections` transaction, already safe under concurrent instances via the existing `expectedSeq` optimistic-concurrency check (no new lock needed — reuses the mechanism `status.changed`/`severity.changed` already rely on). |
| IV. Event-sourced truth & provenance | PASS | `category` is a fold over two new timeline events (`category.suggested`, `category.changed`), never an independently-mutated column — `refreshProjections` is the only writer of the Prisma columns, exactly like `status`/`severity`/`title`. Every suggestion carries its originating `source` (provenance); every human change carries `previousCategory` plus the standard event envelope's `actorId`/`occurredAt`. |
| V. Suggest only, one approval | PASS | This principle's language is about remediation/execution, not classification, but the same posture is deliberately applied here per the epic's own framing: `category.suggested` is never authoritative until a human decision (`category.changed`) confirms or overrides it (research.md Decision 2's asymmetric fold — a later suggestion can never silently overwrite a human's prior decision). No approve/execute surface is added; this is a read/annotate feature, not a remediation. |
| VI. Monorepo & NestJS | PASS | All new code lands in `libs/contracts`, `libs/persistence`, `apps/core-api`, `libs/warroom-ui`, `apps/web` — no new service, no distribution exception invoked. |
| VII. Spec-driven, test-backed | PASS | This plan + `contracts/incident-category-read-contract.md` + `data-model.md` are the published contract; `quickstart.md` §8 enumerates the specific new/extended unit tests (fold asymmetry, human-only-event coverage, mapping-table exhaustiveness, web label/badge states, trigger-ingest seeding). |

**Integration Definition of Done** — N/A as a whole (this feature adds no new externally-facing
integration — no new telemetry source, cloud account type, comms/paging provider, auth provider,
or source-control provider; it classifies incidents from sources already connected), but per the
senior design review (S1), item 2 gets its own reasoned entry rather than a blanket N/A, since it
is the one item this feature's own scope genuinely touches:

| Requirement | Status | Evidence |
|---|---|---|
| 1. Docs-site setup guide | N/A | No new connectable provider/integration is added. |
| 2. Dynamic agent access | **Deliberately not covered — a scope call, not an oversight** | Category does NOT reach the war-room agent brief (`FrameIncidentSummary`/`room-state.port.ts`'s `readFrame`, hand-picked field list: `title`/`severity`/`status`/`alertSource`/`alertEntity`) or the in-process Beacon/diagnosis-agent's `AgentContext` (which never carried `severity` either — the same existing precedent). This is recorded, not silently assumed: see the published read contract §5 and `data-model.md` §8. Epic #641 (Cortex XDR) is the natural future consumer of a `security` classification reaching an agent; adding it there is a small, later change to `FrameIncidentSummary`, not something this feature's own read-contract promises is already done. |
| 3. Incident-triggering | N/A | No new trigger source is added; this feature only classifies incidents from sources already connected. |
| 4. Architecture page | N/A | No new integration to document. |

**Post-design re-check (after Phase 1)**: Confirmed every mechanism cited above against the live
source (schema.prisma, incident-events.ts, triggers.service.ts, dto/incidents.ts,
incidents.service.ts, WarRoomHeader.tsx, ResolveControl.tsx/StageControl.tsx/
useResolveIncident.ts/useHumanEvent.ts, alertSourceLabel.ts, trigger-sources.ts,
useIncidentMeta.ts, incidents.controller.ts, human-only-events.spec.ts, room-state.port.ts,
context-frame/types.ts).

**Mandatory senior design review** (constitution v1.3.0): RUN (Opus, adversarial), 2026-09-10.
5 must-fix, 5 should-fix, 6 nits. All 16 findings fixed before `/speckit-tasks` proceeded — see
`data-model.md`'s "Post-review revision" header and the inline `M1`/`M2`/.../`S1`-`S5`/`N1`-`N6`
markers throughout `data-model.md`, `research.md`, `spec.md`, and the published
`contracts/incident-category-read-contract.md` for exactly what changed and why. No finding was
deferred.

## Project Structure

### Documentation (this feature)

```text
specs/639-incident-classification/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output
├── quickstart.md        # Phase 1 output
├── contracts/
│   └── incident-category-read-contract.md   # Phase 1 output — the public read contract for #640/#641
└── tasks.md             # NOT created by this plan — /speckit-tasks, deliberately not run yet
```

### Source Code (repository root)

**Structure Decision**: Existing web-application monorepo structure (NestJS backend apps under
`apps/`, shared libraries under `libs/`, React SPA under `apps/web`) — no new project/app/lib is
created. This feature only touches existing modules:

```text
libs/
├── contracts/src/
│   ├── incident-category.ts          # NEW — IncidentCategory enum, TRIGGER_SOURCE_CATEGORY_MAP, suggestCategoryForSource
│   ├── trigger-events.ts             # EDIT — TRIGGER_EVENT_TYPES.CATEGORY_SUGGESTED, CategorySuggestedPayloadSchema
│   ├── dto/incidents.ts              # EDIT — HUMAN_ONLY_EVENT_TYPES += 'category.changed', CategoryChangedPayloadSchema
│   └── index.ts                      # EDIT — export the new incident-category module
├── contracts/test/
│   ├── incident-category.spec.ts     # NEW — every TRIGGER_SOURCES member exercised against the map
│   └── human-only-events.spec.ts     # EDIT (M2) — the hardcoded exhaustive-list assertion, separate
│                                        from incidents-human-only-events.spec.ts's parameterized suite
├── persistence/prisma/
│   ├── schema.prisma                 # EDIT — Incident.category, Incident.categoryConfirmed
│   └── migrations/0060_incident_category/migration.sql   # NEW
└── warroom-ui/src/
    ├── api/incidents.ts              # EDIT — Incident/IncidentState fields, setIncidentCategory()
    ├── lib/incidentCategoryLabel.ts  # NEW (M1/plan correction — lives here, NOT apps/web/src/lib/)
    ├── lib/incidentCategoryLabel.test.ts  # NEW
    ├── index.ts                      # EDIT — export CategoryBadge/CategoryOverrideControl/useCategoryOverride/lib
    └── warroom/
        ├── WarRoomHeader.tsx         # EDIT (M1/N3) — category/categoryConfirmed props, categorySlot, EXPORT the props interface
        ├── WarRoomHeader.test.tsx    # EDIT — new describe block for the classification badge
        ├── hooks/useIncidentMeta.ts  # EDIT (M1 — the actual missing data source) — IncidentMeta.category/categoryConfirmed
        ├── CategoryBadge.tsx         # NEW (M3 — text-prefix suggested state)
        ├── CategoryBadge.test.tsx    # NEW
        ├── CategoryOverrideControl.tsx  # NEW
        ├── CategoryOverrideControl.test.tsx  # NEW
        └── hooks/useCategoryOverride.ts # NEW

apps/
├── core-api/src/
│   ├── incidents/
│   │   ├── incident-events.ts        # EDIT — new event types, IncidentState fields, applyEvent cases (M4 fold guard)
│   │   ├── incident-events.spec.ts   # EDIT — new test cases incl. the M4 malformed-payload regression block
│   │   ├── incidents.service.ts      # EDIT (M1) — toIncidentView (the actual missing consumer), refreshProjections, IncidentView, listIncidents select
│   │   └── incidents-human-only-events.spec.ts   # unchanged (parameterized — picks up new type automatically)
│   └── triggers/
│       └── triggers.service.ts       # EDIT — seed category.suggested in the shared ingest() method (S3: non-fatal try/catch)
└── web/src/
    └── pages/
        ├── WarRoomPage.tsx           # EDIT (M1) — composes meta.category/categoryConfirmed into WarRoomHeader, wires categorySlot/useCategoryOverride
        └── OrgDashboardPage.tsx      # EDIT — IncidentRow renders CategoryBadge (imported from @landfall/warroom-ui)
```

## Complexity Tracking

*No entries* — the Constitution Check found no violations requiring justification. This feature
reuses every existing mechanism (event-sourced fold, `HUMAN_ONLY_EVENT_TYPES` gate, `useHumanEvent`
optimistic-concurrency pattern, per-enum label-map convention, `libs/contracts` as the shared
vocabulary package) rather than introducing anything new to justify.
