# Research: Agent corroboration and tool-error admission screening

All file:line citations verified live on this branch (`20260920-132909-agent-corroboration-toolerror-gate`, off `dev`).

**Design-review correction (2026-09-20, Opus review of the first draft):** the first draft's
central safety mechanism was unsafe and its tool-error screening was a no-op. Both are redesigned
below; every decision marked "(corrected)" changed from the first draft, confirmed with the
operator a second time before continuing.

## Decision 1 — Autonomous admission mode is an EXPLICIT, human-toggled, timeline-recorded fact — never inferred from presence/silence

**Correction (design review, M1/M2)**: the first draft used `JoinedHumansService.foldRoster(...)
.denominator.length === 0` as "no human present." That is false: `denominator` is "humans whose
45-second heartbeat *lease* is live" (`joined-humans.service.ts:72,265,272`,
`HEARTBEAT_LEASE_MS = 45_000`), bumped only by a human *authoring* a durable timeline event
(`:225-259`) — never by reading, watching, or an agent's own activity. A human silently
supervising the room for 46+ seconds would make the room look "human-free" to this signal while
genuinely present. Worse, the codebase's only other consumer of this exact signal
(`libs/vetting/src/proposals.ts:240-244`) treats an empty denominator as **fail-closed**
("a denominator of zero yields `pending`... answering `accepted` because `0 >= 0` would accept
every proposal in an empty room") — the first draft reused the identical signal fail-*open*, the
opposite polarity, unremarked. And because admission is sticky (`claims.ts:276,302`), a single
45-second gap could produce a *permanent* wrong admission. The Go CLI's own bridge code already
anticipates this exact question and answers it: `internal/bridge/vetting.go` — "If autonomous
voting is ever wanted, it needs an explicit operator decision with its own safety argument, not
a quiet extension of this file."

**Decision (corrected, operator-confirmed 2026-09-20)**: autonomous admission mode for a room is
an **explicit human action**, not an inference. A human toggles it on (before stepping away, or
before starting a deliberately unattended run) and toggles it off — two new, human-authored
timeline event types, e.g. `admission.autonomous_mode.enabled` (`{by: ActorRef, reason?: string}`)
and `admission.autonomous_mode.disabled` (`{by: ActorRef}`). Whether the mode is currently ON is
a **pure fact about event order** — the latest of the two event types, defaulting to OFF if
neither has ever appeared — computed the same way every other projected fact in this module
already is (a fold over the timeline, no wall clock). This is a *simpler* mechanism than the
first draft, not just a safer one: it needs no `JoinedHumansService` dependency, no service
injection, no extra query — `isAutonomousModeOn` is computed inside `projectClaims`'s existing
fold over `events`, the same array it already iterates for everything else.

**Known, accepted tradeoff, stated plainly rather than hidden**: because the mode is
explicit-only, it does not automatically turn off just because a human becomes active again —
a human who enables it and later returns without explicitly disabling it leaves it on. This is
the correct tradeoff given M1/M2's lesson (an inferred "human is back" signal has exactly the
same reliability problem as an inferred "human is gone" signal) — the mode's ON/OFF state is
always visible (a persistent banner, FR-011) and any human can turn it off in one action at any
time; the system does not guess on either side of this decision.

**Corroborator count, raised for the autonomous path specifically (design review S5)**: the
first draft used the same `bar.corroborators` threshold (1, for `incident` kind) that assumes a
human is in the chain — meaning in practice "agent A stages, agent B corroborates, admitted,"
which is exactly the "confident-sounding agent quorum" `specs/034-context-confidence-fabric/BRIEF.md`
warns two same-family model instances reading the same room are not two independent judgments.
**Decision**: the autonomous path requires `bar.corroborators + 1` distinct non-author agents
(i.e., one more than the human-chain bar), not the bar unchanged.

## Decision 2 — Tool-error taint: fixed at its source (the hypothesis/chat-reply payload), not reconstructed downstream by provenance-matching

**Correction (design review, M3)**: the first draft's `computeToolErrorTaint` resolved a claim's
`provenance[].sourceSeq` against `agent.finding`/`edge.finding` events. But Beacon's actual
staging code (`diagnosis.service.ts:753-762`, `chat-reaction.service.ts:539-548`) cites
`{ sourceType: 'hypothesis', sourceSeq: hypothesisSeq }` — an `agent.hypothesis.raised` event,
never a finding — so the check would never match anything Beacon has ever staged. Separately, no
code path ever sets `toolError` on an `edge.finding` (external harness agents) — only
`diagnosis.service.ts:578` sets it, only on `agent.finding`. As specified, the screening was a
no-op for exactly the case it was meant to catch.

