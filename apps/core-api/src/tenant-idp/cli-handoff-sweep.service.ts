// cli-handoff-sweep.service.ts — feature 105 follow-up.
//
// `cli_handoff_grants` rows are tiny (a nonce hash + a few claim strings) and
// short-lived (5-minute TTL) — but nothing ever DELETES a consumed or expired
// one, so left alone the table grows without bound as more people run
// `landfall login` over months. Mirrors `McpSweepService`'s exact shape
// (feature 042) for the identical class of problem: a short-lived,
// single-use, auth-adjacent row that outlives its own usefulness the moment
// it's consumed or its TTL passes.
//
// `ScheduleModule.forRoot()` was previously only ever imported inside
// `McpGatewayModule`'s `MCP_GATEWAY_ENABLED`-gated branch — fine for that
// module's OWN sweep, but this table's owning module (`TenantIdpModule`) is
// always mounted, unconditionally, unlike the optional MCP gateway. Tying
// this cron to that flag would mean grants silently never get swept on any
// deployment that runs with the gateway off. `TenantIdpModule` now imports
// `ScheduleModule.forRoot()` itself too — importing it from more than one
// module is the standard, documented-safe NestJS pattern for a `@Global()`
// dynamic module (the same way `ConfigModule.forRoot()` is imported from
// wherever it's needed without every caller coordinating).
import { AppConfigService } from '@landfall/config';
import { Injectable, Logger } from '@nestjs/common';
import { CronExpression } from '@nestjs/schedule';
import { ScheduledJobProvider, type ScheduledJob } from '@landfall/observability';
import { PrismaService } from '@landfall/persistence';

@ScheduledJobProvider()
@Injectable()
export class CliHandoffSweepService implements ScheduledJob {
  // pluggable-core US2 (research R11): this service IS its scheduled job. The
  // registry discovers it, gates it on BACKGROUND_ROLES ownership, and runs it
  // under a distributed lock; the cron expression is unchanged from the @Cron
  // decorator it replaces.
  readonly name = 'tenant-idp-cli-handoff-sweep';
  readonly cron = CronExpression.EVERY_DAY_AT_4AM;
  readonly ownedBy = 'sweeps' as const;
  run(): Promise<void> {
    return this.sweep();
  }

  private readonly logger = new Logger(CliHandoffSweepService.name);

  constructor(
    // Kept as a constructor parameter so the injection order (and every spec's
    // positional fake) is unchanged; its only reader was the BACKGROUND_ROLES guard,
    // which now lives in ScheduledJobRegistry (pluggable-core US2).
    _config: AppConfigService,
    private readonly prisma: PrismaService,
  ) {}
  async sweep(): Promise<void> {
    // 20260825-service-extraction-roadmap US4: role-gated — an unset
    // BACKGROUND_ROLES means legacy (tick here exactly as before); 'none'
    // means the background-worker owns this sweep (spec FR-010/FR-011).
    // Ownership (BACKGROUND_ROLES) and the cross-process lock are enforced by
    // ScheduledJobRegistry (pluggable-core US2); this method itself is unguarded
    // so an operator can fire it through the registry or a test can call it.
    const now = new Date();

    const grants = await this.prisma.cliHandoffGrant.deleteMany({
      where: { OR: [{ expiresAt: { lte: now } }, { consumedAt: { not: null } }] },
    });

    if (grants.count > 0) {
      this.logger.log(`swept ${grants.count} spent or expired CLI handoff grant(s)`);
    }
  }
}
