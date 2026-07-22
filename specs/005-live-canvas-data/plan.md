# Implementation Plan: Live Canvas Data

**Branch**: `005-live-canvas-data` | **Date**: 2026-07-23 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/005-live-canvas-data/spec.md`

## Summary

Close the 004↔003 loop so the war-room canvas shows **real, executed, live-refreshing** widget data
instead of hand-authored `SERIES`. The three pieces already exist independently: the Diagnosis Agent
(004) emits `add_widget` requests; the **dashboards** module in core-api already composes the 003
engine (`DashboardsEngine.buildWidget`→`renderWidget`→`SignalsDataProxy`→feature-002 `PluginRegistry`,
exposed at `GET .../widgets/:widgetId/data`); the web canvas renders requests with a placeholder
`SERIES` constant. This feature builds the **seam**: (1) a real, deterministic **template
`CodeGenerator`** (plain TS) that turns an agent widget request into signed, sandbox-executable WAT —
replacing the hardcoded `honestModule` stub at `dashboards.engine.ts:72-74`; (2) wire the agent's
`add_widget` port → `DashboardsEngine.buildWidget` and event-source the full widget lifecycle
(requested→codegen→validated→signed→executed→rendered→refreshed→failed) with actor + provenance; (3)
make the web `Widget` fetch **executed** data from the engine endpoint (with pending/failed/no-data
states, never fabricated) and **live-refresh** on a 15s interval; (4) a deterministic eval on the
canonical CloudFront-5xx scenario asserting real (not representative) data end to end.

## Technical Context

**Language/Version**: TypeScript (CommonJS, ES2023) for core-api + web; the agent lib stays ESM (`.mjs`)
behind the `esm-loader` boundary. Node 22.
**Primary Dependencies**: NestJS 11 (`@landfall/dashboard-engine`, `@landfall/signals`, `@landfall/contracts`);
React/Vite (`apps/web`); existing `wabt` (WAT→wasm) + `node:worker_threads` sandbox in the engine.
**Storage**: None new. Canvas state is **event-sourced on the incident timeline** (Postgres, via
`IncidentsService.appendSystemEvent` / `getTimeline`) — no new tables, no parallel canvas store.
**Testing**: jest unit for the template codegen + the widget-request→engine mapping (plain TS, no
Strands); `core-api:test:integration` (Testcontainers + LocalStack) reuses the existing
`dashboard-photo-data` harness to assert live data end to end.
**Target Platform**: Linux server (core-api) + browser SPA (web).
**Project Type**: Web application (NestJS backend + React frontend) inside the Nx monorepo.
**Performance Goals**: Widget executes + first render well within the room's existing 1s poll; live
refresh cadence 15s (configurable); refresh must not degrade room responsiveness (SC-005).
**Constraints**: Generated code runs ONLY in the sandbox; data stays read-only + credential-proxied +
per-viewer enforced; execution time/memory bounded (reuse engine limits); no fabricated data ever.
**Scale/Scope**: Single Diagnosis Agent, one incident's canvas. Multi-participant/edge (006),
remediation execution (007), scribe (008), comms (009) are out of scope.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I — Buy/adopt over build; CNCF-first**: No new infra. Reuses `wabt`, worker_threads, existing
  Postgres/NATS, and the already-adopted feature-002 plugin registry. No new dependency introduced.
  **PASS.**
- **II — Security & multi-tenant isolation**: The credential wall (`PanelHost.render` step 3–4) is
  untouched and remains the only path to data; tenant/scope come from the verified session, not from
  the agent's request or descriptor; generated WAT is validated against the import allowlist + ABI and
  executed only in the worker sandbox; no write tool is added; per-viewer enforcement holds on every
  refresh (FR-010/011). The adversarial injection line in the scenario continues to be denied.
  **PASS.**
- **III — Scale from day one**: Stateless; canvas state is a projection of the event log; refresh is
  per-viewer pull (no server fan-out added here — realtime bus already exists). **PASS.**
- **IV — Event-sourced truth + provenance**: Every widget lifecycle transition is a timeline event with
  actor (`diagnosis-agent`) + provenance (query/window/source). Canvas is reconstructable from the log
  (FR-008/009). **PASS.**
- **V — Human-in-the-loop**: No state-changing action. The agent proposes widgets; widgets only read.
  Nothing here executes remediation. **PASS.**
- **VI — Monorepo/NestJS**: Work lands in existing `apps/core-api` (Nest modules `dashboards` +
  `diagnosis`), `apps/web`, and `libs/dashboard-engine`; the template codegen is a plain-TS provider in
  core-api mirroring how `dashboards.engine.ts` already injects a `CodeGenerator`. **PASS.**
- **VII — Spec-driven + tests/evals as gates**: The canonical CloudFront-5xx scenario is the eval
  (FR-013); jest unit covers the codegen + mapping; the security regression covers scope-escape (SC-007).
  **PASS.**

**No violations — Complexity Tracking not required.**

## Project Structure

### Documentation (this feature)

```text
specs/005-live-canvas-data/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md        # Phase 1 output
├── quickstart.md        # Phase 1 output
├── contracts/           # Phase 1 output (widget-lifecycle events + widget-request contract)
└── tasks.md             # Phase 2 output (/speckit-tasks)
```

### Source Code (repository root)

```text
libs/dashboard-engine/
└── src/
    ├── ports/ports.ts                 # CodeGenerator / WidgetIntent (reused, unchanged)
    └── codegen/                        # NEW: template WAT codegen home (or under core-api, see decision)
        └── template-generator.ts       # NEW: real CodeGenerator — request → GeneratedCode{name,wat}
                                          #      (parameterized generalization of stub honestModule)

apps/core-api/src/
├── dashboards/
│   ├── dashboards.engine.ts           # CHANGE: buildWidget takes a real intent+scope+generator
│   │                                    #        (replace hardcoded honestModule + hardcoded scope)
│   ├── dashboards.service.ts          # reuse getWidgetData / build (event-sourced)
│   └── widget-request.ts              # NEW: map agent add_widget spec → WidgetIntent + scope + descriptor
└── diagnosis/
    └── diagnosis.service.ts           # CHANGE: ports.widget → buildWidget + lifecycle timeline events
                                          #        carrying moduleId/widgetId/type/provenance

libs/diagnosis-agent/src/
└── codegen.mjs                        # reuse buildWidgetSpec (align operation name to engine ABI)

apps/web/src/warroom/
└── WarRoom.tsx                        # CHANGE: Widget fetches executed data (GET widgets/:id/data),
                                          #        pending/failed/no-data states, 15s live refresh —
                                          #        DELETE the SERIES/LOGS hand-authored constants
```

**Structure Decision**: Web application layout inside the existing Nx monorepo. The real
`CodeGenerator` lives in `libs/dashboard-engine` (so both `dashboards` and any future consumer share it
and it is jest-testable without Strands); core-api's `dashboards.engine.ts` is changed to accept an
injected intent/scope/generator instead of hardcoding `honestModule`. The agent→engine mapping is a
plain-TS helper in the `dashboards` module (`widget-request.ts`) so the LLM-dependent agent stays
behind the `esm-loader` boundary and the seam remains unit/integration-testable.

## Complexity Tracking

> No Constitution Check violations — section intentionally empty.
