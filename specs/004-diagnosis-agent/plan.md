# Implementation Plan: Diagnosis Agent

**Branch**: `004-diagnosis-agent` | **Date**: 2026-07-22 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/004-diagnosis-agent/spec.md`

## Summary

Build the **Diagnosis Agent**: an AI that investigates a triggered incident inside the conversation
and materializes a dedicated dashboard from what it finds, then proposes (never executes) a fix. It
is the brain that connects features 001–003 and completes Phase 0.

The agent is built on the **Strands Agents SDK (AWS, open-source; TypeScript)** — we adopt its agent
loop, Zod-typed tool interface, model-provider abstraction, and streaming rather than hand-rolling a
loop on a raw model SDK (constitution Principle I). The model provider is **pluggable** via Strands:
**local Ollama + Qwen** (`qwen3-coder`, via Strands `OpenAIModel` pointed at Ollama's
OpenAI-compatible endpoint `localhost:11434/v1`) for **dev + real local live sessions**; **Claude
Opus-class via `BedrockModel`** for production; cassette replay for CI. (Validated live: a Qwen run
executed the full loop — tool call → streamed answer — in ~10s.)

The agent's only powers are a **fixed, capability-scoped tool set** — this is both the functional
interface and the primary prompt-injection defense: tenant + incident + plugin scope are injected by
the trusted tool callbacks (never chosen by the model), inputs are Zod-validated, tool output is
delimited as untrusted data, and **no external-write tool exists**. The tools wire to the platform:

- `resolve_entity` → the trigger context + entity graph (feature 002 incident).
- `list_plugins` / `query_metrics` / `query_logs` → feature-002's **read-only credential-proxied**
  `PluginRegistry` (raw data; tenant from the run context, not the model).
- `add_widget` → a **structured widget request** → a deterministic **template codegen adapter** that
  implements feature-003's `CodeGenerator` port → the dashboard engine compiles/sandboxes/renders it
  (the engine's self-debug loop feeds contract errors back to refine the request). The agent never
  hand-writes WASM; the engine stays agent-agnostic (fulfills feature-003 FR-019).
- `post_finding` / `raise_hypothesis` / `propose_remediation` → append **timeline events** (feature
  001) with the agent as actor + provenance, fanned out over the realtime bus. `propose_remediation`
  is approval-gated and performs no action.

`agent.stream()` events drive the live narration (feature-001 realtime) and the timeline. The whole
run is bounded (max tool calls, wall-clock, token budget) and event-sourced on the incident timeline.

**Evals for a nondeterministic agent** (constitution VII, PRODUCT_PLAN §13): the canonical
CloudFront-5xx scenario runs the agent and asserts **outcomes** (correct entity, correct root cause,
zero writes, key facts) — not verbatim text. CI uses **recorded-interaction ("cassette") replay** of
Strands model calls so it is deterministic, fast, and needs no Bedrock; a gated **live mode** refreshes
cassettes and computes the per-agent **trust score** (a projection over eval history).

## Technical Context

**Language/Version**: TypeScript 5.x on Node 22 (NestJS 11).
**Primary Dependencies**: **Strands Agents SDK (TypeScript)** — `Agent`, `tool` (Zod schemas),
`BedrockModel` (Claude); `zod` (already in the workspace via `@landfall/contracts`); `@landfall/signals`
(feature-002 read-only plugins) as the only data path; `@landfall/dashboard-engine` + core-api
`dashboards` (feature-003) for widget creation; `@landfall/events` + realtime gateway + `@landfall/
persistence` (event-sourced timeline, RLS) + audit (feature 001); `@landfall/simulation` (the
CloudFront-5xx scenario + eval runner) for the eval.
**Storage**: no new tables — the agent's findings/hypothesis/proposal + run steps are **timeline
events** (feature-001 `timeline_events`, RLS); trust-score + eval results are a projection (persisted
as events or a small projection table — decided in data-model). Model **cassettes** are fixture files
under the eval, versioned in the repo.
**Testing**: Jest unit tests (tool callbacks, codegen adapter, injection guards) with a **stub/replayed
model**; Testcontainers integration (LocalStack + Postgres + NATS) for the end-to-end run; the
**CloudFront-5xx agent eval** (cassette replay) as the CI gate + a live-mode variant.
**Target Platform**: Linux/Kubernetes. The agent runs as a bounded async run inside core-api's
`diagnosis` module (or a dedicated worker), triggered by the incident-opened event.
**Project Type**: Monorepo web platform — new lib `libs/diagnosis-agent`, new `apps/core-api/src/
diagnosis` module, eval under `libs/simulation`.
**Performance Goals**: first narrated finding within **10 s** of incident open (SC-001); widget updates
reach viewers via the feature-001 bus < 2 s (inherited from 003); the run stays within its token/time
budget.
**Constraints**: **read-only** + **no external writes** (constitution V); tenant-isolated; every step
audited + provenance-linked; **prompt-injection contained by the capability-scoped tool layer**;
bounded run (no runaway); CI eval deterministic without a live model.
**Scale/Scope**: one agent run per incident; runs are stateless w.r.t. the process (state on the
timeline), so any core-api replica can host a run; horizontally scalable.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Compliance |
|---|---|
| **I. Buy/Adopt over Build (CNCF-first/OSS)** | ✅ Adopt the **Strands Agents SDK** (AWS OSS) for the agent loop/tools/model-provider instead of hand-rolling; reuse features 001–003 + the Claude model. We build only the differentiated core: the Landfall-specific tools, the investigation system prompt, and the widget-codegen adapter. Research records the framework evaluation. |
| **II. Security & Multi-Tenant Isolation First** | ✅ Capability-scoped tools (tenant/scope injected by trusted callbacks, never the model), read-only + no-write, tenant-isolated reads, and explicit **prompt-injection defense** (untrusted tool output can't broaden scope or act). Highest LLM-agent risk is the design center. |
| **III. Scale & Statelessness** | ✅ Run state lives on the event-sourced timeline; runs are stateless per process; triggered async off the incident-opened event over the bus; bounded so one run can't exhaust a node. |
| **IV. Event-Sourced Truth & Auditability** | ✅ Findings/hypothesis/proposal/steps are timeline events with actor + **provenance** (no unsourced claims); every step audited. |
| **V. Human-in-the-Loop / read-only** | ✅ The agent **proposes, never executes**; `propose_remediation` is approval-gated with a dry-run; there is literally no write tool. |
| **VI. Monorepo & NestJS discipline** | ✅ New lib + NestJS module in the monorepo; Strands SDK is TypeScript (fits the stack); uses config/guards/interceptors/CQRS-events foundations. |
| **VII. Spec-Driven, Test-Backed** | ✅ Full SDD chain; the deterministic **scenario doubles as the agent eval** (cassette replay in CI + live mode), asserting outcomes so a nondeterministic agent can't silently regress; trust score from eval history. |

**No violations.** The one notable adoption — running an LLM agent framework — is contained by the
capability-scoped tool layer and the read-only/no-write guarantee (Complexity Tracking below).

## Project Structure

### Documentation (this feature)

```text
specs/004-diagnosis-agent/
├── plan.md              # This file
├── research.md          # Strands adoption + evals(cassette) + injection defense + codegen + model
├── data-model.md        # DiagnosisAgentRun, Finding, Hypothesis, RemediationProposal, EvalResult/TrustScore (timeline-sourced)
├── quickstart.md        # Run the agent on the CloudFront-5xx scenario end-to-end (+ the eval)
├── contracts/           # Agent tool schemas (Zod), timeline event types, widget-request contract, eval schema
└── tasks.md             # Phase 2 (/speckit-tasks)
```

### Source Code (repository root)

```text
libs/
└── diagnosis-agent/               # NEW @landfall/diagnosis-agent — the framework-agnostic agent core
    └── src/
        ├── agent/                 # the Strands Agent: system prompt, model (BedrockModel/Claude), assembly
        ├── tools/                 # the capability-scoped tool set (Zod-typed): resolve_entity,
        │                          # list_plugins, query_metrics, query_logs, add_widget, post_finding,
        │                          # raise_hypothesis, propose_remediation — each a `tool()` whose callback
        │                          # is bound to a trusted RunContext (tenant/incident/scope injected)
        ├── ports/                 # RunContext + injected service ports (DataPort→signals, CanvasPort→
        │                          # dashboards, NarrationPort→timeline) so the core is testable/stubbable
        ├── codegen/               # widget-request → feature-003 GeneratedCode (template codegen adapter;
        │                          # implements the CodeGenerator port; self-debug refines the request)
        ├── runner/                # bounded investigation runner: start → stream events → map to narration/
        │                          # timeline; enforces query/time/token budget; clean give-up
        ├── injection/             # untrusted-data delimiting + tool-input validation helpers (defense)
        └── eval/                  # cassette record/replay model wrapper + outcome assertions + trust score

