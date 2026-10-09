// reaper.ts — FR-014's 7-day purge, as one thing rather than two (Landfall Edge
// T071).
//
// ⚠️ TRIGGERED ON START, HOURLY, AND ON INCIDENT CLOSE — and "on start" is the
// trigger that actually matters. A laptop closed for ten days runs no timers, so
// an interval-only reaper on a machine that spends most of its life asleep never
// fires at all, and FR-014's window quietly becomes "seven days of uptime". The
// wake is the only moment the purge can happen, which is why `EdgeDaemon.start()`
// runs it before it schedules anything.
//
// ⚠️ WALL-CLOCK `created_at`, NOT ELAPSED PROCESS UPTIME, for the same reason.
//
// ⚠️ IT PURGES BOTH STORES, AND THAT IS T010(a)'s DECISION, NOT AN EXTRA. The
// capture table and the outbound spool are one retention window with two files
// under it; exempting the spool would put the un-redacted-window material
// outside the only mechanism that bounds it. See `spool-purge.ts`'s header for
// the recorded reasoning and for what the participant is told.
//
// ⚠️ ORDERING COPIED FROM `apps/core-api/src/voice/voice-retention.service.ts`:
// bytes first, then the row conditionally, then record the purge — so a crash
// mid-purge converges on the next pass and never claims data is gone while it
// still exists. What is NOT copied is that service's Nest `@Cron`, its Redis
// lock and its RLS scoping: Edge is a single login-item process on one laptop,
// and a distributed lock for a single writer is machinery pretending to be
// safety.
import type { MirrorStore, PurgeReport } from '../mirror/store';
import { RETENTION_MS } from '../mirror/store';
import type { Spool } from '../spool/spool';
import { describeSpoolPurge, purgeSpool, type SpoolPurgeReport } from './spool-purge';

export interface RetentionReport {
  captures: PurgeReport;
  /** One report per incident whose spool was touched. Per-incident because the
   * spool is per-incident (T076), and a single total would hide which room a
   * responder lost work from. */
  spools: Array<{ incidentId: string } & SpoolPurgeReport>;
  /** What to tell the participant, or `undefined` when there is nothing to
   * tell. FR-010's "tell them how many and what window", assembled in one place
   * so it cannot drift into "some entries were dropped". */
  message?: string;
}

export interface ReaperOptions {
  store: MirrorStore;
  spool?: Spool;
  /** Which incidents' spools to sweep. A function because the set changes as
   * the responder joins and leaves rooms, and because a daemon that has never
   * joined one has an empty set rather than a missing dependency. */
  incidentIds?: () => readonly string[];
  now?: () => Date;
  retentionMs?: number;
  log?: (message: string, error?: unknown) => void;
}

/**
 * Run one purge pass over both stores.
 *
 * Never throws. A failed purge must not take the daemon down: the
 * investigator's harness depends on this process staying up, and FR-040 is
 * unconditional. A failure is logged, the next pass retries, and the window is
 * enforced late rather than not at all.
 */
export function runRetentionPass(options: ReaperOptions): RetentionReport {
  const now = options.now ?? ((): Date => new Date());
  const retentionMs = options.retentionMs ?? RETENTION_MS;

  const captures = options.store.purgeExpiredCaptures(retentionMs);
  if (captures.skippedForClockJump) {
    options.log?.(
      'retention: declined to purge — the system clock reads earlier than the newest stored capture',
    );
    // ⚠️ AND THE SPOOL IS SKIPPED TOO. One wrong clock must not produce a purge
    // in one store and a refusal in the other; that would be worse than either
    // answer alone, because the two stores would then disagree about what the
    // responder still has.
    return { captures, spools: [] };
  }
  if (captures.capturesPurged > 0) {
    options.log?.(
      `retention: purged ${captures.capturesPurged} raw captures created between ` +
        `${captures.oldestPurgedAt} and ${captures.newestPurgedAt}`,
    );
  }

  const spools: RetentionReport['spools'] = [];
  const messages: string[] = [];
  const spool = options.spool;
  if (spool) {
    for (const incidentId of options.incidentIds?.() ?? []) {
      try {
        const report = purgeSpool(spool, incidentId, now(), retentionMs);
        spools.push({ incidentId, ...report });
        const message = describeSpoolPurge(report);
        if (message) {
          messages.push(message);
          options.log?.(`retention: ${message}`);
        }
      } catch (error) {
        options.log?.(`retention: spool purge failed for ${incidentId}`, error);
      }
    }
  }

  return {
    captures,
    spools,
    ...(messages.length ? { message: messages.join(' ') } : {}),
  };
}
