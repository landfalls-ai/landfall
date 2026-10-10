import { Body, Controller, HttpCode, Optional, Post, Req, UseGuards } from '@nestjs/common';
import { AiGuardrailsService } from '../ai-guardrails/ai-guardrails.service';
import {
  CreateOrganizationSchema,
  type CreateOrganization,
  type Organization,
} from '@landfall/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AppConfigService } from '@landfall/config';
import { welcomeEmail } from '@landfall/email-templates';
import { OrganizationsService } from '../organizations/organizations.service';
import { IncidentsService } from '../incidents/incidents.service';
import { MailerService } from './mailer.service';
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
    private readonly mailer: MailerService,
    // specs/20261010-cost-guardrails: optional so a unit spec can build the controller without it.
    @Optional() private readonly guardrails?: AiGuardrailsService,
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
    // specs/20261010-cost-guardrails: a person may own a few organizations, not an unbounded number.
    if (this.guardrails) {
      const owned = (await this.organizations.listForUser(userId)).filter((o) => o.role === 'owner').length;
      this.guardrails.assertOrgCreationAllowed(owned);
    }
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
    // Day-0 welcome email (the template shipped unsent — nothing ever called
    // it). Best-effort by construction: MailerService logs and swallows
    // delivery failures, so a blinking SMTP relay can never fail org creation.
    // `workspaceUrl` is the org's real `/o/:slug` dashboard address.
    const dashboardUrl =
      org.workspaceUrl ?? `${this.config.publicBaseUrl.replace(/\/$/, '')}/o/${body.slug}`;
    if (req.user!.email) {
      await this.mailer.send(
        req.user!.email,
        welcomeEmail({ dashboardUrl, organizationName: org.name }),
      );
    }
    return org;
  }
}
