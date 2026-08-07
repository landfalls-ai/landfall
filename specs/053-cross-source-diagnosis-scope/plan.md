# Implementation Plan: Diagnosis Scope & Query Routing Follow Configured Sources

**Branch**: `053-cross-source-diagnosis-scope` | **Date**: 2026-08-06 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/053-cross-source-diagnosis-scope/spec.md` (GitHub issue #330)

**Note**: This template is filled in by the `/speckit-plan` command. See `.specify/templates/plan-template.md` for the execution workflow.

## Summary

The diagnosis agent's live-mode run scope (`ctx.scope`) and its live-query routing
(`live-data.ts`'s `query` port) are both hardcoded to CloudWatch, so a source the
platform can already reach (Datadog) or invoke-able through its own generic discovery
port never actually gets read during an investigation, regardless of what an
organization configured. The fix: for live-mode runs only (fixture/demo runs are
untouched — research.md R1), derive `ctx.scope.sources`/`.operations` from
`SignalsService.listPlugins(tenantId)` — the same per-tenant capability listing the
platform already uses everywhere else (feature 046) — instead of a fixed constant, and
make the `query` port honor the caller-supplied `source` by falling through to a generic
`signals.invoke(source, operation, params, ...)` call for any resource that is not one of
the six canonical CloudFront/ALB keys already resolved by `LIVE_RESOURCES` (which keep
their existing, source-implicit behavior so the two non-agent callers that never pass a
`source` — `chat-reaction.service.ts`, `verification.service.ts` — need no changes). No
schema, no migration, no new endpoint, no change to the security-critical `guards.mjs`
scope-check logic — only what feeds it.

## Technical Context

**Language/Version**: TypeScript 5.x (NestJS, `apps/core-api`) + plain ESM JavaScript (`libs/diagnosis-agent`, Strands Agent SDK, dependency-free by design)
**Primary Dependencies**: `@nestjs/*`, `@landfall/signals` (`PluginRegistry`/`SignalsService`, feature 046), `@strands-agents/sdk` + `zod` (diagnosis-agent tools), no new dependency added
**Storage**: N/A — no schema change, no migration; reads existing `integration_configs` state indirectly through `SignalsService.listPlugins`
**Testing**: `node --test` for `libs/diagnosis-agent` (pure guard/tool unit tests), Jest for `apps/core-api` unit tests, existing Testcontainers integration suite (`dashboard-live-demo.integration-spec.ts`) as the no-regression oracle
**Target Platform**: Linux server (existing `core-api` NestJS deployment; no new deployable, no infra change)
**Project Type**: Backend library + service change inside the existing monorepo (`libs/diagnosis-agent` pure core + `apps/core-api/src/diagnosis`/`signals` Nest wiring) — no frontend/web change
**Performance Goals**: No new performance target; a live query/discovery call still makes exactly one provider round-trip, same as today
**Constraints**: Must not change `guards.mjs`'s scope-check logic or dependency footprint (it is the security-critical, `node --test`-audited prompt-injection defense); must not regress the byte-reproducible CloudFront-5xx eval cassette
**Scale/Scope**: Backend-only; touches `libs/diagnosis-agent/src/scenario.mjs` (no change expected — see research.md R1), `apps/core-api/src/diagnosis/diagnosis.service.ts` (scope construction, live branch only), `apps/core-api/src/diagnosis/live-data.ts` (query routing), plus test files

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Assessment |
|---|---|
| I. Buy/Adopt Over Build | N/A — no new infrastructure capability introduced; reuses the existing `PluginRegistry`/`SignalsService` capability listing (feature 046) rather than building a second one. **PASS** |
| II. Security & Multi-Tenant Isolation First | Scope is still resolved from `tenant.tenantId` inside the trusted server-side context, never from model input (FR-006/FR-007); an unconfigured source stays denied before any provider is contacted (FR-006, unchanged fail-closed behavior from feature 046 FR-033). **PASS** |
| III. Built for Scale & Statelessness From Day One | No new state; `listPlugins` already rides the existing 60s per-tenant cache (feature 046 FR-010). Stateless, no change to replica behavior. **PASS** |
| IV. Event-Sourced Truth & Immutable Auditability | Every live read still goes through `SignalsService.invoke`, which already records one audit entry per invocation (source/operation/params) — unchanged. Provenance on findings/widgets is unaffected (`isScopedResource` unchanged). **PASS** |
| V. Human-in-the-Loop for State-Changing Actions | No write tool added or enabled (FR-010); the diagnosis agent stays read/propose-only. **PASS** |
| VI. Monorepo & Framework Discipline | All changes inside the existing monorepo, existing NestJS app (`core-api`) and existing libraries; no new service, no new framework primitive. **PASS** |
| VII. Spec-Driven, Test-Backed Delivery | This plan follows specify → (clarify: none needed) → plan → tasks → analyze; `dashboard-live-demo.integration-spec.ts` is the existing eval/regression oracle and is required to pass unmodified (FR-011). **PASS** |

No violations. Complexity Tracking table below is empty — nothing to justify.

## Project Structure

### Documentation (this feature)

```text
specs/053-cross-source-diagnosis-scope/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md        # Phase 1 output (/speckit-plan command)
├── quickstart.md        # Phase 1 output (/speckit-plan command)
├── checklists/
│   └── requirements.md  # Spec quality checklist (/speckit-specify command)
└── tasks.md             # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

No `contracts/` directory — this feature exposes no new or changed public API, event
type, or realtime schema. It reshapes an internal run context and an internal query
port; every existing endpoint (`POST /o/:slug/incidents/:id/diagnosis/start`, etc.) is
unchanged.

### Source Code (repository root)

Existing monorepo layout (`libs/` pure core, `apps/core-api/src/` NestJS wiring) — no new
project, app, or library. Files touched:

```text
libs/diagnosis-agent/
├── src/
│   ├── guards.mjs                 # UNCHANGED (security-critical; only its inputs widen)
│   ├── scenario.mjs                # UNCHANGED (fixture path; research.md R1)
│   └── tools.mjs                   # UNCHANGED (query_metric already passes source/operation/resource through)
└── test/
    └── guards.test.mjs             # extended: multi-source ctx.scope cases

apps/core-api/src/
├── diagnosis/
│   ├── diagnosis.service.ts        # ctx.scope construction widened for the live branch only
│   ├── live-data.ts                # LIVE_RESOURCES gains a `source` field; query port falls
│   │                                #   through to a generic signals.invoke() route for resources
│   │                                #   not in that map; buildLiveDataPorts also derives ctx.scope
│   ├── live-data.spec.ts           # NEW — unit tests per research.md R5
│   ├── chat-reaction.service.ts    # UNCHANGED (caller contract preserved — R3)
│   └── ../vetting/verification.service.ts  # UNCHANGED (caller contract preserved — R3)
└── signals/
    └── signals.service.ts          # UNCHANGED (listPlugins already exists — read, not modified)

apps/core-api/test/integration/
└── dashboard-live-demo.integration-spec.ts   # UNCHANGED — run as the no-regression oracle (FR-011)
```

**Structure Decision**: No new project/app/library. All changes land inside the existing
`libs/diagnosis-agent` (pure core, untouched by this feature except its test suite) and
`apps/core-api/src/diagnosis` (the Nest-wired live-data port and run-scope construction),
consistent with Constitution Principle VI (monorepo + framework discipline — one NestJS
app, shared libraries, no new service for what is fundamentally a routing/scope fix).

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

No violations — table intentionally left empty.