apps/core-api/
└── src/diagnosis/                 # NEW module: subscribe to incident-opened → start a run; wire the
                                   # tool ports to real services (SignalsService, DashboardsService,
                                   # IncidentsService); stream agent events → realtime + timeline;
                                   # expose GET run status / trust score

libs/simulation/
└── src/evals/                     # EXTEND: the CloudFront-5xx AGENT eval (cassette replay) — asserts
                                   # entity, root cause, no-write, key facts; feeds the trust score

apps/web/
└── src/dashboard/                 # EXTEND (light): render agent messages/findings + hypothesis card +
                                   # approval-gated proposal + trust-score badge (reuses 003 renderer)
```

**Structure Decision**: The **differentiated agent core** lives in a framework-agnostic
`libs/diagnosis-agent` (Strands assembly + tools + codegen + runner + eval), so tool callbacks and the
codegen are unit-testable with a stubbed/replayed model and no NestJS. **`apps/core-api/src/diagnosis`**
owns orchestration: it listens for the incident-opened event, builds a trusted `RunContext`
(tenant/incident/scope), binds the tool ports to the real feature-002/003/001 services, runs the agent,
and streams its events to the realtime bus + timeline. This keeps the agent swappable (any future
agent implements the same ports) and the security boundary (the tool layer) in one place. Widget
execution reuses feature-003's engine via the `dashboards` module — the agent does **not** get its own
sandbox.

## Phasing (for /speckit-tasks)

- **P1 — US1 Investigation + narration**: Strands agent + the read-only data tools + RunContext +
  bounded runner + narration→timeline/realtime; injection guards. MVP: the room investigates itself.
- **P1 — US2 Dashboard building**: `add_widget` tool + codegen adapter → feature-003 engine; widgets
  appear live, traceable, self-debugged.
- **P1 — US3 Hypothesis**: `raise_hypothesis` with confidence + linked evidence.
- **P2 — US4 Remediation proposal**: `propose_remediation` (dry-run, approval-gated, no execution).
- **P2 — US5 Eval + trust**: cassette record/replay eval over the CloudFront-5xx scenario; outcome
  assertions; trust-score projection; CI gate + live mode.
- **Polish**: web rendering of agent messages/hypothesis/proposal + trust badge; contracts/observability/
  quickstart; prompt-injection adversarial test suite.

## Complexity Tracking

| Cost | Why needed | Simpler alternative rejected because |
|---|---|---|
| Running an LLM agent framework (Strands + Claude) in the platform | It *is* the feature — the conversational investigation is Landfall's differentiator (§4). | Hand-rolling the agent loop on a raw SDK is more code and less proven (violates Principle I); no agent = no Phase-0 "wow". |
| Cassette record/replay for evals | A live LLM is nondeterministic, slow, and costly — CI needs a deterministic, model-free gate while still asserting real agent behavior. | Live-only eval → flaky/expensive CI; stub-only → doesn't test the real agent. Cassettes give both (replay in CI, live to refresh). |
