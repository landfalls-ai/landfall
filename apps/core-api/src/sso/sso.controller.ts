import { Body, Controller, Get, Param, Put, Req, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import {
  SetSsoConfigSchema,
  type SetSsoConfig,
  type SsoConfigView,
} from '@landfall/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import {
  SessionAuthGuard,
  type SessionRequest,
} from '../onboarding/session-auth.guard';
import { SsoService } from './sso.service';

/**
 * Per-org enterprise SSO configuration endpoints (US4/T048).
 *
 * Both routes are protected by two guards that run in order:
 *   1. {@link SessionAuthGuard} verifies the native session JWT and attaches
 *      `request.user = { sub, email }`.
 *   2. {@link PoliciesGuard} reads the {@link RequirePermission} metadata and
 *      asks OpenFGA whether `user:<sub>` holds `admin` on
 *      `organization:<tenantId>` (tenant resolved from the `:slug` param).
 *
 * This is the end-to-end demonstration of OpenFGA enforcement on a real admin
 * action (T047/T049/T050): the `admin` tuple written on org creation / invite
 * acceptance is exactly what this guard checks.
 */
@Controller('o/:slug/sso')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('admin', { objectType: 'organization', param: 'slug' })
export class SsoController {
  constructor(private readonly sso: SsoService) {}

  /** Set (or replace) the org's SSO configuration. */
  @Put()
  async setConfig(
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(SetSsoConfigSchema)) body: SetSsoConfig,
    @Req() req: SessionRequest,
  ): Promise<SsoConfigView> {
    return this.sso.setConfig(req.user!.sub, slug, body);
  }

  /** Read the org's SSO configuration (client secret redacted). */
  @Get()
  async getConfig(@Param('slug') slug: string): Promise<SsoConfigView> {
    return this.sso.getConfig(slug);
  }
}
