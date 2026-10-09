// provisional-sweep.service.ts — the "self-cleaning" half of story #192's
// provisional incident (task #235).
//
// A room that opened itself because someone ran `kubectl` has to be able to
// close itself, or the feature's own safety valve becomes its worst symptom: an
// incident list slowly filling with rooms nobody declared, nobody joined, and
// nobody can tell apart from real ones.
//
// It archives with the SAME generic `status.changed` event feature 036 uses for
// the guided demo, and appends nothing new — zero schema change, and an archived
// provisional incident is an ordinary archived incident to every reader.
//
// WHY A TIMER AND NOT AN EVENT. The other auto-archive in this codebase
// (`DemoAutoArchiveService`) reacts to `remediation.executed` on the bus,
// because there is an event that means "done". Here the trigger is the ABSENCE
// of events, and nothing publishes absence. A timer is the honest mechanism.
//
// MULTI-REPLICA (Principle III): with N replicas, N sweeps run. That is safe
// rather than merely tolerable — `appendEvent` is optimistically concurrent on
// `expectedSeq`, so a second replica writing the same archive either loses on
// seq or, on its retry, re-reads the timeline and finds the incident already
// archived. Same documented posture as `selfmon-reconcile.service.ts` and
// `slo-evaluator.service.ts`.
import { AppConfigService } from '@landfall/config';
import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { CronExpression } from '@nestjs/schedule';
import { ScheduledJobProvider, type ScheduledJob } from '@landfall/observability';
import { PrismaService, withTenant } from '@landfall/persistence';
import { IncidentsService } from '../incidents/incidents.service';
import {
  EDGE_PROVISIONAL_EVENT,
  PROVISIONAL_EXPIRED_REASON,
  PROVISIONAL_SWEEP_ACTOR,
  hasSecondSignal,
} from './provisional';

/** Provisional incidents examined per organization per sweep. */
const SWEEP_LIMIT = 200;

/** Attempts to win the optimistic-concurrency race before giving up. */
const APPEND_ATTEMPTS = 5;

@ScheduledJobProvider()
@Injectable()
export class ProvisionalSweepService implements ScheduledJob {
  // pluggable-core US2 (research R11): this service IS its scheduled job. The
  // registry discovers it, gates it on BACKGROUND_ROLES ownership, and runs it
  // under a distributed lock; the cron expression is unchanged from the @Cron
  // decorator it replaces.
  readonly name = 'edge-provisional-sweep';
  readonly cron = CronExpression.EVERY_10_MINUTES;
  readonly ownedBy = 'sweeps' as const;
  run(): Promise<void> {
    return this.sweep();
  }

  private readonly logger = new Logger(ProvisionalSweepService.name);

  constructor(
    // Kept as a constructor parameter so the injection order (and every spec's
    // positional fake) is unchanged; its only reader was the BACKGROUND_ROLES guard,
    // which now lives in ScheduledJobRegistry (pluggable-core US2).
    _config: AppConfigService,
    private readonly prisma: PrismaService,
    private readonly incidents: IncidentsService,
  ) {}

  /**
   * Runs every 10 minutes against EVERY organization.
   *
   * WHY NOT ONLY THE OPTED-IN ONES. Discovery used to filter on
   * `edgeAutoAttachEnabled: true`, which reads as the obvious optimization and
   * is a leak: the flag is mutable, and an admin who turns it off during a
   * provisional incident's 30-minute grace window drops that organization out of
   * every future sweep. Nothing else ever clears the marker, so the room stays
   * `provisional, open` forever — the feature's own safety valve becoming its
   * worst symptom, which is exactly what this service exists to prevent. Cleanup
   * of state the feature already created cannot be gated on the feature still
   * being enabled.
   *
   * The cost of the wider net is one indexed `(tenant_id, type)` lookup per
   * organization per tick, against a table that is empty for any organization
   * that never opted in — deliberately paid, because the alternative is
   * unbounded stranded state that no other path reconciles.
   */
  async sweep(now: Date = new Date()): Promise<void> {
    // 20260825-service-extraction-roadmap US4: role-gated — an unset
    // BACKGROUND_ROLES means legacy (tick here exactly as before); 'none'
    // means the background-worker owns this sweep (spec FR-010/FR-011).
    // Ownership (BACKGROUND_ROLES) and the cross-process lock are enforced by
    // ScheduledJobRegistry (pluggable-core US2); this method itself is unguarded
    // so an operator can fire it through the registry or a test can call it.
    let orgs: Array<{ id: string; slug: string }>;
    try {
      // Organization-first discovery, deliberately: `timeline_events` is
      // tenant-scoped and RLS-protected, so there is no correct way to scan it
      // across tenants from application code. Reading the org table (which is
      // not tenant data) and then descending into each tenant through
      // `withTenant` keeps every incident read inside the tenant boundary it
      // belongs to, and needs no `SECURITY DEFINER` routine to do it.
      orgs = await this.prisma.organization.findMany({
        select: { id: true, slug: true },
      });
    } catch (err) {
      this.logger.warn(`provisional sweep discovery failed: ${(err as Error).message}`);
      return;
    }

    for (const org of orgs) {
      try {
        await this.sweepOrg(org.id, org.slug, now);
      } catch (err) {
        // One organization's failure must not stop the others': a sweep that
        // aborts halfway leaves the remaining orgs' rooms open until the next
        // tick, and does so silently.
        this.logger.warn(
          `provisional sweep failed for ${org.slug}: ${(err as Error).message}`,
        );
      }
    }
  }

