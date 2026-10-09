// spool-purge.ts — FR-014's window applied to the OUTBOUND SPOOL as well as to
// the capture store, and the participant told exactly what it took (T072,
// implementing T010(a)'s recorded decision).
//
// THE DECISION, so it is not re-litigated here (spec.md Clarifications,
// 2026-08-31 follow-up; FR-010 and FR-014 both amended): a responder offline for
// more than seven days hits "retain until connectivity returns" and
// "unconditional 7-day purge" at the same time, and **FR-014 wins, taking the
// outbound spool with it.** Three reasons, in the order they were recorded:
//
//   1. A retention promise any offline stretch can extend indefinitely is not a
//      7-day promise. It is "7 days, unless" — with an unbounded and invisible
//      *unless*.
//   2. Exempting the spool puts the un-redacted-window material outside the ONE
//      mechanism that bounds it, on the machine of someone who by definition is
//      not looking at it.
//   3. Silently dropping a responder's findings is the quiet failure FR-012
//      exists to prevent — so the drop is LOUD. The participant is told, on
//      reconnect, how many entries were purged unpublished and what window they
//      covered.
//
// ⚠️ WHAT THIS DELIBERATELY DOES NOT DO, because each alternative reintroduces
// the same hole under a different name: it does not extend the window for a
// spooled entry, it does not add a "pending publication" exemption, and it does
// not copy an unpublished entry anywhere unbounded.
//
// ⚠️ AND THE BACKWARD-CLOCK GUARD IS THE SAME ONE `store.ts` USES, for the same
// reason. A clock that jumps forward deletes nothing it should have kept; a
// clock that jumps backward computes a cutoff in the future and takes the whole
// queue. So: if the clock now reads EARLIER than the newest entry present, the
// clock is wrong, not the entries.
import { RETENTION_MS } from '../mirror/store';
import { isUnresolved } from '../spool/entry';
import type { Spool } from '../spool/spool';

export interface SpoolPurgeReport {
  /** Entries removed that had ALREADY published. Uninteresting: nothing was
   * lost, this is housekeeping. */
  publishedRemoved: number;
  /**
   * Entries removed that were STILL AWAITING PUBLICATION. This is the number
   * FR-010 requires be reported to the participant; it is the count of findings
   * and captures that will now never reach the room.
   */
  unpublishedDropped: number;
  /** The window the dropped-unpublished entries covered, so "what did I lose"
   * has a concrete answer. Absent when nothing unpublished was dropped. */
  oldestDroppedAt?: string;
  newestDroppedAt?: string;
  /** True when the purge DECLINED to run because the clock moved backwards. */
  skippedForClockJump: boolean;
}

/**
 * Purge one incident's spool of everything older than the window.
 *
 * Ordering mirrors `store.ts`'s reaper and `voice-retention.service.ts` before
 * it: decide, then remove, then report. `Spool.compact()` is what actually
 * removes — abandoning first and compacting second means a crash between them
 * leaves entries marked abandoned but still on disk, which converges on the next
 * pass and never claims data is gone while it exists.
 */
export function purgeSpool(
  spool: Spool,
  incidentId: string,
  now: Date = new Date(),
  retentionMs: number = RETENTION_MS,
): SpoolPurgeReport {
  const entries = spool.all(incidentId);
  if (entries.length === 0) {
    return { publishedRemoved: 0, unpublishedDropped: 0, skippedForClockJump: false };
  }

  const newest = entries.reduce(
    (max, e) => (e.createdAt > max ? e.createdAt : max),
    entries[0]!.createdAt,
  );
  if (new Date(newest).getTime() > now.getTime()) {
    return { publishedRemoved: 0, unpublishedDropped: 0, skippedForClockJump: true };
  }

  const cutoff = new Date(now.getTime() - retentionMs).toISOString();
  const expired = entries.filter((e) => e.createdAt < cutoff);
  if (expired.length === 0) {
    return { publishedRemoved: 0, unpublishedDropped: 0, skippedForClockJump: false };
  }

  const unpublished = expired.filter(isUnresolved);
  for (const entry of unpublished) {
    // `abandon()` is per-incident; this is the per-entry equivalent, and it goes
    // through the spool's own append-only state machine rather than editing the
    // file, so the transition is as crash-safe as every other one.
    spool.markAbandoned(incidentId, entry.id);
  }

  // Compaction drops `published` and `abandoned` records. Both classes of
  // expired entry are now one of those two, so one compaction removes them.
  spool.compact(incidentId);

  const droppedAt = unpublished.map((e) => e.createdAt).sort();
  return {
    publishedRemoved: expired.length - unpublished.length,
    unpublishedDropped: unpublished.length,
    ...(droppedAt.length ? { oldestDroppedAt: droppedAt[0]!, newestDroppedAt: droppedAt.at(-1)! } : {}),
    skippedForClockJump: false,
  };
}

/**
 * The sentence the participant sees on reconnect.
 *
 * A function rather than a template at the call site, because FR-010's
 * requirement is specifically that they are told HOW MANY and WHAT WINDOW — and
 * a message assembled ad hoc in three places drifts into two of them saying only
 * "some entries were dropped".
 */
export function describeSpoolPurge(report: SpoolPurgeReport): string | undefined {
  if (report.unpublishedDropped === 0) return undefined;
  const window =
    report.oldestDroppedAt && report.newestDroppedAt
      ? ` covering ${report.oldestDroppedAt} to ${report.newestDroppedAt}`
      : '';
  return (
    `${report.unpublishedDropped} captured ${report.unpublishedDropped === 1 ? 'entry' : 'entries'}` +
    `${window} reached the 7-day local retention limit before they could be published, and have been removed.`
  );
}
