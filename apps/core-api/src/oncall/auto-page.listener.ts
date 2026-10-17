// auto-page.listener.ts — the instant path of routing and automatic paging
// (specs/20261017-oncall-routing-autopage, review 1). Modelled on
// `catch-up-resolve.listener.ts`: subscribe to `landfall.events.*.incident.*`
// and react to `severity.proposed`, which every ingest path appends at seq 1
// right after the alert. `AutoPageService.route` re-reads the timeline and
// checks the seed is complete before it writes anything.
//
// MULTI-REPLICA: every replica running `reactors` receives every event; the
// decision row's unique `(tenant_id, incident_id)`, claimed under an advisory
// lock, is what makes that safe, never this listener having run.
//
// Bus delivery is at-most-once: a missed event is caught by the backstop in
// the escalation sweep within two minutes (FR-012).
import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { EVENT_BUS, type DomainEvent, type EventBus } from '@landfall/events';
import { PrismaService, orgByTenantId } from '@landfall/persistence';
import { AutoPageService } from './auto-page.service';

const INCIDENT_SUBJECT = 'landfall.events.*.incident.*';

@Injectable()
export class AutoPageListener implements OnModuleInit {
  private readonly logger = new Logger(AutoPageListener.name);

  constructor(
    private readonly config: AppConfigService,
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    private readonly prisma: PrismaService,
    private readonly autoPage: AutoPageService,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!this.config.runsBackgroundRole('reactors')) {
      this.logger.log('routing and automatic paging left to the background-worker (BACKGROUND_ROLES)');
      return;
    }
    try {
      await this.bus.subscribe(INCIDENT_SUBJECT, (e) => this.onEvent(e));
      this.logger.log(`routing and automatic paging listening on ${INCIDENT_SUBJECT}`);
    } catch (err) {
      this.logger.warn(`routing subscribe failed (the backstop still routes): ${(err as Error).message}`);
    }
  }

  /** Exposed for tests; the bus calls it through the subscription. */
  async onEvent(event: DomainEvent): Promise<void> {
    try {
      if (!event?.streamKey?.startsWith('incident:')) return;
      if (event.type !== 'severity.proposed') return;
      const incidentId = event.streamKey.slice('incident:'.length);
      const org = await orgByTenantId(this.prisma, event.tenantId, { slug: true });
      if (!org?.slug) return;
      await this.autoPage.route(event.tenantId, org.slug, incidentId, 'reactor');
    } catch (err) {
      // Best-effort: the backstop picks up anything this misses.
      this.logger.warn(`routing reaction failed: ${(err as Error).message}`);
    }
  }
}
