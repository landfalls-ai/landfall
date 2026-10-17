// catch-up-resolve.listener.ts: the resolve summary's trigger
// (specs/20261017-103618-handoff-brief, research R5). Modelled on
// `signals/incident-resolve-revocation.listener.ts`: subscribe to
// `landfall.events.*.incident.*`, react to a `status.changed` into a
// resolved-like status (the five-status `DEFAULT_RESOLVED_STATUSES`, the
// resolve-email precedent, so `mitigated` counts).
//
// Only a person's resolve posts a summary (`actorType !== 'system'`): a
// system-written status change (a provider's auto-resolve) is not someone
// closing the incident. The bus filter here is cheap and approximate;
// `CatchUpService` re-reads the timeline, finds the status change the event
// describes (the bus `seq` is the outbox's own counter, not the timeline seq)
// and confirms that it really is a transition before writing anything.
//
// MULTI-REPLICA: every replica running `reactors` receives every event, which
// is why the summary dedupes on the timeline (the room post's own record, the
// channel post's keyed draft), never on this listener having run.
//
// Known limitation (research R5): bus delivery is at-most-once, so a resolve
// that lands while no reactor is subscribed posts no summary. The channel
// mirror and org memory accept the same.
import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { EVENT_BUS, type DomainEvent, type EventBus } from '@landfall/events';
import { DEFAULT_RESOLVED_STATUSES } from '@landfall/org-metrics';
import { PrismaService, orgByTenantId } from '@landfall/persistence';
import { CatchUpService } from './catch-up.service';

const INCIDENT_SUBJECT = 'landfall.events.*.incident.*';
const RESOLVED_STATUSES = new Set(DEFAULT_RESOLVED_STATUSES);

@Injectable()
export class CatchUpResolveListener implements OnModuleInit {
  private readonly logger = new Logger(CatchUpResolveListener.name);

  constructor(
    private readonly config: AppConfigService,
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    private readonly prisma: PrismaService,
    private readonly catchUp: CatchUpService,
  ) {}

  async onModuleInit(): Promise<void> {
    // Same three-way BACKGROUND_ROLES semantics as the other reactors: unset is
    // legacy (run here), 'none' means the background worker owns it.
    if (!this.config.runsBackgroundRole('reactors')) {
      this.logger.log('catch-up resolve summary left to the background-worker (BACKGROUND_ROLES)');
      return;
    }
    try {
      await this.bus.subscribe(INCIDENT_SUBJECT, (e) => this.onEvent(e));
      this.logger.log(`catch-up resolve summary listening on ${INCIDENT_SUBJECT}`);
    } catch (err) {
      this.logger.warn(`catch-up resolve summary subscribe failed (continuing without it): ${(err as Error).message}`);
    }
  }

  /** Exposed for tests; the bus calls it through the subscription. */
  async onEvent(event: DomainEvent): Promise<void> {
    try {
      if (!event?.streamKey?.startsWith('incident:')) return;
      if (event.type !== 'status.changed') return;
      if (event.actorType === 'system') return;
      const status = String((event.payload as Record<string, unknown> | null)?.['status'] ?? '');
      if (!RESOLVED_STATUSES.has(status.toLowerCase())) return;

      const incidentId = event.streamKey.slice('incident:'.length);
      const slug = await this.slugForTenant(event.tenantId);
      if (!slug) return;
      // Not `event.seq`: that is the outbox's stream counter, not the timeline
      // seq. The service locates the change by its time and status.
      await this.catchUp.postResolveSummaryForEvent(slug, incidentId, { status, occurredAt: event.occurredAt });
    } catch (err) {
      // Best-effort: a failed summary never blocks or reverts the resolve.
      this.logger.warn(`catch-up resolve summary failed: ${(err as Error).message}`);
    }
  }

  private async slugForTenant(tenantId: string): Promise<string | null> {
    // A bare by-id read matches zero rows under FORCE RLS (#1303 class).
    const org = await orgByTenantId(this.prisma, tenantId, { slug: true });
    return org?.slug ?? null;
  }
}
