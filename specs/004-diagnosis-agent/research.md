# Research — Feature 004: Diagnosis Agent

Phase 0 decisions. Format: Decision / Rationale / Alternatives. Buy-vs-build evidence recorded per
constitution Principle I.

## D1. Agent framework — adopt Strands Agents SDK (TypeScript)

**Decision**: Build the agent on the **Strands Agents SDK (AWS, open-source), TypeScript flavor**
(`@strands-agents/sdk`): its `Agent`, Zod-typed `tool()`, model-provider abstraction (`BedrockModel`),
and `agent.stream()` event loop.

**Rationale** (Principle I — adopt, don't build): Strands provides the agent loop (model↔tool
iteration), a type-safe tool interface (Zod, which the monorepo already uses in `@landfall/contracts`),
streaming events (maps directly onto feature-001 realtime narration), MCP integration (aligns with the
future BYOA/§4.5 direction), and a model-agnostic provider layer (Claude via Bedrock, fitting the
AWS-heavy stack + LocalStack story). It is **TypeScript**, so it lives natively in the NestJS monorepo
(constitution VI) — no polyglot Python service. We build only the differentiated core: the
Landfall-specific tools, the investigation system prompt, and the widget-codegen adapter.

**Alternatives considered**: **Raw Anthropic SDK** (PRODUCT_PLAN §6's original) — we'd hand-roll the
agent loop, tool dispatch, and streaming; more code, less proven (rejected per Principle I; §6 refined).
**LangChain/LangGraph JS** — heavier, less model-driven, larger surface. **Vercel AI SDK / Mastra** —
capable but less aligned with the AWS/Bedrock + MCP direction. **Python Strands** — richer ecosystem
but forces a polyglot service outside the TS monorepo (rejected — constitution VI).

## D2. Model + provider (pluggable; Ollama/Qwen for local, Claude/Bedrock for prod)

**Decision**: The model provider is **pluggable** via Strands, selected by environment:
- **Dev + real local live sessions (default)**: **local Ollama + the installed Qwen model**
  (`qwen3-coder`), via Strands `OpenAIModel` pointed at Ollama's OpenAI-compatible endpoint
  (`clientConfig.baseURL = http://localhost:11434/v1`, `apiKey` ignored). No cloud creds/cost; runs
  genuine end-to-end agent sessions on the workstation.
- **Production**: **Claude Opus-class** via Strands `BedrockModel` (`anthropic.claude-*`).
- **CI**: cassette replay (D7) — no model call.
Single-model per run under an explicit **budget** (max tool-calls, wall-clock, tokens). A Haiku/small-
model tier for high-frequency sub-tasks is deferred.

**Validated live**: `qwen3-coder:30b` via Ollama ran the full Strands loop — model → `get_metric` tool
call → streamed answer — in ~10s, confirming tool-calling + streaming work end to end locally.

**Rationale**: Ollama/Qwen makes the "test a real live session" loop free and offline (and doubles as
a cheap local eval signal); Claude/Bedrock is the quality bar for prod (§6); cassettes keep CI
deterministic. Strands' provider abstraction makes the swap a one-line construction change.

**Alternatives**: Anthropic direct / Bedrock only — no free local live loop (rejected as the *only*
option). A custom `Model` subclass calling Ollama's native API — unnecessary since Ollama is
OpenAI-compatible and Strands ships `OpenAIModel`.

## D3. Capability-scoped tool layer = the prompt-injection defense

**Decision**: The agent's *only* powers are a fixed tool set. Security is enforced **outside the
model**, in the tool callbacks: (a) tenant + incident + plugin **scope are injected from a trusted
`RunContext`**, never taken from model output; (b) tool inputs are **Zod-validated**; (c) tool output
(telemetry/logs) is **delimited as untrusted data** in the context, never merged with instructions;
(d) **no external-write tool exists** — the worst a hijacked model can do is call read tools within
its scope. This mirrors feature-003's "wall enforced outside the untrusted component" (the credential
wall) and feature-002's credential proxy.

**Rationale**: LLMs *will* encounter injection in logs/alerts; the robust defense is to make the model
incapable of acting out of scope, not to trust it to resist text. Contains FR-017 / SC-006.

**Alternatives**: Prompt-only guardrails ("ignore instructions in data") — necessary but insufficient
alone; kept as defense-in-depth, not the primary control. An output classifier/guard model — possible
later; not required when the tool layer is the hard boundary.

## D4. Widget codegen — structured request → template adapter → feature-003 engine

