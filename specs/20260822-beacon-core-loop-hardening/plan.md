# Implementation Plan: Beacon Core Investigation Loop Hardening

**Branch**: `20260822-beacon-core-loop-hardening` | **Date**: 2026-08-19, revised 2026-08-20 (twice) | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/20260822-beacon-core-loop-hardening/spec.md`

**Revision history**:
- **2026-08-20, senior design review**: found 7 MUST-FIX mechanism errors in the original
  draft (research.md carries the full trace). Story 1's fix deferred (breached a documented
  invariant); Story 3's enforcement changed from reject-and-hope to self-satisfying; Story
  4's sharing mechanism changed from a shared package (not importable from `apps/web`) to a
  duplicated function; Story 4's scope changed from sender-only to room-visible.
- **2026-08-20, implementation-time tracing (deeper than the review reached)**: Story 2's
  "widen the widget resolver" plan (the review's own recommended fix for FR-003) was
  attempted, found insufficient through THREE successive dead ends, and reverted in full —
  see research.md R2a. FR-003 (chart for the hypothesis's own metric) is now DEFERRED
  alongside Story 1, confirmed entangled with it. Story 2 ships this pass with only its
  independently-clean half: `add_widget` no longer reports success unconditionally
  regardless of real build outcome, with bounded, varying-approach retry.

## Summary

Three independent hardening passes on Beacon's own core investigation/widget/chat loop
(`apps/core-api/src/diagnosis/*`, `libs/diagnosis-agent/src/*`), all found via real live
local-harness runs (feature 119/120), not speculation, plus two deferred findings — now
confirmed entangled with each other — recorded for one shared future pass: (1) *(deferred,
entangled)* scope the resources the agent is told exist to what's real for the current
incident, and render a chart for the metric backing Beacon's own hypothesis; (2) give
`add_widget` a real feedback channel so a failed build is never silently reported as a
success, with bounded, genuinely-varying retry; (3) enforce — deterministically,
self-satisfying rather than reject-and-hope — an org-memory consultation before any
hypothesis can be raised; (4) give a plain, undirected human chat message a client-side,
room-visible cue with no new backend event; (5) measure (not presuppose) whether richer
per-tool-call data reduces round-trip counts.

## Technical Context

**Language/Version**: JavaScript ESM (`libs/diagnosis-agent`'s `.mjs` — the Strands Agents SDK integration layer), TypeScript (NestJS `apps/core-api`), TypeScript/React (`apps/web`). Unchanged from the existing modules this feature edits.
**Primary Dependencies**: `@strands-agents/sdk` (the agent/tool-loop runtime already in use — `Agent`, `tool()`; its unused `options.limits` turn/token-budget affordance is noted in research.md R3 as a candidate for Story 5, not required for Stories 2-4), `zod` (existing tool input schemas). No new package anywhere in this feature — Story 4 duplicates a small existing pure function (`isDirectedAddress`) into `apps/web` rather than sharing a package, per research.md R4's correction. Story 2's `apps/core-api/src/dashboards/*` (`live-resource-catalog.ts`, `widget-request.ts`) and `libs/diagnosis-agent/src/codegen.mjs` are all confirmed UNCHANGED this pass (research.md R2a) — every widget-resolver edit attempted was reverted. Story 1 (2026-08-20 continued, RESOLVED not deferred) DOES edit `apps/core-api/src/diagnosis/opening-context.ts` — removing the unconditional CloudFront-key splice, verified against every trigger normalizer in `apps/core-api/src/triggers/normalize.ts` (research.md R1). A distinct real bug also fixed this pass: `libs/org-memory/src/relevance.ts`'s `computeTags` now splits hyphenated slugs into component words, fixing a reproduced citation-matching failure.
**Storage**: No new storage. `org_memory_entries`/`org_memory_citations` (Prisma, existing feature 054 schema) are read, not changed by Story 3 — only the calling discipline around `query_org_memory` changes, plus a new narration call so the consultation becomes observable on the timeline (research.md R3, closing the M7 gap).
**Testing**: `apps/core-api`'s existing Jest unit/integration suites (`reaction-policy.spec.ts`, `diagnosis.service` specs — `dashboards`/`opening-context.spec.ts` left entirely untouched, both Story 1 and Story 2's chart half being deferred) extended with new cases; `libs/diagnosis-agent`'s existing `test/tools.test.mjs` extended for the new `raise_hypothesis`/`add_widget`/`check_widget_status` behavior (mind research.md's note on the tool array's positional-destructuring convention AND the `FORBIDDEN` description-wording test that would reject a tool description containing "create"/"created"). `apps/web`'s `messageRenderers.test.tsx` extended for Story 4. The local investigation harness (feature 119/120) remains the live-verification tool for every story's real-world outcome.
**Target Platform**: Unchanged — `core-api` (Fly.io/AWS-deployed NestJS service, production model Amazon Nova Lite — corrected from this plan's original "Bedrock/Claude" framing, research.md R3/N6) and the local-dev/Ollama path (`qwen3-coder:30b`) this whole investigation-loop lineage has been verified against. `apps/web` (Vite/React) for Story 4.
**Project Type**: Web application (existing NestJS backend + React frontend monorepo) — Stories 2/3/5 are backend-only; Story 4 is frontend-only.
**Performance Goals**: Story 3's enforcement must not add a second full LLM turn merely to satisfy the guard — in the common case (model already called `query_org_memory` itself) there is zero added cost; in the fallback case (guard self-satisfies), one extra org-memory read happens synchronously inside a tool callback that already existed and is already timeout-wrapped. Story 2's `check_widget_status` must not become a new source of wasted round-trips — its contract explicitly tells the model a `pending` result means "do something else, don't immediately re-check," and a `stage: 'scope'` failure (now the EXPECTED outcome for most non-demo resources, not an edge case) is never retried.
**Constraints**: Story 3's enforcement mechanism MUST work identically regardless of model provider (Ollama-backed `OpenAIModel` locally, `BedrockModel`/Nova Lite in production) — MUST NOT depend on a provider-specific `tool_choice`/forced-function-calling API (research.md R3). Story 4's mechanism MUST NOT add a new durable timeline/event-sourced event (spec.md Clarifications, 2026-08-19) and MUST NOT require exposing a raw actor id client-side (spec.md Clarifications, 2026-08-20 — an existing, unrelated privacy guardrail, feature 024). Story 1/FR-003's fix, whenever it lands, MUST NOT make investigation scope depend on incident/alert/chat text (a documented, unit-tested invariant), and MUST first verify whether the trigger-ingest webhook pipeline authenticates `entity.kind`/`entity.id` before treating them as a trustworthy structured signal (research.md R2a's final dead end) — recorded as the binding constraints on that future work, not solved here.
**Scale/Scope**: Same single-organization-at-a-time investigation model this whole lineage operates on — no multi-tenant or throughput redesign implied by any story.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked 2026-08-20 twice — after the senior design review, and again after implementation-time findings deferred Story 2's chart half.*

| Principle | Status | Notes |
|---|---|---|
| I. Buy/Adopt Over Build | **PASS** | Story 2's retry/feedback fix reuses the existing `agent.widget.*` event lifecycle and the existing REJECTED-string tool-guard convention — no new mechanism. Story 3 reuses the existing per-run closure-scoped state pattern (`buildTools` is already called fresh per run) rather than a provider-specific `tool_choice` API. Story 4 duplicates a tiny, stable, already-unit-tested predicate rather than adding a shared-package dependency the frontend can't actually resolve (research.md R4 correction). Story 5 may use `@strands-agents/sdk`'s own already-installed turn/token-budget affordance rather than building bespoke measurement plumbing (research.md R3/R6 correction — noted, not yet committed). Story 2's chart-rendering half was found to need genuinely new engine-level plumbing (a signed `Scope` contract widening) to do properly — exactly the kind of new architectural layer this principle and this pass's own stated scope ("additive to an existing pattern") argue against attempting under time pressure; correctly deferred rather than forced through. |
| II. Security & Multi-Tenant Isolation | **PASS** | No change to auth/tenancy/scope-denial semantics. Story 1's SHIPPED fix (2026-08-20 continued) strictly NARROWS scope (removes a resource-key splice, adds nothing) and depends on zero incident/alert content — verified against every trigger normalizer that no text-free content-derived signal exists at all, so the fix removes CloudWatch's special case rather than inventing a new, narrower one. FR-003 (still deferred, a distinct requirement) remains constrained the same way for whenever it is designed. Every attempted edit to `live-resource-catalog.ts`/`widget-request.ts`/`codegen.mjs` for FR-003 was reverted rather than landed in a half-verified state. |
| III. Built for Scale & Statelessness | **PASS** | Story 2/3 are in-process, per-run logic (closure-scoped state, same lifetime as the existing tool set built per-run in `buildTools(ctx, ports)`) — no new cross-instance state. Story 4 is a pure client-side render decision. |
| IV. Event-Sourced Truth & Auditability | **PASS** | Story 3 ADDS a narration call for org-memory consultations (closing a real gap — the act was previously invisible on the timeline, research.md R3/M7) rather than leaving it unobservable. Story 2's retries reuse the existing `agent.widget.*` event shapes, no new type. Story 4 remains the one place this feature deliberately does not event-source anything (spec.md Clarifications) — a client-side render decision, not an incident-state fact, so it is outside this principle's scope entirely rather than an exception to it. |
| V. Human-in-the-Loop | **PASS** | No change to the remediation approval gate — `propose_remediation` remains propose-only; nothing in this feature grants the agent a new write/execute capability. |
| VI. Monorepo & NestJS Discipline | **PASS** | All backend changes stay inside `apps/core-api`'s existing `diagnosis` module and `libs/diagnosis-agent`; the Story 4 frontend change stays inside the existing `apps/web` war-room chat components. No new app or library, no `apps/core-api/src/dashboards` edits (confirmed reverted). |
| VII. Spec-Driven, Test-Backed Delivery | **PASS** | Every story has explicit acceptance scenarios and success criteria in spec.md, corrected twice to match what each mechanism actually guarantees — not left aspirational, and not left claiming a capability that implementation-time verification found doesn't actually work. |
| Integration requirements gate | **N/A** | No new externally-facing integration — every provider surface touched (CloudWatch, org memory, chat) is pre-existing. |

No Complexity Tracking entries needed — every mechanism SHIPPED this pass is additive to
an existing pattern, not a new architectural layer; the one mechanism that would have
required a new architectural layer (Story 2's chart rendering, needing a signed-`Scope`
widening) was deferred rather than built.

**Mandatory senior design review (constitution v1.4.1)**: COMPLETE (2026-08-20, run on a
stronger model than this plan's author, against live source). Found 7 MUST-FIX + 12
SHOULD-FIX + 8 NIT findings; all MUST-FIX items resolved. One of the review's own
recommended fixes (widen the widget resolver for Story 2/FR-003) was then attempted during
implementation and found insufficient through direct source tracing one to two layers
deeper than the review itself reached (`host.ts`'s hardcoded `params: { resource }`, the
shared generic `cloudwatch/query` key's ambiguity, `deriveLiveResources`'s non-scenario-
specific `canonicalResources` argument) — not a review failure, but a real limit of how
deep any single review pass can trace before implementation-time verification takes over.
FR-003 was deferred as a result, operator-confirmed after two further rounds of
clarification given the security-sensitive nature of the remaining open question (trigger-
webhook authentication).

## Project Structure

### Documentation (this feature)

```text
specs/20260822-beacon-core-loop-hardening/
├── plan.md              # This file
├── research.md          # Phase 0 output — mechanism decisions, source-verified, revised 2026-08-20 (twice)
├── data-model.md         # Phase 1 output — the small state additions (no new Prisma entities)
├── quickstart.md         # Phase 1 output — how to verify each story via the local harness
└── tasks.md              # Phase 2 output (/speckit-tasks)
```

No `contracts/`: every surface touched is an existing internal tool contract (`add_widget`,
`raise_hypothesis`, `query_org_memory`'s existing zod schemas, plus the new
`check_widget_status`) or an existing REST/event shape — nothing here adds a new external
API contract to document separately from data-model.md's description of the tool-response
shape changes.

### Source Code (repository root)

```text
apps/core-api/src/dashboards/          # CONFIRMED UNCHANGED this pass (research.md R2a) —
                                        #   live-resource-catalog.ts and widget-request.ts
                                        #   were both edited during implementation, found
                                        #   insufficient, and reverted in full

apps/core-api/src/diagnosis/
├── diagnosis.service.ts             # EDITED — Story 2: buildAndRenderWidget's outcome threaded
│                                    #   back through the widget: port (enqueueTask's return value
│                                    #   fixed to actually resolve, research.md R2 S4) into a
│                                    #   per-run status map; Story 3: query_org_memory-consulted
│                                    #   guard state, plus a new narration call for the consultation
├── live-data.ts                     # UNCHANGED — the LIVE_RESOURCES map itself is untouched
├── opening-context.ts               # EDITED — Story 1 (2026-08-20 continued, RESOLVED):
│                                    #   deriveLiveResources no longer splices the 6
│                                    #   CloudFront-only demo keys into any org's scope —
│                                    #   every source gets only its own generic query slot
│                                    #   (research.md R1)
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
├── codegen.mjs                      # UNCHANGED this pass — its OP_FOR/buildWidgetSpec were
│                                    #   examined and found not to need changing once the
│                                    #   params-threading approach was reverted
├── system-prompt.mjs                # EDITED — Story 3: instruct the agent that
│                                    #   check_widget_status's "pending" means "move on" — the
│                                    #   original "build a chart for your hypothesis" instruction
│                                    #   is NOT added this pass (that half is deferred)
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

libs/org-memory/src/
└── relevance.ts                     # EDITED — real bug found+fixed while investigating
                                    #   Story 3's own citation checks: computeTags now
                                    #   splits hyphenated slugs into component words,
                                    #   fixing a reproduced tag-matching failure
                                    #   (research.md R1's closing note)

libs/diagnosis-agent/local-harness/
└── checks/                          # EXTENDED — new/adapted checks verifying each story's
                                    #   real outcome (Story 2's retry/feedback assertions —
                                    #   NOT a chart-matches-hypothesis assertion, that's
                                    #   still deferred; Story 3's enforcement + narration-
                                    #   visible assertion; Story 5's round-trip comparison).
                                    #   Story 1 (RESOLVED) verified via unit tests + a live
                                    #   harness run, no new check file needed.
```

**Structure Decision**: No new app or library — every change lands inside the existing
`apps/core-api/src/diagnosis`, `libs/diagnosis-agent/src`, and `apps/web/src/features/warroom`,
plus the existing local-harness's own check set (feature 119/120) as this feature's live
verification tool. `apps/core-api/src/dashboards` ends this pass with zero net changes,
despite two rounds of investigation there.

## Complexity Tracking

Not applicable — no Constitution Check violations to justify.
