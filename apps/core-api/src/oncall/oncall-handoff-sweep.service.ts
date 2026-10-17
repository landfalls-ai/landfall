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
import { AppConfigService } from '@landfall/config';
import { Injectable, Logger } from '@nestjs/common';
import { CronExpression } from '@nestjs/schedule';
import { ScheduledJobProvider, type ScheduledJob } from '@landfall/observability';
import { PrismaService, orgByTenantId, withTenant } from '@landfall/persistence';
import { ONCALL_EVENT_TYPES, handoffIdempotencyKey } from '@landfall/oncall';
import { IntegrationsService } from '../integrations/integrations.service';
import { OnCallService } from './oncall.service';
import { CatchUpService } from './catch-up.service';

/** Incidents with an `oncall.schedule.resolved` event, examined per organization
 * per sweep tick. */
const SWEEP_LIMIT = 200;

@ScheduledJobProvider()
@Injectable()
export class OnCallHandoffSweepService implements ScheduledJob {
  // pluggable-core US2 (research R11): this service IS its scheduled job. The
  // registry discovers it, gates it on BACKGROUND_ROLES ownership, and runs it
  // under a distributed lock; the cron expression is unchanged from the @Cron
  // decorator it replaces.
  readonly name = 'oncall-handoff-sweep';
  readonly cron = CronExpression.EVERY_10_MINUTES;
  readonly ownedBy = 'sweeps' as const;
  run(): Promise<void> {
    return this.sweep();
  }

  private readonly logger = new Logger(OnCallHandoffSweepService.name);

