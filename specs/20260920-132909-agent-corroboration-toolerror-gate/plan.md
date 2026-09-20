# Implementation Plan: Agent corroboration and tool-error admission screening

**Branch**: `20260920-132909-agent-corroboration-toolerror-gate` | **Date**: 2026-09-20 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/20260920-132909-agent-corroboration-toolerror-gate/spec.md`

## Summary

Extend the existing admission-gate decision (`libs/vetting/src/admission.ts`'s `decideAdmission`,
feature 034) with two new, purely additive conditions, both riding in the existing
`AdmissionEvidence` bag (both fields optional, defaulted inside the function, so its signature
and every existing caller stay unchanged): (1) a claim tainted by a failed tool call is barred
from every admission path — auto-admit, ordinary corroboration, and the new path below — with
the taint stamped ONCE, at claim-staging time (`AdmissionService.stage()`, which already has the
full raw timeline in hand), by resolving the claim's own provenance against whatever
event it cites and checking `payload.toolError === true` — never re-derived on a later read; (2)
a new, explicitly-named third admission path lets an `observation`-class claim (never
`correlation`/`causal`/`directive`) get admitted by agent corroboration alone — but only while a
human has explicitly, durably toggled "autonomous mode" on for that room (two new human-authored
timeline event types; current state is a pure fact about event order, computed inside the same
fold `projectClaims` already does — no new service dependency, no wall clock). **Corrected during
the FIRST mandatory design review**: the first draft of this plan inferred "no human present"
from a 45-second activity heartbeat lease, which a silently-watching human would trigger
identically to an absent one, and which the codebase's own other consumer of that exact signal
treats fail-closed where this plan treated it fail-open — replaced with the explicit-toggle
mechanism above, which is both safer and simpler (no `JoinedHumansService` dependency needed at
all). **Corrected during a SECOND, follow-up design review**: the redesign above closed every
first-review finding in isolation but left the taint fix (scoped to Beacon's own
always-`causal` hypotheses) and the autonomous-admit path (scoped to `observation`, produced
only by an external harness agent's `edge.finding`) covering DISJOINT claim sets — exactly the
intersection the operator's own request described was empty. Fixed by extending the edge
contribution schema to accept a client-self-reported `sourceQueryFailed` flag (the same trust
model already accepted for an edge contribution's `confidence`), surfaced on the wire as the
same `toolError` field Beacon uses, so the one taint-stamping check at staging time is
producer-agnostic. Also fixed in the second pass: the toggle methods now trigger the same
`reconcile()` pass `stage()`/`position()` already trigger (closing a window where an autonomous
admission could exist only as an unrecorded live computation); two new controller routes with an
`override({admit})`-tier guard (`assertHumanDecision` + `assertOrgAdmin` to enable,
`assertHumanDecision` alone to disable) where the first draft asserted, wrongly, that no new
route was needed; `chat-reaction.service.ts` needs its OWN `erroredResources`/taint tracking
built from nothing (the first draft wrongly assumed it already existed); and the `trigger`
assignment inside `decideAdmission` itself now actually branches on the new path, where the
first draft's own pseudocode left it falling through to `'bar-met'`. The two pre-existing,
deliberately redundant human-required mechanisms (`PRODUCT_FLOOR.requireHumanInChain`, the
`agentAloneBlocked` structural guard) are untouched and still govern every room, for every claim
kind other than a plain observation, regardless of the new toggle. An autonomous-mode admission
gets its own new outcome trigger (`'autonomous-mode'`), never conflated with a genuinely
human-corroborated one. User Story 3 (human removal of already-admitted context) reuses the
existing `override`/`demote` primitive as-is, adding only the UI affordance to reach it.

## Technical Context

**Language/Version**: TypeScript (`libs/vetting`, a pure-function decision library with no I/O; `apps/core-api/src/vetting`/`src/diagnosis`/`src/edge`, the NestJS service layer; `libs/edge-consolidation`, the shared edge event schema; a small React addition in `libs/warroom-ui`)
**Primary Dependencies**: None new — no new service dependency at all (corrected during the first design review: the first draft's `JoinedHumansService` reuse is dropped along with the presence-inference mechanism it backed; autonomous mode's state is a pure fold over the timeline `AdmissionService` already fetches; the two new controller routes reuse `ParticipantActorService`, already injected)
**Storage**: N/A — no schema change; `isAutonomousModeOn` is computed fresh from the existing event timeline on every read; `taintedByToolError` is computed once, at claim-staging time, from the existing event timeline `AdmissionService.stage()` already fetches, and stamped onto that claim's own `claim.staged` payload (a normal field on a normal append-only event, not a new persisted store) — consistent with `libs/vetting`'s "pure fold, no hidden score" design principle, `admission.ts:1-28`
**Testing**: `libs/vetting/test/admission.spec.ts` (extended) and `libs/vetting/test/kinds.spec.ts` conventions — literal fixtures, `describe('INVARIANT N — ...')` blocks; the FULL existing `libs/vetting` suite (17 spec files) re-run to confirm zero regression, since every new field defaults to today's exact behavior when unset; new integration coverage for the two controller routes' guard tiers and for the edge-sourced taint path (an `edge.finding` with `sourceQueryFailed: true` blocking autonomous admission)
**Target Platform**: Backend service logic (`apps/core-api`), no new deployment surface
**Project Type**: Backend library + service extension, plus one small frontend addition (the FR-011 banner and User Story 3's UI affordance) — not a new app
**Performance Goals**: N/A — `decideAdmission` is already called synchronously per-claim in an in-memory fold; `isAutonomousModeOn` is a single already-fetched-timeline fold; the taint lookup runs ONCE per claim, at staging time only (corrected during the second design review — the first draft's read-time re-derivation would have been O(claims × provenance × events) on every projection)
**Constraints**: MUST NOT change `decideAdmission`'s signature (pure function, no I/O — `admission.ts`'s own stated design principle #5); MUST NOT modify `meetsCorroborationQuorum`; MUST NOT infer human presence/absence from activity, timing, or silence (design-review correction — only an explicit human toggle may enable the new path); MUST NOT change behavior for any claim kind other than a plain `observation`, or for any room where autonomous mode has not been explicitly turned on, under any condition; MUST NOT read the wall clock inside the admission projection (the module's own stated "replayable projection" invariant); MUST NOT let an agent-attributed session enable autonomous mode (second design review's top safety concern — closed via `assertOrgAdmin`, which no edge-satisfiable relation can hold)
**Scale/Scope**: ~2 new fields on `AdmissionEvidence`, one taint-stamping helper moved to write time in `AdmissionService.stage()` (~10 lines), one new admission path (~8 lines) inside `decideAdmission`, two new event types + builders in `libs/vetting/src/events.ts`, two new `AdmissionService` methods + two new controller routes (no new constructor dependency), one new optional field threaded through `libs/edge-consolidation`'s contribution schema, `chat-reaction.service.ts`'s tool-error tracking built from nothing (three additions, corrected scope — see research.md Decision 2), one FR-011 banner component, ~25-30 new unit/integration tests, one small UI affordance for User Story 3

## Constitution Check

| Principle | Status | Evidence |
|---|---|---|
| I. Buy/adopt over build | PASS | Nothing new adopted or built — reuses the existing agent-reachable `corroborate_claim`/`contest_claim` MCP tools, the existing `reconcile()` materialization mechanism, and the existing `override({admit})` guard tier pattern for the two new toggle routes. (Corrected, 2nd review: earlier text here said this reuses `JoinedHumansService` — that reuse was dropped along with the presence-inference mechanism in the first design review; leaving the old text here was itself a should-fix finding.) |
| II. Security & tenant isolation | PASS | TWO new routes (`POST .../claims/autonomous-mode/{enable,disable}` on the existing `AdmissionController`), same guard stack as every other route there (`SessionAuthGuard`+`PoliciesGuard`, class-level `member`). Enabling additionally requires `assertHumanDecision` + `assertOrgAdmin` inside the service — the same tier `override({decision:'admit'})` already uses — specifically so an edge/agent session (which can satisfy `member` but never `admin`) cannot enable the very mode that lets agents self-admit. Disabling requires `assertHumanDecision` alone. (Corrected, 2nd review: the first draft said "No new route" here and in the Summary — false; two service methods with no HTTP surface were unreachable.) |
| III. Stateless & N-up safe | PASS | `isAutonomousModeOn` is computed fresh per read from the event timeline. `taintedByToolError` is computed once, at the moment a claim is staged, and stamped onto that claim's own append-only event — no new mutable/cached state, no new background job, no new store. |
| IV. Event-sourced truth & provenance | PASS | Two new human-authored event types (`admission.autonomous_mode.{enabled,disabled}`) — both simple, durable, append-only facts, no different in kind from `claim.demoted` already in this module. Autonomous-mode state is a pure fold over the existing timeline inside the existing `projectClaims` fold — no wall clock, no external state, preserving the module's own "replayable projection" invariant. Tool-error taint is fixed once, at claim genesis, exactly like every other field `claim.staged` already carries (`claimClass`, `provenance`, `statement`) — corrected in the 2nd design review from a read-time re-derivation that could disagree between call sites (a source event's later quarantine would silently un-taint a claim at the agent-facing read path while the canonical projection still saw it tainted). |
| V. Suggest only, one approval | PASS (not applicable) | No remediation/execution surface touched — this is about what enters shared CONTEXT (visibility), not what gets approved to run, exactly the distinction `admission.ts`'s own design principle #3 already draws ("Admission changes VISIBILITY only"). |
| VI. Monorepo & NestJS | PASS | All changes land in existing libs/apps already in this monorepo (`libs/vetting`, `apps/core-api/src/vetting`, `libs/warroom-ui`). |
| VII. Spec-driven, test-backed | PASS | Extends `libs/vetting/test/admission.spec.ts`'s own established `describe('INVARIANT N — ...')` convention; the full 17-file `libs/vetting` suite is the regression backstop given every new field defaults to today's behavior when absent. |

**Integration Definition of Done** — not applicable: no externally-facing integration is added or
changed.

**Mandatory senior design review, FIRST PASS** (constitution v1.3.0): run 2026-09-20 by Opus,
given this touches a security-relevant, "six non-negotiables" module — reviewed at maximum
scrutiny per explicit instruction. **6 MUST-FIX, 11 SHOULD-FIX.** The two most severe:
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
- All 17 findings fixed in that revision (spec.md, research.md, data-model.md, this plan); none
  deferred. The redesign was confirmed with the operator a second time (2026-09-20) since it
  changes the mechanism the first confirmation was based on.

**Mandatory senior design review, SECOND PASS** (2026-09-20, same day, a narrowly-scoped
follow-up given how much of the mechanism changed in the first pass): **5 MUST-FIX, 7
SHOULD-FIX.** The single most important:
- **Disjoint scope (the top MUST-FIX)**: the redesigned taint fix only ever touches Beacon's own
  `agent.hypothesis.raised` events, and Beacon's own claims are always staged `causal` — a class
  the new autonomous-admit path never applies to regardless of taint (it's `observation`-only).
  The ONLY producer of `observation`-class claims is an external harness agent's `edge.finding`
  (`EdgeStagingService.classForContribution`), which had no taint mechanism at all. So the taint
  fix and the autonomous-admit path covered claim sets with EMPTY intersection — exactly the
  scenario the operator asked for (LocalStack errors during autonomous multi-agent
  investigation) fell through the gap between the two halves. **Fix**: extend the edge
  contribution schema to accept a client-self-reported `sourceQueryFailed` flag on
  `finding`/`hypothesis` contributions (the same trust model already accepted for a
  contribution's `confidence`), surfaced on the wire as the same `toolError` field name Beacon
  uses (research.md Decision 2's scope-boundary correction; data-model.md's "Source-side fix #2").
- **Autonomous-mode semantics**: "the latest toggle event wins" is end-of-timeline state applied
  uniformly to every claim, which either retroactively admits a whole backlog with no new
  corroboration (arguably fine, if attributed and durable) or — the real bug — could leave a
  claim looking "admitted" on a live read with no `claim.admitted` event ever written, so
  disabling before anything else reconciled it would silently un-admit with no
  `claim.demoted` event, against this module's own "never a silent disappearance" invariant.
  **Fix**: the two toggle methods now call the same `reconcile()` pass `stage()`/`position()`
  already call, making any newly-qualifying admission durable and attributed the instant the
  toggle fires (research.md Decision 8).
- **No controller, no route**: the first-pass plan asserted "No new MCP tool or route is
  needed" and listed no controller file for two service methods that were otherwise
  unreachable. **Fix**: two new routes on the existing `AdmissionController`, guarded at the
  `override({admit})` tier to enable (closing the concrete residual where an edge session
  omitting `agentInstanceId` would otherwise pass a bare human check) and the `tighten()` tier
  to disable (research.md Decision 9).
- **`chat-reaction.service.ts` scope was wrong**: the first pass's research.md claimed this file
  "already tracks `erroredResources`" — false; it has none of the tracking, finding-flag, or
  hypothesis-flag machinery `diagnosis.service.ts` has, and needs all three built.
- **The trigger-assignment bug, reintroduced by the fix meant to prevent it**: the first pass's
  own data-model.md added the new admission path to `admit` but left `admission.ts:248`'s
  `trigger:` expression untouched, so an autonomous admission would have persisted as
  `trigger: 'bar-met'` — the exact S1/S2/S3 conflation problem the first pass's Decision 6
  claimed to fix. Corrected against the live file, not described from memory.
- Also fixed: `memberOk` was missing from the new admission path (a per-engagement
  `requireMemberCorroborator` tighten would not have bound it); the corroborator count used
  `effectiveCorroborators` (which folds in a platform-verification substitution and doesn't
  check agent-ness) instead of a genuine distinct-agent count; `AdmissionTrigger` and
  `ContributionSignal`'s code blocks were additive in prose but not in the code shown (two live
  members were dropped from the trigger union in the sample code); `EntryReason` (two copies),
  `libs/vetting/src/events.ts`, and `apps/core-api/src/vetting/shadow-report.ts` were absent
  from the file list; `buildShortfall` had no taint branch, so a tainted claim fell through to a
  misleading generic message, contradicting FR-004.
- All 12 findings from this pass fixed in this revision. Not re-confirmed with the operator a
  third time — every fix here is an engineering-correctness correction to a mechanism already
  approved twice, not a new behavioral question.

**Post-design re-check (after both design-review passes)**: the mechanism is simpler than the
one the first pass replaced (no `JoinedHumansService` dependency, no wall-clock read) and now
has non-empty coverage of the operator's actual scenario (the second pass's own reason for
existing) — Phase 1's artifacts (data-model.md) reflect the fully corrected design throughout.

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
│                          #   autonomousAdmit path (observation-only, memberOk, distinct-agent
│                          #   count >= bar.corroborators+1, !tainted); !tainted gates all three
│                          #   admit paths; the trigger: assignment now branches to
│                          #   'autonomous-mode' (2nd-review fix — the first pass left this
│                          #   falling through to 'bar-met'); TWO new Contribution signals
│                          #   ('tool-error-taint' negative, 'autonomous-agreement' positive) and
│                          #   Shortfall.missing.toolErrorTaint, with buildShortfall's own
│                          #   taint branch (2nd-review fix — was missing, fell through to a
│                          #   misleading generic message)
├── claims.ts              # MODIFIED — the staged-event case reads taintedByToolError straight
│                          #   off the claim.staged payload (stamped by AdmissionService.stage()
│                          #   at write time — 2nd-review fix, was a read-time re-derivation
│                          #   vulnerable to cross-call-site inconsistency); a new
│                          #   isAutonomousModeOn let, folded the same way `policy` already is,
│                          #   flipped by the two new event-type cases; no new ProjectClaimsOptions
│                          #   field, no external input
├── events.ts              # MODIFIED (absent from the 1st-pass file list — 2nd-review fix) — two
│                          #   new CLAIM_EVENT_TYPES members (admission.autonomous_mode.{enabled,
│                          #   disabled}) + their builder functions; stagedEvent() gains an
│                          #   optional taintedByToolError input/payload field
├── governance.ts          # MODIFIED (absent from the 1st-pass file list — 2nd-review fix) — its
│                          #   own copy of EntryReason gains 'autonomous-mode' additively
└── types.ts               # MODIFIED — AdmissionTrigger gains 'autonomous-mode' ADDITIVELY (kept
                            #   alongside the existing 'bar-met'/'auto-verified'/'human-override'/
                            #   'grandfathered' — 2nd-review fix, the 1st pass's sample code
                            #   dropped two live members); ContributionSignal gains
                            #   'tool-error-taint' AND 'autonomous-agreement'; Shortfall.missing
                            #   gains toolErrorTaint?: boolean

libs/vetting/test/
├── admission.spec.ts      # MODIFIED — new INVARIANT blocks: tainted claims never admit (incl. an
│                          #   edge-sourced sourceQueryFailed-tainted observation); autonomous-mode
│                          #   + enough DISTINCT AGENTS admits an observation with
│                          #   trigger === 'autonomous-mode' persisted through reconcile(); the
│                          #   same scenario with mode off, a human position present, or a
│                          #   per-engagement requireMemberCorroborator tighten, doesn't;
│                          #   causal/directive never admitted by the new path
└── kinds.spec.ts          # MODIFIED — assert PRODUCT_FLOOR/correlation's existing INVARIANT 1
                            #   case is untouched by this feature (Decision 5 — correlation was
                            #   deliberately excluded)

apps/core-api/src/vetting/
├── admission.service.ts    # MODIFIED — stage() computes taintedByToolError once against the
│                            #   full raw timeline it already fetches and passes it into
│                            #   stagedEvent(); two new methods (enableAutonomousMode/
│                            #   disableAutonomousMode) appending the two new event types AND
│                            #   calling reconcile() immediately after (2nd-review fix — closes
│                            #   the window where a qualifying admission existed only as an
│                            #   unrecorded live computation); enable requires
│                            #   assertHumanDecision+assertOrgAdmin (override({admit}) tier),
│                            #   disable requires assertHumanDecision alone; getClaims()'s
│                            #   returned projection gains isAutonomousModeOn; NO new constructor
│                            #   dependency
├── admission.controller.ts # MODIFIED (absent from the 1st-pass file list — 2nd-review MUST-FIX,
│                            #   the 1st pass asserted no new route was needed) — two new routes,
│                            #   POST .../claims/autonomous-mode/{enable,disable}, same guard
│                            #   stack as every other route on this controller
└── shadow-report.ts        # MODIFIED (absent from the 1st-pass file list — 2nd-review fix) — its
                             #   missing-key aggregation gains toolErrorTaint

apps/core-api/src/diagnosis/
├── diagnosis.service.ts      # MODIFIED — extend the existing erroredResources check to also
│                              #   flag agent.hypothesis.raised payloads (research.md Decision 2)
└── chat-reaction.service.ts   # MODIFIED — corrected scope (2nd-review MUST-FIX): this file has
                                #   NONE of diagnosis.service.ts's erroredResources/toolError
                                #   machinery today. Builds, from nothing: (1) its own
                                #   erroredResources tracking, (2) a toolError flag on its finding
                                #   payload (parity with diagnosis.service.ts, never had it),
                                #   (3) the same flag on its hypothesis payload. Also fixes the
                                #   stale comment at remediation-widget.ts:59 claiming this
                                #   already happens.

libs/edge-consolidation/src/
├── types.ts    # MODIFIED (2nd-review NEW — closes the disjoint-scope MUST-FIX) — the
│               #   finding/hypothesis/query contribution body shape gains an optional
│               #   client-reported sourceQueryFailed: boolean
└── events.ts   # MODIFIED — contributionEvent()'s finding/hypothesis/query cases translate
                #   sourceQueryFailed into the wire payload's toolError: true (same field name
                #   Beacon uses, so AdmissionService.stage()'s taint lookup is producer-agnostic)

libs/warroom-ui/src/
├── api/admission.ts          # MODIFIED — mirror the new AdmissionTrigger/ContributionSignal/
│                              #   Shortfall.missing values (additively — see types.ts note
│                              #   above); add the two autonomous-mode API calls; mirror
│                              #   isAutonomousModeOn on the projection type
├── api/governance.ts         # MODIFIED (absent from the 1st-pass file list — 2nd-review fix) —
│                              #   its own copy of EntryReason gains 'autonomous-mode' additively
├── warroom/hooks/useAdmission.ts  # MODIFIED — expose the two new mutations alongside the
                                    #   already-wired override
├── governance/ItemList.tsx    # MODIFIED — a "mark invalid" action alongside the existing contest
│                              #   button, calling the already-wired overrideClaim mutation
├── governance/ItemHistory.tsx # MODIFIED — render 'autonomous-mode' distinctly from 'bar-met',
│                              #   and the two new Contribution signals in the per-contribution
│                              #   explanation list
└── governance/AutonomousModeBanner.tsx  # NEW (2nd-review fix, FR-011 had no component in the
                                          #   1st-pass file list) — renders isAutonomousModeOn and,
                                          #   for a member/admin viewer, the enable/disable action

external/landfall-cli (SEPARATE REPO, follow-up PR, not part of this feature's PR)
                              # the real Go CLI does not yet populate sourceQueryFailed on a
                              #   finding/hypothesis it publishes after one of its own tool calls
                              #   fails — same two-PR rhythm every CLI-touching feature since 050
                              #   has used. This monorepo's own TypeScript collab-harness can set
                              #   the field directly, so the mechanism is independently verifiable
                              #   end-to-end without waiting on it.
```

**Structure Decision**: everything lands inside the libs/apps that already own this domain
(`libs/vetting` for the pure decision logic, `apps/core-api/src/vetting`/`src/diagnosis` for the
service wiring, `libs/edge-consolidation` for the shared edge event schema, `libs/warroom-ui` for
the UI affordances) — no new Nx project, no new module. The 2nd design review added
`libs/edge-consolidation` to this list; every other touched library/app already appeared in the
1st-pass plan.

## Complexity Tracking

*No entries — the Constitution Check above has no violation requiring justification. The one
genuinely weighty design question (relaxing a "six non-negotiables" invariant) is resolved by
NOT relaxing it — adding a new, separately-gated path beside it instead, per research.md
Decisions 1-2, confirmed twice with the operator (2026-09-20). The second design review found
that the first revision's fix, while safe in isolation, didn't actually close the gap the
operator asked for (research.md Decision 2's scope-boundary correction) — fixed by extending
tool-error visibility one pipeline further (the edge contribution schema), not by relaxing
anything. No operator re-confirmation needed for that fix specifically: it doesn't change any
behavior the operator was asked about, only which pipeline's tool errors the already-approved
screening actually reaches.*
