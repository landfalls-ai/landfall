# Data Model: Agent corroboration and tool-error admission screening

## `AdmissionEvidence` (extended — both new fields OPTIONAL, per research.md Decision 3)

`libs/vetting/src/admission.ts`

```ts
export interface AdmissionEvidence {
  positions: readonly Corroboration[];
  verifications: readonly VerificationRecord[];
  admittedClaims: readonly Claim[];
  /** NEW, optional. True if any of this claim's own provenance entries (by sourceSeq)
   * resolves to a timeline event with payload.toolError === true. Computed per-claim
   * inside projectClaims's existing fold. Absent/false preserves today's exact behavior. */
  taintedByToolError?: boolean;
  /** NEW, optional. True if the LATEST admission.autonomous_mode.{enabled,disabled}
   * event on this incident's timeline is 'enabled' — a pure fact about event order,
   * no wall clock. Computed once inside projectClaims's existing fold. Absent/false
   * preserves today's exact behavior. */
  isAutonomousModeOn?: boolean;
}
```

`ProjectClaimsOptions` (`libs/vetting/src/claims.ts`) needs NO new field — unlike the first
draft, `isAutonomousModeOn` is derived from the same `events` array already folded, not injected
from outside.

## New timeline event types

Two new human-authored event types (following existing event-type/payload conventions in
`libs/vetting/src/types.ts`'s `VettingEvent` union):

```ts
{ type: 'admission.autonomous_mode.enabled', payload: { by: ActorRef; reason?: string } }
{ type: 'admission.autonomous_mode.disabled', payload: { by: ActorRef } }
```

Both human-only to author (guarded the same way `override`/`position` already restrict
human-only actions where applicable — exact guard is a tasks.md-level detail against
`AdmissionController`'s existing patterns). Current mode state: fold the timeline, keep the
latest of either type by `seq`; `'enabled'` → on, `'disabled'` or absent → off (default off).

## `decideAdmission` (extended decision, same signature)

`libs/vetting/src/admission.ts` — `decideAdmission(claim, evidence, policy, now)` unchanged in
shape. Internally, one new named path, scoped to `observation` only (Decision 5), requiring one
more distinct agent corroborator than the human-chain bar (Decision 1):

```ts
const tainted = evidence?.taintedByToolError === true;
const autonomousModeOn = evidence?.isAutonomousModeOn === true;

const autonomousAdmit =
  autonomousModeOn &&
  cls === 'observation' &&
  !tainted &&
  effectiveCorroborators >= bar.corroborators + 1 &&   // one MORE than the human-chain bar
  liveContradictions.length === 0;

const admit = (autoAdmit || autonomousAdmit || barMet) && !tainted;
```

(`!tainted` gates ALL three paths — a tainted claim is never admitted by any route.)

## New pure function: `computeToolErrorTaint`

`libs/vetting/src/admission.ts` (or a small sibling file):

```ts
export function computeToolErrorTaint(
  provenance: readonly ProvenanceRef[],
  timelineEvents: ReadonlyArray<{ seq: number; payload: Record<string, unknown> }>,
): boolean {
  return provenance.some((p) => {
    if (p.sourceSeq === undefined) return false;
    const event = timelineEvents.find((e) => e.seq === p.sourceSeq);
    return event?.payload?.['toolError'] === true;
  });
}
```

No `type` filter this time (research.md Decision 2 — the flag now lives on whatever event type
the claim actually cites, since the source-side fix sets it on hypothesis events too). Called
once per claim inside `claims.ts`'s existing fold loop.

## Source-side fix: `toolError` on hypothesis events

`apps/core-api/src/diagnosis/diagnosis.service.ts` and `chat-reaction.service.ts`, at the point
each constructs an `agent.hypothesis.raised` payload: extend the existing `erroredResources`
check (already computed for findings, `diagnosis.service.ts:551-552,577-578`) to also flag the
hypothesis payload `toolError: true` when the hypothesis's own cited evidence resources overlap
with that run's `erroredResources` set. Exact matching logic (resource-string vs. evidence-text
association) is a tasks.md-level implementation detail against the real current evidence-citation
shape.

## `AdmissionOutcome` / `Contribution` (extended, both closed unions widened additively)

`libs/vetting/src/types.ts`:

```ts
export type AdmissionTrigger = 'bar-met' | 'auto-verified' | 'autonomous-mode';  // NEW third value

// ContributionSignal union (types.ts:444-450) gains one member:
export type ContributionSignal = /* ...existing five... */ | 'tool-error-taint';
```

Both duplicated in `libs/warroom-ui/src/api/admission.ts` (existing pattern — the frontend
already mirrors these unions) and `ItemHistory.tsx`'s rendering switch gains a case for
`'autonomous-mode'` (so a human reviewing history can tell an autonomous admission from a
human-corroborated one — this is the whole point of not silently reusing `'bar-met'`).

A tainted claim's `contributions` array gains one entry:
```ts
{ signal: 'tool-error-taint', weight: -1, why: 'cites a finding derived from a failed tool call — cannot be admitted while this stands' }
```
and a new `Shortfall.missing.toolErrorTaint?: boolean` field, threaded through
`libs/warroom-ui/src/api/admission.ts`'s duplicate `Shortfall` shape and
`apps/core-api/src/vetting/shadow-report.ts`'s `missing`-key aggregation (both real consumers
identified by design review S8 — corrected from the first draft's incomplete file list).

## `AdmissionService` (no new external dependency — corrected from first draft)

`apps/core-api/src/vetting/admission.service.ts` needs NO new constructor dependency (unlike the
first draft's `JoinedHumansService` injection) — `isAutonomousModeOn` is derived entirely from
the timeline `AdmissionService` already fetches for every projection. Two new methods analogous
to the existing `override()`, appending the two new event types (human-only actors).

## User Story 3: no new backend primitive (unchanged from first draft)

`AdmissionService.override()` (`{decision: 'demote'}`) is reused as-is. The only new surface is a
UI affordance in `libs/warroom-ui/src/governance/ItemList.tsx` calling the already-wired
`useAdmission().override` mutation (`libs/warroom-ui/src/warroom/hooks/useAdmission.ts:102-104,122`
— already implemented, just never called from a component) — no new backend code, no new type.