  constructor(
    // Kept as a constructor parameter so the injection order (and every spec's
    // positional fake) is unchanged; its only reader was the BACKGROUND_ROLES guard,
    // which now lives in ScheduledJobRegistry (pluggable-core US2).
    _config: AppConfigService,
    private readonly prisma: PrismaService,
    private readonly integrations: IntegrationsService,
    private readonly oncall: OnCallService,
    // specs/20261017-103618-handoff-brief (R4): LAST, so every existing
    // positional construction only gains a trailing argument.
    private readonly catchUp: CatchUpService,
  ) {}
  async sweep(now: Date = new Date()): Promise<void> {
    // 20260825-service-extraction-roadmap US4: role-gated — an unset
    // BACKGROUND_ROLES means legacy (tick here exactly as before); 'none'
    // means the background-worker owns this sweep (spec FR-010/FR-011).
    // Ownership (BACKGROUND_ROLES) and the cross-process lock are enforced by
    // ScheduledJobRegistry (pluggable-core US2); this method itself is unguarded
    // so an operator can fire it through the registry or a test can call it.
    let orgs: Array<{ id: string; slug: string }>;
    try {
      // Tenant discovery through the SECURITY DEFINER enumerator (migration
      // 0078, specs/20261017-130858-native-oncall review #15). This used to be
      // a bare `organization.findMany()`, which under the app role with FORCE
      // RLS and no tenant set returns no rows, so the sweep found nobody. The
      // function names only tenants with an open incident that has a recorded
      // schedule resolution; each read after it re-enters RLS per tenant.
      const tenantIds = await this.prisma.$queryRaw<Array<{ tenant_id: string }>>`
        SELECT * FROM landfall_list_oncall_handoff_tenant_ids()
      `;
      orgs = [];
      for (const { tenant_id: id } of tenantIds) {
        const org = await orgByTenantId(this.prisma, id, { slug: true });
        if (org?.slug) orgs.push({ id, slug: org.slug });
      }
    } catch (err) {
      this.logger.warn(`oncall handoff sweep discovery failed: ${(err as Error).message}`);
      return;
    }

    for (const org of orgs) {
      try {
        // Skip an org with no default escalation policy configured (FR-012) —
        // it has nothing this feature could have appended, so the timeline
        // query below would always come back empty; this saves it.
        // pluggable-core US4: through the tenant's on-call READ port; a tenant
        // with no usable provider reads as "no default" and is skipped.
        const policyIds = await this.integrations
          .onCallReadPort(org.slug)
          .then((port) => port.defaultEscalationPolicyIds())
          .catch(() => undefined);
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
      // The handoff brief (research R4): every tick, whatever the handoff
      // check above concluded, so a handoff recorded on an earlier tick (or
      // by a replica that crashed before briefing it) is still briefed. Its
      // own try: a brief failure never breaks the sweep.
      try {
        await this.catchUp.deliverPendingHandoffBriefs(slug, marker.incidentId, now);
      } catch (err) {
        this.logger.warn(`handoff brief delivery failed for incident ${marker.incidentId} in ${slug}: ${(err as Error).message}`);
      }
    }
  }

  /**
   * Re-check ONE incident's already-recorded schedule resolution against `now`,
   * and if its current shift's boundary has passed, RE-RESOLVE LIVE (a real
   * PagerDuty read via `OnCallService.resolveSchedule`, same call the room's own
   * mount makes) to learn who is actually on call now, and record the handoff.
   *
   * PR review finding, fixed here: the room only refreshes the recorded snapshot
   * on mount (no polling), so relying solely on that stale snapshot's `next`
   * field meant this sweep could only ever notice the FIRST boundary after
   * whatever a human last opened the room to — a second boundary crossing later
   * in a long-open incident's life (Alice→Bob, then Bob→Carol) was silently
   * never recorded, contradicting FR-006/spec.md Edge Case #5. Re-resolving
   * live on every tick where the previously-recorded boundary has passed means
   * each tick's "before" state is whatever the PREVIOUS tick (or the room)
   * actually recorded, not a single memoized first snapshot — so a long-open
   * incident's rotation is followed one boundary at a time, tick after tick,
   * for as long as the incident stays open.
   *
   * (Residual, honestly recorded limitation: if MORE than one boundary passes
   * between two consecutive sweep ticks — e.g. an unusually short rotation
   * against the default 10-minute cadence — only the transition from the last
   * recorded state to the current live state is recorded; an intermediate
   * hop in between is not separately reconstructed. `ScheduleResolution` only
   * ever carries one level of lookahead, `current`/`next`, so there is no
   * "next after next" to chain through without a live read at each step, which
   * is exactly what this fix now does at the cadence the cron runs.)
   */
  private async sweepIncident(slug: string, incidentId: string, now: Date): Promise<void> {
    // `isOpen` is public on `OnCallService` (widened by sibling PR #191 for
    // `EscalationSweepService`'s own use) — reuse it directly rather than
    // keeping this feature's own redundant `incidentIsOpen()` wrapper.
    const isOpen = await this.oncall.isOpen(slug, incidentId);
    if (!isOpen) return;

    const before = await this.oncall.getScheduleResolution(slug, incidentId);
    if (before.resolution.outcome !== 'resolved' || !before.resolution.current) return;

    const endsAtMs = Date.parse(before.resolution.current.endsAt);
    // An unparseable or still-future boundary is left alone — same "guessing is
    // worse than waiting" posture `provisional-sweep.service.ts` takes for a
    // malformed deadline.
    if (!Number.isFinite(endsAtMs) || endsAtMs > now.getTime()) return;

    const outgoing = before.resolution.current.responders[0];
    if (!outgoing) return;

    // The boundary has passed — re-resolve LIVE to see who is on call now
    // (never trust `before.resolution.next`: PagerDuty is the source of truth
    // for who is actually on shift at this instant, not a memoized guess).
    const after = await this.oncall.resolveSchedule(slug, incidentId);
    const incoming = after.current?.responders[0];
    if (!incoming) return;

    const handoffAt = before.resolution.current.endsAt;
    const idempotencyKey = handoffIdempotencyKey(incidentId, before.resolution.scheduleRef, handoffAt);
    const { recorded } = await this.oncall.appendHandoffIfAbsent(slug, incidentId, {
      scheduleRef: before.resolution.scheduleRef,
      outgoingResponderId: outgoing.responderId,
      outgoingDisplayName: outgoing.displayName,
      incomingResponderId: incoming.responderId,
      incomingDisplayName: incoming.displayName,
      handoffAt,
      sourceLookupSeq: before.resolution.lookupSeq,
      idempotencyKey,
    });
    if (recorded) {
      this.logger.log(`oncall handoff recorded for incident ${incidentId} in ${slug}: ${outgoing.displayName} -> ${incoming.displayName}`);
    }
  }
}
