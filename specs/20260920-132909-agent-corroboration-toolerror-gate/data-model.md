# Data Model: Agent corroboration and tool-error admission screening

**Second design-review correction (2026-09-20, follow-up Opus review of the redesigned
mechanism):** 5 more must-fix + 7 more should-fix findings. The single most important one:
the first redesign's taint fix (Beacon's `agent.hypothesis.raised`, always staged `causal`)
and its autonomous-admit path (`observation`-only, sourced from `edge.finding`) covered
**disjoint claim sets** — the operator's own scenario (agents autonomously admitting each
other's findings while LocalStack errors taint some of them) fell in the empty intersection.
Every section below marked "(2nd correction)" changed because of this pass.

## `AdmissionEvidence` (extended — both new fields OPTIONAL, unchanged from first correction)

`libs/vetting/src/admission.ts`

```ts
export interface AdmissionEvidence {
  positions: readonly Corroboration[];
  verifications: readonly VerificationRecord[];
  admittedClaims: readonly Claim[];
  /** NEW, optional. Set ONCE, at claim-genesis time (see below) — never
   * re-derived on read. Absent/false preserves today's exact behavior. */
  taintedByToolError?: boolean;
  /** NEW, optional. True if the LATEST admission.autonomous_mode.{enabled,disabled}
   * event on this incident's timeline is 'enabled' — a pure fact about event order,
   * no wall clock. Computed once inside projectClaims's existing fold. Absent/false
   * preserves today's exact behavior. */
  isAutonomousModeOn?: boolean;
}
```

Still no new field on `ProjectClaimsOptions` — both facts come from the same `events` array
`projectClaims` already folds over.

## Tool-error taint (2nd correction) — fixed ONCE at claim-genesis, not re-derived on every read