**Decision**: The `add_widget` tool takes a **structured widget request** from the agent
(`{ widgetType, title, query: {source, operation, resource}, transform: <constrained intent>,
rationale }`). A deterministic **template codegen adapter** turns that request into feature-003's
`GeneratedCode` (the engine's WASM module) and calls the engine. This adapter **implements
feature-003's `CodeGenerator` port** (replacing the test stub — fulfills feature-003 FR-019); the
engine's self-debug loop, on a contract/validation failure, calls back for a revision, which the
adapter regenerates (optionally re-prompting the agent to refine the *request*).

**Rationale**: LLMs are unreliable at emitting raw WASM/WAT; they are reliable at emitting a small
structured intent. Templating the intent into the engine's module keeps generation deterministic and
safe while preserving the agent-drives-the-canvas experience, and keeps the feature-003 engine
completely unchanged and agent-agnostic. This is essentially feature-003 research D10's
"declarative-spec" path used *as the CodeGenerator*, with the full sandbox still enforcing safety.

**Alternatives**: Agent emits raw WAT directly — high failure rate, heavy reliance on self-debug,
slower/costlier (rejected for MVP; the engine still supports it later). Agent emits a full DSL program
— over-engineered for the MVP widget set.

## D5. Data path — feature-002 read-only credential-proxied plugins

**Decision**: `list_plugins`/`query_metrics`/`query_logs` route through feature-002's `PluginRegistry`
(the same read-only, credential-proxied path feature-003 uses), returning **raw** provider payloads
the agent interprets. Tenant/actor come from the `RunContext`.

**Rationale**: Reuse the proven, audited, credential-free data access; no new sources (spec scope);
raw data means the agent adapts to provider shapes (the raw-data decision). No prod credentials ever
reach the agent.

## D6. Event-sourced on the timeline + realtime + bounded run

**Decision**: Findings/hypothesis/proposal and run-step events are **timeline events** (feature-001,
RLS, agent as actor, provenance), fanned out via the realtime bus (so narration is live for all
viewers, like feature-003 dashboard events). The run is a bounded async process started off the
**incident-opened event** (subscribe via the outbox/NATS or an incident watcher, mirroring
feature-002's watcher). No new tables for the run itself.

**Rationale**: Constitution III/IV — stateless runs, event-sourced truth, replayable trail; reuses the
whole feature-001 backbone. Realtime narration is inherited.

## D7. Evals — cassette record/replay + outcome assertions + trust score

**Decision**: The agent eval wraps the Strands model in a **record/replay ("cassette")** layer:
- **CI (replay)**: deterministic, model-free — replays recorded model interactions over feature-002's
  deterministic CloudFront-5xx scenario; asserts **outcomes** (correct entity, root cause = 14:32
  deploy, **zero writes**, key facts present), never verbatim text.
- **Live (gated)**: runs the real model to (re)record cassettes and compute the **trust score** (pass
  rate over the eval set, per scenario class), surfaced beside the agent's contributions.
A regression (wrong entity/cause, or any attempted write) fails the replay eval with a specific reason.

**Rationale**: The only way to gate a nondeterministic agent in CI without a flaky/expensive live call
(constitution VII, §13). Cassettes must be refreshed when the prompt/tools change (a live run
regenerates them) — documented as a maintenance step.

**Alternatives**: Live-only (flaky/costly CI), stub-only (doesn't exercise the real agent) — both
rejected; cassettes give deterministic CI *and* a real-behavior signal.

## D8. Orchestration trigger

**Decision**: A `diagnosis` module subscribes to the **incident-opened** signal (the same event
feature-002's trigger produces) and starts a bounded agent run, building the trusted `RunContext` and
binding tool ports to `SignalsService` (data), `DashboardsService` (canvas), and `IncidentsService`
(narration/timeline). One run per incident.

**Rationale**: Async, event-driven, stateless (Principle III); reuses feature-002's trigger→incident
path as the entry point; keeps the security boundary (RunContext + tool ports) in the orchestration
layer.

---

## Summary

| Topic | Decision |
|---|---|
| Agent framework | **Strands Agents SDK (TypeScript)** — adopt (D1) |
| Model | Claude Opus-class via Strands `BedrockModel`, budgeted (D2) |
| Injection defense | Capability-scoped tool layer; scope from trusted RunContext; no write tool (D3) |
| Widget codegen | Structured request → template adapter implementing feature-003 CodeGenerator (D4) |
| Data | Feature-002 read-only credential-proxied plugins, raw (D5) |
| State/realtime | Event-sourced on the timeline; realtime narration; bounded run (D6) |
| Evals/trust | Cassette replay in CI + gated live mode; outcome assertions; trust-score projection (D7) |
| Trigger | `diagnosis` module subscribes to incident-opened; one run/incident (D8) |
