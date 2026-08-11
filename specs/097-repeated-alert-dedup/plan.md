# Implementation Plan: Repeated-Alert Dedup for Sources With No Stable Identity

**Branch**: `097-repeated-alert-dedup` | **Date**: 2026-08-11 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/097-repeated-alert-dedup/spec.md`

**Note**: This template is filled in by the `/speckit-plan` command. See `.specify/templates/plan-template.md` for the execution workflow.

## Summary

Story #322 asked for dedup on `TriggersService.ingest()`. Sibling story #229
(`specs/068-fingerprint-dedup/`, not yet merged, branch `068-fingerprint-dedup`) already adds an
attach-or-create fingerprint step to that exact method for every source with a stable
provider-native identity (CloudWatch alarm name, Datadog monitor id, PagerDuty dedup key,
Opsgenie alert id) — see spec.md's "Pre-Planning Finding". Per 068's own contract
(`specs/068-fingerprint-dedup/contracts/fingerprint-dedup.md`), a `NormalizedTrigger` whose
fingerprint computation yields no value skips 068's step entirely and creates a plain new
incident, exactly as today. This plan adds one additional step, inserted into that exact skip
path and nowhere else: a bounded, per-organization-configurable, Redis-coordinated correlation
fallback (`AlertCorrelationService`), keyed on `(tenantId, source, resolved entity, resolved
severity)` rather than a provider-native id (since none exists), reusing 068's own
`bumpRefireCount()`/`trigger.refired` attach mechanism and closed-incident-linking behavior
verbatim on a match, so an incident opened through this fallback is visually indistinguishable
from one opened through 068's own fingerprint path. Redis is the coordination store (already a
first-class dependency — `RedisIoAdapter`, `SloBurnRateCache` precedent) and is deliberately the
ONLY store: unlike 068, this feature does not add a durable table, because its whole point is a
bounded window, not a durable identity link — a Redis outage or restart degrades to "no
correlation, create the incident" (FR-008), which is the safe direction for a best-effort
fallback.

## Technical Context

**Language/Version**: TypeScript (NestJS), matching `apps/core-api`.
**Primary Dependencies**: `ioredis` (already a dependency — `RedisIoAdapter`,
`SloBurnRateCache`, `sign-in-state.store.ts`) for the correlation key; `node:crypto` (already used
throughout `apps/core-api/src/triggers/`) for the key hash. No new npm dependency.
**Storage**: Redis only — one namespaced key per correlation, `SET ... NX PX <window_ms>`, no new
Postgres table and no new migration for the correlation state itself. One new nullable
`Organization` column (`alertCorrelationWindowSeconds Int?`, platform default applied at read
time) for the per-org window override, mirroring `guestJoinEnabled`/`onCallHandoffWarningMinutes`.
**Testing**: Jest unit tests for the pure correlation-key derivation function; a Testcontainers +
`ioredis`-against-a-real-Redis integration spec (`alert-correlation.integration-spec.ts`) covering
the lifecycle in contracts/alert-correlation.md's "Shared invariant" list, including a
Redis-unreachable degradation case and a two-replica race case (reusing the
`startRealtimeStack()` two-Nest-instances-sharing-one-Redis harness feature 048/story #093 already
established, per `apps/core-api/test/integration/bootstrap.ts`).
**Target Platform**: Linux server (core-api container).
**Project Type**: Web service (NestJS monorepo) — backend-only; no new UI surface. The existing
incident read model gains nothing new — a correlation-fallback attach uses the exact same
`trigger.refired`/`previousIncidentId` fields 068 already surfaces, so 068's own read-model change
(if any) covers this feature for free.
**Performance Goals**: One Redis round trip per no-fingerprint trigger, replacing zero
round trips today — bounded, single-key, no scan (FR-007/SC-002).
**Constraints**: MUST NOT run for any trigger 068 already fingerprints (FR-001/SC-006); MUST fail
open on Redis unavailability (FR-008); MUST NOT create a second durable identity-link mechanism
competing with 068's `alert_fingerprint_links` (spec's own scope boundary); MUST NOT apply to
`manual`/`edge-investigation` triggers (FR-011).
**Scale/Scope**: One new service (`AlertCorrelationService`), one new Redis key helper, one small
integration point inside 068's own `ingest()` skip branch, one new nullable `Organization` column
+ migration, small additive changes to `triggers.controller.ts`/`integrations.controller.ts` (org
settings surface) — no new endpoint beyond an admin-gated PATCH for the window override, reusing
the existing org-settings route family. Zero new npm dependencies.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build**: Redis is already adopted (§6 stack); the evaluation of
  Alertmanager-vs-Redis-vs-projection was performed once, at the epic level (#319), and is not
  re-litigated per-story. No new library — the correlation lock reuses the same
  SET-NX/compare-and-release pattern `SloBurnRateCache`'s `TICK_LOCK` already established in this
  codebase. PASS.
- **II. Security & Multi-Tenant Isolation First**: Every Redis key is namespaced with `tenantId`
  (mirrors `slo:burn-rate:${tenantId}:...`); a cross-tenant collision on the same key material is
  structurally impossible (FR-012). No new credential, no new trust boundary. PASS.
- **III. Built for Scale & Statelessness**: Correlation state lives in Redis, not in any
  process's memory — correct under any number of replicas processing the same key concurrently
  (FR-007/SC-002), and durability of that state is explicitly NOT required (research.md R2) —
  losing it only ever produces one extra incident, never a merge or a drop. PASS.
- **IV. Event-Sourced Truth & Auditability**: Zero new timeline event types — reuses 068's
  `trigger.refired` verbatim (research.md R1). The Redis key itself is not a source of truth for
  anything durable; the incident timeline remains the only durable record of what happened. PASS.
- **V. Human-in-the-Loop**: This feature never changes incident status; attaching or opening a
  linked incident are both the same additive, informational writes 068 already performs. N/A /
  PASS.
- **VI. Monorepo & Framework Discipline**: Ordinary NestJS service inside
  `apps/core-api/src/triggers/`, one Prisma column + migration in `libs/persistence`. No new
  deployable service. PASS.
- **VII. Spec-Driven, Test-Backed Delivery**: FR-001–FR-012 and SC-001–SC-006 are each directly
  testable; the integration suite explicitly covers the Redis-unreachable path (SC-004) and the
  two-replica race (SC-002), not just the single-process happy path. PASS.

No violations requiring a Complexity Tracking entry.

## Project Structure

### Documentation (this feature)

```text
specs/097-repeated-alert-dedup/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md        # Phase 1 output (/speckit-plan command)
├── quickstart.md        # Phase 1 output (/speckit-plan command)
├── contracts/           # Phase 1 output (/speckit-plan command)
│   └── alert-correlation.md
└── tasks.md             # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
libs/persistence/prisma/
├── schema.prisma                                     # MODIFY: Organization gains
│                                                       # alertCorrelationWindowSeconds Int?
└── migrations/NNN_alert_correlation_window/           # NEW: migration.sql (one nullable column)

