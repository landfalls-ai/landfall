// sso-policy.controller.ts — feature 043, tasks T070, T072, T093.
//
// A CONFIGURATION surface, so it carries the `sso` entitlement gate. Note the
// asymmetry that follows from the operator's downgrade decision: an
// organization whose plan has lapsed cannot CHANGE its SSO policy — but the
// policy it already has keeps being enforced, and its members keep signing in.
//
// `POST sessions/revoke-all` is deliberately NOT gated. It is a security
// action, not a configuration change: an administrator who believes a session
// has been compromised must be able to revoke it whatever their billing state.
// Charging for the ability to respond to a compromise would be indefensible.

import {
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { PrismaService, resolveTenantIdBySlug } from '@landfall/persistence';
import { SetSsoPolicySchema, type SetSsoPolicy } from '@landfall/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { MeService } from '../onboarding/me.service';
import { EntitlementsGuard, RequiresEntitlement } from '../billing/entitlements.guard';
import { SsoPolicyService } from './sso-policy.service';

@Controller('o/:slug')
@UseGuards(SessionAuthGuard, PoliciesGuard, EntitlementsGuard)
@RequirePermission('admin', { objectType: 'organization', param: 'slug' })
export class SsoPolicyController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly service: SsoPolicyService,
    private readonly me: MeService,
  ) {}

  @Get('sso-policy')
  @RequiresEntitlement('sso')
  async get(@Param('slug') slug: string, @Req() req: SessionRequest) {
    const { tenantId } = await this.resolve(slug, req);
    return this.service.get(tenantId);
  }

  @Patch('sso-policy')
  @RequiresEntitlement('sso')
  async update(
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(SetSsoPolicySchema)) body: SetSsoPolicy,
    @Req() req: SessionRequest,
  ) {
    const { tenantId, actorUserId } = await this.resolve(slug, req);
    return this.service.update(tenantId, actorUserId, body);
  }

  /** NOT entitlement-gated. See the file header. */
  @Post('sessions/revoke-all')
  @HttpCode(200)
  async revokeAll(@Param('slug') slug: string, @Req() req: SessionRequest) {
    const { tenantId, actorUserId } = await this.resolve(slug, req);
    return this.service.revokeAllSessions(tenantId, actorUserId);
  }

  private async resolve(
    slug: string,
    req: SessionRequest,
  ): Promise<{ tenantId: string; actorUserId: string }> {
    // #1166: SECURITY DEFINER resolver — a bare by-slug read matches zero
    // rows under the landfall_app FORCE-RLS role.
    const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    if (!tenantId) throw new NotFoundException({ error: 'not_found' });
    const actorUserId = await this.me.resolveUserId(req.user!.sub, req.user!.issuer);
    if (!actorUserId) throw new NotFoundException({ error: 'not_found' });
    return { tenantId, actorUserId };
  }
}
