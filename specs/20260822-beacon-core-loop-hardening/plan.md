# Implementation Plan: Beacon Core Investigation Loop Hardening

**Branch**: `20260822-beacon-core-loop-hardening` | **Date**: 2026-08-19, revised 2026-08-20 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/20260822-beacon-core-loop-hardening/spec.md`

**Revision note (2026-08-20)**: this plan was revised after the mandatory senior design
review (constitution v1.4.1) found 7 MUST-FIX mechanism errors in the original draft — see
research.md's per-section correction notes for the full trace. The most consequential
changes: Story 1's fix is DEFERRED (the original mechanism would have breached a
documented invariant); Story 2 is widened to fix a second, previously undocumented
hardcoded widget-resource catalog without which its own acceptance scenario was
unachievable; Story 3's enforcement mechanism changed from reject-and-hope-for-retry to a
self-satisfying guard (removing a real give-up risk on the weaker production model); Story
4's sharing mechanism changed from a shared package (not actually importable from
`apps/web`) to a duplicated function with a sync-test discipline, and its indicator scope
changed from sender-only (not achievable without a privacy-guardrail change) to
room-visible.

## Summary

Four independent hardening passes on Beacon's own core investigation/widget/chat loop
(`apps/core-api/src/diagnosis/*`, `libs/diagnosis-agent/src/*`), all found via real live
local-harness runs (feature 119/120), not speculation, plus one deferred finding recorded
for a future pass: (1) *(deferred)* scope the resources the agent is told exist to what's
real for the current incident's services; (2) make the widget-resolution path general
(fixing a previously-undocumented hardcoded 12-key catalog) and give `add_widget` a real
feedback channel so a failed build can be retried, closing the gap between what Beacon
concludes and what it renders; (3) enforce — deterministically, self-satisfying rather than
reject-and-hope — an org-memory consultation before any hypothesis can be raised; (4) give a
plain, undirected human chat message a client-side, room-visible cue with no new backend
event; (5) measure (not presuppose) whether richer per-tool-call data reduces round-trip
counts.

## Technical Context

**Language/Version**: TypeScript (NestJS `apps/core-api`), JavaScript ESM (`libs/diagnosis-agent`'s `.mjs` — the Strands Agents SDK integration layer), TypeScript/React (`apps/web`). Unchanged from the existing modules this feature edits.
**Primary Dependencies**: `@strands-agents/sdk` (the agent/tool-loop runtime already in use — `Agent`, `tool()`; its unused `options.limits` turn/token-budget affordance is noted in research.md R3 as a candidate for Story 5, not required for Stories 2-4), `zod` (existing tool input schemas), the existing `@landfall/signals` plugin registry that already derives per-organization capabilities dynamically (relevant to the deferred Story 1). No new package anywhere in this feature — Story 4 duplicates a small existing pure function (`isDirectedAddress`) into `apps/web` rather than sharing a package, per research.md R4's correction.
**Storage**: No new storage. `org_memory_entries`/`org_memory_citations` (Prisma, existing feature 054 schema) are read, not changed by Story 3 — only the calling discipline around `query_org_memory` changes, plus a new narration call so the consultation becomes observable on the timeline (research.md R3, closing the M7 gap).
**Testing**: `apps/core-api`'s existing Jest unit/integration suites (`reaction-policy.spec.ts`, `diagnosis.service` specs, `dashboards`-adjacent specs for the widget-resolver widening, `opening-context.spec.ts` left untouched since Story 1 is deferred) extended with new cases; `libs/diagnosis-agent`'s existing `test/tools.test.mjs` extended for the new `raise_hypothesis`/`add_widget`/`check_widget_status` behavior (mind research.md's note on the tool array's positional-destructuring convention AND the `FORBIDDEN` description-wording test that would reject a tool description containing "create"/"created"). `apps/web`'s `messageRenderers.test.tsx` extended for Story 4. The local investigation harness (feature 119/120) remains the live-verification tool for every story's real-world outcome.
**Target Platform**: Unchanged — `core-api` (Fly.io/AWS-deployed NestJS service, production model Amazon Nova Lite — corrected from this plan's original "Bedrock/Claude" framing, research.md R3/N6) and the local-dev/Ollama path (`qwen3-coder:30b`) this whole investigation-loop lineage has been verified against. `apps/web` (Vite/React) for Story 4.
**Project Type**: Web application (existing NestJS backend + React frontend monorepo) — Stories 2/3/5 are backend-only; Story 4 is frontend-only; Story 1 (deferred) would be backend-only.
**Performance Goals**: Story 3's enforcement must not add a second full LLM turn merely to satisfy the guard — in the common case (model already called `query_org_memory` itself) there is zero added cost; in the fallback case (guard self-satisfies), one extra org-memory read happens synchronously inside a tool callback that already existed and is already timeout-wrapped. Story 2's `check_widget_status` must not become a new source of wasted round-trips — its contract explicitly tells the model a `pending` result means "do something else, don't immediately re-check" (research.md R2a).
**Constraints**: Story 3's enforcement mechanism MUST work identically regardless of model provider (Ollama-backed `OpenAIModel` locally, `BedrockModel`/Nova Lite in production) — MUST NOT depend on a provider-specific `tool_choice`/forced-function-calling API (research.md R3). Story 4's mechanism MUST NOT add a new durable timeline/event-sourced event (spec.md Clarifications, 2026-08-19) and MUST NOT require exposing a raw actor id client-side (spec.md Clarifications, 2026-08-20 — an existing, unrelated privacy guardrail, feature 024). Story 1's fix, whenever it lands, MUST NOT make investigation scope depend on incident/alert/chat text (a documented, unit-tested invariant) — recorded as the binding constraint on that future work, not solved here.
**Scale/Scope**: Same single-organization-at-a-time investigation model this whole lineage operates on — no multi-tenant or throughput redesign implied by any story.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked 2026-08-20 after the senior design review's corrections.*

| Principle | Status | Notes |
|---|---|---|
| I. Buy/Adopt Over Build | **PASS** | Story 2's widget-resolver widening mirrors `live-data.ts`'s query port, which already has exactly this generic-fallback pattern for every other connected source (research.md R2a) — extending an existing pattern, not inventing one. Story 3 reuses the existing per-run closure-scoped state pattern (`buildTools` is already called fresh per run) rather than a provider-specific `tool_choice` API. Story 4 duplicates a tiny, stable, already-unit-tested predicate rather than adding a shared-package dependency the frontend can't actually resolve (research.md R4 correction). Story 5 may use `@strands-agents/sdk`'s own already-installed turn/token-budget affordance rather than building bespoke measurement plumbing (research.md R3/R6 correction — noted, not yet committed). |
| II. Security & Multi-Tenant Isolation | **PASS** | No change to auth/tenancy/scope-denial semantics. Story 1 (deferred) is explicitly constrained to a future text-free mechanism specifically BECAUSE the original text-dependent design would have weakened this principle's scope-injection protection — the deferral itself is this principle functioning as intended, not a gap in it. |
| III. Built for Scale & Statelessness | **PASS** | Story 2/3 are in-process, per-run logic (closure-scoped state, same lifetime as the existing tool set built per-run in `buildTools(ctx, ports)`) — no new cross-instance state. Story 4 is a pure client-side render decision. |
| IV. Event-Sourced Truth & Auditability | **PASS** | Story 3 ADDS a narration call for org-memory consultations (closing a real gap — the act was previously invisible on the timeline, research.md R3/M7) rather than leaving it unobservable. Story 2's retries reuse the existing `agent.widget.*` event shapes, no new type. Story 4 remains the one place this feature deliberately does not event-source anything (spec.md Clarifications) — a client-side render decision, not an incident-state fact, so it is outside this principle's scope entirely rather than an exception to it (corrected from the original plan's framing, research.md N2). |
| V. Human-in-the-Loop | **PASS** | No change to the remediation approval gate — `propose_remediation` remains propose-only; nothing in this feature grants the agent a new write/execute capability. |
| VI. Monorepo & NestJS Discipline | **PASS** | All backend changes stay inside `apps/core-api`'s existing `diagnosis`/`dashboards` modules and `libs/diagnosis-agent`; the Story 4 frontend change stays inside the existing `apps/web` war-room chat components. No new app or library. |
| VII. Spec-Driven, Test-Backed Delivery | **PASS** | Every story has explicit acceptance scenarios and success criteria in spec.md, corrected to match what each mechanism actually guarantees after the senior review — not left aspirational. |
| Integration requirements gate | **N/A** | No new externally-facing integration — every provider surface touched (CloudWatch, org memory, chat) is pre-existing. |

No Complexity Tracking entries needed — every mechanism is additive to an existing pattern,
not a new architectural layer.

**Mandatory senior design review (constitution v1.4.1)**: COMPLETE (2026-08-20, run on a
stronger model than this plan's author, against live source). Found 7 MUST-FIX + 12
SHOULD-FIX + 8 NIT findings; all MUST-FIX items are resolved in this revision (research.md
carries the full correction trail per finding); SHOULD-FIX items S3/S8-S12 are folded into
tasks.md as explicit work items; S1/S2/S4/S5/S6/S7 changed the design directly (see
Summary above). Story 1's deferral (rather than a same-pass fix) was an operator decision
following the review, not a review recommendation to simply drop it — the review's own
verdict offered a text-free fix as an alternative; deferral was chosen for time-budget
reasons.

## Project Structure

### Documentation (this feature)

```text
specs/20260822-beacon-core-loop-hardening/
├── plan.md              # This file
├── research.md          # Phase 0 output — mechanism decisions, source-verified, revised 2026-08-20
├── data-model.md         # Phase 1 output — the small state additions (no new Prisma entities)
├── quickstart.md         # Phase 1 output — how to verify each story via the local harness
└── tasks.md              # Phase 2 output (/speckit-tasks — not yet created)
```

No `contracts/`: every surface touched is an existing internal tool contract (`add_widget`,
`raise_hypothesis`, `query_org_memory`'s existing zod schemas, plus the new
`check_widget_status`) or an existing REST/event shape — nothing here adds a new external
API contract to document separately from data-model.md's description of the tool-response
shape changes.

### Source Code (repository root)

```text
apps/core-api/src/dashboards/
├── live-resource-catalog.ts         # EDITED — Story 2 (research.md R2a): buildLiveResourceResolver
│                                    #   gains a general fallback path for any scope-permitted
│                                    #   resource, mirroring live-data.ts's query port's existing
│                                    #   generic route, alongside the existing 12 demo-scenario entries
└── widget-request.ts                # EDITED — Story 2: mapWidgetRequest carries params through
                                    #   to the generalized resolver

apps/core-api/src/diagnosis/
├── diagnosis.service.ts             # EDITED — Story 2: buildAndRenderWidget's outcome threaded
│                                    #   back through the widget: port (enqueueTask's return value
│                                    #   fixed to actually resolve, research.md R2 S4) into a
│                                    #   per-run status map; Story 3: query_org_memory-consulted
│                                    #   guard state, plus a new narration call for the consultation
├── live-data.ts                     # UNCHANGED this pass — Story 1's own fix is deferred
├── opening-context.ts               # UNCHANGED this pass — same reason
├── reaction-policy.ts               # UNCHANGED (Story 4 stays entirely client-side —
│                                    #   isDirectedAddress is read as reference, not modified,
│                                    #   and NOT imported cross-app — see libs/diagnosis-agent below)
└── chat-reaction.service.ts         # UNCHANGED for the same reason

libs/diagnosis-agent/src/
├── tools.mjs                        # EDITED — Story 2: add_widget's callback gains real
│                                    #   pass/fail feedback and a bounded retry affordance
│                                    #   (varying widgetType/transform, not the identical repeat);
│                                    #   NEW check_widget_status read-only tool, with a description
│                                    #   avoiding FORBIDDEN wording (research.md S8); Story 3:
│                                    #   raise_hypothesis's callback self-satisfies the org-memory
│                                    #   guard on first call rather than rejecting (research.md R3)
├── system-prompt.mjs                # EDITED — Story 2: instruct the agent to build a
│                                    #   chart for the metric backing its own hypothesis, and
│                                    #   to treat check_widget_status's "pending" as "move on"
└── runner.mjs                       # UNCHANGED — buildTools' existing per-run closure lifetime
                                    #   is already sufficient (research.md R3), confirmed, no
                                    #   new plumbing needed

apps/web/src/features/warroom/
├── isDirectedAddress.ts             # NEW — Story 4: the duplicated ~4-line predicate, with a
│                                    #   comment pointing at reaction-policy.ts as source of truth
│                                    #   (research.md R4 correction — NOT a libs/contracts import)
├── messageRenderers.tsx             # EDITED — Story 4: chat.message case renders the room-visible
│                                    #   "not directed at Beacon" indicator when isDirectedAddress
│                                    #   is false, actorType is human, and the incident is open
├── ChatStream.tsx                   # EDITED — Story 4: constructs RenderContext; threads the new
│                                    #   incidentOpen field through
└── RoomPanel.tsx / apps/web/src/pages/WarRoomPage.tsx
    # EDITED — Story 4: incidentOpen derived from data already loaded for the page's own status
    #   badge (WarRoomPage.tsx's existing `archived` check et al.), no new API call

libs/diagnosis-agent/local-harness/
└── checks/                          # EXTENDED — new/adapted checks verifying each story's
                                    #   real outcome (Story 2's chart-matches-hypothesis + retry
                                    #   assertions, Story 3's enforcement + narration-visible
                                    #   assertion, Story 5's round-trip-count comparison). Story 1
                                    #   has no new check this pass (deferred).
```

**Structure Decision**: No new app or library — every change lands inside the existing
`apps/core-api/src/dashboards`, `apps/core-api/src/diagnosis`, `libs/diagnosis-agent/src`,
and `apps/web/src/features/warroom`, plus the existing local-harness's own check set
(feature 119/120) as this feature's live verification tool.

## Complexity Tracking

Not applicable — no Constitution Check violations to justify.