libs/triggers/src/
└── correlation-key.ts                                 # NEW: pure key-derivation helper

apps/core-api/src/triggers/
├── alert-correlation.service.ts                        # NEW: Redis SET-NX/attach logic,
│                                                        # mirrors SloBurnRateCache's connection
│                                                        # lifecycle + compare-and-release Lua
├── triggers.service.ts                                 # MODIFY: ingest()'s existing
│                                                        # "no fingerprint" skip branch (068) now
│                                                        # calls AlertCorrelationService first
├── triggers.controller.ts / integrations.controller.ts # MODIFY: admin-gated window-override
│                                                        # PATCH on the existing org-settings route
└── triggers.types.ts                                   # (no change — reuses NormalizedTrigger)

apps/core-api/test/integration/
└── alert-correlation.integration-spec.ts               # NEW
```

**Structure Decision**: Single project (NestJS monorepo). Entirely additive changes inside the
existing `apps/core-api/src/triggers/` directory plus one new Prisma migration and one small
addition to `libs/triggers`. No new deployable app, no new npm dependency. Depends on story #229
(`specs/068-fingerprint-dedup/`) landing first for the skip-branch integration point and the
shared `bumpRefireCount()` mechanism, and on story #320 (`specs/095-trigger-source-vocab/`) for
any source that would actually exercise the no-stable-id path today.

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

None.
