// mcp-sweep.service.ts — housekeeping for the authorization-server tables
// (feature 042, T022a; FR-007).
//
// Two things accumulate on a public registration endpoint and neither should:
//
//  • A REGISTRATION NOBODY EVER USED. Anyone can register; most registrations
//    will never see a human consent. Left alone the table grows until it hits
//    `MCP_DCR_MAX_CLIENTS` and registration fails closed for everyone — a
//    trivially cheap denial of service. Sweeping unused registrations is what
//    makes the cap a safety limit rather than a fuse.
//
//  • SPENT AND EXPIRED AUTHORIZATION CODES. Sixty-second rows; retaining them
//    keeps a digest of every consent that ever happened for no purpose.
//
// The predicate is in `oauth-clients.store.ts` as a pure function with its own
// test, because "sweep the old ones" quietly deleting a client a manager is
// actively using would break a working connection with no visible cause.

import { AppConfigService } from '@landfall/config';
import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '@landfall/persistence';

@Injectable()
export class McpSweepService {
  private readonly logger = new Logger(McpSweepService.name);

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

    // A client is swept only when it EXPIRED and was NEVER USED. `lastUsedAt`
    // being set is the whole protection — see `isSweepableClient`.
    const clients = await this.prisma.mcpOAuthClient.deleteMany({
      where: { lastUsedAt: null, expiresAt: { lte: now } },
    });

    const codes = await this.prisma.mcpAuthorizationCode.deleteMany({
      where: { OR: [{ expiresAt: { lte: now } }, { consumedAt: { not: null } }] },
    });

    if (clients.count > 0 || codes.count > 0) {
      this.logger.log(
        `swept ${clients.count} unused MCP client registration(s) and ${codes.count} spent authorization code(s)`,
      );
    }
  }
}
