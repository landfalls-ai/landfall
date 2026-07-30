import {
  Body,
  Controller,
  HttpCode,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  CreateOrganizationSchema,
  MagicLinkRequestSchema,
  MagicLinkVerifySchema,
  type CreateOrganization,
  type MagicLinkRequest,
  type MagicLinkVerify,
  type Organization,
  type VerifyResult,
} from '@landfall/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AppConfigService } from '@landfall/config';
import { OrganizationsService } from '../organizations/organizations.service';
import { IncidentsService } from '../incidents/incidents.service';
import { MagicLinkService } from './magic-link.service';
import { SessionAuthGuard, type SessionRequest } from './session-auth.guard';

/**
 * Native (app-level) onboarding endpoints (US2): passwordless magic-link
 * request/verify plus first-org creation for the verified caller.
 */
@Controller('onboarding')
export class OnboardingController {
  constructor(
    private readonly magicLink: MagicLinkService,
    private readonly organizations: OrganizationsService,
    private readonly incidents: IncidentsService,
    private readonly config: AppConfigService,
  ) {}

  /**
   * Request a single-use magic link. Always 202 (no account enumeration).
   * Tightly throttled per-IP (well below the app-wide default): this endpoint
   * triggers a real outbound email send + DB write per call, so it's a direct
   * cost/abuse target, not just a normal read. Layered with an allowlist +
   * per-email cooldown in MagicLinkService itself.
   */
  @Post('magic-link')
  @HttpCode(202)
  @Throttle({ default: { limit: 5, ttl: 900_000 } })
  async requestMagicLink(
    @Body(new ZodValidationPipe(MagicLinkRequestSchema)) body: MagicLinkRequest,
  ): Promise<void> {
    await this.magicLink.request(body.email);
  }

  /** Verify a magic link; returns a session token, the user and memberships. */
  @Post('verify')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async verify(
    @Body(new ZodValidationPipe(MagicLinkVerifySchema)) body: MagicLinkVerify,
  ): Promise<VerifyResult> {
    return this.magicLink.verify(body.token);
  }

  /** Create the caller's first organization (they become owner). */
  @Post('organizations')
  @HttpCode(201)
  @UseGuards(SessionAuthGuard)
  async createOrganization(
    @Body(new ZodValidationPipe(CreateOrganizationSchema))
    body: CreateOrganization,
    @Req() req: SessionRequest,
  ): Promise<Organization> {
    // SessionAuthGuard guarantees req.user is populated.
    const userId = req.user!.sub;
    const org = await this.organizations.create(userId, body);
    // Feature 019c: optionally seed demo incidents so the dashboard is explorable
    // on day one. Best-effort — a seeding failure never fails org creation.
    if (this.config.seedDemoIncidents) {
      try {
        await this.incidents.seedDemoIncidents(body.slug, userId);
      } catch {
        /* non-fatal: the org is created regardless */
      }
    }
    return org;
  }
}
