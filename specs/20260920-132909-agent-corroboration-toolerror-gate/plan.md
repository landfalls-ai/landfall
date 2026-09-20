# Implementation Plan: Agent corroboration and tool-error admission screening

**Branch**: `20260920-132909-agent-corroboration-toolerror-gate` | **Date**: 2026-09-20 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/20260920-132909-agent-corroboration-toolerror-gate/spec.md`

## Summary

Extend the existing admission-gate decision (`libs/vetting/src/admission.ts`'s `decideAdmission`,
feature 034) with two new, purely additive conditions, both riding in the existing
`AdmissionEvidence` bag (both fields optional, defaulted inside the function, so its signature
and every existing caller stay unchanged): (1) a claim tainted by a failed tool call is barred
from every admission path — auto-admit, ordinary corroboration, and the new path below — with
the taint fixed at its actual source (extending the existing `erroredResources` tracking in
`diagnosis.service.ts`/`chat-reaction.service.ts` to also flag the `agent.hypothesis.raised`
payload, since that is what a staged claim actually cites, not the underlying finding); (2) a
new, explicitly-named third admission path lets an `observation`-class claim (never
`correlation`/`causal`/`directive`) get admitted by agent corroboration alone — but only while a
human has explicitly, durably toggled "autonomous mode" on for that room (two new human-authored
timeline event types; current state is a pure fact about event order, computed inside the same
fold `projectClaims` already does — no new service dependency, no wall clock). **Corrected during
mandatory design review**: the first draft of this plan inferred "no human present" from a
45-second activity heartbeat lease, which a silently-watching human would trigger identically to
an absent one, and which the codebase's own other consumer of that exact signal treats
fail-closed where this plan treated it fail-open — replaced with the explicit-toggle mechanism
above, which is both safer and simpler (no `JoinedHumansService` dependency needed at all). The
two pre-existing, deliberately redundant human-required mechanisms
(`PRODUCT_FLOOR.requireHumanInChain`, the `agentAloneBlocked` structural guard) are untouched and
still govern every room, for every claim kind other than a plain observation, regardless of the
new toggle. No new MCP tool or route is needed — `corroborate_claim`/`contest_claim` already
reach `AdmissionService.position()` for agent identities today. An autonomous-mode admission gets
its own new outcome trigger (`'autonomous-mode'`), never conflated with a genuinely
human-corroborated one. User Story 3 (human removal of already-admitted context) reuses the
existing `override`/`demote` primitive as-is, adding only the UI affordance to reach it.

## Technical Context

**Language/Version**: TypeScript (`libs/vetting`, a pure-function decision library with no I/O; `apps/core-api/src/vetting`, the NestJS service layer; a small React addition in `libs/warroom-ui`)
**Primary Dependencies**: None new — no new service dependency at all (corrected during design review: the first draft's `JoinedHumansService` reuse is dropped along with the presence-inference mechanism it backed; autonomous mode's state is a pure fold over the timeline `AdmissionService` already fetches)
**Storage**: N/A — no schema change; `taintedByToolError`/`isHumanFreeRoom` are computed fresh from the existing event timeline on every read, never persisted (consistent with `libs/vetting`'s "pure fold, no hidden score" design principle, `admission.ts:1-28`)
**Testing**: `libs/vetting/test/admission.spec.ts` (extended) and `libs/vetting/test/kinds.spec.ts` conventions — literal fixtures, `describe('INVARIANT N — ...')` blocks; the FULL existing `libs/vetting` suite (17 spec files) re-run to confirm zero regression, since every new field defaults to today's exact behavior when unset
**Target Platform**: Backend service logic (`apps/core-api`), no new deployment surface
**Project Type**: Backend library + service extension, plus one small frontend addition (User Story 3's UI affordance) — not a new app
**Performance Goals**: N/A — `decideAdmission` is already called synchronously per-claim in an in-memory fold; the new taint check and `isHumanFreeRoom` lookup are O(provenance length) and a single already-fetched-timeline fold respectively, no new query per claim
**Constraints**: MUST NOT change `decideAdmission`'s signature (pure function, no I/O — `admission.ts`'s own stated design principle #5); MUST NOT modify `meetsCorroborationQuorum`; MUST NOT infer human presence/absence from activity, timing, or silence (design-review correction — only an explicit human toggle may enable the new path); MUST NOT change behavior for any claim kind other than a plain `observation`, or for any room where autonomous mode has not been explicitly turned on, under any condition; MUST NOT read the wall clock inside the admission projection (the module's own stated "replayable projection" invariant)
**Scale/Scope**: ~2 new fields on one interface, one new pure function (~10 lines), one new admission path (~5 lines) inside an existing function, one new constructor dependency in one service, ~15-20 new unit tests, one small UI addition — no new files beyond tests and (optionally) the taint-computation helper

## Constitution Check

| Principle | Status | Evidence |
|---|---|---|
| I. Buy/adopt over build | PASS | Nothing new adopted or built — reuses `JoinedHumansService` (built for `029`'s FR-030 quorum, reused here for the identical "is a human here" question) and the existing agent-reachable `corroborate_claim`/`contest_claim` MCP tools. |
| II. Security & tenant isolation | PASS | No new route. `AdmissionService.position()`'s existing guards (`SessionAuthGuard`+`PoliciesGuard`, member-scoped) are unchanged; this feature only changes what `decideAdmission` does with positions already recordable through that existing, guarded path. |
| III. Stateless & N-up safe | PASS | `taintedByToolError`/`isHumanFreeRoom` are computed fresh per read from the event timeline — no new mutable/cached state, no new background job. |
| IV. Event-sourced truth & provenance | PASS | Two new human-authored event types (`admission.autonomous_mode.{enabled,disabled}`) — both simple, durable, append-only facts, no different in kind from `admission.claim.demoted` already in this module. Autonomous-mode state and tool-error taint are both pure folds over the existing timeline, computed inside the existing `projectClaims` fold — no wall clock, no external state, preserving the module's own "replayable projection" invariant (a design-review fix: the first draft's wall-clock-derived roster read would have violated this). |
| V. Suggest only, one approval | PASS (not applicable) | No remediation/execution surface touched — this is about what enters shared CONTEXT (visibility), not what gets approved to run, exactly the distinction `admission.ts`'s own design principle #3 already draws ("Admission changes VISIBILITY only"). |
| VI. Monorepo & NestJS | PASS | All changes land in existing libs/apps already in this monorepo (`libs/vetting`, `apps/core-api/src/vetting`, `libs/warroom-ui`). |
| VII. Spec-driven, test-backed | PASS | Extends `libs/vetting/test/admission.spec.ts`'s own established `describe('INVARIANT N — ...')` convention; the full 17-file `libs/vetting` suite is the regression backstop given every new field defaults to today's behavior when absent. |

**Integration Definition of Done** — not applicable: no externally-facing integration is added or
changed.

**Mandatory senior design review** (constitution v1.3.0): run 2026-09-20 by Opus, given this
touches a security-relevant, "six non-negotiables" module — reviewed at maximum scrutiny per
explicit instruction. **6 MUST-FIX, 11 SHOULD-FIX.** The two most severe:
- **M1/M2**: the first draft's "no human present" signal (a 45-second activity heartbeat lease,
  `JoinedHumansService.foldRoster().denominator`) does not mean what it was assumed to mean — a
  human silently reading the room for 46+ seconds would trigger it identically to an absent one,
  and the codebase's only other consumer of that exact signal (`libs/vetting/src/proposals.ts`)
  treats an empty result fail-*closed* specifically to avoid this failure mode, which the first
  draft inverted unremarked. **Fix**: replaced with an explicit, human-toggled, timeline-recorded
  "autonomous mode" (research.md Decision 1) — no inference, no wall clock, no new service
  dependency (simpler than the flawed original, not just safer).
- **M3/M6**: the tool-error taint check as designed would never match anything Beacon actually
  stages (its claims cite `hypothesis` events, not the `finding` events `toolError` was set on),
  and the described "remedy" (re-stage without bad evidence) doesn't exist as a real capability.
  **Fix**: the taint is now set at its actual source — extending the existing
  `erroredResources` tracking to the hypothesis-construction step itself — and no remedy is
  promised; a tainted claim stays inadmissible permanently, superseded only by a genuinely new
  claim from a successful retry (research.md Decision 2).
- Also fixed: `AdmissionEvidence`'s new fields made optional with in-function defaults rather
  than required (M4 — the first draft would have broken ~49 existing test fixtures); the new
  admission path narrowed to `observation` only, not `observation`/`correlation` (S9 — no agent
  code path stages `correlation` today, so including it only added risk for zero benefit); a
  distinct `'autonomous-mode'` outcome trigger so this kind of admission is never conflated with
  a human-corroborated one in history/postmortems (S1/S2/S3); the corroborator count for the new
  path raised to one more than the human-chain bar, since two same-family agent instances
  reading the same room are not two independent judgments (S5); SC-001 scoped honestly to the
  enforcing gate rather than claiming coverage of every mode (S7).
- All 17 findings fixed in this revision (spec.md, research.md, data-model.md, this plan);
  none deferred. The redesign was confirmed with the operator a second time (2026-09-20) since
  it changes the mechanism the first confirmation was based on.

**Post-design re-check (after Phase 1, and again after the senior design review above)**: the
redesigned mechanism is simpler than the one it replaced (no `JoinedHumansService` dependency,
no wall-clock read, no new module wiring) while closing every MUST-FIX finding — Phase 1's
artifacts (data-model.md) reflect the corrected design throughout.

## Project Structure

### Documentation (this feature)

```text
specs/20260920-132909-agent-corroboration-toolerror-gate/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── checklists/requirements.md
└── tasks.md
```

### Source Code (repository root)

```text
libs/vetting/src/
├── admission.ts           # MODIFIED — AdmissionEvidence gains optional taintedByToolError/
│                          #   isAutonomousModeOn (defaulted inside decideAdmission); a new
│                          #   autonomousAdmit path (observation-only, bar.corroborators+1,
│                          #   !tainted); !tainted gates all three admit paths; new
│                          #   computeToolErrorTaint() pure function; a new Contribution signal
│                          #   and Shortfall.missing.toolErrorTaint field
├── claims.ts              # MODIFIED — the per-claim fold computes taintedByToolError AND
│                          #   isAutonomousModeOn from the same events array already in scope
│                          #   (a fold for the latest admission.autonomous_mode.* event) — no new
│                          #   ProjectClaimsOptions field, no external input
└── types.ts               # MODIFIED — AdmissionTrigger gains 'autonomous-mode'; the
                            #   ContributionSignal union gains 'tool-error-taint'; new
                            #   VettingEvent payload shapes for the two autonomous-mode events

