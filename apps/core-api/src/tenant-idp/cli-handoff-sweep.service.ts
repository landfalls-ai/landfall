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
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '@landfall/persistence';

@Injectable()
export class CliHandoffSweepService {
  private readonly logger = new Logger(CliHandoffSweepService.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
  ) {}

  @Cron(CronExpression.EVERY_DAY_AT_4AM)
  async sweep(): Promise<void> {
    // 20260825-service-extraction-roadmap US4: role-gated — an unset
    // BACKGROUND_ROLES means legacy (tick here exactly as before); 'none'
    // means the background-worker owns this sweep (spec FR-010/FR-011).
    if (!this.config.runsBackgroundRole('sweeps')) return;
    const now = new Date();

    const grants = await this.prisma.cliHandoffGrant.deleteMany({
      where: { OR: [{ expiresAt: { lte: now } }, { consumedAt: { not: null } }] },
    });

    if (grants.count > 0) {
      this.logger.log(`swept ${grants.count} spent or expired CLI handoff grant(s)`);
    }
  }
}
