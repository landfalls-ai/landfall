# Implementation Plan: A change-source port and a `change` capability

**Branch**: `077-change-source-capability` | **Date**: 2026-08-09 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/077-change-source-capability/spec.md` (GitHub issue landfalls-ai/landfall#285, epic #284)

## Summary

Change correlation ("was there a deploy?") today resolves through exactly one hardcoded CloudWatch
log group (`/landfall/deployments/web-edge`), gated to exactly one entity kind
(`cloudfront_distribution`), read through one hardcoded provider call
(`this.signals.invoke('cloudwatch', 'filterLogEvents', …)`). This plan adds `change` to the
integration `Capability` vocabulary, replaces the hardcoded `MonitoredChangeSource` resolution
with a tenant-configuration-driven lookup, and introduces a provider-agnostic change-source read
contract ("changes affecting this entity in this window" → raw payload) that the existing
CloudWatch-log-group scan becomes one implementation of, not the interface. The simulator's own
log group becomes an ordinary registered change source rather than a special case. No new
timeline event type, no migration, no cross-provider normalization — this is a de-hardcoding and
a seam, not a new data source.

## Technical Context

**Language/Version**: TypeScript 5.x (Node.js), NestJS on `apps/core-api`
**Primary Dependencies**: `@landfall/integrations` (adapter/capability framework), `@landfall/signals`
(credential-proxied `PluginRegistry` + `RawResult` envelope), existing `TenantCredentialResolver` /
`TenantPluginRegistry` (feature 046)
**Storage**: N/A — no new persistent state; reuses the existing `integration_configs` table (041) and
in-process 60s credential/capability cache (046). No migration.
**Testing**: Jest unit tests (`libs/integrations`, `libs/signals`, `apps/core-api` watcher), the existing
Testcontainers integration suite, and the canonical `libs/simulation/src/evals/cloudfront-5xx.evals.ts`
eval, which must keep passing unmodified.
**Target Platform**: `apps/core-api` (NestJS service), read-only — no new deployable unit.
**Project Type**: Web service (monorepo `apps/` + `libs/`, existing structure).
**Performance Goals**: No new latency budget — reuses the existing per-tenant resolver's 60s cache; a
change-correlation read must not add a second, uncached resolution path.
**Constraints**: Zero new timeline event types, zero migrations, zero new npm dependencies; the
`change.detected` event payload shape is byte-identical to today's.
**Scale/Scope**: Touches the incident watcher (`apps/core-api/src/incidents/watcher/`), the dashboard
live-resource resolver, the diagnosis agent's live-data port, `libs/integrations` (capability
vocabulary), and the tenant-credential-resolver's source vocabulary. No new app, no new lib (the new
port is added to the existing `@landfall/integrations` or `@landfall/signals` surface — see
research.md Decision 2).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build** — PASS. No new infrastructure component. The change-source port is a
  new TypeScript interface inside the existing integration framework, following the exact pattern
  already used for telemetry (`IntegrationAdapter` + per-tenant resolver). Nothing here is
  infra-shaped in the sense Principle I gates (no new datastore, no new message bus, no new auth
  mechanism).
- **II. Security & Multi-Tenant Isolation First** — PASS. Change-source credential resolution reuses
  the existing per-tenant `TenantCredentialResolver` verbatim (same cache key shape, same fail-closed
  not-configured/ambiguous/unknown-connection outcomes) — no new resolution path, no new place a
  cross-tenant read could be introduced.
- **III. Built for Scale & Statelessness** — PASS. No new persistent or in-memory state beyond what
  the existing 60s resolver cache already holds; the watcher, dashboard resolver, and diagnosis
  live-data port remain stateless per-request.
- **IV. Event-Sourced Truth & Immutable Auditability** — PASS. `change.detected`'s shape and
  provenance requirement are unchanged (FR-009); every appended event still carries `provenance`
  pointing at the exact source/query it came from, now naming the *configured* source instead of a
  literal.
- **V. Human-in-the-Loop** — N/A. This is a read-only capability (watcher observation + agent
  discovery); no state-changing/write action is introduced.
- **VI. Monorepo & Framework Discipline** — PASS. All changes live inside the existing monorepo
  layout (`apps/core-api`, `libs/integrations`, `libs/signals`); no new deployable service.
- **VII. Spec-Driven, Test-Backed Delivery** — PASS. The canonical CloudFront 5xx scenario + eval
  remain the regression guard (SC-004); new structural tests assert the hardcoded-literal removal
  (SC-001) and the entity-kind-gate removal (SC-002).

No deviations. Complexity Tracking table is empty (see below).

## Project Structure

### Documentation (this feature)

```text
specs/077-change-source-capability/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md         # Phase 1 output (/speckit-plan command)
├── quickstart.md         # Phase 1 output (/speckit-plan command)
├── contracts/            # Phase 1 output (/speckit-plan command)
│   └── change-source-port.md
└── tasks.md              # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
libs/integrations/src/
├── types.ts                     # Capability += 'change' (FR-001)
└── change-source.ts             # NEW — the provider-agnostic port contract (FR-003):
                                  #   ChangeSourceRead(entity, window, ctx) -> RawResult

libs/signals/src/plugins/
└── (existing CloudWatch source plugin, unchanged) — the CloudWatch-log-group scan becomes
    one caller of the new port, not the port itself.

apps/core-api/src/
├── signals/
│   └── tenant-credential-resolver.ts   # extend SOURCE_TO_INTEGRATION-adjacent vocabulary so a
│                                        # change-source lookup resolves through the SAME
│                                        # per-tenant resolver (FR-012, FR-013)
├── incidents/watcher/
│   ├── watcher.types.ts         # MonitoredChangeSource resolution becomes configuration-driven,
│   │                             # not entity.kind-gated (FR-004, FR-005)
│   └── watcher.service.ts       # evaluateChange() resolves its provider from configuration
│                                 # (FR-006), returns a distinguishable not-connected/degraded/
│                                 # answered outcome (FR-007, FR-008)
├── dashboards/
│   └── live-resource-catalog.ts # 'deploy/changes' resource key stops hardcoding the log group
├── diagnosis/
│   └── live-data.ts             # same de-hardcoding for the agent's live-data port
└── signals/signals.controller.ts (or equivalent) — surfaces the not-connected/degraded/answered
    outcome at the agent's discovery port (FR-007)

libs/simulation/src/scenarios/cloudfront-5xx.ts
└── registers its existing deployLogGroup as an ordinary configured change source (FR-010),
    no special-cased code path.

tests/
├── libs/integrations/test/                       # capability + port contract tests
├── apps/core-api/src/incidents/watcher/*.spec.ts  # entity-kind-gate removal, outcome distinction
├── apps/core-api/src/signals/*.spec.ts            # structural "no hardcoded literal" check (SC-001)
└── libs/simulation/src/evals/cloudfront-5xx.evals.ts  # UNCHANGED — must keep passing (SC-004)
```

**Structure Decision**: No new app, no new lib. The new port lives inside the existing
`@landfall/integrations` package (alongside `types.ts`'s capability vocabulary it extends), since
its whole job is to be a second thing an `IntegrationAdapter` can be resolved for — exactly the
role that package already plays for telemetry. All call-site changes are edits to existing files
in `apps/core-api`, matching the design constraints' file:line references in the source story.

## Complexity Tracking

*No Constitution Check violations — table intentionally empty.*
