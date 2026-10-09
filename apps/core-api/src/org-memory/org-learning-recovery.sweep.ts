// org-learning-recovery.sweep.ts: finishes learning passes that were started
// and never completed (specs/20261002-second-brain-learning-cycle, review
// round 2026-10-02, R4).
//
// The resolution reactor claims a close with a `memory.extraction.started`
// marker and writes `memory.extraction.completed` only when the pass returns.
// A pass that throws, or a worker that restarts halfway, leaves the first
// without the second, and until this sweep existed the only thing that could
// notice was another event on the same incident. A resolved incident is
// exactly the incident nobody posts to again, so in practice a failed pass
// was never retried and the incident was never learned.
//
// What it looks for, per organization, within a bounded window:
//   - a `started` marker older than the abandon window with no `completed`
//     marker after it, and
//   - a stored draft (`incident_learning_reviews.status = 'drafted'`) that was
//     never applied.
// Each is handed to `OrgMemoryExtractionService.resume`, the same guarded
// path a bus event takes: a pass that is completed, or freshly claimed by a
// live worker, is left alone, and the pass itself is idempotent per close.
//
// Bounded on purpose: only the last day's markers (an older failure is a
// human's to look at, not something to retry forever), and a small batch per
// organization per tick, oldest first.
//
// NOT covered: a close whose bus event never reached the reactor at all (the
// worker was down). There is no marker to find. spec.md Assumptions defers
// that catch-up; this sweep closes the gap for passes that did start.
import { Injectable, Logger } from '@nestjs/common';
import { CronExpression } from '@nestjs/schedule';
import { ScheduledJobProvider, type ScheduledJob } from '@landfall/observability';
import { PrismaService, withTenant } from '@landfall/persistence';
import { OrgMemoryExtractionService } from './org-memory-extraction.service';

const STARTED_EVENT = 'memory.extraction.started';
const COMPLETED_EVENT = 'memory.extraction.completed';
/** A claim younger than this may still be running (the reactor's own
 * abandon window, plus a margin so the two never race at the boundary). */
export const RECOVERY_MIN_AGE_MS = 6 * 60_000;
/** Markers and drafts older than this are not retried. */
export const RECOVERY_MAX_AGE_MS = 24 * 60 * 60_000;
/** Passes finished per organization per tick. */
export const RECOVERY_BATCH = 10;
/** Markers read per organization per tick. */
const MARKER_WINDOW = 500;

@ScheduledJobProvider()
@Injectable()
export class OrgLearningRecoverySweep implements ScheduledJob {
  readonly name = 'org-learning-recovery-sweep';
  readonly cron = CronExpression.EVERY_10_MINUTES;
  readonly ownedBy = 'sweeps' as const;
  run(): Promise<void> {
    return this.sweep();
  }

  private readonly logger = new Logger(OrgLearningRecoverySweep.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly extraction: OrgMemoryExtractionService,
  ) {}

  /** Every organization. Ownership (BACKGROUND_ROLES) and the cross-process
   * lock are enforced by ScheduledJobRegistry; this method is unguarded so a
   * test, or an operator through the registry, can fire it. */
  async sweep(now: Date = new Date()): Promise<void> {
    let orgs: Array<{ id: string; slug: string }>;
    try {
      // Organization-first discovery, as every cross-tenant sweep here does
      // (`provisional-sweep.service.ts`): the org table is not tenant data,
      // and every read below then runs inside its own tenant's boundary.
      orgs = await this.prisma.organization.findMany({ select: { id: true, slug: true } });
    } catch (err) {
      this.logger.warn(`learning recovery discovery failed: ${(err as Error).message}`);
      return;
    }
    for (const org of orgs) {
      try {
        await this.sweepOrg(org.id, org.slug, now);
      } catch (err) {
        // One organization's failure must not stop the others'.
        this.logger.warn(`learning recovery failed for ${org.slug}: ${(err as Error).message}`);
      }
    }
  }

  /** Public for tests. Returns the incidents it handed to the reactor. */
  async sweepOrg(tenantId: string, slug: string, now: Date = new Date()): Promise<string[]> {
    const pending = await this.unfinished(tenantId, now);
    const resumed: string[] = [];
    for (const incidentId of pending.slice(0, RECOVERY_BATCH)) {
      try {
        await this.extraction.resume(slug, tenantId, incidentId);
        resumed.push(incidentId);
      } catch (err) {
        // Still failing: the marker stays open and the next tick tries again,
        // until the incident ages out of the window.
        this.logger.warn(`learning recovery: incident ${incidentId} of ${slug} failed again: ${(err as Error).message}`);
      }
    }
    if (resumed.length) this.logger.log(`learning recovery ${slug}: resumed ${resumed.length} of ${pending.length} unfinished passes`);
    return resumed;
  }

  /** Incidents with a pass that started and did not complete, or a draft that
   * was never applied, oldest first. */
  private async unfinished(tenantId: string, now: Date): Promise<string[]> {
    const since = new Date(now.getTime() - RECOVERY_MAX_AGE_MS);
    const cutoff = new Date(now.getTime() - RECOVERY_MIN_AGE_MS);

    const [markers, drafts] = await withTenant(this.prisma, tenantId, (tx) =>
      Promise.all([
        tx.timelineEvent.findMany({
          where: { tenantId, type: { in: [STARTED_EVENT, COMPLETED_EVENT] }, occurredAt: { gte: since } },
          select: { incidentId: true, seq: true, type: true, occurredAt: true },
          orderBy: { occurredAt: 'asc' },
          take: MARKER_WINDOW,
        }),
        tx.incidentLearningReview.findMany({
          where: { tenantId, status: 'drafted', updatedAt: { gte: since, lt: cutoff } },
          select: { incidentId: true, updatedAt: true },
          orderBy: { updatedAt: 'asc' },
          take: RECOVERY_BATCH,
        }),
      ]),
    );

    // Per incident: the last claim, and the last completion.
    const state = new Map<string, { startedSeq: number; startedAt: Date; completedSeq: number }>();
    for (const m of markers) {
      const row = state.get(m.incidentId) ?? { startedSeq: -1, startedAt: m.occurredAt, completedSeq: -1 };
      const seq = Number(m.seq); // a bigint column
      if (m.type === STARTED_EVENT && seq > row.startedSeq) {
        row.startedSeq = seq;
        row.startedAt = m.occurredAt;
      }
      if (m.type === COMPLETED_EVENT && seq > row.completedSeq) row.completedSeq = seq;
      state.set(m.incidentId, row);
    }

    const found: Array<{ incidentId: string; at: Date }> = [];
    for (const [incidentId, row] of state) {
      if (row.startedSeq > row.completedSeq && row.startedAt < cutoff) found.push({ incidentId, at: row.startedAt });
    }
    for (const d of drafts) if (!found.some((f) => f.incidentId === d.incidentId)) found.push({ incidentId: d.incidentId, at: d.updatedAt });
    return found.sort((a, b) => a.at.getTime() - b.at.getTime()).map((f) => f.incidentId);
  }
}
