// demo-seed.service.ts — feature 036 US1: seeds the ONE first-run guided demo
// incident (022's cloudfront-5xx root-cause chain, tagged synthetic at the
// event level per FR-002) on org creation, and plants the matching CTF flags
// into the hosted LocalStack. Best-effort and idempotent (FR-001): a seed
// failure — or a retried/duplicate call — must never break org creation or
// produce a second demo incident.
import { Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { PrismaService, withTenant } from '@landfall/persistence';
import { plantCtfFlags } from '@landfall/simulation';
import { IncidentsService } from '../incidents/incidents.service';

/** The single scenario the guided demo always seeds (spec's resolved Decision 4). */
const DEMO_SCENARIO = 'cloudfront-5xx';

@Injectable()
export class DemoSeedService {
  private readonly logger = new Logger(DemoSeedService.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
    private readonly incidents: IncidentsService,
  ) {}

  /**
   * Seeds the tenant's first-run guided demo. Disabled by default (FR-008,
   * `FIRST_RUN_DEMO_ENABLED`); fire-and-forget from the caller's perspective —
   * every failure is caught and logged here, never rethrown.
   */
  async seedFirstRunDemo(slug: string, tenantId: string, actorUserId: string): Promise<void> {
    if (!this.config.firstRunDemoEnabled) return;
    try {
      if (await this.hasSyntheticIncident(tenantId)) {
        this.logger.debug(`first-run demo already seeded for ${slug}, skipping`);
        return;
      }

      const incident = await this.incidents.create(slug, actorUserId);
      await this.incidents.appendEvent(
        slug,
        incident.id,
        {
          type: 'demo.marked',
          expectedSeq: 0,
          payload: { synthetic: true, scenario: DEMO_SCENARIO },
        },
        actorUserId,
      );
      await plantCtfFlags(this.config.demoAws, Date.now());
      this.logger.log(`first-run demo seeded for ${slug}: incident ${incident.id}`);
    } catch (err) {
      this.logger.warn(`first-run demo seed skipped for ${slug}: ${(err as Error).message}`);
    }
  }

  /** FR-001 idempotency check: has this tenant already been seeded? */
  private async hasSyntheticIncident(tenantId: string): Promise<boolean> {
    return (await this.findDemoIncidentId(tenantId)) !== null;
  }

  /**
   * The tenant's demo incident id, if it has been seeded; `null` otherwise.
   * Explicitly filters on `tenantId` rather than relying on RLS alone — RLS is
   * only enforced when the app connects as the non-superuser `landfall_app`
   * role (migration 0006); until every environment's DATABASE_URL is switched
   * over, a superuser connection bypasses it entirely and an unfiltered query
   * here would leak another tenant's demo incident id.
   */
  async findDemoIncidentId(tenantId: string): Promise<string | null> {
    const event = await withTenant(this.prisma, tenantId, (tx) =>
      tx.timelineEvent.findFirst({ where: { type: 'demo.marked', tenantId }, select: { incidentId: true } }),
    );
    return event?.incidentId ?? null;
  }
}
