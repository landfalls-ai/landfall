// context-filter.ts — the feature-029 agent-context EXCLUSION applied at the two
// context-assembly boundaries (diagnosis.service.ts `ports.room.updates` and
// chat-reaction.service.ts `react()`). This is the SC-001 safety enforcement
// point: given an incident timeline, drop every event whose seq is currently
// quarantined (voted-wrong) so no agent turn beginning after quarantine can
// ingest or cite it. Evaluated per turn → next-turn exclusion.
//
// HIDE-NOT-DELETE (FR-018): this only filters the in-memory list handed to the
// agent; the underlying timeline events are never mutated or deleted. Items that
// PASS the filter remain untrusted data — a vote never turns context into an
// instruction (FR-007/SC-004); this decides membership only.
import { projectVetting, type QuarantinePolicy, type VettingEvent } from '@landfall/vetting';

/** The minimal shape both enforcement points share (a timeline row with a seq). */
export interface SeqRow {
  seq?: number;
  type?: string;
  payload?: unknown;
  actorType?: string;
  actorId?: string;
  occurredAt?: string;
}

/** Compute the currently-quarantined seq set from a timeline (pure projection). */
export function quarantinedSeqSet(timeline: SeqRow[], policy?: QuarantinePolicy): Set<number> {
  const events = timeline as unknown as VettingEvent[];
  return new Set(projectVetting(events, policy ? { policy } : undefined).quarantinedSeqs);
}

/** Return the timeline with every quarantined event removed (hide-not-delete). */
export function excludeQuarantined<T extends SeqRow>(timeline: T[], policy?: QuarantinePolicy): T[] {
  const quarantined = quarantinedSeqSet(timeline, policy);
  if (quarantined.size === 0) return timeline;
  return timeline.filter((e) => !quarantined.has(e.seq ?? -1));
}
