// buzz-delivery-sweep.service.ts — retries failed Buzz deliveries with backoff
// (feature 20260905-104436-buzz-acp-integration, research.md D11, FR-018).
//
// `comms.send` is at-most-once and a failed comms message is terminal, so a
// retry is a FRESH walk through the gate with the same content (the pipeline
// re-drafts under the standing approval). This sweep only finds what is due;
// the `claim()` under an advisory lock is what stops N replicas from retrying
// the same row at once — the `triggers.service.ts` pattern, not the
// escalation sweep's lock-free one, because a relay post is not idempotent.
//
// Tenant discovery reuses `landfall_list_open_incident_tenant_ids()` (migration
// 0045). The integration-test harness applies the schema with `prisma db push`
// and never runs migration SQL, so — exactly like `EscalationSweepService` —
// `sweepTenant()` is public for tests and `sweep()` tolerates the function
// being absent.
import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { AppConfigService } from '@landfall/config';
import { orgByTenantId, PrismaService } from '@landfall/persistence';
import { BuzzDeliveryRepository, ABANDON_AFTER_MS } from './buzz-delivery.repository';
import { BuzzPostPipeline } from './buzz-post.pipeline';

export const BUZZ_SWEEP_CRON = '*/30 * * * * *';

@Injectable()
export class BuzzDeliverySweepService {
  private readonly logger = new Logger(BuzzDeliverySweepService.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
    private readonly deliveries: BuzzDeliveryRepository,
    private readonly pipeline: BuzzPostPipeline,
  ) {}

  @Cron(BUZZ_SWEEP_CRON)
  async sweep(): Promise<void> {
    if (!this.config.runsBackgroundRole('sweeps')) return;
    let tenantIds: Array<{ tenant_id: string }> = [];
    try {
      tenantIds = await this.prisma.$queryRaw<Array<{ tenant_id: string }>>`SELECT * FROM landfall_list_open_incident_tenant_ids()`;
    } catch (e) {
      this.logger.debug(`buzz sweep: tenant discovery unavailable (${(e as Error).message})`);
      return;
    }
    for (const { tenant_id: tenantId } of tenantIds) {
      try {
        await this.sweepTenant(tenantId);
      } catch (e) {
        this.logger.error(`buzz sweep failed for tenant ${tenantId}: ${(e as Error).message}`);
      }
    }
  }

  /** One tenant's due retries. Returns what happened per row, for tests. */
  async sweepTenant(tenantId: string): Promise<Array<{ id: string; outcome: string }>> {
    const slug = await this.slugForTenant(tenantId);
    if (!slug) return [];
    const due = await this.deliveries.due(tenantId);
    const out: Array<{ id: string; outcome: string }> = [];
    for (const row of due) {
      if (Date.now() - row.createdAt.getTime() > ABANDON_AFTER_MS) {
        await this.deliveries.markAbandoned(tenantId, row.id, 'retry budget exhausted (24h)');
        out.push({ id: row.id, outcome: 'abandoned' });
        continue;
      }
      const claimed = await this.deliveries.claim(tenantId, row.id);
      if (!claimed) {
        out.push({ id: row.id, outcome: 'claimed-elsewhere' });
        continue;
      }
      const outcome = await this.pipeline.retry(slug, claimed);
      out.push({ id: row.id, outcome });
    }
    return out;
  }

  private async slugForTenant(tenantId: string): Promise<string | null> {
    const org = await orgByTenantId(this.prisma, tenantId, { slug: true });
    return org?.slug ?? null;
  }
}
