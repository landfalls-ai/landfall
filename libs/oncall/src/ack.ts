// ack.ts — the round-scoped "has this responder already acknowledged?" decision
// (feature 055, FR-004/FR-005). PURE: no I/O, no imports beyond local types —
// acknowledgement events are handed in as data, exactly as `join-state.ts` takes
// presence as data rather than fetching it.
//
// WHY ROUND-SCOPED: an acknowledgement is an answer to ONE page, not a standing
// declaration. When a round advances (a re-page or an escalation mints a new
// `resolutionSeq`), a previous round's ack stays on the timeline as real history
// (FR-001 immutability) but stops counting — otherwise a responder who answered
// the first page and then went unreachable would suppress the escalation the
// second page exists to trigger (research.md R4, SC-004).
//
// This is the single decision both acknowledgement paths (the Slack link and the
// in-room button) consult before appending, which is what makes them agree
// (FR-009/FR-010): the answer depends only on what is already on the timeline,
// never on which door the responder came through.

/**
 * The minimal shape this decision reads out of an `oncall.page.acknowledged`
 * event. The caller projects the timeline down to this — nothing here knows how
 * events are stored or fetched.
 */
export interface AckEventRef {
  responderId: string;
  resolutionSeq: number;
}

/**
 * Whether `responderId` has already acknowledged the CURRENT paging round.
 *
 * True only for an exact `(responderId, currentResolutionSeq)` match. Matching is
 * strict — the responder id on both sides originates from the same roster
 * projection, so a normalizing comparison could only ever conflate two distinct
 * responders, and a false "already acknowledged" silently discards a real
 * acknowledgement.
 *
 * @param existingAckEvents acknowledgement events already on the incident's
 *   timeline, in any order, spanning any number of rounds.
 * @param responderId the paged responder being asked about.
 * @param currentResolutionSeq the round the acknowledgement would apply to.
 */
export function resolveAckState(
  existingAckEvents: AckEventRef[],
  responderId: string,
  currentResolutionSeq: number,
): boolean {
  return (existingAckEvents ?? []).some(
    (e) => e?.responderId === responderId && e?.resolutionSeq === currentResolutionSeq,
  );
}
