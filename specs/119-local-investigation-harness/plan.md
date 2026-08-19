# Implementation Plan: Local Investigation & Validation Harness

**Branch**: `20260820-local-investigation-harness` | **Date**: 2026-08-19 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/119-local-investigation-harness/spec.md`

## Summary

A repeatable, on-demand local TypeScript harness that drives the Diagnosis Agent
("Beacon") through `core-api`'s real HTTP API against a locally-hosted model, creating
incidents via the scenario simulator's real trigger path (not a bare incident POST) and
materializing diverse incident scenarios via the existing LocalStack-backed simulation
engine, then asserting five things actually work end-to-end: the investigation itself,
dashboard elements built and updated on the timeline across two investigation passes,
directed chat replies, real multi-investigator collaboration via the real `landfall-cli`
binary driven over stdio MCP, and org-memory citation carry-forward across two
same-scenario investigations sharing one organization. Technical approach: reuse every
existing mechanism (`libs/simulation`'s scenario registry, `libs/signals`' plugin catalog,
the real `core-api` REST API, the real `landfall-cli`/Edge Bridge binary, the
already-shipped Grandbo citation pipeline, and `@landfall/incident-sim`'s
assertion/ledger shape) — this feature adds new *scenario data* and one new
*orchestrating TS module*, not new infrastructure (research.md R1-R12; several mechanism
choices below were corrected by the mandatory senior design review, not left as first
drafted — see each research.md item's "corrected" rationale).

## Technical Context

**Language/Version**: TypeScript, executed via `ts-node` — **not** plain Node ESM `.mjs`
as originally drafted. `@landfall/simulation`/`@landfall/signals`/`@landfall/persistence`
all publish TypeScript source as their package entrypoint with no compiled JS a plain
`.mjs` loader could resolve; the existing precedent for consuming them is exactly the
`ts-node`-based nx targets `libs/simulation/project.json` already defines (research.md
R11). Node 22, matching the monorepo baseline.
**Primary Dependencies**: `@landfall/simulation` (scenario materialization against
LocalStack, imported directly as TS source), `@landfall/signals` (existing `cloudwatch`
plugin — no new plugin), the real `core-api` REST API (no client library beyond `fetch`),
`@landfall/incident-sim` (`HarnessRun`/`PitfallAssertion`-shaped types and the
`formatLedger` convention reused for this feature's own Check/Report types — research.md
R10, not the same 8 assertions), the real `landfall-cli` binary (`landfall serve`, spawned
as a child process and driven over stdio MCP via the same `McpProcess` driver
`apps/core-api/test/integration/mcp-bridge.ts` already implements — research.md R4, not a
spawned Claude Code agent).
**Storage**: N/A — no new persisted entities (data-model.md). Reads/writes exclusively
through existing `core-api` endpoints; the FR-013 citation assertion reads via the
existing `GET .../memory/:entryId/citations` endpoint, not a direct Prisma query
(research.md R8 — FORCE RLS makes a bare Prisma read of that table return zero rows
unless tenant context is set correctly, which the endpoint already handles).
**Testing**: `node:test`, matching `libs/diagnosis-agent`'s established convention —
unit-level tests for the harness's own report/assertion logic; the harness run itself is
the feature's own end-to-end functional verification (Constitution Principle VII:
"deterministic scenarios double as evals").
**Target Platform**: Local developer machine, against the existing local dev
docker-compose stack. Not deployed to any hosted environment (spec.md Assumptions).
**Project Type**: Internal CLI/script tooling inside the existing monorepo — not a new
deployable app, not a new NestJS service.
**Performance Goals**: N/A in the throughput sense; the relevant timing constraints are
the bounded-wait budgets resolved in spec.md's Clarifications (10 min investigation
conclusion, 2 min each for dashboard-live-update and chat-reply).
**Constraints**: MUST NOT use real third-party credentials or the live production org
(FR-003); MUST NOT auto-approve or execute any remediation a scenario's investigation
proposes — observe that it was correctly gated as needing approval, never approve it
(Constitution Principle V); MUST reuse existing scenario/signal/Edge-Bridge mechanisms
rather than build new ones (Principle I); MUST retry on a `409` from `POST .../:id/events`
with a freshly-read `expectedSeq` rather than treating a single optimistic-concurrency
conflict as a check failure (research.md R2); MUST set `DIAGNOSIS_DATA_SOURCE=live`,
configure the org's `aws` connection against LocalStack, and set
`DIAGNOSIS_RUN_TIMEOUT_MS≥600000` as part of its own bootstrap, not just check for them
(research.md R9); MUST never persist a session credential or run report under a
git-tracked path (research.md R7).
**Scale/Scope**: Single engineer, single run at a time. Not built for concurrent/
multi-run scale — see Constitution Check, Principle III below for why that's the correct
scope here, not an oversight.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design AND again after
the mandatory senior design review (constitution v1.3.0) found 9 mechanism errors —
several rows below are corrected from the original pass, not left as first drafted.*

| Principle | Status | Notes |
|---|---|---|
| I. Buy/Adopt Over Build | **PASS** | Reuses the existing scenario registry, signal plugin catalog, real API, the real `landfall-cli` binary (not a spawned agent — R4), and `@landfall/incident-sim`'s assertion/ledger shape (R10, added post-review — the original draft had invented a parallel shape without checking for existing prior art first). New code is: scenario *data* files, one orchestrating TS module, and report logic — no new infrastructure. |
| II. Security & Multi-Tenant Isolation | **PASS, corrected** | Operates entirely within the existing local dev auth/RLS-tenant-isolation path via real registration + a real **Bearer JWT** (not "session cookies" as originally stated — corrected per research.md R2; `apps/core-api/test/integration/flows.ts:20-38`). No auth bypass introduced. A real defect the review caught and this plan now fixes: the original draft would have cached that JWT under a git-tracked path (`.specify/`) — moved to a gitignored path under `libs/diagnosis-agent/local-harness/.runs/` (research.md R7). |
| III. Built for Scale & Statelessness | **PASS / N/A with rationale** | This principle governs the *product's deployable services*. This feature adds no deployable service — it's a single-engineer local script, explicitly out of the "runs as multiple replicas" scope by nature (spec.md Assumptions: "internal engineering/validation tooling"). Not a violation to justify in Complexity Tracking; it's a category the principle doesn't reach. |
| IV. Event-Sourced Truth & Auditability | **PASS** | The harness only appends real events through the real, already-audited API (a real trigger fire for incident creation — R2, corrected from a bare `POST /incidents` — chat message, diagnose trigger) — no new event types, no bypass of the timeline-as-source-of-truth model (data-model.md). |
| V. Human-in-the-Loop | **PASS, with an explicit constraint carried into design** | The harness MUST observe (not approve/execute) any propose-only remediation an investigation surfaces — asserting it's correctly gated, never clicking approve. Carried into tasks as an explicit non-goal to prevent an over-eager "let's also test the approve path" scope creep later. |
| VI. Monorepo & NestJS Discipline | **PASS** | Lives inside the existing monorepo as TypeScript modules within `libs/diagnosis-agent`/`libs/simulation`, run via the same `ts-node` nx-target convention `libs/simulation/project.json` already established (not plain `.mjs` as originally drafted — those libraries publish TS source with nothing a plain ESM loader could import; corrected per research.md R11) — not a new NestJS app. |
| VII. Spec-Driven, Test-Backed Delivery | **PASS** | This feature itself directly fulfills this principle's "deterministic scenarios double as evals" requirement for Beacon's agentic behavior. FR-018's anti-vacuity requirement (added post-review) directly guards against the failure mode this principle exists to prevent — a "green" suite that silently stopped testing anything, the exact trap `incident-lifecycle.integration-spec.ts` already documented hitting once (research.md R12). |
| Integration requirements gate (v1.2.0 items 1-4, v1.4.0 item 5) | **N/A** | No new externally-facing integration is added or materially changed — the harness reuses the already-shipped, already-compliant `cloudwatch` signal plugin, and item 5 (local runnability, added this same session) governs integrations, not internal test tooling. This feature's own scenarios stay entirely on the already-local `cloudwatch`/LocalStack path (research.md R1-R2) — it does **not** itself implement item 5's real-capture-then-replay pattern for Datadog/Coralogix/PagerDuty, despite an earlier draft of the constitution's v1.4.0 sync report claiming otherwise (corrected there, v1.4.1). |

No Complexity Tracking entries needed — no principle violation to justify.

## Project Structure

### Documentation (this feature)

```text
specs/119-local-investigation-harness/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output — no new schema (see file)
├── quickstart.md         # Phase 1 output
└── tasks.md               # Phase 2 output (/speckit-tasks — not yet created)
```

No `contracts/` directory: this feature is purely internal tooling consuming
`core-api`'s existing, already-documented REST contracts — it publishes no new interface
of its own for another system to depend on (skill guidance: skip contracts for internal
tools). The harness's own "contract" — what each check asserts — is fully specified in
`data-model.md`'s `Check` entity and `spec.md`'s Functional Requirements; a separate
contracts file would just restate them.

### Source Code (repository root)

```text
libs/diagnosis-agent/
├── local-harness/
│   ├── index.ts                # orchestrator: preflight+bootstrap, scenario selection, run loop, report
│   ├── bootstrap.ts             # NEW — org creation/reuse, aws-connection-to-LocalStack setup,
│   │                            #   DIAGNOSIS_DATA_SOURCE/DIAGNOSIS_RUN_TIMEOUT_MS preflight (research.md R9)
│   ├── mcp-investigator.ts      # spawns `landfall serve`, drives it via the shared McpProcess pattern (R4)
│   ├── checks/
│   │   ├── investigation.ts    # User Story 1 / FR-001,002,004,005,016,017,018
│   │   ├── dashboard.ts        # User Story 2 / FR-006,007 — reads agent.widget.* timeline events (R2a)
│   │   ├── chat.ts             # User Story 3 / FR-008
│   │   ├── collaboration.ts    # User Story 4 / FR-009,010,011
│   │   └── org-memory.ts       # User Story 5 / FR-012,013
│   ├── report.ts                # FR-014,015 — PitfallAssertion-shaped aggregation + formatLedger-style write/print (R10)
│   └── .runs/                   # NEW — gitignored: session credential cache + per-run reports (R7)
├── test/
│   └── local-harness/
│       └── report.test.ts      # node:test unit coverage for report/assertion logic (TS, matches R11)
└── project.json                 # add a `local-harness` nx target (ts-node, matching libs/simulation's convention — R11)

libs/simulation/src/
├── model.ts                     # EDITED (not new) — add Scenario.rootCause + Scenario.expectedWidgetKinds fields
└── scenarios/
    ├── index.ts                 # extend SCENARIOS registry + widen its CloudFront-specific factory type (existing file, edited)
    ├── db-pool-exhaustion.ts    # new
    ├── queue-backlog.ts         # new
    ├── cache-stampede.ts        # new
    └── adversarial-misleading.ts # new

.gitignore                        # EDITED — add libs/diagnosis-agent/local-harness/.runs/ (research.md R7)
```

**Structure Decision**: Everything lives inside the two existing libraries whose job this
already is (`libs/diagnosis-agent` for the agent-facing harness/checks, `libs/simulation`
for scenario data) — no new library, no new app, following the same TypeScript/`ts-node`
convention `libs/simulation/project.json`'s existing `run`/`ctf`/`traffic` targets already
established (not the plain-`.mjs` `live-session.mjs`/`eval.mjs` precedent originally
assumed — corrected per research.md R11, since this feature's dependencies are
TS-source-only libraries those two scripts don't import).