libs/vetting/test/
├── admission.spec.ts      # MODIFIED — new INVARIANT blocks: tainted claims never admit;
│                          #   autonomous-mode + enough agents admits an observation; the same
│                          #   scenario with mode off, or a human position present, doesn't;
│                          #   causal/directive never admitted by the new path
└── kinds.spec.ts          # MODIFIED — assert PRODUCT_FLOOR/correlation's existing INVARIANT 1
                            #   case is untouched by this feature (Decision 5 — correlation was
                            #   deliberately excluded)

apps/core-api/src/vetting/
└── admission.service.ts   # MODIFIED — two new methods (enableAutonomousMode/disableAutonomousMode,
                            #   analogous to the existing override()) appending the two new event
                            #   types; NO new constructor dependency (design-review correction —
                            #   JoinedHumansService is not used)

apps/core-api/src/diagnosis/
├── diagnosis.service.ts      # MODIFIED — extend the existing erroredResources check to also
│                              #   flag agent.hypothesis.raised payloads (research.md Decision 2)
└── chat-reaction.service.ts   # MODIFIED — same extension for its own hypothesis construction

libs/warroom-ui/src/
├── api/admission.ts          # MODIFIED — mirror the new AdmissionTrigger/ContributionSignal/
│                              #   Shortfall.missing values; add the two autonomous-mode API calls
├── warroom/hooks/useAdmission.ts  # MODIFIED — expose the two new mutations alongside the
                                    #   already-wired override
├── governance/ItemList.tsx    # MODIFIED — a "mark invalid" action alongside the existing contest
│                              #   button, calling the already-wired overrideClaim mutation
└── governance/ItemHistory.tsx # MODIFIED — render 'autonomous-mode' distinctly from 'bar-met'
```

**Structure Decision**: everything lands inside the three libs/apps that already own this domain
(`libs/vetting` for the pure decision logic, `apps/core-api/src/vetting` for the service wiring,
`libs/warroom-ui` for the one UI affordance) — no new Nx project, no new module.

## Complexity Tracking

*No entries — the Constitution Check above has no violation requiring justification. The one
genuinely weighty design question (relaxing a "six non-negotiables" invariant) is resolved by
NOT relaxing it — adding a new, separately-gated path beside it instead, per research.md
Decisions 1-2, confirmed twice with the operator (2026-09-20).*
