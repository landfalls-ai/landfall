# Research: Agent corroboration and tool-error admission screening

All file:line citations verified live on this branch (`20260920-132909-agent-corroboration-toolerror-gate`, off `dev`).

## Decision 1 — Tool-error taint: a new, additive check, not a change to any existing rule

**Decision**: A new pure computation, `taintedByToolError(claim, timelineEvents)`, resolves each
of a claim's `provenance` entries with a `sourceSeq` (`libs/vetting/src/types.ts:47-53`) against
the raw timeline (already available everywhere `decideAdmission` runs — see Decision 3) and
returns `true` if any resolves to an `agent.finding`/`edge.finding` event whose
`payload.toolError === true` — the exact flag `apps/core-api/src/diagnosis/diagnosis.service.ts:578`
already sets and `apps/core-api/src/diagnosis/remediation-widget.ts:68-77` already reads (for a
different, narrower purpose: excluding such findings from remediation-widget evidence). This
feature is the second, and first *admission-relevant*, reader of that flag — nothing in
`libs/vetting`/`apps/core-api/src/vetting` reads it today.

The result feeds `decideAdmission` as a new field on `AdmissionEvidence`
(`taintedByToolError: boolean`, computed once per claim by the caller — see Decision 3), which
participates in the SAME `admit` conjunction every other condition already does:
`admit = autoAdmit || autonomousRoomAdmit || barMet`, all three now additionally gated by
`!taintedByToolError`. A tainted claim is also surfaced as its own named `contribution` (negative
weight, explanatory `why`) and its own named field on `shortfall`, so it is visible to anyone —
human or agent — deciding whether to corroborate, per FR-004.

**Per-claim, not per-corroborator**: taint is a property of the claim's own cited evidence, not
of who is voting on it. A claim mixing one tainted and one untainted provenance reference is
tainted as a whole (spec Edge Cases: "a mix of good and bad evidence does not average out to
good"). The way to un-taint a claim is to re-stage it citing only the untainted evidence — the
existing `reuseIfStaged`-style re-staging path already supports an author replacing a still-staged
claim's content; this feature adds no new re-staging mechanism, it just makes the existing one
produce an untainted claim when the author omits the bad reference.

**Alternatives considered**: teaching the *voting* agent to recognize and refuse a tainted claim
(relying on model judgment) — rejected as unreliable and exactly the failure mode this feature
exists to close structurally; a model can and (observed repeatedly this session) does sometimes
publish a finding without flagging its own tool-call failure. A structural, mechanical gate that
never depends on any one actor's judgment is what "agents shouldn't accept those resources as
approved" actually requires.

## Decision 2 — Human-free-room agent admission: a new, separately-named third path, not a change to `meetsCorroborationQuorum`

**Decision**: `libs/vetting/src/quorum.ts:155-157`'s `meetsCorroborationQuorum(supporters,
humanSupporters, minSupporters)` hard-codes `humanSupporters >= 1` — not a parameter, a
structural conjunct. Per that module's own header warning against a second quorum
implementation, this feature does NOT parameterize or branch inside it. Instead, `decideAdmission`
gains a third, explicitly-named admission path — `autonomousRoomAdmit` — alongside the two that
already exist (`barMet`, the general path, and `autoAdmit`, the verified-observation carve-out):

```
autonomousRoomAdmit =
  evidence.isHumanFreeRoom &&
  (cls === 'observation' || cls === 'correlation') &&
  !taintedByToolError &&
  effectiveCorroborators >= bar.corroborators &&   // same count threshold, human conjunct dropped
  liveContradictions.length === 0                  // same contradiction check autoAdmit already uses
