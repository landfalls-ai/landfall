# Data Model: Agent corroboration and tool-error admission screening

## `AdmissionEvidence` (extended)

`libs/vetting/src/admission.ts`

```ts
export interface AdmissionEvidence {
  positions: readonly Corroboration[];
  verifications: readonly VerificationRecord[];
  admittedClaims: readonly Claim[];
  /** NEW. True if any of this claim's own provenance entries (by sourceSeq)
   * resolves to an agent.finding/edge.finding event with payload.toolError === true.
   * Computed per-claim by the caller (claims.ts), not by decideAdmission itself. */
  taintedByToolError: boolean;
  /** NEW. True if JoinedHumansService.foldRoster(timeline, now).denominator is
   * empty at decision time — zero humans currently live in this room. Computed
   * once per projection by the caller (admission.service.ts), same value for
   * every claim in that projection. */
  isHumanFreeRoom: boolean;
}
```

No other existing type changes shape. `ProjectClaimsOptions` (`libs/vetting/src/claims.ts`)
gains one new optional field, `isHumanFreeRoom?: boolean` (default `false` when omitted, so every
existing caller — tests included — that doesn't pass it keeps today's exact behavior).

## `decideAdmission` (extended decision, same signature)

`libs/vetting/src/admission.ts` — `decideAdmission(claim, evidence, policy, now)` unchanged in
shape. Internally, one new named path:

```ts
const autonomousRoomAdmit =
  evidence.isHumanFreeRoom &&
  (cls === 'observation' || cls === 'correlation') &&
  !evidence.taintedByToolError &&
  effectiveCorroborators >= bar.corroborators &&
  liveContradictions.length === 0;

const admit = autoAdmit || autonomousRoomAdmit || barMet;
```

And the existing `barMet`/`autoAdmit` paths both additionally require `!evidence.taintedByToolError`
(a tainted claim can never be admitted by any of the three paths).

## New pure function: `taintedByToolError`

New file or appended to `libs/vetting/src/admission.ts` (implementation choice for tasks.md):

```ts
export function computeToolErrorTaint(
  provenance: readonly ProvenanceRef[],
  timelineEvents: ReadonlyArray<{ seq: number; type: string; payload: Record<string, unknown> }>,
): boolean {
  return provenance.some((p) => {
    if (p.sourceSeq === undefined) return false;
    const event = timelineEvents.find((e) => e.seq === p.sourceSeq);
    if (!event || (event.type !== 'agent.finding' && event.type !== 'edge.finding')) return false;
    return event.payload?.['toolError'] === true;
  });
}
```

Called once per claim inside `claims.ts`'s existing fold loop, using the `events` array already
in closure there — no new data fetch.

## Contribution / shortfall surface (FR-004)

`Contribution`/`Shortfall` (`libs/vetting/src/types.ts`) gain no new fields — a tainted claim adds
an existing-shaped `Contribution` entry:

```ts
{ signal: 'tool-error-taint', weight: -1, why: 'cites a finding derived from a failed tool call — cannot be admitted while this stands' }
```

and `buildShortfall`'s existing `missing`/text-assembly logic gains one more named condition
(`missing.toolErrorTaint: true`) alongside its existing `missing.humanInChain`/`missing.verification`
pattern — exact wiring is a tasks.md-level detail, following the shape `buildShortfall` (admission.ts)
already uses for every other named condition.

## `AdmissionService` (new dependency, no new route)

`apps/core-api/src/vetting/admission.service.ts` gains a constructor-injected `JoinedHumansService`
(already exported by `EdgeModule`, already imported by `VettingModule` — zero module-graph changes).
`projectFrom` (`admission.service.ts:327-341`) computes `isHumanFreeRoom` once from the same `tl`
it already fetches and passes it into `projectClaims`'s options — no new HTTP route, no new MCP
tool (Decision 4: `corroborate_claim`/`contest_claim` already exist and are already agent-reachable).

## User Story 3: no new backend primitive

`AdmissionService.override()` (`{decision: 'demote'}`) is reused as-is. The only new surface is a
UI affordance in `libs/warroom-ui/src/governance/ItemList.tsx` calling the already-existing
`overrideClaim` API client function (`libs/warroom-ui/src/api/admission.ts:174`,
`useAdmission.ts:40,102-103`) — no new backend code, no new type.