**Decision (corrected)**: fix the taint at its actual point of origin instead of reconstructing
it downstream. `diagnosis.service.ts` (and `chat-reaction.service.ts`) already track
`erroredResources` per run (`diagnosis.service.ts:551-552,577-578` — the exact set this feature
needs). Extend that same tracking to the **hypothesis-construction step**: when a run raises a
hypothesis, check whether any resource its own evidence cites is in that run's `erroredResources`,
and if so set `toolError: true` on the `agent.hypothesis.raised` payload too — the identical
pattern already used for findings, applied one step further down the same pipeline, by the code
that already has the authoritative, precise answer (not reconstructed from serialized text
downstream). With that source-side fix in place, `libs/vetting`'s taint check becomes the simple,
originally-intended shape: resolve `provenance[].sourceSeq` against the timeline (any event type)
and read `payload.toolError === true` directly — no transitive chain-walking needed, because the
flag is now set on the event type claims actually cite.

**Known, accepted scope boundary**: this fix covers Beacon (the built-in diagnosis agent) fully.
External harness agents (`edge.finding`/`edge.hypothesis`, `edge-staging.service.ts`) have no
equivalent `erroredResources` tracking today — extending tool-error awareness to that separate
pipeline is out of scope for this feature and recorded as a follow-up, not silently assumed away.

**Correction (design review, M6)**: the first draft's "remedy" — re-stage citing only untainted
evidence — does not exist as a real capability. `stage()`'s `reuseIfStaged` path
(`admission.service.ts:116-121`) returns the *existing* staged claim unchanged on a matching
statement; it never rewrites provenance, and the external-agent path always passes
`reuseIfStaged: true` (`edge-staging.service.ts:89`), which would permanently hand back the
tainted claim. **Decision**: no in-place remedy is promised. A tainted claim remains
inadmissible for good. Once the underlying tool error is resolved and a fresh investigation
pass succeeds, it naturally produces a **new** hypothesis/finding with different content (a real
retry has new evidence, not edited old evidence) — that new claim is untainted and evaluated
fresh, exactly like any other claim. The spec's edge case is corrected to say this plainly.

## Decision 3 — `AdmissionEvidence`'s new fields are optional, defaulted INSIDE `decideAdmission`

**Correction (design review, M4)**: `taintedByToolError`/`isAutonomousModeOn` as *required*
fields would break every existing `AdmissionEvidence` construction site — ~33 in
`admission.spec.ts` (including the shared `noEvidence` fixture, `:48`), 10 in
`explanation.spec.ts`, 6 in `kinds.spec.ts`, plus the one production site
(`claims.ts:265-269`) — none of which set them. `admission.spec.ts:311-312`'s own totality test
passes `{} as never` as the evidence bag and asserts no throw. **Decision**: both fields are
**optional** on `AdmissionEvidence`, read defensively inside `decideAdmission`
(`evidence?.taintedByToolError === true`, `evidence?.isAutonomousModeOn === true`) — every
existing caller that doesn't set them keeps today's exact behavior with zero code changes, and
the function stays pure and total per its own stated design principle.

## Decision 4 — `isAutonomousModeOn` is computed inside `projectClaims`'s existing fold — no new service call, no wall clock (fixes M5 as a side effect of Decision 1)

