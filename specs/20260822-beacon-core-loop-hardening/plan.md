# Implementation Plan: Beacon Core Investigation Loop Hardening

**Branch**: `20260822-beacon-core-loop-hardening` | **Date**: 2026-08-19 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/20260822-beacon-core-loop-hardening/spec.md`

## Summary

Five independent hardening passes on Beacon's own core investigation/widget/chat loop
(`apps/core-api/src/diagnosis/*`, `libs/diagnosis-agent/src/*`), all found via real live
local-harness runs (feature 119/120), not speculation: (1) scope the resources the agent
is told exist to what's real for the current incident's services, closing a confirmed
40%-of-calls-wasted defect; (2) give `add_widget` a real feedback channel so a failed
build can be retried, and make the agent build the chart backing its own stated
hypothesis, not just text summaries; (3) enforce — not merely encourage — an org-memory
consultation before any hypothesis can be raised, reusing the same in-process
reject-until-satisfied pattern already governing scope violations; (4) give a plain,
undirected chat message a client-side visibility cue with no new backend event; (5)
measure (not presuppose) whether richer per-tool-call data reduces round-trip counts.

## Technical Context

**Language/Version**: TypeScript (NestJS `apps/core-api`), JavaScript ESM (`libs/diagnosis-agent`'s `.mjs` — the Strands Agents SDK integration layer). Unchanged from the existing modules this feature edits.
**Primary Dependencies**: `@strands-agents/sdk` (the agent/tool-loop runtime already in use — `Agent`, `tool()`), `zod` (existing tool input schemas), the existing `@landfall/signals` plugin registry (`SignalsService.listPlugins`) that already derives per-organization capabilities dynamically. No new package for Stories 1-3; Story 4 reuses the existing `isDirectedAddress` pure function client-side (see research.md R4 for exactly how). No new dependency anywhere in this feature.
**Storage**: No new storage. `org_memory_entries`/`org_memory_citations` (Prisma, existing feature 054 schema) are read, not changed by Story 3 — only the calling discipline around `query_org_memory` changes.
**Testing**: `apps/core-api`'s existing Jest unit/integration suites (`reaction-policy.spec.ts`, `diagnosis.service` specs, `live-data`-adjacent specs) extended with new cases; `libs/diagnosis-agent`'s existing `test/tools.test.mjs` extended for the new `raise_hypothesis` guard (mind research.md's note on its positional-destructuring convention). The local investigation harness (feature 119/120, `libs/diagnosis-agent/local-harness`) is the live-verification tool for every story's real-world outcome, per this feature's own Assumptions.
**Target Platform**: Unchanged — `core-api` (Fly.io/AWS-deployed NestJS service) and the local-dev/Ollama path this whole investigation-loop lineage has been verified against.
**Project Type**: Web application (existing NestJS backend + React frontend monorepo) — this feature touches backend-only for Stories 1/2/3/5, and a small frontend-only addition for Story 4.
**Performance Goals**: Story 1 must not slow discovery calls (a pure filtering/scoping change, no new network round-trip). Story 3's enforcement must not add a second full LLM turn merely to satisfy the guard — the existing `query_org_memory` tool call, now required rather than optional, IS the added cost, and it already exists and is already timeout-wrapped (`ports.orgMemory.query`'s existing timeout, tools.mjs L232-236).
**Constraints**: Story 3's enforcement mechanism MUST work identically regardless of model provider (Ollama-backed `OpenAIModel` locally, `BedrockModel` in production) — MUST NOT depend on a provider-specific `tool_choice`/forced-function-calling API, since that support is inconsistent across providers this codebase already targets (research.md R3 records why). Story 4's mechanism MUST NOT add a new durable timeline/event-sourced event (feature's own Clarifications, 2026-08-19) — client-side only.
**Scale/Scope**: Same single-organization-at-a-time investigation model this whole lineage operates on — no multi-tenant or throughput redesign implied by any of the five stories.

## Constitution Check

*GATE: Must pass before Phase 0 research.*

| Principle | Status | Notes |
|---|---|---|
| I. Buy/Adopt Over Build | **PASS** | Every mechanism reuses an existing in-repo pattern rather than adding a dependency: Story 1 reuses the existing per-organization dynamic capability derivation (`buildLiveScope`/`SignalsService.listPlugins`) that already exists for every source except the CloudFront-demo shortcut keys; Story 2 reuses the existing `agent.widget.*` event-sourced lifecycle and the existing REJECTED-string tool-guard convention (`isScopedResource` checks in `add_widget`/`post_finding`); Story 3 reuses that SAME reject-until-satisfied tool-guard convention rather than a provider-specific `tool_choice` API (research.md R3); Story 4 reuses the existing pure, already-exported `isDirectedAddress()` function client-side rather than a new backend signal. |
| II. Security & Multi-Tenant Isolation | **PASS** | No change to auth/tenancy/scope-denial semantics — Story 1 makes the existing per-incident scope MORE precise (fewer resources offered, never more), which if anything tightens the existing `inScope`/`canDiscover` guard surface, not loosens it. |
| III. Built for Scale & Statelessness | **PASS** | Stories 1-3 are in-process, per-run logic (closure-scoped guard state lives for exactly one `agent.invoke()` call, same lifetime as the existing tool set built per-run in `buildTools(ctx, ports)`) — no new cross-instance state. Story 4 is a pure client-side render decision. |
| IV. Event-Sourced Truth & Auditability | **PASS** | Stories 1/2/3 add no new event types beyond what `agent.widget.*`/`agent.hypothesis.raised` already record (Story 2's retries are additional `agent.widget.requested`/`.failed` cycles using the existing event shapes, not a new type). Story 4 is deliberately the one place this feature does NOT event-source anything — an explicit, clarified decision (spec.md Clarifications, 2026-08-19), not an oversight; recorded here as the one deliberate exception to this principle's usual default, justified by that Clarification. |
| V. Human-in-the-Loop | **PASS** | No change to the remediation approval gate — `propose_remediation` remains propose-only; nothing in this feature grants the agent a new write/execute capability. |
| VI. Monorepo & NestJS Discipline | **PASS** | All backend changes stay inside `apps/core-api`'s existing `diagnosis` module and `libs/diagnosis-agent`; the Story 4 frontend change stays inside the existing `apps/web` chat/timeline components. No new app or library. |
| VII. Spec-Driven, Test-Backed Delivery | **PASS** | Every story has explicit acceptance scenarios and success criteria in spec.md, each independently testable via the existing Jest suites plus the local-harness live-verification standard this whole feature line has held itself to. |
| Integration requirements gate | **N/A** | No new externally-facing integration — every provider surface touched (CloudWatch, org memory, chat) is pre-existing. |

No Complexity Tracking entries needed — every mechanism is additive to an existing pattern,
not a new architectural layer.

**Mandatory senior design review (constitution v1.3.0)**: required before `/speckit-tasks`
given this plan's mechanism claims (the tool-guard reject-until-satisfied pattern for Story
3, the fire-and-forget widget-build gap for Story 2, the client-side `isDirectedAddress`
reuse for Story 4) are load-bearing and were derived from a single self-review pass reading
live source (research.md) — not yet cross-checked by a second, more capable pass the way
feature 119's plan was before implementation began. Scheduled as the next step after this
plan is written, before `/speckit-tasks`.

## Project Structure

### Documentation (this feature)

```text
specs/20260822-beacon-core-loop-hardening/
├── plan.md              # This file
├── research.md          # Phase 0 output — mechanism decisions, source-verified
├── data-model.md         # Phase 1 output — the small state additions (no new Prisma entities)
├── quickstart.md         # Phase 1 output — how to verify each story via the local harness
└── tasks.md              # Phase 2 output (/speckit-tasks — not yet created)
```

No `contracts/`: every surface touched is an existing internal tool contract (`add_widget`,
`raise_hypothesis`, `query_org_memory`'s existing zod schemas) or an existing REST/event
shape — nothing here adds a new external API contract to document separately from
data-model.md's description of the tool-response shape changes.

### Source Code (repository root)

```text
apps/core-api/src/diagnosis/
├── live-data.ts                    # EDITED — Story 1: scope LIVE_RESOURCES' canonical
│                                    #   shortcut keys to the incident's actual scenario/
│                                    #   services rather than global-by-key-name
├── opening-context.ts               # EDITED — Story 1: deriveLiveResources/capability
│                                    #   listing reflects the same real-resource scoping
├── diagnosis.service.ts             # EDITED — Story 2: buildAndRenderWidget gains a real
│                                    #   result the calling port can surface back to the
│                                    #   agent; Story 3: query_org_memory-consulted state
│                                    #   threaded alongside the existing per-run ctx
├── reaction-policy.ts               # UNCHANGED (Story 4 stays entirely client-side —
│                                    #   isDirectedAddress is read, not modified)
└── chat-reaction.service.ts         # UNCHANGED for the same reason

libs/diagnosis-agent/src/
├── tools.mjs                        # EDITED — Story 2: add_widget's callback gains real
│                                    #   pass/fail feedback and a retry affordance; Story 3:
│                                    #   raise_hypothesis's callback rejects until
│                                    #   query_org_memory has been called this run
├── system-prompt.mjs                # EDITED — Story 2: instruct the agent to build a
│                                    #   chart for the metric backing its own hypothesis
└── runner.mjs                       # Only touched if Story 3's guard needs run-scoped
                                    #   state threaded in beyond buildTools' own closure —
                                    #   confirmed NOT needed (research.md R3): buildTools is
                                    #   already called fresh per run, so a local closure
                                    #   variable is sufficient, no new plumbing required

apps/web/src/[chat/timeline component — exact path confirmed in research.md]
└── EDITED — Story 4: render isDirectedAddress(text) client-side against each chat.message
    and show an inline "not directed at Beacon" indicator when it returns false, for an
    OPEN incident only (mirrors reaction-policy.ts's isIncidentOpen check so the hint only
    appears where a reply was ever possible in the first place)

libs/diagnosis-agent/local-harness/
└── checks/                          # EXTENDED — new/adapted checks verifying each story's
                                    #   real outcome (Story 1's zero-wasted-calls assertion,
                                    #   Story 2's retry + hypothesis-chart assertions, Story
                                    #   3's 5-of-5 enforcement assertion, Story 5's
                                    #   round-trip-count comparison)
```

**Structure Decision**: No new app or library — every change lands inside the existing
`apps/core-api/src/diagnosis`, `libs/diagnosis-agent/src`, and `apps/web` chat surface,
plus the existing local-harness's own check set (feature 119/120) as this feature's live
verification tool, consistent with how 119/120 already operate.

## Complexity Tracking

Not applicable — no Constitution Check violations to justify.
