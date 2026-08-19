// oncall-handoff-sweep.service.ts — the durable half of handoff awareness
// (story #213, epic #193 P0-3). Mirrors `../edge/provisional-sweep.service.ts`
// exactly: the trigger is the ABSENCE of a further check between resolutions,
// and nothing publishes absence, so a timer is the honest mechanism (same
// reasoning that file's header gives). The live "hands off in NN minutes"
// warning does NOT need this sweep — it is `now` vs. a resolution's
// `current.endsAt`, computable at read time (`OnCallService.getScheduleResolution`).
// This sweep exists ONLY so a boundary that passes while nobody has the room
// open still produces a durable, once-only `oncall.handoff.occurred` record
// (FR-006/FR-007) — a browser tab is not an auditable actor for an
// event-sourced fact.
//
// MULTI-REPLICA (Principle III): `appendHandoffIfAbsent` re-checks the
// idempotency key INSIDE its OCC retry loop (mirrors `appendAckIfAbsent`), so N
// replicas ticking on the same boundary produce exactly one record — the same
// documented posture `provisional-sweep.service.ts`/`selfmon-reconcile.service.ts`/
// `slo-evaluator.service.ts` already take.
import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService, withTenant } from '@landfall/persistence';
import { ONCALL_EVENT_TYPES, handoffIdempotencyKey } from '@landfall/oncall';
import { IntegrationsService } from '../integrations/integrations.service';
import { OnCallService } from './oncall.service';

/** Incidents with an `oncall.schedule.resolved` event, examined per organization
 * per sweep tick. */
const SWEEP_LIMIT = 200;

@Injectable()
export class OnCallHandoffSweepService {
  private readonly logger = new Logger(OnCallHandoffSweepService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly integrations: IntegrationsService,
    private readonly oncall: OnCallService,
  ) {}

  @Cron(CronExpression.EVERY_10_MINUTES)
  async sweep(now: Date = new Date()): Promise<void> {
    let orgs: Array<{ id: string; slug: string }>;
    try {
      // Org-first discovery, same reasoning as `provisional-sweep.service.ts`:
      // `timeline_events` is tenant-scoped and RLS-protected, so there is no
      // correct way to scan it across tenants from application code.
      orgs = await this.prisma.organization.findMany({ select: { id: true, slug: true } });
    } catch (err) {
      this.logger.warn(`oncall handoff sweep discovery failed: ${(err as Error).message}`);
      return;
    }

    for (const org of orgs) {
      try {
        // Skip an org with no default escalation policy configured (FR-012) —
        // it has nothing this feature could have appended, so the timeline
        // query below would always come back empty; this saves it.
        const policyIds = await this.integrations.pagerDutyDefaultEscalationPolicyIds(org.slug).catch(() => undefined);
        if (!policyIds || policyIds.length === 0) continue;
        await this.sweepOrg(org.id, org.slug, now);
      } catch (err) {
        // One organization's failure must not stop the others' (same posture
        // as every other cross-tenant sweep in this codebase).
        this.logger.warn(`oncall handoff sweep failed for ${org.slug}: ${(err as Error).message}`);
      }
    }
  }

  private async sweepOrg(tenantId: string, slug: string, now: Date): Promise<void> {
    const markers = await withTenant(this.prisma, tenantId, (tx) =>
      tx.timelineEvent.findMany({
        where: {
          tenantId,
          type: ONCALL_EVENT_TYPES.scheduleResolved,
          // Same "err toward doing the work" reading `provisional-sweep.service.ts`
          // uses for a pre-projection null status.
          incident: { OR: [{ status: null }, { status: { notIn: ['resolved', 'closed'] } }] },
        },
        select: { incidentId: true },
        distinct: ['incidentId'],
        orderBy: { occurredAt: 'asc' },
        take: SWEEP_LIMIT,
      }),
    );

    for (const marker of markers) {
      try {
        await this.sweepIncident(slug, marker.incidentId, now);
      } catch (err) {
        this.logger.warn(`oncall handoff sweep failed for incident ${marker.incidentId} in ${slug}: ${(err as Error).message}`);
      }
    }
  }

  /**
   * Re-check ONE incident's already-recorded schedule resolution (not a fresh
   * live PagerDuty read — the room's own on-demand resolve owns keeping that
   * current; this sweep's only job is noticing a recorded boundary has passed)
   * and record the handoff if it has, and if the incident is still open
   * (FR-007 — no handoff is recorded for an incident that closed first).
   */
  private async sweepIncident(slug: string, incidentId: string, now: Date): Promise<void> {
    const isOpen = await this.oncall.incidentIsOpen(slug, incidentId);
    if (!isOpen) return;

    const { resolution } = await this.oncall.getScheduleResolution(slug, incidentId);
    if (resolution.outcome !== 'resolved' || !resolution.current || !resolution.next) return;

    const endsAtMs = Date.parse(resolution.current.endsAt);
    // An unparseable or still-future boundary is left alone — same "guessing is
    // worse than waiting" posture `provisional-sweep.service.ts` takes for a
    // malformed deadline.
    if (!Number.isFinite(endsAtMs) || endsAtMs > now.getTime()) return;

    const outgoing = resolution.current.responders[0];
    const incoming = resolution.next.responders[0];
    if (!outgoing || !incoming) return;

    const handoffAt = resolution.current.endsAt;
    const idempotencyKey = handoffIdempotencyKey(incidentId, resolution.scheduleRef, handoffAt);
    const { recorded } = await this.oncall.appendHandoffIfAbsent(slug, incidentId, {
      scheduleRef: resolution.scheduleRef,
      outgoingResponderId: outgoing.responderId,
      outgoingDisplayName: outgoing.displayName,
      incomingResponderId: incoming.responderId,
      incomingDisplayName: incoming.displayName,
      handoffAt,
      sourceLookupSeq: resolution.lookupSeq,
      idempotencyKey,
    });
    if (recorded) {
      this.logger.log(`oncall handoff recorded for incident ${incidentId} in ${slug}: ${outgoing.displayName} -> ${incoming.displayName}`);
    }
  }
}