**Correction (design review, M5)**: the first draft's wall-clock-derived roster snapshot,
threaded through only one of 15+ `projectClaims` call sites, would have made the projection
unreplayable (violating `claims.ts:1-9`'s and `admission.ts:23-24`'s own stated invariant:
"nothing here reads `Date.now()`") and inconsistent between call sites (the enforcement
chokepoint `context-filter.ts` vs. every UI read). Decision 1's redesign resolves this for free:
since "is autonomous mode on" is now a pure fact derivable from event order in the SAME `events`
array `projectClaims` already folds over, it's computed once, in one place
(`claims.ts`'s existing fold), automatically consistent at every call site with zero new wiring.

## Decision 5 — Scope the new admission path to `observation` only, drop `correlation` (design review S9)

**Correction (design review, S9)**: no agent code path actually stages a `correlation`-class
claim today (`edge-staging.service.ts:53-55` maps finding→`observation`, hypothesis→`causal`;
`inferClass` never infers `observation` or defaults to `correlation`). Meanwhile `correlation` is
the one class where the new path would have to defeat BOTH of the existing redundant mechanisms
(`agentAloneBlocked`, since `claimClassRank('correlation') > claimClassRank('observation')`, in
addition to the floor-forced `requireHumanInChain`) for zero real benefit — no real claim would
ever use that door. **Decision**: the new path applies to `observation` only. `correlation`,
`causal`, and `directive` are entirely unaffected by this feature, in every room, always.

## Decision 6 — Outcome labeling: a new, distinct trigger and an explanatory contribution (design review S1, S2, S3)

**Correction (design review, S1/S2/S3)**: the first draft's plan would have (a) emitted a
`Contribution` `signal` value (`'tool-error-taint'`) outside the closed union
`libs/vetting/src/types.ts:444-450` already defines, and (b) recorded an autonomous-mode
admission with the existing `trigger: 'bar-met'` — indistinguishable, in `claim.history` and the
postmortem, from a genuinely human-corroborated admission, since `AdmissionOutcome` is persisted
(`admission.service.ts:361`'s `outcomeSnapshot`). **Decision**: add `'autonomous-mode'` as a new
`AdmissionTrigger` value (alongside the existing `'bar-met'`/`'auto-verified'`) and a new
`Contribution` signal describing the taint check — both additive to the existing closed unions in
`types.ts`, threaded through the duplicate frontend union in `libs/warroom-ui/src/api/admission.ts`
and `ItemHistory.tsx`'s rendering switch (tasks.md-level file list, corrected from the first
draft's incomplete list).

## Decision 7 — SC-001's scope is the enforcing gate, stated honestly (design review S7)

**Correction (design review, S7)**: `decideAdmission` is not the only route a claim can reach
"admitted" — `claims.ts:282-317`'s withdrawn/override/`!gateEnabled`-pass-through/grandfathered/
`liveAdmitEvent` branches, and shadow mode's pass-through projection, sit outside it. **Decision**:
SC-001/FR-002/FR-003 are scoped to the admission gate when it is enforcing (`gateEnabled: true`,
not shadow mode) — the same scope every other admission guarantee in this module already
implicitly carries. This is stated explicitly in the spec rather than left as an unqualified "in
any run" claim that the gate being off, or shadow mode, would trivially violate.

## Decision 8 — Test conventions (unchanged from first draft, reconfirmed against real fixtures)

New tests follow `libs/vetting/test/{admission,kinds}.spec.ts`'s existing pattern: literal
`ActorRef`/`Claim`/`Corroboration`/`VerificationRecord` object fixtures, `describe('INVARIANT N
— ...')`-style blocks, assertions on `outcome.admit`/`outcome.trigger`/`outcome.shortfall`.
`ActorRef.kind` is exactly `'member' | 'guest' | 'agent'` (`libs/edge-consolidation/src/types.ts:6`
— no `'human'` literal). New tests must include: the existing `describe('INVARIANT 1 — agents
alone can never admit')` block's `correlation` case (`admission.spec.ts:50`) still holds
unchanged (Decision 5 means it's untouched by construction, but assert it explicitly); a tainted
`observation` claim is never admitted regardless of corroboration count; an autonomous-mode-on,
zero-human-position room admits an `observation` claim once `bar.corroborators + 1` distinct
agents corroborate; the identical scenario with autonomous mode off, or with one human position
present, falls back to requiring a human exactly as today; `causal`/`directive` claims are never
admitted by the new path under any condition.

## Decision 9 — User Story 3 (unchanged from first draft; no design-review finding against it)

`AdmissionService.override()` (`{decision: 'demote'}`, `admission.service.ts:189-240`) is reused
as-is — sticky, attributed, already tested. The gap is a UI affordance: `overrideClaim` already
has a wired mutation (`libs/warroom-ui/src/warroom/hooks/useAdmission.ts:102-104,122`) but no
component calls it (design review S10 corrects the first draft's "zero callers" to "wired but
unconsumed" — the precise gap is a missing UI trigger, not missing plumbing). This feature adds
that one UI trigger.

## Decision 10 — No plan-level "NEEDS CLARIFICATION" remain

Both clarifications this feature needed were resolved interactively with the operator (the
second time specifically re-confirming the redesigned mechanism after the design review). No
further ambiguity remains at plan time.