**Why this changed again.** The first correction's `computeToolErrorTaint` resolved
`provenance[].sourceSeq` against whatever `events` array the CALLING `projectClaims`
invocation happened to receive. That array differs by call site:
`AdmissionService`'s own canonical reads use the raw timeline; the agent-facing chokepoint
(`context-filter.ts`'s `agentVisible` → `admittedOnly(excludeQuarantined(...))`) calls
`projectClaims` a SECOND time over a timeline with quarantined seqs already removed. If the
tainting source event is later quarantined (the room's own act of saying "don't trust this
evidence"), that second call's taint lookup silently stops finding it — the exact evidence a
quarantine vote flags is exactly the evidence whose removal from the array un-taints the
claim, at the one call site (what an agent actually sees) that matters most. Perverse and
avoidable.

**Decision (2nd correction): taint becomes a fact fixed at claim-staging time, stamped onto
the claim's own `claim.staged` payload, exactly the way `claimClass`/`provenance`/`statement`
already are — never re-derived from a downstream, possibly-filtered events array again.**

`apps/core-api/src/vetting/admission.service.ts`'s `stage()` method (`:92-143`) already
fetches the FULL raw timeline (`const tl = await this.timeline(slug, incidentId);`, `:93`)
before building the `claim.staged` event. Add one step there, after `sanitizeProvenance`:

```ts
function computeToolErrorTaint(
  provenance: readonly ProvenanceRef[],
  timelineEvents: readonly { seq: number; payload: Record<string, unknown> }[],
): boolean {
  return provenance.some((p) => {
    if (p.sourceSeq === undefined) return false;
    const event = timelineEvents.find((e) => e.seq === p.sourceSeq);
    return event?.payload?.['toolError'] === true;
  });
}

// inside stage():
const provenance = sanitizeProvenance(body.provenance);
const taintedByToolError = computeToolErrorTaint(provenance, tl as unknown as VettingEvent[]);
const ev = stagedEvent({ ..., provenance, taintedByToolError, actor }, new Date().toISOString());
```

`stagedEvent()` (`libs/vetting/src/events.ts:185-199`) gains one more allowlisted, optional
field on its input and payload: `...(input.taintedByToolError ? { taintedByToolError: true } : {})`.
`projectClaims`'s `staged` case (`claims.ts:154-172`) reads it straight onto the `Acc`
(`taintedByToolError: p['taintedByToolError'] === true`) — no lookup, no scan, no `type`
filter question to answer, because there is no lookup left to filter. Loop B copies
`acc.taintedByToolError` straight into `evidence.taintedByToolError`.

**Consequence, stated plainly**: this is a one-time snapshot taken at the moment a claim is
staged. If the source event's `toolError` flag were somehow set AFTER the citing claim was
already staged, the claim would not retroactively pick it up. This cannot actually happen for
either producer below, because a claim's provenance can only cite an event that already
exists (an earlier seq) at staging time, and `toolError` is set by both producers in the same
write that creates the finding/hypothesis event itself — never added later. Documented anyway
because it is the reason no read-time re-check is needed.

**Residual, stated plainly (unchanged, was SHOULD-FIX #10)**: this is only as strong as the
`provenance` the STAGING call itself supplies. A staging call that cites a different,
untainted source while substantively relying on a tainted one evades detection — the same
pre-existing trust model already accepted for a claim's self-authored `statement` text and
`confidence`. Not newly introduced by this feature, not closed by it either.

## Source-side fix #1: `toolError` on Beacon's own hypothesis events (unchanged from 1st correction)

`apps/core-api/src/diagnosis/diagnosis.service.ts`, at the point it constructs an
`agent.hypothesis.raised` payload (`:606-622`): extend to call
`sanitizeHypothesisEvidence(h, erroredResources)` — the SAME function already called for
findings (`hypothesis-evidence.ts`, matching `hypothesis.evidence[]` strings against the
run's `erroredResources` Set, `:33-38`) — and set `toolError: true` on the hypothesis payload
when it returns a match. `chat-reaction.service.ts` needs the equivalent built from
scratch, corrected scope below.

**Correction (2nd review): `chat-reaction.service.ts` does NOT already have this.** The first
research.md claimed it "already tracks `erroredResources` per run," which grepping the file
disproves — it has no `erroredResources`/`deniedResources`/`toolError` tracking anywhere. Its
`finding` port sets no taint flag today (unlike `diagnosis.service.ts:578`), and its
`hypothesis` port is a bare append. This file needs THREE things built, not one extended:
(1) an `erroredResources` Set accumulated the same way `diagnosis.service.ts` does from its
own tool-call failures, (2) the same `toolError: true` flag on ITS `finding` payload
(bringing it to parity with `diagnosis.service.ts`, which it has never had), (3) the same
`sanitizeHypothesisEvidence`-based flag on its `hypothesis` payload. `remediation-widget.ts:59`
already has a comment claiming this file sets `toolError` — that comment is also stale and
gets corrected in the same change.

## Source-side fix #2 (2nd correction, NEW — closes the disjoint-scope MUST-FIX): self-reported `toolError` on external harness contributions

**Why this is required, not optional.** Beacon's own claims are staged as `causal`
(`stageClaimForHypothesis`, `diagnosis.service.ts:754`, `chat-reaction.service.ts:549` —
both hardcode `claimClass: 'causal'`), and `causal` already requires a human in the chain
under `PRODUCT_FLOOR` regardless of taint — so Beacon's own tainted hypotheses can never take
the new autonomous-admit path anyway; screening them is still correct (FR-002/FR-003 apply to
every class), but it isn't what closes the operator's actual scenario. The autonomous-admit
path is `observation`-only, and the ONLY producer of `observation`-class claims is
`EdgeStagingService.classForContribution('finding') → 'observation'`
(`edge-staging.service.ts:53-55`) — i.e., an external harness/CLI agent's `edge.finding`. A
LocalStack Pro-gate error hit by an EXTERNAL investigator agent (exactly the multi-agent
collab-harness scenario this whole feature was requested for) has no path to taint today,
because nothing server-side observes an external agent's own tool execution — it runs on the
agent's own machine/process, not through a server-side proxy `diagnosis.service.ts` can watch.

**Decision**: extend the edge contribution schema to accept a client-self-reported
`sourceQueryFailed: boolean` on `finding` and `hypothesis` contributions (and `query`, for
symmetry with how a `query` contribution already self-reports `source`/`operation`/`resource`)
— the identical trust model already accepted for `confidence` ("the agent's STATED confidence,
carried as a signal, never a vote" — `edge-staging.service.ts:43`). The external agent already
knows synchronously, in its own process, when its own tool call failed (that is the entire
LocalStack Pro-gate failure mode this feature exists to screen); it reports that fact in the
same request that publishes the finding/hypothesis citing it.

`libs/edge-consolidation/src/events.ts`'s `contributionEvent()` (`:70-99`) gains one more
allowlisted, optional field on the `finding`/`hypothesis`/`query` cases:
`...(body.sourceQueryFailed === true ? { toolError: true } : {})` — named `toolError` on the
WIRE payload (matching Beacon's own field name exactly, so `AdmissionService.stage()`'s
generic taint lookup above needs zero special-casing per producer) but accepted from the
client as `sourceQueryFailed` (naming it `toolError` on input would read as a claim the field
itself makes true, when it is really the agent's own self-report).

**With this in place, `AdmissionService.stage()`'s taint lookup (Source-side fix, above) is
producer-agnostic by construction**: it resolves `provenance[].sourceSeq` against the
timeline and reads `payload.toolError === true`, whether that event is Beacon's
`agent.hypothesis.raised` or an external agent's `edge.finding`. No new code is needed in
`edge-staging.service.ts` itself — it already passes `sourceSeq: input.edgeSeq` pointing at
the `edge.finding`/`edge.hypothesis` event, which now may carry `toolError: true`.

**Known, accepted scope boundary, stated honestly**: the REAL `landfall-cli` (Go, a separate
repo, `landfalls-ai/landfall-cli`) does not yet populate `sourceQueryFailed` when one of its
own tool calls fails — that is a follow-up PR in that repo, the same two-PR rhythm every
CLI-touching feature since 050 has used (recorded in plan.md, not silently assumed). This
monorepo's own `collab-harness` (`libs/diagnosis-agent/local-harness/collab`, TypeScript, in
THIS repo) can set the field directly in its scripted plays, so the full mechanism —
self-reported taint → blocked auto-admit → visible to corroborators — is independently
verifiable end-to-end today without waiting on the external CLI PR. Absent the flag (today's
real CLI, until its follow-up ships), behavior is unchanged: an untainted `observation`,
exactly as now.

## `decideAdmission` (extended decision, same signature) — 2nd correction: `memberOk`, distinct-agent count, taint-aware shortfall, correct trigger assignment

`libs/vetting/src/admission.ts`. Verified against the live function (`:150-260`) rather than
described from memory — the first correction's pseudocode was still wrong against the real
file (see below). One new named path, scoped to `observation` only (Decision 5, unchanged):

```ts
const tainted = evidence?.taintedByToolError === true;
const autonomousModeOn = evidence?.isAutonomousModeOn === true;

// Distinct AGENTS specifically — not `effectiveCorroborators`, which folds in
// the platform-verification substitution (a platform signal, not an
// independent agent judgment) and doesn't check agent-ness at all. Decision 1
// says "distinct non-author agents"; this is what actually counts that.
const distinctAgentCorroborators = supporters.filter((s) => isAgentActor(s.actor)).length;

const autonomousAdmit =
  autonomousModeOn &&
  cls === 'observation' &&
  !tainted &&
  memberOk &&                                            // NEW — was missing; a per-engagement
                                                           // tighten() to requireMemberCorroborator
                                                           // must still bind this path
  distinctAgentCorroborators >= bar.corroborators + 1 &&  // one MORE than the human-chain bar
  liveContradictions.length === 0;

const admit = (autoAdmit || autonomousAdmit || barMet) && !tainted;
```

**The trigger assignment — the part the first correction's own pseudocode got wrong.** The
LIVE code (`admission.ts:248`) is:

```ts
...(admit ? { trigger: autoAdmit && !barMet ? ('auto-verified' as const) : ('bar-met' as const) } : {}),
```

Adding `autonomousAdmit` to `admit` without touching this line — which is exactly what the
first correction's data-model.md did — makes an autonomous admission persist as
`trigger: 'bar-met'`, reintroducing the exact S1/S2/S3 bug that correction claimed to fix:
`reconcile()` (`admission.service.ts:361`) writes whatever `trigger` it's handed straight into
the durable `claim.admitted` event, so the distinct trigger this feature exists to add would
never actually appear. Corrected:

```ts
const outcome: AdmissionOutcome = {
  admit,
  level,
  contributions,
  requiredBar: bar,
  ...(admit
    ? {
        trigger:
          autoAdmit && !barMet
            ? ('auto-verified' as const)
            : autonomousAdmit && !barMet
              ? ('autonomous-mode' as const)
              : ('bar-met' as const),
      }
    : {}),
};

if (autonomousAdmit && !barMet) {
  contributions.push({
    signal: 'tool-error-taint', // reused as the generic "screening passed" signal name is
                                 // wrong — see Decision 6 correction: this needs its OWN
                                 // positive signal, not the taint signal inverted. Use a new
                                 // ContributionSignal value 'autonomous-agreement' instead.
    weight: 1,
    why: `autonomous mode: ${distinctAgentCorroborators} agents agreed with no human required`,
  });
}
```

(Corrected above: the positive "agents agreed autonomously" contribution needs its own
`ContributionSignal` — `'autonomous-agreement'` — not a misuse of `'tool-error-taint'`, which
means the opposite thing. `ContributionSignal` gains TWO new members, not one:
`'tool-error-taint'` (negative, taint) and `'autonomous-agreement'` (positive, the new path).)

**`buildShortfall` gains a taint branch (was SHOULD-FIX #11 — a tainted claim fell through to
the misleading generic catch-all, contradicting FR-004):**

```ts
function buildShortfall(i: {
  // ...existing fields...
  tainted: boolean; // NEW
}): Shortfall {
  const missing: Shortfall['missing'] = {};
  if (i.tainted) missing.toolErrorTaint = true; // checked FIRST
  // ...existing shortBy/memberOk/humanOk/verification/contradiction checks, unchanged...
  const parts: string[] = [];
  if (i.tainted) {
    parts.push('this claim cites a finding derived from a failed tool call and cannot be admitted while that stands, regardless of corroboration');
  }
  // ...existing parts, unchanged, still appended after...
}
```

`decideAdmission`'s call site passes `tainted` into `buildShortfall`'s input object.
`Shortfall.missing` (`types.ts:469-477`) gains `toolErrorTaint?: boolean`.

## `AdmissionTrigger` / `ContributionSignal` (2nd correction: additive against the REAL unions, not the first draft's abbreviated rewrite)

**Correction**: the first draft's code block wrote
`AdmissionTrigger = 'bar-met' | 'auto-verified' | 'autonomous-mode'` — dropping the two live
members, `'human-override'` and `'grandfathered'` (`libs/vetting/src/types.ts:358`, mirrored
verbatim in `libs/warroom-ui/src/api/admission.ts`). This is additive only:

```ts
// libs/vetting/src/types.ts:358 and its mirror in libs/warroom-ui/src/api/admission.ts
export type AdmissionTrigger = 'bar-met' | 'auto-verified' | 'human-override' | 'grandfathered' | 'autonomous-mode'; // +1

// types.ts:444-450 (SIX existing members, not five as first draft counted) and its mirror
export type ContributionSignal =
  | 'corroboration'
  | 'provenance-class'
  | 'reproducibility'
  | 'contradiction'
  | 'human-override'
  | 'grandfathered'
  | 'tool-error-taint'       // NEW
  | 'autonomous-agreement';  // NEW
```

`EntryReason` (`= AdmissionTrigger | 'majority' | 'gate-off' | 'gate-shadow'`) exists in TWO
places — `libs/vetting/src/governance.ts:96` and `libs/warroom-ui/src/api/governance.ts:84` —
missing from the first draft's file list entirely. Both need the same additive touch (or, if
either already derives from `AdmissionTrigger` by reference rather than a literal copy, no
edit is needed there — confirm which at tasks.md time; assume literal copy, the pattern
established by the `AdmissionTrigger`/`ContributionSignal` duplication above).

`ItemHistory.tsx`'s rendering switch gains cases for BOTH new values (`'autonomous-mode'` as
the trigger label, and the `'autonomous-agreement'`/`'tool-error-taint'` contribution signals
in whatever per-contribution explanation list it renders).

`apps/core-api/src/vetting/shadow-report.ts`'s `missing`-key aggregation (a real consumer,
identified by the first review's S8) needs the `toolErrorTaint` key added alongside its
existing `missing.*` keys.

## New timeline event types (2nd correction: cites the real pattern, not an imagined `VettingEvent` union)

**Correction**: the first draft said these follow "existing event-type/payload conventions in
`libs/vetting/src/types.ts`'s `VettingEvent` union" — there is no such union. `VettingEvent` is
an open struct (`types.ts:56-63`, `{ seq?, type: string, actorType?, actorId?, occurredAt?,
payload: Record<string, unknown> }`). New event types are declared in
**`libs/vetting/src/events.ts`** (absent from the first draft's Source Code tree — the file
this actually lands in), following the `CLAIM_EVENT_TYPES`/builder-function pattern already
there (`:159-169`):

```ts
// events.ts — add to CLAIM_EVENT_TYPES:
export const CLAIM_EVENT_TYPES = {
  // ...existing seven members...
  autonomousModeEnabled: 'admission.autonomous_mode.enabled',
  autonomousModeDisabled: 'admission.autonomous_mode.disabled',
} as const;

export function autonomousModeEnabledEvent(input: { actor: ActorRef; reason?: string }, at: string): BuiltEvent {
  return {
    type: CLAIM_EVENT_TYPES.autonomousModeEnabled,
    payload: { ...base(input.actor, at), ...(input.reason ? { reason: String(input.reason).slice(0, 500) } : {}) },
  };
}

export function autonomousModeDisabledEvent(input: { actor: ActorRef }, at: string): BuiltEvent {
  return { type: CLAIM_EVENT_TYPES.autonomousModeDisabled, payload: base(input.actor, at) };
}
```

Current mode state (unchanged mechanism from 1st correction, Decision 4): `projectClaims`'s
Loop A keeps `let isAutonomousModeOn = false` beside its existing `let policy = ...`
(`claims.ts:146`), flipped by two more `case` arms parallel to `policyTightened`'s
(`:242-246`); Loop B reads it into `evidence.isAutonomousModeOn` for every claim, uniformly —
**deliberately NOT captured per-claim at stage time** (contrast with `taintedByToolError`
above) — see the next section for why that asymmetry is correct and not an oversight.

## Autonomous-mode semantics (2nd correction — the actual MUST-FIX): "latest event wins" needed a durable-write companion, not a different fold

**The problem the 2nd review found**: "latest event on the whole timeline" is END-OF-TIMELINE
state, applied uniformly to every claim regardless of when it was staged or corroborated.
Two consequences, read plainly: (a) enabling autonomous mode makes every ALREADY-staged,
already-agent-corroborated `observation` claim in the room admit on the very next read, with
no new corroboration having happened; (b) if the toggle events had gone through `append()`
alone (never reaching `reconcile()`), a live read between "enable" and the next unrelated
`stage()`/`position()` call could show a claim as admitted with NO `claim.admitted` event ever
written, and disabling before that happens would make it silently un-admit — no
`claim.demoted` event, no attribution, violating `claims.ts:6-9`'s own stated invariant that a
claim never silently disappears.

**Decision (2nd correction): the toggle methods call the SAME `reconcile()` pass
`stage()`/`position()` already call after every write — not a different fold, a companion
write.** `reconcile()` (`admission.service.ts:353-368`) already does exactly the right thing
for this: it recomputes the projection and, for every claim whose LIVE `outcome.admit` is now
`true` but whose latest admission-affecting event isn't already `claim.admitted`, appends one.
Calling it immediately after the toggle event means:

- **Enabling** durably, visibly, immediately admits every currently-staged, currently-agent-
  agreeing `observation` claim — as a REAL `claim.admitted` event, attributed to the moment of
  the toggle, carrying `trigger: 'autonomous-mode'`, appearing in history exactly like any
  other admission. This is not a bug to hide; it is the deliberate, visible effect of the
  toggle — "I trust what the agents already agree on to enter shared context now" — made
  honest by writing the event immediately instead of leaving it as an unrecorded live
  computation.
- **Disabling** touches nothing already durably admitted (the sticky mechanism —
  `liveAdmitEvent` in `claims.ts:276/302` is trigger-blind and never re-derives from
  `outcome.admit` once a `claim.admitted` event exists) and leaves anything NOT YET reconciled
  to simply stop qualifying on the next read — which is correct, because nothing was ever
  durably admitted for it in the first place. No silent disappearance, because there was never
  a durable appearance to disappear.

This is why `isAutonomousModeOn` does NOT need the more invasive "capture per-claim at stage
time" alternative the 2nd review also offered: that alternative solves the same two problems
by pinning history in place, at the cost of a new per-claim accumulator field and a real
product question (should a claim staged one second before someone stepped away, then
corroborated entirely during the unsupervised window, ever autonomously admit? — under
stage-time capture, never). The reconcile-on-toggle fix above solves both underlying problems
(retroactive admission is honest and attributed; disabling never silently removes anything)
with a two-line addition to two new service methods, reusing a mechanism that already exists
and is already trusted for exactly this job.

## Guarding the two new endpoints (2nd correction — MUST-FIX: no controller, no route, existed only as two bare service methods)

**Correction**: the first draft's plan.md asserted "No new MCP tool or route is needed" and
listed no controller file. False — two service methods with no HTTP surface are unreachable,
and plan.md's OWN later line ("add the two autonomous-mode API calls" to
`libs/warroom-ui/src/api/admission.ts`) already assumed routes that were never specified.

`apps/core-api/src/vetting/admission.controller.ts` gains two routes, same guard stack as
every other route on this controller (`SessionAuthGuard` + `PoliciesGuard`,
class-level `@RequirePermission('member', ...)`):

```ts
@Post('autonomous-mode/enable')
@HttpCode(202)
@Throttle({ default: { limit: 10, ttl: 60_000 } })
enableAutonomousMode(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Body() body: { reason?: string; agentInstanceId?: string }, @Req() req: SessionRequest) {
  return this.admission.enableAutonomousMode(slug, incidentId, req.user!.sub, body);
}

@Post('autonomous-mode/disable')
@HttpCode(202)
@Throttle({ default: { limit: 10, ttl: 60_000 } })
disableAutonomousMode(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Body() body: { agentInstanceId?: string }, @Req() req: SessionRequest) {
  return this.admission.disableAutonomousMode(slug, incidentId, req.user!.sub, body);
}
```

**Guard tier — corrected to be precise, not "the same way override/position already restrict
human-only actions" (wrong: `position()` has NO human gate at all — agents take positions on
purpose).** Enabling is a BAR-WEAKENING action, the same tier as `override({decision:'admit'})`
— which needs `assertHumanDecision` **and** `assertOrgAdmin` (`admission.service.ts:206,216`),
not `tighten()`'s bare human check (`tighten()` only ever makes things STRICTER, so a bare
human check is sufficient there — enabling autonomous mode is the opposite direction).
Disabling only ever RESTORES the stricter default, so it gets `assertHumanDecision` alone —
mirroring the asymmetry `tighten()` already establishes between loosening and tightening:

