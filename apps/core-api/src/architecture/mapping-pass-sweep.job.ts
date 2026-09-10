// mapping-pass-sweep.job.ts — 20260825-architecture-auto-mapping (T021).
//
// The `scheduled` trigger (FR-013's "every 24 hours by default"). Registered via
// `@ScheduledJobProvider()`, `ownedBy: 'sweeps'` — `ScheduledJobRegistry` only runs it in a
// process where `runsBackgroundRole('sweeps')` is true (background-worker), so `runOne()`
// below is already correct-by-construction to only ever fire there
// (contracts/mapping-pass-lifecycle.md's "Process boundary").
//
// Tenant enumeration goes through the SECURITY DEFINER `landfall_list_mappable_tenant_ids()`
// function (data-model.md §1a, research R14, migration 0058), with the same
// `isUndefinedFunction` fallback `VoiceRetentionService.listExpiringTenantIds` uses for
// `db push`-only test/dev environments.
import { Injectable, Logger } from '@nestjs/common';
import { CronExpression } from '@nestjs/schedule';
import { ScheduledJobProvider, type ScheduledJob } from '@landfall/observability';
import { Prisma, PrismaService } from '@landfall/persistence';
import { MappingPassService } from './mapping-pass.service';

const UNDEFINED_FUNCTION = '42883';
function isUndefinedFunction(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    (error.meta as { code?: string } | undefined)?.code === UNDEFINED_FUNCTION
  );
}

@ScheduledJobProvider()
@Injectable()
export class MappingPassSweepJob implements ScheduledJob {
  readonly name = 'architecture-mapping-sweep';
  readonly cron = CronExpression.EVERY_DAY_AT_MIDNIGHT;
  readonly ownedBy = 'sweeps' as const;

  private readonly logger = new Logger(MappingPassSweepJob.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mappingPass: MappingPassService,
  ) {}

  run(): Promise<void> {
    return this.sweep();
  }

  async sweep(): Promise<void> {
    const tenantIds = await this.listMappableTenantIds();
    for (const tenantId of tenantIds) {
      try {
        await this.mappingPass.runOne(tenantId, 'scheduled');
      } catch (e) {
        // Principle III: one organization's failure never aborts the sweep for the rest.
        this.logger.error(`architecture mapping sweep failed for tenant ${tenantId}: ${(e as Error).message}`);
      }
    }
  }

  private async listMappableTenantIds(): Promise<string[]> {
    try {
      const rows = await this.prisma.$queryRaw<Array<{ tenant_id: string }>>`
        SELECT * FROM landfall_list_mappable_tenant_ids()
      `;
      return rows.map((r) => r.tenant_id);
    } catch (error) {
      if (!isUndefinedFunction(error)) throw error;
      // db push / local / CI: the raw-SQL migration was never applied. RLS enforcement
      // differs there (superuser), so a bare cross-tenant query is safe ONLY in that path —
      // never assumed safe against a real deployment (VoiceRetentionService's own convention).
      const rows = await this.prisma.integrationConfig.findMany({
        where: { integrationId: { in: ['aws', 'github'] }, configured: true },
        select: { tenantId: true },
        distinct: ['tenantId'],
      });
      return rows.map((r) => r.tenantId);
    }
  }
}