admit = autoAdmit || autonomousRoomAdmit || barMet
```

This is **purely additive**: `barMet`, `quorumOk`, `agentAloneBlocked`, and every existing
condition are computed exactly as before and are unaffected by `isHumanFreeRoom`. A room with any
human in it — now or ever during the claim's history — is governed only by the pre-existing two
independent mechanisms (`PRODUCT_FLOOR`'s `requireHumanInChain` floor, and the separate
`agentAloneBlocked` structural guard for anything above `observation`), exactly as documented in
`specs/034-context-confidence-fabric/BRIEF.md`'s six non-negotiables. `causal`/`directive` claims
are excluded from `autonomousRoomAdmit` by construction (the class check), so a root-cause or
suggested-action claim always still needs a human, in every room, with or without this feature —
this is what FR-006/FR-009/SC-003 require and what the operator's explicit confirmation scoped
the exception to.

**Where `isHumanFreeRoom` comes from**: `apps/core-api/src/edge/joined-humans.service.ts`'s
`JoinedHumansService.foldRoster(timeline, nowMs)` already computes exactly this —
`roster.denominator.length === 0` is "no live human currently in the room," the same definition
`GovernanceService` already uses for its own majority-vote quorum (`governance.service.ts:166-184`
is the precedent to copy). `VettingModule` already imports `EdgeModule`, which already exports
`JoinedHumansService` (`vetting.module.ts:39`, `edge.module.ts:173`) — no new module wiring.
Critically, `foldRoster` is a **pure fold over a timeline array already in hand** — every call
site that would invoke `decideAdmission` (see Decision 3) already fetched the incident's full
timeline for its own purposes, so `isHumanFreeRoom` costs zero new queries: call
`this.joinedHumans.foldRoster(tl, Date.now())` on the exact same `tl` already fetched.

**Alternatives considered**: parameterizing `meetsCorroborationQuorum` with an
"agents-only-allowed" flag — rejected per the module's own documented rationale (a second
humanSupporters-optional code path inside the shared primitive is exactly the drift the module
was written to prevent, since `029`'s quarantine quorum and `034`'s admission quorum already
share this one function specifically so they can't diverge). Widening `PRODUCT_FLOOR.maxAgentOnlyClass`
globally from `'observation'` to `'correlation'` — rejected because that would apply everywhere,
including rooms with a human in them, which is a real weakening of the existing floor; the new
path being conditioned on `isHumanFreeRoom` is what keeps it from being one.

## Decision 3 — Call-site wiring: one field added to `AdmissionEvidence`, computed once per projection

**Decision**: `decideAdmission`'s only production caller is `libs/vetting/src/claims.ts:270`,
inside `projectClaims`'s per-claim fold — which already has the raw `events`/`acc` in closure.
`AdmissionEvidence` (`libs/vetting/src/admission.ts:56-62`) gains two new fields:

```ts
export interface AdmissionEvidence {
  positions: readonly Corroboration[];
  verifications: readonly VerificationRecord[];
  admittedClaims: readonly Claim[];
  taintedByToolError: boolean;   // NEW — computed per-claim from this claim's own provenance
  isHumanFreeRoom: boolean;      // NEW — computed once per projection, same value for every claim
}
```

`taintedByToolError` is computed inside `claims.ts`'s existing per-claim loop (resolving THIS
claim's `provenance[].sourceSeq` against the same `events` array the fold already closes over —
no new data fetch). `isHumanFreeRoom` is computed once per `projectClaims` call and threaded
through the same way `policy`/`now` already are — a new field on `ProjectClaimsOptions`, set by
`admission.service.ts`'s `projectFrom` (`admission.service.ts:327-341`), which already has `tl`
in hand and will inject `JoinedHumansService` (new constructor param, zero new module edits per
Decision 2) to call `foldRoster(tl, Date.now())` once.

**`decideAdmission`'s own signature is unchanged** (`claim, evidence, policy, now`) — both new
facts ride in the `evidence` bag, which is exactly what `AdmissionEvidence`'s existing doc comment
says it's for ("everything the decision is allowed to see").

## Decision 4 — No new agent-facing tool surface; this changes admission math, not reachability

**Confirmed**: `corroborate_claim`/`contest_claim` (the Go CLI's MCP tools,
`external/landfall-cli/internal/tools/tools.go:301-322`) already call
`AdmissionService.position()` (`admission.service.ts:150`) with an agent-attributed actor
(`agentInstanceId`), resolved to `kind: 'agent'` by the existing participant-actor resolution.
Agents can already corroborate or contest a staged claim today. This feature changes what
`decideAdmission` does with those already-recordable positions once a room is human-free — no
new MCP tool, no new route, no new CLI capability. `N agents corroborating` in this feature means
N distinct real `corroborate_claim` tool calls an agent's own reasoning chose to make, not a
mechanical rubber-stamp — the CLI's own `internal/bridge/vetting.go` documents that its
background bridge deliberately never auto-votes.

## Decision 5 — User Story 3 (human removal of already-admitted context): confirm and exercise, don't rebuild

**Finding** (from the prior admission-gate research this session, re-confirmed applicable): a
durable, human-attributed removal primitive already exists —
`AdmissionService.override()` → `{decision: 'demote'}` (`admission.service.ts:189-240`) — sticky,
attributed, visible in `claim.history`. Its gap is discoverability: no UI component calls it
today (`overrideClaim` exists in `libs/warroom-ui/src/api/admission.ts:174` and
`useAdmission.ts:40,102-103`, with zero callers). This feature's scope for User Story 3 is
narrow: confirm the existing endpoint behaves as FR-008/SC-004 require (a unit/integration check,
not new backend logic — it already exists and is already tested per
`libs/vetting/test/admission.spec.ts`'s override-related cases), and add the minimal UI
affordance needed for a human to actually reach it — extending the existing contest UI
(`libs/warroom-ui/src/governance/ItemList.tsx:366`'s "✕ Not relevant" button) with a
durable "mark invalid" action, rather than building a new governance surface from scratch.

## Decision 6 — Test conventions

New tests follow `libs/vetting/test/{admission,kinds}.spec.ts`'s existing pattern exactly: literal
`ActorRef`/`Claim`/`Corroboration`/`VerificationRecord` object fixtures (no factories/mocks
beyond small local builder functions already present in those files), grouped in a
`describe('INVARIANT N — ...')`-style block naming the new behavior, asserting on
`outcome.admit`/`outcome.trigger`/`outcome.shortfall`. `ActorRef.kind` is exactly
`'member' | 'guest' | 'agent'` (`libs/edge-consolidation/src/types.ts:6`) — no `'human'` literal;
`isHumanKind(kind)` (`types.ts:683-685`) is `member || guest`. New scenario fixtures use `bot`/
`bot2`/`bot3`-style agent actors (`kind: 'agent'`) with zero `member`/`guest` actors present, to
exercise the human-free-room path, and separately-run assertions confirming the identical claim
in the same shape but with one `member`/`guest` position present falls back to the unchanged
pre-existing behavior.

## Decision 7 — No plan-level "NEEDS CLARIFICATION" remain

Both clarifications this feature needed were resolved interactively with the operator before
writing spec.md (recorded there). No further ambiguity remains at plan time.
