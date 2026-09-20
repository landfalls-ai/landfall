# Implementation Plan: Agent corroboration and tool-error admission screening

**Branch**: `20260920-132909-agent-corroboration-toolerror-gate` | **Date**: 2026-09-20 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/20260920-132909-agent-corroboration-toolerror-gate/spec.md`

## Summary

Extend the existing admission-gate decision (`libs/vetting/src/admission.ts`'s `decideAdmission`,
feature 034) with two new, purely additive conditions, both riding in the existing
`AdmissionEvidence` bag so the function's signature and every existing code path stay unchanged:
(1) a claim citing a finding derived from a failed tool call (`toolError: true`, already set by
`diagnosis.service.ts`, never before read by admission) is barred from every admission path —
auto-admit, ordinary corroboration, and the new path below — until re-staged without that
reference; (2) a new, explicitly-named third admission path lets an `observation`/`correlation`
claim (never `causal`/`directive`) get admitted by agent corroboration alone when the room has
zero currently-present humans (`JoinedHumansService.foldRoster`, already computed for an
identical purpose by `GovernanceService`, reused off the same timeline query — no new DB call).
The two pre-existing, deliberately redundant human-required mechanisms
(`PRODUCT_FLOOR.requireHumanInChain`, the `agentAloneBlocked` structural guard) are untouched and
still govern every room with a human in it, now or ever. No new MCP tool or route is needed —
`corroborate_claim`/`contest_claim` already reach `AdmissionService.position()` for agent
identities today. User Story 3 (human removal of already-admitted context) reuses the existing
`override`/`demote` primitive as-is, adding only the UI affordance to reach it.

## Technical Context

**Language/Version**: TypeScript (`libs/vetting`, a pure-function decision library with no I/O; `apps/core-api/src/vetting`, the NestJS service layer; a small React addition in `libs/warroom-ui`)
**Primary Dependencies**: None new — reuses `apps/core-api/src/edge/joined-humans.service.ts` (already exported by `EdgeModule`, already imported by `VettingModule`)
**Storage**: N/A — no schema change; `taintedByToolError`/`isHumanFreeRoom` are computed fresh from the existing event timeline on every read, never persisted (consistent with `libs/vetting`'s "pure fold, no hidden score" design principle, `admission.ts:1-28`)
**Testing**: `libs/vetting/test/admission.spec.ts` (extended) and `libs/vetting/test/kinds.spec.ts` conventions — literal fixtures, `describe('INVARIANT N — ...')` blocks; the FULL existing `libs/vetting` suite (17 spec files) re-run to confirm zero regression, since every new field defaults to today's exact behavior when unset
**Target Platform**: Backend service logic (`apps/core-api`), no new deployment surface
**Project Type**: Backend library + service extension, plus one small frontend addition (User Story 3's UI affordance) — not a new app
**Performance Goals**: N/A — `decideAdmission` is already called synchronously per-claim in an in-memory fold; the new taint check and `isHumanFreeRoom` lookup are O(provenance length) and a single already-fetched-timeline fold respectively, no new query per claim
**Constraints**: MUST NOT change `decideAdmission`'s signature (pure function, no I/O — `admission.ts`'s own stated design principle #5); MUST NOT modify `meetsCorroborationQuorum` (research.md Decision 2 — a second human-optional branch inside the shared quorum primitive is the exact drift `029`/`034` sharing that function was designed to prevent); MUST NOT change behavior for any room with a human ever present, or for `causal`/`directive` claims, under any condition
**Scale/Scope**: ~2 new fields on one interface, one new pure function (~10 lines), one new admission path (~5 lines) inside an existing function, one new constructor dependency in one service, ~15-20 new unit tests, one small UI addition — no new files beyond tests and (optionally) the taint-computation helper

## Constitution Check

| Principle | Status | Evidence |
|---|---|---|
| I. Buy/adopt over build | PASS | Nothing new adopted or built — reuses `JoinedHumansService` (built for `029`'s FR-030 quorum, reused here for the identical "is a human here" question) and the existing agent-reachable `corroborate_claim`/`contest_claim` MCP tools. |
| II. Security & tenant isolation | PASS | No new route. `AdmissionService.position()`'s existing guards (`SessionAuthGuard`+`PoliciesGuard`, member-scoped) are unchanged; this feature only changes what `decideAdmission` does with positions already recordable through that existing, guarded path. |
| III. Stateless & N-up safe | PASS | `taintedByToolError`/`isHumanFreeRoom` are computed fresh per read from the event timeline — no new mutable/cached state, no new background job. |
| IV. Event-sourced truth & provenance | PASS | No new event type. The taint check reads the *existing* `toolError` field already on `agent.finding`/`edge.finding` payloads; `isHumanFreeRoom` reads the *existing* timeline the same way `GovernanceService` already does for its own quorum. Admission itself remains a pure projection of the timeline (unchanged). |
| V. Suggest only, one approval | PASS (not applicable) | No remediation/execution surface touched — this is about what enters shared CONTEXT (visibility), not what gets approved to run, exactly the distinction `admission.ts`'s own design principle #3 already draws ("Admission changes VISIBILITY only"). |
| VI. Monorepo & NestJS | PASS | All changes land in existing libs/apps already in this monorepo (`libs/vetting`, `apps/core-api/src/vetting`, `libs/warroom-ui`). |
| VII. Spec-driven, test-backed | PASS | Extends `libs/vetting/test/admission.spec.ts`'s own established `describe('INVARIANT N — ...')` convention; the full 17-file `libs/vetting` suite is the regression backstop given every new field defaults to today's behavior when absent. |

**Integration Definition of Done** — not applicable: no externally-facing integration is added or
changed.

**Post-design re-check (after Phase 1)**: unchanged. Phase 1 (data-model.md) confirmed both new
conditions are additive to `AdmissionEvidence` and require zero signature change to
`decideAdmission`, zero new module wiring, and zero new route/tool — the two things flagged as
carrying real weight (relaxing a documented six-non-negotiables invariant; deciding whether to
touch the shared quorum primitive) were resolved in research.md Decisions 1-2 by NOT touching the
existing invariant's own code path at all, only adding a third, separately-gated one beside it.

**Mandatory senior design review** (constitution v1.3.0): scheduled immediately after this plan,
before `/speckit.tasks`, given this touches a security-relevant, "six non-negotiables" module.
Outcome recorded here once complete.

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
├── admission.ts          # MODIFIED — AdmissionEvidence gains taintedByToolError/isHumanFreeRoom;
│                          #   decideAdmission gains the autonomousRoomAdmit path; new
│                          #   computeToolErrorTaint() pure function; buildShortfall gains one
│                          #   named condition
├── claims.ts              # MODIFIED — ProjectClaimsOptions gains isHumanFreeRoom; the per-claim
│                          #   fold computes taintedByToolError from provenance + events already
│                          #   in scope
└── types.ts                # possibly MODIFIED — only if Shortfall's `missing` shape needs a new
                            #   named field (implementation-time check against the real current shape)

libs/vetting/test/
├── admission.spec.ts      # MODIFIED — new INVARIANT blocks for both new paths
└── kinds.spec.ts          # possibly MODIFIED — if PRODUCT_FLOOR-level assertions need a
                            #   companion case documenting the new path lives outside the floor

apps/core-api/src/vetting/
└── admission.service.ts   # MODIFIED — inject JoinedHumansService; projectFrom computes
                            #   isHumanFreeRoom once from the already-fetched timeline

libs/warroom-ui/src/
├── governance/ItemList.tsx  # MODIFIED — a "mark invalid" action alongside the existing contest
│                            #   button, calling the already-existing overrideClaim API function
└── api/admission.ts          # unchanged — overrideClaim already exists, just gets its first caller
```

**Structure Decision**: everything lands inside the three libs/apps that already own this domain
(`libs/vetting` for the pure decision logic, `apps/core-api/src/vetting` for the service wiring,
`libs/warroom-ui` for the one UI affordance) — no new Nx project, no new module.

## Complexity Tracking

*No entries — the Constitution Check above has no violation requiring justification. The one
genuinely weighty design question (relaxing a "six non-negotiables" invariant) is resolved by
NOT relaxing it — adding a new, separately-gated path beside it instead, per research.md
Decisions 1-2, confirmed twice with the operator (2026-09-20).*
