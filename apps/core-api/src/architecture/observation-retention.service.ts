// observation-retention.service.ts — 20260825-architecture-auto-mapping (T037).
//
// A 90-day default retention sweep for `Observation` rows (senior design review S6, research
// R18), modeled directly on `VoiceRetentionService`'s shape: a `ScheduledJob` (`ownedBy:
// 'sweeps'`), SECURITY DEFINER tenant enumeration (`landfall_list_tenants_with_expired_
// observations`, migration 0058 — RLS is enforced, not bypassed, so a bare cross-tenant query
// would return zero rows, not all rows) + per-tenant `withTenant` re-entry, a single hard
// delete (an `Observation` has no independent value once expired — nothing references its
// bytes directly the way `VoiceRecording`'s does; data-model.md §2a's documented trade-off: a
// live attestation MAY reference an expired observationId, owned by the sibling feature's
// display logic, not by this table).
import { Injectable, Logger } from '@nestjs/common';
import { CronExpression } from '@nestjs/schedule';
import { ScheduledJobProvider, type ScheduledJob } from '@landfall/observability';
import { Prisma, PrismaService, withTenant } from '@landfall/persistence';

const UNDEFINED_FUNCTION = '42883';
function isUndefinedFunction(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    (error.meta as { code?: string } | undefined)?.code === UNDEFINED_FUNCTION
  );
}

@ScheduledJobProvider()
@Injectable()
export class ObservationRetentionService implements ScheduledJob {
  readonly name = 'architecture-observation-retention-sweep';
  readonly cron = CronExpression.EVERY_DAY_AT_1AM;
  readonly ownedBy = 'sweeps' as const;

  private readonly logger = new Logger(ObservationRetentionService.name);

  constructor(private readonly prisma: PrismaService) {}

  run(): Promise<void> {
    return this.sweep().then(() => undefined);
  }

  async sweep(now: Date = new Date()): Promise<{ tenantsSwept: number; observationsDeleted: number }> {
    const tenantIds = await this.listTenantsWithExpiredObservations(now);
    let observationsDeleted = 0;
    for (const tenantId of tenantIds) {
      try {
        const { count } = await withTenant(this.prisma, tenantId, (tx) =>
          tx.observation.deleteMany({ where: { tenantId, expiresAt: { lte: now } } }),
        );
        observationsDeleted += count;
      } catch (e) {
        // Principle III: one organization's failure never aborts the sweep for the rest.
        this.logger.error(`observation retention sweep failed for tenant ${tenantId}: ${(e as Error).message}`);
      }
    }
    return { tenantsSwept: tenantIds.length, observationsDeleted };
  }

  /** `expiresAt` is computed at write time by every Observation-writing call site
   * (`createdAt + OBSERVATION_RETENTION_DAYS`, AwsInferenceService/GithubInferenceService's own
   * `recordObservation` helpers) — this sweep only reads the already-stamped column, via the
   * SECURITY DEFINER function (RLS-safe cross-tenant discovery), falling back to a bare query
   * only in `db push`-only test/dev environments where the raw-SQL migration was never
   * applied (VoiceRetentionService's own convention). */
  private async listTenantsWithExpiredObservations(cutoff: Date): Promise<string[]> {
    try {
      const rows = await this.prisma.$queryRaw<Array<{ tenant_id: string }>>`
        SELECT * FROM landfall_list_tenants_with_expired_observations(${cutoff})
      `;
      return rows.map((r) => r.tenant_id);
    } catch (error) {
      if (!isUndefinedFunction(error)) throw error;
      const rows = await this.prisma.observation.findMany({
        where: { expiresAt: { lte: cutoff } },
        select: { tenantId: true },
        distinct: ['tenantId'],
      });
      return rows.map((r) => r.tenantId);
    }
  }
}
