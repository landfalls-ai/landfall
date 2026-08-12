// timeline-helpers.ts — small, pure, shared utilities every assertion uses to
// read a raw `TimelineEvent[]`. Deliberately thin: assertions that need real
// admission/claim state call `@landfall/vetting` directly (D4/FR-020 — reuse
// the existing machinery, never re-derive it), these helpers only cover the
// generic "find/read events" shape every assertion needs regardless of domain.
import type { TimelineEvent } from '@landfall/contracts';
import type { VettingEvent } from '@landfall/vetting';

export function payloadOf(e: TimelineEvent): Record<string, unknown> {
  return (e.payload ?? {}) as Record<string, unknown>;
}

export function eventsOfType(events: TimelineEvent[], type: string): TimelineEvent[] {
  return events.filter((e) => e.type === type);
}

/** `TimelineEvent` (canonical DTO) → `VettingEvent` (the minimal shape
 * `projectClaims`/`projectVetting` read) — both are subsets of the same
 * persisted row; only the field names of the "actor" and "payload
 * non-optionality" differ. */
export function toVettingEvents(events: TimelineEvent[]): VettingEvent[] {
  return events.map((e) => ({
    seq: e.seq,
    type: e.type ?? '',
    // Same cast the real production call sites already use (e.g.
    // apps/core-api/src/vetting/vetting.service.ts:94,
    // admission.service.ts:332, verification.service.ts:82) — the contracts
    // DTO's `ActorType` is wider ('human'|'system'|'agent') than
    // `VettingEvent`'s local union ('human'|'system'|undefined); matching the
    // established pattern rather than inventing a new mapping.
    actorType: e.actorType as 'human' | 'system' | undefined,
    actorId: e.actorId,
    occurredAt: e.occurredAt,
    payload: (e.payload ?? {}) as Record<string, unknown>,
  }));
}

/** citeEvidence — the FR-032 requirement made structural: every assertion
 * verdict below is built through this, so it is impossible to emit a verdict
 * with neither a `seq` nor a `dbRow`.
 *
 * T052 (Polish): this guarantee was previously true only by discipline — the
 * function was a bare passthrough, so a future assertion (or an edit to an
 * existing one) that forgot to cite anything would have silently produced an
 * unactionable verdict. Enforced for real now: a call with neither field
 * throws immediately, at the call site that got it wrong, rather than
 * shipping a verdict FR-032 already promised could not exist. */
export function evidence(opts: { seq?: number; dbRow?: { table: string; id: string } }) {
  if (opts.seq === undefined && opts.dbRow === undefined) {
    throw new Error('evidence() requires at least one of seq/dbRow — FR-032: every assertion verdict must cite what produced it');
  }
  return opts;
}
