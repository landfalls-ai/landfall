import { Body, Controller, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import {
  CreateOrganizationSchema,
  type CreateOrganization,
  type Organization,
} from '@landfall/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AppConfigService } from '@landfall/config';
import { OrganizationsService } from '../organizations/organizations.service';
import { IncidentsService } from '../incidents/incidents.service';
import { SessionAuthGuard, type SessionRequest } from './session-auth.guard';

/**
 * First-org creation for an already-authenticated caller. Sign-in itself is
 * feature 037's native /auth/register + /auth/login (the default path) —
 * magic-link's general "sign in to your account" job (formerly hosted here)
 * was retired when magic-link was narrowed to incident-scoped invites only
 * (see IncidentShareService).
 */
@Controller('onboarding')
export class OnboardingController {
  constructor(
    private readonly organizations: OrganizationsService,
    private readonly incidents: IncidentsService,
    private readonly config: AppConfigService,
  ) {}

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
