# Implementation Plan: LaunchDarkly Flag Changes as a Change Source

**Branch**: `083-launchdarkly-change-source` | **Date**: 2026-08-10 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/083-launchdarkly-change-source/spec.md` (GitHub issue landfalls-ai/landfall#288, epic #284)

**Note**: This template is filled in by the `/speckit-plan` command. See `.specify/templates/plan-template.md` for the execution workflow.

## Summary

Add `LaunchDarklyIntegrationAdapter` (`libs/integrations/src/launchdarkly-adapter.ts`) — a new `IntegrationAdapter` implementation following the exact shape of the existing 10 provider adapters (Coralogix, Datadog, AWS, etc.), declaring the `change` capability story #285 introduces. Its one operation reads LaunchDarkly's Audit Log API for a time window and returns raw entries (flag key, timestamp, environment, actor) — never current flag state, never a mutating call. Environment and project are explicit, required fields on the connection's config schema (never inferred). Credentials go through the existing 041 `SecretsBackend` + 046 per-tenant resolver with zero bespoke wiring — this feature adds a registry entry and a config schema, not a new credential mechanism. No new timeline event, no migration, no new npm dependency (LaunchDarkly's REST API is called via the injected `fetch`, matching every other adapter's pattern).

## Technical Context

**Language/Version**: TypeScript 5.x / Node.js (matches `libs/integrations`)
**Primary Dependencies**: None new — LaunchDarkly's Audit Log REST API is called via plain `fetch` (injected per `VerifyContext`/adapter convention), exactly as Coralogix/Datadog/AWS adapters already do. No LaunchDarkly SDK needed since this reads audit-log HTTP endpoints, not the flag-evaluation SDK.
**Storage**: None new — credentials via the existing 041 `SecretsBackend` + `IntegrationConfig` table (046), no schema change.
**Testing**: Unit tests for the adapter (`launchdarkly-adapter.spec.ts`, mirroring `coralogix-adapter.spec.ts`'s injected-fetch pattern) covering `verify()`, audit-log parsing/mapping, environment/project scoping, and a structural test asserting no flag-mutating endpoint is ever called.
**Target Platform**: Linux server (existing `core-api`/`libs/integrations` — no new deployable)
**Project Type**: Library addition (`libs/integrations`) + registry wiring in `apps/core-api`
**Performance Goals**: No new goal — this is a low-frequency, on-demand read (change correlation runs per incident-window query, not continuously)
**Constraints**: Zero flag-mutating API calls anywhere in the adapter (FR-008/SC-003, structurally verified); `verify()` must not require or imply write/project-wide scope (FR-009/SC-004); environment and project are required config fields with no default (FR-006/FR-013)
**Scale/Scope**: One new adapter file + config schema + registry entry + docs guide; zero changes to the watcher, the timeline, or any other adapter

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build** — PASS. No new infrastructure component; this is exactly the same "provider adapter behind an existing port" pattern already used for 10 other providers. LaunchDarkly's own REST API is the integration point, called via plain `fetch` — no SDK dependency added.
- **II. Security & Multi-Tenant Isolation** — PASS. Credentials resolved per-tenant via the existing 046 resolver (tenant-embedded secret name, `(tenantId, integrationId, connectionId)` cache key) — no new isolation surface introduced.
- **III. Built for Scale & Statelessness** — PASS. No new durable state; the adapter is stateless like every other `IntegrationAdapter`.
- **IV. Event-Sourced Truth & Auditability** — PASS. No new timeline event type; flag changes become the existing, unchanged `change.detected` event once correlated (by #285/#287's mechanism, not this feature). Raw audit-log actor/timestamp data is preserved for provenance (FR-005).
- **V. Human-in-the-Loop** — PASS/N/A. This is read-only by construction (FR-008, User Story 3) — explicitly NOT the guardrailed flag-flip *action* `PRODUCT_PLAN.md` §5 separately names, which would need an approval gate. Structurally verified so this boundary can't erode silently.
- **VI. Monorepo & Framework Discipline** — PASS. Pure addition to the existing `libs/integrations` library and its registry; no new service.
- **VII. Spec-Driven, Test-Backed Delivery** — PASS. Docs-site guide carried explicitly as a planned deliverable (constitution v1.1.0).

No violations requiring Complexity Tracking.

## Project Structure

### Documentation (this feature)

```text
specs/083-launchdarkly-change-source/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output
├── quickstart.md         # Phase 1 output
├── contracts/
│   └── launchdarkly-adapter.md
└── tasks.md              # Phase 2 output (/speckit-tasks — not created here)
```

### Source Code (repository root)

```text
libs/integrations/src/
├── launchdarkly-adapter.ts          # NEW — LaunchDarklyIntegrationAdapter (mirrors coralogix-adapter.ts's shape)
├── launchdarkly-adapter.spec.ts     # NEW — unit tests, injected-fetch pattern
├── registry.ts                      # + register the new adapter alongside the other 10
└── change-source.ts                 # From #285 (dependency, not built here) — the `ChangeSourceRead` port
                                      # this adapter's audit-log-read method satisfies

apps/core-api/src/incidents/watcher/
└── watcher.types.ts / watcher.service.ts   # UNCHANGED by this feature — #285 makes these provider-agnostic;
                                             # this feature only adds one more provider #285's port can route to

libs/contracts/src/trigger-events.ts  # UNCHANGED — `change.detected` / `ChangeDetectedPayloadSchema` as-is

apps/docs/                            # constitution v1.1.0 integration-docs gate
├── src/pages/integrations/launchdarkly.tsx   # NEW
├── src/nav.ts                                 # + registry entry
└── src/pages/DocsIndex.tsx                    # + card
```

**Structure Decision**: Pure library addition. Every other adapter (`libs/integrations/src/*-adapter.ts`) is one file implementing `IntegrationAdapter` plus a `.spec.ts`, registered in `registry.ts` — this feature is exactly that shape, tenth-plus-one provider, zero new architecture. The only thing this feature adds beyond a typical telemetry adapter is the `change`-capability-specific read method (audit-log-by-window) that story #285's port defines the contract for; this adapter implements that contract rather than inventing its own.

## Complexity Tracking

*No Constitution Check violations — table intentionally empty.*