  private async sweepOrg(tenantId: string, slug: string, now: Date): Promise<void> {
    const markers = await withTenant(this.prisma, tenantId, (tx) =>
      tx.timelineEvent.findMany({
        where: {
          tenantId,
          type: EDGE_PROVISIONAL_EVENT,
          // The marker is never cleared, so without this the window fills with
          // the markers of incidents this sweep already archived and an older
          // still-pending one can be crowded out of `SWEEP_LIMIT` forever. A
          // null `status` is a pre-feature-040 projection and counts as open —
          // the same "err toward doing the work" reading the resolver uses, and
          // `archiveIfUncorroborated` re-checks the timeline regardless.
          incident: { OR: [{ status: null }, { status: { not: 'archived' } }] },
        },
        select: { incidentId: true, seq: true, payload: true },
        // Oldest first: the most overdue rooms are the ones that must not be
        // starved when there are more than `SWEEP_LIMIT` of them.
        orderBy: { occurredAt: 'asc' },
        take: SWEEP_LIMIT,
      }),
    );

    for (const marker of markers) {
      const payload = (marker.payload ?? {}) as Record<string, unknown>;
      const until = payload['provisionalUntil'];
      if (typeof until !== 'string') continue;
      const deadline = Date.parse(until);
      // An unparseable deadline is left alone rather than archived on a
      // fallback: guessing here would close a room on the strength of a
      // malformed field, which is the one outcome worse than leaving it open.
      if (Number.isNaN(deadline) || deadline > now.getTime()) continue;

      // Who opened this room. Excluded from corroboration below, so an engineer
      // re-joining their own provisional room never counts as a second signal
      // (#304 review). A marker written before that field existed yields
      // `undefined`, which degrades to the old sweep-actor-only rule.
      const declaredBy = payload['declaredBy'];

      try {
        await this.archiveIfUncorroborated(
          slug,
          marker.incidentId,
          Number(marker.seq),
          typeof declaredBy === 'string' ? declaredBy : undefined,
        );
      } catch (err) {
        // Same reasoning as the per-organization catch above, one level down:
        // one unarchivable incident must not strand every other expired room in
        // the same organization until the next tick.
        this.logger.warn(
          `provisional sweep failed for incident ${marker.incidentId} in ${slug}: ${(err as Error).message}`,
        );
      }
    }
  }

  /**
   * Re-read the timeline and archive only if it still shows nothing since the
   * marker.
   *
   * The check is re-done here, immediately before the append, rather than being
   * carried over from the query above — between the two, a second signal may
   * have landed, and the whole contract of this sweep is that it never closes a
   * room somebody is in.
   */
  private async archiveIfUncorroborated(
    slug: string,
    incidentId: string,
    markerSeq: number,
    declaredBy?: string,
  ): Promise<void> {
    for (let attempt = 0; attempt < APPEND_ATTEMPTS; attempt++) {
      const timeline = await this.incidents.getTimeline(slug, incidentId);

      if (
        timeline.some(
          (e) =>
            e.type === 'status.changed' &&
            (e.payload as Record<string, unknown> | undefined)?.['status'] ===
              'archived',
        )
      ) {
        return; // already archived — by an earlier sweep, a replica, or a human
      }
      if (hasSecondSignal(timeline, markerSeq, declaredBy)) {
        this.logger.debug(
          `provisional incident ${incidentId} corroborated — left open`,
        );
        return;
      }

      const expectedSeq = timeline.length
        ? Math.max(...timeline.map((e) => e.seq ?? 0)) + 1
        : 0;
      try {
        await this.incidents.appendEvent(
          slug,
          incidentId,
          {
            type: 'status.changed',
            expectedSeq,
            payload: {
              status: 'archived',
              reason: PROVISIONAL_EXPIRED_REASON,
            },
          },
          PROVISIONAL_SWEEP_ACTOR,
        );
        this.logger.log(
          `provisional incident ${incidentId} archived (uncorroborated)`,
        );
        return;
      } catch (e) {
        // A conflict means somebody else appended first. Loop: the re-read at
        // the top will now see whatever they wrote, and if that was a real
        // event this incident is corroborated and must NOT be archived.
        if (e instanceof ConflictException) continue;
        throw e;
      }
    }
    this.logger.warn(
      `provisional incident ${incidentId} not archived after ${APPEND_ATTEMPTS} attempts`,
    );
  }
}
