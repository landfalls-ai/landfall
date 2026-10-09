// validity-window.ts — FR-006's mechanism (Landfall Edge T184).
//
// ⚠️ THIS IS GENUINELY NEW BUILD, AND THE SEARCH THAT ESTABLISHED THAT IS WORTH
// RECORDING SO NOBODY REDOES IT. `contracts/control-plane.md` §9 gap 1:
// searching `apps/core-api/src` and `libs` for validity windows and supersession
// finds only per-family LATEST-WINS — `agent.remediation.superseded`,
// `context.quarantined`/`restored`, `claim.demoted`. Every one of them answers
// "what is true NOW"; **none records the window in which a fact HELD**. A record
// built from latest-wins state can say "this line was ruled out" but not "this
// line was the room's leading theory between 10:14 and 10:41", which is the
// difference between a status page and a defensible account (US7 AS3).
//
// ⚠️ IT IS A DERIVED SHAPE, NOT A NEW EVENT. Nothing appends a window. A window
// is a pair of points a pure fold already knows — the event that opened the fact
// and the event that closed it — carried together instead of discarded. That is
// the whole reason FR-006 costs a type and two helpers rather than a migration:
// the timestamps are already on the timeline, and the section builders were
// throwing them away (`research.md` R4 (c): *"both section builders discard
// them"*).
//
// ⚠️ `seq` IS THE SPINE; `at` IS DECORATION. Appendix A7's rule, and it is not
// stylistic here either: an open point and a close point can be produced on two
// different laptops, and a window whose `to` precedes its `from` because two
// wall clocks disagree is a record that reads as corrupt. Ordering,
// containment and openness are all decided on `seq`. The ISO strings ride along
// because a human reading the record wants a time of day, never because
// anything computes on them.

/**
 * The window during which a fact held.
 *
 * ⚠️ `open` IS STATED, NEVER INFERRED FROM `toSeq === undefined`. A reader must
 * not have to derive "this is still true" from the absence of a field — the same
 * reasoning `RedactionResult.redacted` records for itself. An open window means
 * the fact still held at the end of the recorded timeline; it does NOT mean the
 * closing event is missing.
 */
export interface ValidityWindow {
  /** Timeline seq of the event that made the fact true. */
  fromSeq: number;
  /** `occurredAt` of that event, when the event carried one. Display only. */
  from?: string;
  /** Timeline seq of the event that ended it. Absent iff `open`. */
  toSeq?: number;
  /** `occurredAt` of that event, when it carried one. Display only. */
  to?: string;
  /** Whether the fact still held at the end of the recorded timeline. */
  open: boolean;
}

/** One end of a window: the seq that decided it, and the time it displayed as. */
export interface WindowPoint {
  seq?: number;
  at?: string;
}

/**
 * Build a window from its two ends. Pure and total — no input throws.
 *
 * A missing `to` yields an OPEN window, which is the honest reading: the fact
 * had not been ended by anything on the timeline this record was folded from.
 * A `to` whose seq is unknown (`undefined`/negative) is treated as no close at
 * all rather than as a close at seq 0 — a fabricated boundary at the very start
 * of the incident would invert the window it was meant to describe.
 */
export function validityWindow(from: WindowPoint, to?: WindowPoint): ValidityWindow {
  const fromSeq = typeof from?.seq === 'number' && from.seq >= 0 ? from.seq : -1;
  const closed = to != null && typeof to.seq === 'number' && to.seq >= 0;
  return {
    fromSeq,
    ...(from?.at ? { from: from.at } : {}),
    ...(closed ? { toSeq: to!.seq } : {}),
    ...(closed && to!.at ? { to: to!.at } : {}),
    open: !closed,
  };
}

/**
 * Did this window still hold at `seq`?
 *
 * Half-open by construction: `[fromSeq, toSeq)`. The event that CLOSES a window
 * is not inside it — a line released at seq 40 was not owned at seq 40, it
 * stopped being owned there. Getting this wrong makes two consecutive owners of
 * one line overlap by exactly one event, which reads as a double-claim in the
 * record the arbitration exists to make impossible.
 */
export function windowHeldAt(window: ValidityWindow, seq: number): boolean {
  if (!Number.isFinite(seq) || seq < window.fromSeq) return false;
  return window.open || seq < (window.toSeq ?? Number.POSITIVE_INFINITY);
}
