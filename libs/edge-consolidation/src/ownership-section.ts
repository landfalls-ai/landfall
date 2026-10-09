// ownership-section.ts — the post-incident record's `ownership` section
// (Landfall Edge T183; US7 AS1/AS3, FR-006/FR-049).
//
// "Who was chasing what, and when." The same owning-lib rule as
// `ruled-out-section.ts` (see that file's header for why the path named in
// tasks.md is the stale half of its own sentence): `LineClaim` is declared in
// `line-claims.ts`, in this package, so the section builder is here and
// `postmortem.ts` only folds it.
//
// ⚠️ THIS IS THE CLEANEST FR-006 CASE IN THE WHOLE RECORD, AND IT IS WHY THE
// WINDOW TYPE EARNS ITS KEEP. Ownership of a line is true for exactly one
// interval per holder, it is closed by an event the log already carries, and a
// record that reports only the CURRENT holder answers the wrong question: at
// closure every line is released, so latest-wins state says nobody owned
// anything. The window is the fact.
//
// ⚠️ `voluntary` VS `lease-expired` IS CARRIED THROUGH, NOT COLLAPSED.
// `line-claims.ts` states the reason where the enum is declared: the record
// *"has to be able to tell 'they handed it over' from 'their laptop slept'"*.
// Flattening those two into "released" here would throw the distinction away one
// layer after it was deliberately preserved.
//
// ⚠️ NO RAW ACTOR IDS LEAVE THIS BUILDER. Same rule `libs/vetting/src/appendix.ts`
// enforces at line 28, and the same rule `decay-appendix.spec.ts` asserts by
// scanning the serialized section for a known id. A holder is a display name.

import { projectLineClaims, type ReleaseReason } from './line-claims';
import type { EdgeTimelineEvent, ParticipantKind } from './types';
import { validityWindow, type ValidityWindow } from './validity-window';

/** How one person's ownership of a line ended. `held` means it never did — the
 * line was still theirs when the record was folded. */
export type OwnershipOutcome = 'held' | 'released' | 'lease-expired' | 'transferred';

/** One interval of ownership over one line. */
export interface OwnershipEntry {
  claimId: string;
  lineKey: string;
  label: string;
  /** DISPLAY NAME, never a raw id. */
  holder: string;
  holderKind: ParticipantKind;
  outcome: OwnershipOutcome;
  /** FR-006: the interval during which this person owned this line. OPEN when
   * they still held it at the end of the recorded timeline. */
  window: ValidityWindow;
  /** Present on a hand-off (`outcome: 'transferred'`) — the display name of the
   * investigator it went to. FR-039's hand-off, on the permanent record. */
  transferredTo?: string;
}

/** The `ownership` section folded into the post-incident record. */
export interface OwnershipSection {
  entries: OwnershipEntry[];
  /** How many entries ended because a heartbeat lease expired rather than
   * because somebody handed the line on. Surfaced rather than left to be counted
   * off the list, because "three lines were abandoned by a laptop going to
   * sleep" is a postmortem finding and "three lines were released" is not. */
  leaseExpiredCount: number;
  /** States "No lines of investigation were claimed." when `entries` is empty. */
  note?: string;
}

const EMPTY_NOTE = 'No lines of investigation were claimed.';

function outcomeOf(state: string, reason: ReleaseReason | undefined): OwnershipOutcome {
  if (state === 'transferred') return 'transferred';
  if (state === 'released') return reason === 'lease-expired' ? 'lease-expired' : 'released';
  return 'held';
}

/**
 * Build the `ownership` section. PURE AND TOTAL, ordered by claim seq so a
 * replay compares equal (Principle IV).
 */
export function buildOwnershipSection(events: readonly EdgeTimelineEvent[]): OwnershipSection {
  const claims = projectLineClaims(events ?? []);
  if (claims.length === 0) return { entries: [], leaseExpiredCount: 0, note: EMPTY_NOTE };

  const atBySeq = new Map<number, string>();
  for (const e of events ?? []) {
    if (typeof e?.seq === 'number' && e.occurredAt) atBySeq.set(e.seq, e.occurredAt);
  }
  const point = (seq: number) => ({ seq, ...(atBySeq.has(seq) ? { at: atBySeq.get(seq) } : {}) });

  const entries = claims.map((c) => {
    const outcome = outcomeOf(c.state, c.releaseReason);
    return {
      claimId: c.claimId,
      lineKey: c.lineKey,
      label: c.label,
      holder: c.holder.displayName,
      holderKind: c.holder.kind,
      outcome,
      window: validityWindow(
        point(c.claimedAtSeq),
        typeof c.releasedAtSeq === 'number' ? point(c.releasedAtSeq) : undefined,
      ),
      ...(c.transferredTo ? { transferredTo: c.transferredTo.displayName } : {}),
    } satisfies OwnershipEntry;
  });

  return {
    entries,
    leaseExpiredCount: entries.filter((e) => e.outcome === 'lease-expired').length,
  };
}
