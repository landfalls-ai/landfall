# Implementation Plan: One Trigger-Source Vocabulary

**Branch**: `095-trigger-source-vocab` | **Date**: 2026-08-11 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/095-trigger-source-vocab/spec.md`

## Summary

`libs/contracts/src/trigger-events.ts`'s `TriggerSourceSchema` (which validates the persisted
`incident.triggered` timeline payload) and `libs/triggers/src/types.ts`'s `TriggerSource` (which
guards `normalizeTrigger`'s dispatch) are two independently-declared, disagreeing enumerations of
the same concept. `normalizeTrigger('coralogix', …)`/`normalizeTrigger('grafana', …)` produce a
`CanonicalTrigger.source` value the persisted-event schema rejects outright — a maintainer
following the existing normalize → persist code path from either of those two sources hits a
schema mismatch no amount of caller-side code can avoid. This blocks the rest of Epic #319 (story
#321 needs a source it normalizes to actually be persistable).

The fix is a pure consolidation: `libs/contracts` keeps the single canonical declaration (it is
already the stricter, persistence-facing side and has zero dependency on `libs/triggers`);
`libs/triggers` deletes its own declaration and imports the shared one. The reconciled vocabulary
is the union of both enums' current membership (8 values) — additive only, so every value already
present in production data keeps validating (Principle IV). `source` stays one flat enum; the
existing `ingest` discriminator already correctly separates the "which credential path admitted
this" concept and is left untouched (research.md Decision 2). No migration (the value lives only
in a JSON event payload). No new dependency, no new route, no behavior change outside the type
layer and the one pre-existing test that encoded the defect as an intentional temporary lock.

## Technical Context

**Language/Version**: TypeScript (repo-wide Nx/pnpm monorepo standard)
**Primary Dependencies**: `zod` (already a `libs/contracts` dependency; no new dependency added)
**Storage**: N/A — no persisted schema change. The value lives inside `TimelineEvent.payload`
(Postgres `Json` column, `libs/persistence/prisma/schema.prisma`), never a typed column.
**Testing**: Jest (`libs/contracts`, `libs/triggers` unit suites); existing core-api Testcontainers
trigger integration suites (regression gate, run unmodified)
**Target Platform**: Node.js backend (NestJS `apps/core-api`) + shared TS libraries
**Project Type**: Monorepo library change (two `libs/` packages), zero application/route surface
**Performance Goals**: N/A — no runtime-hot-path behavior change; a zod enum membership check is
the same asymptotic cost as the string-array `.includes()` it replaces
**Constraints**: Additive only (no value that validates today may stop validating); zero migration;
zero new npm dependency; `libs/contracts` must not gain a dependency on `libs/triggers` (would be
a circular-risk direction — see research.md Decision 1)
**Scale/Scope**: Two library files change declaration; a small, fixed set of import-site call
sites (enumerated in data-model.md) switch from a local declaration to an import; one pre-existing
test file gets a deliberate, recorded update

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build**: N/A — no infrastructure component introduced; this is a type
  consolidation inside code already owned by the repo. PASS.
- **II. Security & Multi-Tenant Isolation First**: N/A — no authorization, tenancy, or credential
  surface touched. `ingest` (the field that actually carries admission-path/credential semantics)
  is explicitly left untouched (research.md Decision 2). PASS.
- **III. Built for Scale & Statelessness**: N/A — no stateful component, no service topology
  change. PASS.
- **IV. Event-Sourced Truth & Immutable Auditability**: directly engaged and directly honored —
  the reconciled vocabulary is a strict superset of what's already persisted (FR-004/FR-007), so
  no historical `incident.triggered` payload is reinterpreted or invalidated; the timeline is never
  rewritten. This is the load-bearing constraint of the whole story. PASS.
- **V. Human-in-the-Loop for State-Changing Actions**: N/A — no state-changing action, no write
  path, no approval-gated surface touched. PASS.
- **VI. Monorepo & Framework Discipline**: reinforced, not violated — this story removes a
  duplicate type declaration in favor of the shared `libs/contracts` location, which is exactly
  the "shared definitions live in one place" discipline the monorepo structure exists to enable.
  PASS.
- **VII. Spec-Driven, Test-Backed Delivery**: this plan documents the design decision (research.md
  Decision 2) with its rejected alternative per the spec's own FR-008; the regression gate is the
  existing (unmodified, except the one deliberately-flipped case) trigger test suites, per
  FR-010/SC-003. PASS.
- **Integration documentation requirement** (Development Workflow & Quality Gates): N/A — this
  story adds no externally-facing integration, telemetry source, or provider; it is an internal
  type-consistency fix underneath integrations that already have their own docs (Coralogix,
  Grafana are not new providers here — normalizers for both already exist from feature 011).

No violations. No Complexity Tracking entries required.

## Project Structure

### Documentation (this feature)

```text
specs/095-trigger-source-vocab/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output
├── quickstart.md        # Phase 1 output
├── contracts/
│   └── trigger-source.md # Phase 1 output — the reconciled internal type contract
└── tasks.md             # Phase 2 output (/speckit-tasks command — NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
libs/contracts/src/trigger-events.ts   # Canonical TriggerSourceSchema — widened, not moved
libs/contracts/test/trigger-events.spec.ts  # 'is still a closed vocabulary' case updated

libs/triggers/src/types.ts             # Own TriggerSource/TRIGGER_SOURCES declaration removed;
                                        # imports the shared type/list from @landfall/contracts
libs/triggers/src/normalize.ts         # Dispatch guard's import source switches accordingly

apps/core-api/src/triggers/triggers.types.ts  # Already imports from @landfall/contracts;
                                        # no change expected, verified during implementation
```

**Structure Decision**: Single-project monorepo change confined to two existing `libs/` packages
(`libs/contracts`, `libs/triggers`) plus their existing test files. No new package, no new app
module, no new directory. `libs/contracts` remains dependency-free of `libs/triggers` (the
dependency edge runs the other way, as it already does for `apps/core-api`).

## Complexity Tracking

*No violations — table intentionally empty.*
