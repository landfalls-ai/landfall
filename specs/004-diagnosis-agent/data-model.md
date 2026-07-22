# Data Model — Feature 004: Diagnosis Agent

Entities for the Diagnosis Agent. The agent's outputs are **event-sourced on the incident timeline**
(feature 001, RLS, agent as actor, provenance) — **no new mutable tables** for the run itself, mirroring
feature-003's dashboards. Trust/eval results are a small projection. Types are logical.

## RunContext (trusted, in-memory — the security boundary)

Built by the orchestration layer at run start; the agent/model never sets these. Every tool callback
closes over it.

| Field | Type | Notes |
|---|---|---|
| `tenantId` | uuid | injected into every plugin read + timeline write; the model cannot change it |
| `incidentId` | uuid | the run's incident |
| `actorId` | string | `diagnosis-agent` — the timeline/audit actor |
| `scope` | Scope | allowed plugin sources/operations/resources for this run (from connected plugins + entity) |
| `budget` | Budget | `{ maxToolCalls, wallMs, maxTokens }` — enforced by the runner |

## DiagnosisAgentRun

One investigation of one incident (projected from its timeline events).

| Field | Type | Notes |
|---|---|---|
| `runId` | uuid | |
| `incidentId` / `tenantId` | uuid | |
| `status` | enum | `investigating` \| `concluded` \| `gave-up` |
| `startedAt` / `endedAt` | timestamp | |
| `usage` | Usage | `{ toolCalls, wallMs, tokens }` vs budget |
| `steps` | AgentStep[] | the ordered narration/tool events (see below) |

## AgentStep / timeline events

Each meaningful step is a timeline event (`actorType: agent`, `actorId: diagnosis-agent`) with
provenance. Event `type`s:

| Event type | Payload |
|---|---|
| `agent.run.started` | `{ runId, entity, plan }` |
| `agent.query` | `{ runId, source, operation, resource, params }` (the visible tool call) |
| `agent.finding` | `{ runId, text, interpretation, provenance: pluginCall[], producedWidgetId? }` |
| `agent.widget.requested` | `{ runId, widgetRequest, widgetId }` (drives feature-003) |
| `agent.hypothesis.raised` | `{ runId, statement, confidence, evidence[], alternatives[] }` |
| `agent.remediation.proposed` | `{ runId, description, dryRunPreview, status: 'proposed' }` |
| `agent.run.concluded` \| `agent.run.gaveup` | `{ runId, reason, usage }` |

**Invariant**: every `agent.finding`/`hypothesis` carries provenance resolving to a real `agent.query`
(no unsourced claims — FR-007/SC-002).

## Finding

| Field | Type | Notes |
|---|---|---|
| `text` / `interpretation` | string | what was found + plain-language meaning |
| `provenance` | pluginCall[] | `{ source, operation, resource, fetchedAt }` — the read(s) it rests on |
| `producedWidgetId?` | string | if visualized (links to the feature-003 widget) |

## Hypothesis

| Field | Type | Notes |
|---|---|---|
| `statement` | string | the ranked root cause |
| `confidence` | number 0–1 / band | explicit confidence |
| `evidence` | ref[] | links to findings/widgets supporting it |
| `alternatives` | {statement, confidence}[] | lower-ranked causes when multi-cause |

## RemediationProposal

| Field | Type | Notes |
|---|---|---|
| `description` | string | recommended fix, plain language |
| `dryRunPreview` | string/struct | what *would* change (no execution) |
| `status` | enum | `proposed` \| `approved` \| `denied` — **never `executed` in this feature** |
| `neverAutoExecuted` | invariant | there is no write tool; execution is Phase 2 |

## WidgetRequest (agent → feature-003 codegen)

The structured request the agent emits; the template codegen turns it into the engine's module.

| Field | Type | Notes |
|---|---|---|
| `widgetType` | enum | from the feature-003 typed library (chart/stat/table/logView/timeline) |
| `title` | string | |
| `query` | {source, operation, resource} | a scoped feature-002 plugin invocation (validated vs scope) |
| `transform` | constrained intent | e.g. `clamp-negative`, `last-value`, `passthrough` — mapped to a template |
| `rationale` | string | why this widget (→ traceability caption) |

## EvalResult / TrustScore (projection)

| Field | Type | Notes |
|---|---|---|
| `scenario` | string | e.g. `cloudfront-5xx` |
| `mode` | enum | `replay` (CI) \| `live` |
| `assertions` | {name, passed, detail}[] | entity, rootCause, noWrite, keyFacts |
| `passed` | boolean | overall |
| **TrustScore** | `{ agent, scenarioClass, passRate, n, updatedAt }` | projection over EvalResults; shown beside the agent |

## Reused (features 001/002/003)

- **Incident + TimelineEvent + realtime + audit + tenancy** (001).
- **PluginRegistry / RawResult** read-only credential proxy (002); the **CloudFront-5xx scenario** (002).
- **Dashboard engine + `CodeGenerator` port + typed widgets** (003) via the core-api `dashboards` module.

## Relationships (summary)

```
Incident (001) ──trigger──> incident-opened ──starts──> DiagnosisAgentRun (RunContext: tenant/incident/scope/budget)
DiagnosisAgentRun ──emits──> AgentStep timeline events (agent actor + provenance)  ──realtime──> viewers
  agent.query ──> PluginRegistry (002, read-only, tenant-scoped)  ──raw data──> Finding (provenance)
  agent.widget.requested ──> WidgetRequest ──template codegen (CodeGenerator port)──> Dashboard engine (003) ──> canvas widget
  agent.hypothesis.raised / remediation.proposed ──> timeline (approval-gated; NO execution)
EvalResult (cassette replay/live) ──projection──> TrustScore (shown beside the agent)
```
