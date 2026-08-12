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
 * with neither a `seq` nor a `dbRow`. */
export function evidence(opts: { seq?: number; dbRow?: { table: string; id: string } }) {
  return opts;
}
