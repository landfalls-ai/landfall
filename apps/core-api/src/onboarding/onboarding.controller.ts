import {
  Body,
  Controller,
  HttpCode,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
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
import { OrganizationsService } from '../organizations/organizations.service';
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
  ) {}

  /** Request a single-use magic link. Always 202 (no account enumeration). */
  @Post('magic-link')
  @HttpCode(202)
  async requestMagicLink(
    @Body(new ZodValidationPipe(MagicLinkRequestSchema)) body: MagicLinkRequest,
  ): Promise<void> {
    await this.magicLink.request(body.email);
  }

  /** Verify a magic link; returns a session token, the user and memberships. */
  @Post('verify')
  @HttpCode(200)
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
    return this.organizations.create(userId, body);
  }
}
