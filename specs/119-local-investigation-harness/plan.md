# Implementation Plan: Local Investigation & Validation Harness

**Branch**: `20260820-local-investigation-harness` | **Date**: 2026-08-19 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/119-local-investigation-harness/spec.md`

## Summary

A repeatable, on-demand local script that drives the Diagnosis Agent ("Beacon") through
`core-api`'s real HTTP API against a locally-hosted model, materializing diverse incident
scenarios via the existing LocalStack-backed simulation engine, and asserting five things
actually work end-to-end: the investigation itself, live dashboard updates, chat replies,
real multi-investigator collaboration via the Edge Bridge, and org-memory citation
carry-forward across two related investigations. Technical approach: reuse every existing
mechanism (`libs/simulation`'s scenario registry, `libs/signals`' plugin catalog, the real
`core-api` REST API, the real `landfall` MCP Edge Bridge, the already-shipped Grandbo
citation pipeline) — this feature adds new *scenario data* and one new *orchestrating
script*, not new infrastructure (research.md R1-R8).

## Technical Context

**Language/Version**: Node.js (ESM), same runtime as the existing `libs/diagnosis-agent`
scripts (`live-session.mjs`, `eval.mjs`) this feature sits alongside — Node 22, matching
the monorepo baseline.
**Primary Dependencies**: `@landfall/simulation` (scenario materialization against
LocalStack), `@landfall/signals` (existing `cloudwatch` plugin — no new plugin), the real
`core-api` REST API (no client library beyond `fetch`), the `landfall` MCP server / Edge
Bridge (via a spawned agent process, not a library dependency of the script itself),
`@landfall/persistence` (Prisma client, read-only, for the FR-013 citation assertion).
**Storage**: N/A — no new persisted entities (data-model.md). Reads/writes exclusively
through existing `core-api` endpoints and, for one read-only assertion, existing Prisma
models.
**Testing**: `node:test`, matching `libs/diagnosis-agent`'s established convention (its
`node:test` suite is already 39/39 per `README.md`) — unit-level tests for the harness's
own report/assertion logic; the harness run itself is the feature's own end-to-end
functional verification (Constitution Principle VII: "deterministic scenarios double as
evals").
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
rather than build new ones (Principle I).
**Scale/Scope**: Single engineer, single run at a time. Not built for concurrent/
multi-run scale — see Constitution Check, Principle III below for why that's the correct
scope here, not an oversight.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design — no changes
required; the design didn't introduce anything that shifts the assessment.*

| Principle | Status | Notes |
|---|---|---|
| I. Buy/Adopt Over Build | **PASS** | Reuses the existing scenario registry, signal plugin catalog, real API, and real Edge Bridge (research.md R1-R4). New code is: scenario *data* files, one orchestrating script, and report logic — no new infrastructure. |
| II. Security & Multi-Tenant Isolation | **PASS** | Operates entirely within the existing local dev auth/session/RLS-tenant-isolation path via real registration + real session cookies, same as any other API client. No auth bypass introduced. |
| III. Built for Scale & Statelessness | **PASS / N/A with rationale** | This principle governs the *product's deployable services*. This feature adds no deployable service — it's a single-engineer local script, explicitly out of the "runs as multiple replicas" scope by nature (spec.md Assumptions: "internal engineering/validation tooling"). Not a violation to justify in Complexity Tracking; it's a category the principle doesn't reach. |
| IV. Event-Sourced Truth & Auditability | **PASS** | The harness only appends real events through the real, already-audited API (incident creation, chat message, diagnose trigger) — no new event types, no bypass of the timeline-as-source-of-truth model (data-model.md). |
| V. Human-in-the-Loop | **PASS, with an explicit constraint carried into design** | The harness MUST observe (not approve/execute) any propose-only remediation an investigation surfaces — asserting it's correctly gated, never clicking approve. Carried into tasks as an explicit non-goal to prevent an over-eager "let's also test the approve path" scope creep later. |
| VI. Monorepo & NestJS Discipline | **PASS** | Lives inside the existing monorepo as plain ESM scripts within `libs/diagnosis-agent`/`libs/simulation`, the same shape as the already-established `live-session.mjs`/`eval.mjs` precedent (not a new NestJS app — those aren't NestJS apps either). |
| VII. Spec-Driven, Test-Backed Delivery | **PASS** | This feature itself directly fulfills this principle's "deterministic scenarios double as evals" requirement for Beacon's agentic behavior — it's not just following the SDD process, it *is* the regression-eval mechanism the principle calls for. |
| Integration requirements (v1.2.0 gate) | **N/A** | No new externally-facing integration is added or materially changed — the harness reuses the already-shipped, already-compliant `cloudwatch` signal plugin. Confirmed no new provider type introduced (research.md R8). |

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
│   ├── index.mjs              # orchestrator: preflight, scenario selection, run loop, report
│   ├── checks/
│   │   ├── investigation.mjs   # User Story 1 / FR-001,002,004,005,016,017
│   │   ├── dashboard.mjs       # User Story 2 / FR-006,007
│   │   ├── chat.mjs            # User Story 3 / FR-008
│   │   ├── collaboration.mjs   # User Story 4 / FR-009,010,011
│   │   └── org-memory.mjs      # User Story 5 / FR-012,013
│   └── report.mjs              # FR-014,015 — pass/fail aggregation + write/print
├── test/
│   └── local-harness/
│       └── report.test.mjs     # node:test unit coverage for report/assertion logic
└── project.json                 # add a `local-harness` nx target (nx:run-commands)

libs/simulation/src/scenarios/
├── index.ts                     # extend SCENARIOS registry (existing file, edited)
├── db-pool-exhaustion.ts        # new
├── queue-backlog.ts              # new
├── cache-stampede.ts             # new
└── adversarial-misleading.ts     # new
```

**Structure Decision**: Everything lives inside the two existing libraries whose job this
already is (`libs/diagnosis-agent` for the agent-facing harness/checks, `libs/simulation`
for scenario data) — no new library, no new app, following the same pattern
`live-session.mjs`/`eval.mjs`/`cli.ts` already established in those exact directories.
