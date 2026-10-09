# Research: Agent corroboration and tool-error admission screening

All file:line citations verified live on this branch (`20260920-132909-agent-corroboration-toolerror-gate`, off `dev`).

**Design-review correction (2026-09-20, Opus review of the first draft):** the first draft's
central safety mechanism was unsafe and its tool-error screening was a no-op. Both are redesigned
below; every decision marked "(corrected)" changed from the first draft, confirmed with the
operator a second time before continuing.

**Second design-review correction (2026-09-20, follow-up Opus review of the redesign, 5
must-fix + 7 should-fix):** the redesign in the first correction closed every finding from the
first review in isolation, but doing so moved two mechanisms apart. The single most important
finding across both reviews: the tool-error taint fix (scoped to Beacon's own
`agent.hypothesis.raised`, always staged `causal`) and the autonomous-admit path (scoped to
`observation`, the ONLY producer of which is an external harness agent's `edge.finding`)
ended up covering **disjoint claim sets** — exactly the intersection the operator's own
request described ("agents alone... voters... LocalStack Pro errors shouldn't affect the
investigation because agents shouldn't accept those resources") was empty. Decisions marked
"(2nd correction)" below changed because of this pass; see `data-model.md` for the exact code.
Not re-confirmed with the operator a third time — every change here is an engineering
correctness fix to a mechanism the operator already approved twice, not a new behavioral
question with more than one reasonable answer.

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

**Correction (2nd review, S5 revisited)**: "distinct non-author agents" was implemented as
`effectiveCorroborators`, which is `tally.net` PLUS a platform-verification substitution
(`admission.ts:190-191`) and does not check agent-ness at all — so for kinds where
`autoAdmitVerifiedObservations` is `false` (`feature`, `change`), one agent corroborator plus a
successful platform verification could satisfy "one more than the bar," which is not what
Decision 1 describes. **Corrected decision**: count `distinctAgentCorroborators` directly
(`supporters.filter(isAgentActor).length`, no verification substitution) — see data-model.md.
Also corrected: the expression omitted `memberOk`, meaning a per-engagement `tighten()` to
`requireMemberCorroborator` (a real, always-honored capability per `kinds.ts`'s "stricter is
never ignored" contract) would not bind the new path. Added.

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
it downstream. `diagnosis.service.ts` already tracks `erroredResources` per run
(`:551-552,577-578` — the exact set this feature needs). Extend that same tracking to the
**hypothesis-construction step**: when a run raises a hypothesis, check whether any resource
its own evidence cites is in that run's `erroredResources`, and if so set `toolError: true` on
the `agent.hypothesis.raised` payload too — the identical pattern already used for findings,
applied one step further down the same pipeline, by the code that already has the
authoritative, precise answer (not reconstructed from serialized text downstream).

**Correction (2nd review, false premise)**: this decision's original text claimed
`chat-reaction.service.ts` "already tracks `erroredResources` per run" too — grepping the file
for `erroredResources|deniedResources|toolError|sanitizeHypothesisEvidence` returns nothing.
Its `narrate` port only accumulates `toolProvenance`; its `finding` port sets no `toolError`
flag at all (unlike `diagnosis.service.ts:578`); its `hypothesis` port is a bare append. This
file needs the tracking, the finding flag, AND the hypothesis flag built from nothing — three
additions, not one extension. Scope corrected in plan.md accordingly.

**Correction (2nd review, resolves S4/M9 for free)**: with the taint fix redesigned below to be
stamped ONCE at claim-staging time (`AdmissionService.stage()`) rather than re-derived on every
`projectClaims` read, `libs/vetting`'s own taint check is no longer a "check" at all — there is
no `computeToolErrorTaint` function living in `libs/vetting`'s read path anymore. The lookup
(`provenance[].sourceSeq` → timeline event → `payload.toolError === true`) still exists, just
moved to write time, in `apps/core-api/src/vetting/admission.service.ts`'s `stage()` method,
which already fetches the full raw timeline before building the `claim.staged` event. See
data-model.md's "Tool-error taint (2nd correction)" section for why this is strictly better,
not just relocated: it closes a real cross-call-site inconsistency the read-time version had
(below), for free.

**Known, accepted scope boundary — REVERSED by the 2nd review, this is the disjoint-scope
MUST-FIX**: the first correction left external harness agents (`edge.finding`/`edge.hypothesis`)
out of scope, on the reasoning that they had no equivalent `erroredResources` tracking. That
reasoning was correct but the conclusion was wrong: `edge.finding` is the ONLY producer of the
`observation`-class claims the new autonomous-admit path (Decision 5, below) actually applies
to, while Beacon's own claims are always `causal` and can never take that path regardless of
taint. Leaving the edge pipeline untainted meant the taint fix and the autonomous-admit path
covered disjoint claim sets — see data-model.md's "Source-side fix #2" for the closing
decision: a client-self-reported `sourceQueryFailed` flag on `finding`/`hypothesis`/`query`
edge contributions, trusted the same way `confidence` already is, surfaced on the wire as the
same `toolError` field name Beacon uses so `AdmissionService.stage()`'s taint lookup (also
redesigned, see below) is producer-agnostic. The real `landfall-cli` (Go) doesn't populate the
new field yet — a follow-up PR there, same rhythm as every other CLI-touching feature since
050 — but this monorepo's own TypeScript collab-harness can, so the mechanism is independently
verifiable end-to-end without waiting on it. Also corrected: `remediation-widget.ts:59`'s
comment claiming `chat-reaction.service.ts` sets `toolError` today is false and gets fixed in
the same change (see the `chat-reaction.service.ts` scope correction below).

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

**Correction (2nd review — why taint moved from a read-time fold to a write-time stamp)**: the
first correction's `computeToolErrorTaint` resolved `sourceSeq` against whatever `events` array
the CALLING `projectClaims` invocation received. `context-filter.ts`'s agent-facing chokepoint
(`agentVisible` → `admittedOnly(excludeQuarantined(...))`) calls `projectClaims` a SECOND time
over a timeline with quarantined seqs already removed — so quarantining the very evidence a
taint is about (the room's own act of saying "don't trust this") silently UN-taints the claim
at exactly the one read path that matters most for what an agent sees, while `AdmissionService`'s
own canonical (raw-timeline) projection still reads it tainted. Two different answers to "is
this in shared context," reintroduced by this specific mechanism's shape. Fixed by making taint
a fact fixed at claim genesis (stamped once, at staging time, onto the `claim.staged` payload
itself, in `AdmissionService.stage()`, which already fetches the full raw timeline) rather than
a value re-derived from whatever events array a given read happens to be handed — see
data-model.md's "Tool-error taint (2nd correction)" section.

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
`AdmissionTrigger` value (additive to the existing FOUR — `'bar-met'`/`'auto-verified'`/
`'human-override'`/`'grandfathered'`) and a new `Contribution` signal describing the taint check
— both additive to the existing closed unions in `types.ts`, threaded through the duplicate
frontend union in `libs/warroom-ui/src/api/admission.ts` and `ItemHistory.tsx`'s rendering
switch (tasks.md-level file list, corrected from the first draft's incomplete list).

**Correction (2nd review, must-fix)**: the first correction's OWN data-model.md code block
wrote `AdmissionTrigger = 'bar-met' | 'auto-verified' | 'autonomous-mode'` — dropping the two
live members (`'human-override'`, `'grandfathered'`) it had just said were "existing," and
separately undercounted `ContributionSignal`'s existing members as five when the live union
has six. Both were meant to be additive; the code shown wasn't. Also missed: `EntryReason`
(`= AdmissionTrigger | 'majority' | 'gate-off' | 'gate-shadow'`) exists in TWO places
(`libs/vetting/src/governance.ts:96`, `libs/warroom-ui/src/api/governance.ts:84`), neither in
the file list. And the first correction's own `decideAdmission` pseudocode added
`autonomousAdmit` to the `admit` expression but left the actual `trigger:` assignment
(`admission.ts:248`) untouched — meaning an autonomous admission would still persist as
`trigger: 'bar-met'`, reintroducing the exact bug this decision exists to fix, in the very
artifact meant to prevent it. All four fixed in data-model.md, verified against the live file
this time, not described from memory. `ContributionSignal` additionally needs a SECOND new
member: `'autonomous-agreement'` (positive — "agents agreed, no human required") is not the
same signal as `'tool-error-taint'` (negative — "cites a failed tool call"); the first
correction's pseudocode conflated the two by using the taint signal name for both directions.

## Decision 7 — SC-001's scope is the enforcing gate, stated honestly (design review S7)

**Correction (design review, S7)**: `decideAdmission` is not the only route a claim can reach
"admitted" — `claims.ts:282-317`'s withdrawn/override/`!gateEnabled`-pass-through/grandfathered/
`liveAdmitEvent` branches, and shadow mode's pass-through projection, sit outside it. **Decision**:
SC-001/FR-002/FR-003 are scoped to the admission gate when it is enforcing (`gateEnabled: true`,
not shadow mode) — the same scope every other admission guarantee in this module already
implicitly carries. This is stated explicitly in the spec rather than left as an unqualified "in
any run" claim that the gate being off, or shadow mode, would trivially violate.

## Decision 8 — Autonomous-mode semantics: reconcile-on-toggle, not stage-time capture (NEW, 2nd review)

The 2nd review's sharpest finding: "the latest `admission.autonomous_mode.*` event wins" is
END-OF-TIMELINE state, applied uniformly to every claim's evaluation regardless of when it was
staged. Two concrete consequences: enabling the mode retroactively admits everything already
agent-corroborated with no new corroboration having happened; and — the real bug — if the
toggle write never triggers `reconcile()`, a claim could show as "admitted" on a live read with
no `claim.admitted` event ever written, and disabling before any other write reconciles it
would make it silently un-admit with no `claim.demoted` event, violating `claims.ts:6-9`'s
"never a silent disappearance" invariant.

**Decision**: `enableAutonomousMode`/`disableAutonomousMode` call the SAME `reconcile()` pass
`stage()`/`position()` already call after every write (`admission.service.ts:353-368`) — not a
different fold, a companion write. This makes "enable" durably, visibly, immediately admit
everything currently qualifying (attributed to the toggle moment, `trigger: 'autonomous-mode'`,
a real event) — the deliberate, honest effect of the toggle rather than an unrecorded side
effect — and makes "disable" safe by construction: the sticky mechanism means anything already
durably admitted stays admitted, and anything not yet reconciled was never durably admitted in
the first place, so there is nothing to silently lose. This is simpler than the alternative
(capturing `isAutonomousModeOn` per-claim at stage time, which the review also offered) and
avoids that alternative's own real product question — whether a claim corroborated entirely
during an unsupervised window should ever autonomously admit if it happened to be staged one
second before the toggle flipped on. See data-model.md.

## Decision 9 — The two toggle endpoints: a controller, and the right guard tier (NEW, 2nd review)

**Correction (must-fix)**: the first correction's plan.md asserted "No new MCP tool or route is
needed" and its Source Code tree listed no controller file — false; two bare service methods
with no HTTP surface are unreachable, and the SAME plan.md later assumed routes already existed
("add the two autonomous-mode API calls" to the frontend API layer). Fixed: two new routes on
the existing `AdmissionController`, same guard stack as every other route there.

**Correction (should-fix, guard tier)**: "guarded the same way `override`/`position` already
restrict human-only actions" was imprecise to the point of being wrong — `position()` has NO
human gate at all (agents take positions on purpose). Enabling autonomous mode is a
BAR-WEAKENING action, the same tier as `override({decision:'admit'})`
(`assertHumanDecision` + `assertOrgAdmin`, `admission.service.ts:206,216`) — NOT `tighten()`'s
bare human check (`tighten()` only ever makes things stricter, so a bare check suffices there;
enabling is the opposite direction). This matters concretely because of the residual
`participant-actor.service.ts:36-45` documents in its own header: an edge session that omits
`agentInstanceId` resolves to `kind: 'member'` and would pass a bare `assertHumanDecision` —
`assertOrgAdmin` closes it in practice, since `EDGE_SATISFIABLE_RELATIONS` is `['member']` and
an edge session can never satisfy `admin`. Disabling gets `assertHumanDecision` alone — it only
ever restores the stricter default, mirroring the asymmetry `tighten()` already establishes.

A persisted org-level setting gating the whole feature (mirroring `adminAdmitEnabled`) was
considered and deliberately deferred, not silently dropped: `assertOrgAdmin` already closes the
safety-relevant gap, and a new persisted setting is a schema-touching addition outside this
feature's stated `Storage: N/A` scope. A follow-up feature can add org-wide governance over
this toggle if wanted.

## Decision 10 — Test conventions (extended for the 2nd review's fixes)

New tests follow `libs/vetting/test/{admission,kinds}.spec.ts`'s existing pattern: literal
`ActorRef`/`Claim`/`Corroboration`/`VerificationRecord` object fixtures, `describe('INVARIANT N
— ...')`-style blocks, assertions on `outcome.admit`/`outcome.trigger`/`outcome.shortfall`.
`ActorRef.kind` is exactly `'member' | 'guest' | 'agent'` (`libs/edge-consolidation/src/types.ts:6`
— no `'human'` literal). New tests must include: the existing `describe('INVARIANT 1 — agents
alone can never admit')` block's `correlation` case (`admission.spec.ts:50`) still holds
unchanged (Decision 5 means it's untouched by construction, but assert it explicitly); a tainted
`observation` claim is never admitted regardless of corroboration count; an autonomous-mode-on,
zero-human-position room admits an `observation` claim once `bar.corroborators + 1` DISTINCT
AGENTS corroborate (not corroborators-plus-verification-substitution — Decision 1's S5
correction); the identical scenario with autonomous mode off, or with one human position
present, falls back to requiring a human exactly as today; `causal`/`directive` claims are never
admitted by the new path under any condition; `outcome.trigger === 'autonomous-mode'` specifically
(not `'bar-met'`) on an autonomous admission, and it persists through `reconcile()` into the
durable `claim.admitted` event; a per-engagement `tighten()` to `requireMemberCorroborator`
still blocks the autonomous path even with enough agents (the `memberOk` fix). **New (2nd
review)**: a claim staged with provenance citing an `edge.finding` whose own contribution set
`sourceQueryFailed: true` is tainted exactly like a Beacon-sourced one, and is never
autonomously admitted regardless of corroborator count — this is the test that actually proves
the disjoint-scope fix. **New**: an agent-attributed (edge, no `agentInstanceId` omission
scenario aside) actor calling `enableAutonomousMode` is refused (403); a non-admin member
calling it is refused; any human/member can call `disableAutonomousMode` regardless of admin
status; calling `enableAutonomousMode` reconciles and durably admits an already-qualifying
staged claim in the same call, verifiable via a `claim.admitted` event appearing on the
timeline, not just a live projection read.

## Decision 13 — User Story 3 (unchanged from first draft; no design-review finding against it)

`AdmissionService.override()` (`{decision: 'demote'}`, `admission.service.ts:189-240`) is reused
as-is — sticky, attributed, already tested. The gap is a UI affordance: `overrideClaim` already
has a wired mutation (`libs/warroom-ui/src/warroom/hooks/useAdmission.ts:102-104,122`) but no
component calls it (design review S10 corrects the first draft's "zero callers" to "wired but
unconsumed" — the precise gap is a missing UI trigger, not missing plumbing). This feature adds
that one UI trigger.

## Decision 14 — No plan-level "NEEDS CLARIFICATION" remain

Both clarifications this feature needed were resolved interactively with the operator (the
second time specifically re-confirming the redesigned mechanism after the design review). No
further ambiguity remains at plan time.
