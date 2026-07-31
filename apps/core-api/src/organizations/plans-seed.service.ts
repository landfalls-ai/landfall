import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Prisma, PrismaService } from '@landfall/persistence';

/**
 * Idempotently seeds the minimal set of plans onboarding depends on so a new
 * organization can be placed on the default starter plan.
 *
 * TODO(US5): this overlaps the fuller billing/plan seeding owned by US5
 * (pricing tiers, Stripe price ids, complete feature-flag matrix). Keep this
 * minimal — just the plans US2 needs — and let US5 supersede it.
 */
@Injectable()
export class PlansSeedService implements OnModuleInit {
  private readonly logger = new Logger(PlansSeedService.name);

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit(): Promise<void> {
    await this.prisma.plan.upsert({
      where: { key: 'starter' },
      update: {},
      create: {
        key: 'starter',
        isDefaultStarter: true,
        seatLimit: 3,
        featureFlags: {} as Prisma.InputJsonValue,
      },
    });

    // Feature 043 (T094, operator decision 2026-08-01): the premium tier is
    // EXACTLY two capabilities — the per-tenant identity-provider connection
    // (`sso`) and SCIM provisioning (`scim`). Everything else in the product is
    // free, including organization creation, email+password auth, incidents and
    // the war room.
    //
    // `update` is non-empty here, unlike `starter` above: an existing `team`
    // row seeded before this feature carries only `{ sso: true }`, and would
    // otherwise never gain `scim`.
    const teamFlags = { sso: true, scim: true } as Prisma.InputJsonValue;
    await this.prisma.plan.upsert({
      where: { key: 'team' },
      update: { featureFlags: teamFlags },
      create: {
        key: 'team',
        seatLimit: 25,
        featureFlags: teamFlags,
      },
    });

    this.logger.log('Seeded default plans (starter, team)');
  }
}
