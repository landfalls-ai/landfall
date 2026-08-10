// tenant-idp-admin.controller.ts — feature 043, tasks T031, T032, T093.
// Contract: contracts/tenant-idp-admin.md.
//
// ⚠️ EVERY route here carries `@RequiresEntitlement('sso')`. This controller is
// the CONFIGURATION surface, which is exactly — and only — where the premium
// gate belongs (operator decision 2026-08-01, FR-059). The sign-in surface
// (`tenant-auth.controller.ts`) carries no entitlement check at all, so a
// lapsed plan can never lock an organization out of its own war room.

import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { PrismaService, resolveTenantIdBySlug } from '@landfall/persistence';
import {
  RotateTenantIdpSecretSchema,
  SetTenantIdpSchema,
  type RotateTenantIdpSecret,
  type SetTenantIdp,
} from '@landfall/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { MeService } from '../onboarding/me.service';
import { EntitlementsGuard, RequiresEntitlement } from '../billing/entitlements.guard';
import { TenantIdpService } from './tenant-idp.service';
import { TenantAuthService } from './tenant-auth.service';

/** 10 configuration or test operations per hour per organization (FR-040). */
const CONFIG_THROTTLE = { default: { limit: 10, ttl: 3_600_000 } };

@Controller('o/:slug/identity-provider')
@UseGuards(SessionAuthGuard, PoliciesGuard, EntitlementsGuard)
@RequirePermission('admin', { objectType: 'organization', param: 'slug' })
@RequiresEntitlement('sso')
export class TenantIdpAdminController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly service: TenantIdpService,
    private readonly auth: TenantAuthService,
    private readonly me: MeService,
  ) {}

  @Put()
  @Throttle(CONFIG_THROTTLE)
  async configure(
    @Param('slug') slug: string,
    @Query('replace') replace: string | undefined,
    @Body(new ZodValidationPipe(SetTenantIdpSchema)) body: SetTenantIdp,
    @Req() req: SessionRequest,
  ) {
    const { tenantId, actorUserId } = await this.resolve(slug, req);
    return this.service.configure(tenantId, actorUserId, body, replace === 'true');
  }

  @Get()
  async get(@Param('slug') slug: string, @Req() req: SessionRequest) {
    const { tenantId } = await this.resolve(slug, req);
    return this.service.get(tenantId);
  }

  /** Begin an admin test sign-in — a REAL round trip through the provider. */
  @Post('test')
  @HttpCode(200)
  @Throttle(CONFIG_THROTTLE)
  async test(@Param('slug') slug: string, @Req() req: SessionRequest) {
    const { actorUserId } = await this.resolve(slug, req);
    const { redirectUrl, state } = await this.auth.start({
      slug,
      mode: 'test',
      actorUserId,
    });
    return { redirectUrl, state };
  }

  @Post('activate')
  @HttpCode(200)
  async activate(@Param('slug') slug: string, @Req() req: SessionRequest) {
    const { tenantId, actorUserId } = await this.resolve(slug, req);
    return this.service.activate(tenantId, actorUserId);
  }

  @Post('revalidate')
  @HttpCode(200)
  @Throttle(CONFIG_THROTTLE)
  async revalidate(@Param('slug') slug: string, @Req() req: SessionRequest) {
    const { tenantId, actorUserId } = await this.resolve(slug, req);
    return this.service.revalidate(tenantId, actorUserId);
  }

  @Post('disable')
  @HttpCode(200)
  async disable(@Param('slug') slug: string, @Req() req: SessionRequest) {
    const { tenantId, actorUserId } = await this.resolve(slug, req);
    return this.service.disable(tenantId, actorUserId);
  }

  @Post('rotate-secret')
  @HttpCode(204)
  @Throttle(CONFIG_THROTTLE)
  async rotateSecret(
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(RotateTenantIdpSecretSchema)) body: RotateTenantIdpSecret,
    @Req() req: SessionRequest,
  ) {
    const { tenantId, actorUserId } = await this.resolve(slug, req);
    await this.service.rotateSecret(tenantId, actorUserId, body.clientSecret);
  }

  @Delete()
  @HttpCode(204)
  async remove(@Param('slug') slug: string, @Req() req: SessionRequest) {
    const { tenantId, actorUserId } = await this.resolve(slug, req);
    await this.service.remove(tenantId, actorUserId);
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
