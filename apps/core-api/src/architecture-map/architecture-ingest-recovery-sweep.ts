// architecture-ingest-recovery-sweep.ts — S2/R21 (senior design review):
// restart recovery for extraction. Ingestion runs on background-worker via a
// durable outbox consumer, not inline in core-api; a worker crash/restart
// mid-extraction leaves a status:'processing' row with no natural "next
// event" to retry on (unlike OrgMemoryExtractionService's own started/
// completed-marker idiom, which retries on the incident's next event). This
// sweep marks a stalled row 'failed' with a stated reason — a deliberately
// SIMPLER choice than blind re-enqueue, since a poison-pill document would
// otherwise crash-loop the worker; a human re-uploads to retry.
//
// Mirrors BuzzDeliverySweepService's shape exactly, including its own
// documented tolerance for the SECURITY DEFINER tenant-discovery function
// being absent under the integration-test harness's `prisma db push` schema
// application (which never runs migration SQL).
import { Injectable, Logger } from '@nestjs/common';
import { ScheduledJobProvider, type ScheduledJob } from '@landfall/observability';
import { AppConfigService } from '@landfall/config';
import { PrismaService, withTenant } from '@landfall/persistence';

export const ARCHITECTURE_INGEST_RECOVERY_SWEEP_CRON = '0 */6 * * *'; // every 6 hours

@ScheduledJobProvider()
@Injectable()
export class ArchitectureIngestRecoverySweep implements ScheduledJob {
  readonly name = 'architecture-ingest-recovery-sweep';
  readonly cron = ARCHITECTURE_INGEST_RECOVERY_SWEEP_CRON;
  readonly ownedBy = 'sweeps' as const;
  run(): Promise<void> {
    return this.sweep();
  }

  private readonly logger = new Logger(ArchitectureIngestRecoverySweep.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
  ) {}

  async sweep(): Promise<void> {
    const cutoff = new Date(Date.now() - this.config.architectureIngestAbandonAfterMs);
    let tenantIds: Array<{ tenant_id: string }> = [];
    try {
      tenantIds = await this.prisma.$queryRaw<Array<{ tenant_id: string }>>`
        SELECT * FROM landfall_list_stalled_architecture_source_tenant_ids(${cutoff}::timestamptz)`;
    } catch (e) {
      this.logger.debug(`architecture ingest recovery sweep: tenant discovery unavailable (${(e as Error).message})`);
      return;
    }
    for (const { tenant_id: tenantId } of tenantIds) {
      await this.sweepTenant(tenantId, cutoff);
    }
  }

  /** Public for tests (mirrors BuzzDeliverySweepService's own rationale). */
  async sweepTenant(tenantId: string, cutoff: Date): Promise<void> {
    const stalled = await withTenant(this.prisma, tenantId, (tx) =>
      tx.architectureSource.findMany({ where: { tenantId, status: 'processing', updatedAt: { lt: cutoff } } }),
    );
    for (const row of stalled) {
      await withTenant(this.prisma, tenantId, (tx) =>
        tx.architectureSource.update({
          where: { id: row.id },
          data: { status: 'failed', failureReason: 'processing did not complete within the expected window (worker restart or crash) — re-upload to retry' },
        }),
      );
    }
  }
}