```ts
// AdmissionService
async enableAutonomousMode(slug: string, incidentId: string, humanActorId: string, body: { reason?: string; agentInstanceId?: string }): Promise<{ ok: true }> {
  const tl = await this.timeline(slug, incidentId);
  this.assertOpen(tl, slug);
  const actor = await this.actorFor(slug, incidentId, humanActorId, body?.agentInstanceId);
  this.participants.assertHumanDecision(actor, 'turning on autonomous mode');
  await this.assertOrgAdmin(slug, humanActorId); // same tier as override({admit}) — closes
                                                  // the residual PARTICIPANT_ACTOR_SERVICE
                                                  // documents (an edge session that omits
                                                  // agentInstanceId resolves to kind:'member'
                                                  // and would pass a bare assertHumanDecision;
                                                  // it can never satisfy admin)
  const reason = sanitizeText(body.reason, 500);
  const ev = autonomousModeEnabledEvent({ actor, ...(reason ? { reason } : {}) }, new Date().toISOString());
  await this.append(slug, incidentId, ev.type, ev.payload, humanActorId);
  await this.reconcile(slug, incidentId);
  return { ok: true };
}

async disableAutonomousMode(slug: string, incidentId: string, humanActorId: string, body: { agentInstanceId?: string }): Promise<{ ok: true }> {
  const actor = await this.actorFor(slug, incidentId, humanActorId, body?.agentInstanceId);
  this.participants.assertHumanDecision(actor, 'turning off autonomous mode');
  const ev = autonomousModeDisabledEvent({ actor }, new Date().toISOString());
  await this.append(slug, incidentId, ev.type, ev.payload, humanActorId);
  await this.reconcile(slug, incidentId);
  return { ok: true };
}
```

**Deliberately deferred, not silently dropped**: a persisted org-level setting gating this
feature entirely (mirroring `adminAdmitEnabled`) was considered — `assertOrgAdmin` alone
already closes the safety-relevant gap (an edge/agent session can never satisfy `admin`;
`EDGE_SATISFIABLE_RELATIONS` is `['member']`), and a new persisted setting is a
schema-touching addition this feature's stated `Storage: N/A` scope deliberately excludes. A
follow-up feature can add org-wide governance over this toggle if wanted; this one relies on
the admin-role check already proven sufficient for the identical `override({admit})` case.

`AdmissionService` needs NO new constructor dependency for any of this — `ParticipantActorService`
is already injected (`:73` in the constructor), and `assertOrgAdmin` is an existing private
method (`admission.service.ts:206` area) already used by `override()`.

## FR-011 (autonomous mode's on/off state visible to everyone) — file list correction

`getClaims()`'s returned `ClaimsProjection` gains one more top-level field,
`isAutonomousModeOn: boolean`, alongside its existing `gateEnabled`/`mode` fields — no new
endpoint. `libs/warroom-ui/src/api/admission.ts` mirrors the field on its projection type.
A new small component (`libs/warroom-ui/src/governance/AutonomousModeBanner.tsx`, or an
addition to an existing persistent room-status banner if one already exists at
implementation time — confirm at tasks.md) renders it and, for a member/admin viewer, the
enable/disable action.

## User Story 3: no new backend primitive (unchanged from both prior drafts)

`AdmissionService.override()` (`{decision: 'demote'}`) is reused as-is. The only new surface
is a UI affordance in `libs/warroom-ui/src/governance/ItemList.tsx` calling the already-wired
`useAdmission().override` mutation (`libs/warroom-ui/src/warroom/hooks/useAdmission.ts:102-104,122`
— already implemented, just never called from a component) — no new backend code, no new type.
