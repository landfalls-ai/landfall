import {
  BadRequestException,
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
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { PrismaService, resolveTenantIdBySlug } from '@landfall/persistence';
import {
  SetScimGroupRoleMappingSchema,
  type ScimGroupRoleMappingView,
  type SetScimGroupRoleMapping,
} from '@landfall/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import {
  SessionAuthGuard,
  type SessionRequest,
} from '../onboarding/session-auth.guard';
import { MeService } from '../onboarding/me.service';
import { EntitlementsGuard, RequiresEntitlement } from '../billing/entitlements.guard';
import { ScimService } from './scim.service';

/** Response of `POST /o/:slug/scim/enable` — the raw token, returned once. */
interface EnableScimResponse {
  token: string;
}

/**
 * Per-org SCIM administration (US6/T066; group→role mappings added by
 * 594-scim-onboarding/#597). Owner/admin-only endpoints to enable or disable
 * inbound SCIM provisioning for a workspace, and to configure durable
 * group→role mappings.
 *
 * Guards run in order like the SSO admin routes: {@link SessionAuthGuard}
 * verifies the native session JWT, then {@link PoliciesGuard} asks OpenFGA
 * whether `user:<sub>` holds `admin` on `organization:<tenantId>` (resolved from
 * the `:slug` param), then {@link EntitlementsGuard} requires the `scim` plan
 * entitlement (594-scim-onboarding FR-007 — closes a verified gap: this
 * controller previously had no entitlement check at all). Only org admins on
 * an entitled plan may issue/rotate the SCIM token or configure mappings.
 *
 * The token-authenticated SCIM ingest path (`ScimController`, `/scim/v2/*`) is
 * a completely separate controller and carries none of these guards — an
 * already-enabled, since-lapsed organization's provisioning traffic is never
 * interrupted by `EntitlementsGuard` (its own documented "configuration only"
 * invariant).
 */
@Controller('o/:slug/scim')
@UseGuards(SessionAuthGuard, PoliciesGuard, EntitlementsGuard)
@RequirePermission('admin', { objectType: 'organization', param: 'slug' })
@RequiresEntitlement('scim')
export class ScimAdminController {
  constructor(
    private readonly scim: ScimService,
    private readonly prisma: PrismaService,
    private readonly me: MeService,
  ) {}

  /**
   * Enables SCIM and returns a freshly-generated per-org bearer token. The raw
   * token is shown exactly once (only its hash is stored); re-enabling rotates.
   */
  @Post('enable')
  @HttpCode(201)
  async enable(
    @Param('slug') slug: string,
    @Req() req: SessionRequest,
  ): Promise<EnableScimResponse> {
    return this.scim.enable(req.user!.sub, slug);
  }

  /** Disables SCIM for the org and clears the stored token hash. */
  @Post('disable')
  @HttpCode(204)
  async disable(
    @Param('slug') slug: string,
    @Req() req: SessionRequest,
  ): Promise<void> {
    await this.scim.disable(req.user!.sub, slug);
  }

  // --------------------------------------------------------------------------
  // 594-scim-onboarding (#597) — durable group→role mappings.
  //
  // Neither mutating route below carries a `:groupName` path segment (senior
  // design review R17/S8): a raw path segment cannot safely carry a real
  // directory group name containing `/`, `.`, or spaces. `PUT` takes the name
  // in the body; `DELETE` takes it as a query parameter.
  // --------------------------------------------------------------------------

  /** Lists every group→role mapping configured for the organization. */
  @Get('groups')
  async listGroups(
    @Param('slug') slug: string,
  ): Promise<ScimGroupRoleMappingView[]> {
    return this.scim.listGroupRoleMappings(slug);
  }

  /** Create-or-update a group→role mapping. Idempotent. */
  @Put('groups')
  async setGroup(
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(SetScimGroupRoleMappingSchema))
    body: SetScimGroupRoleMapping,
    @Req() req: SessionRequest,
  ): Promise<ScimGroupRoleMappingView> {
    const { actorUserId } = await this.resolve(slug, req);
    return this.scim.setGroupRoleMapping(
      actorUserId,
      slug,
      body.groupName,
      body.roleKey,
    );
  }

  /**
   * Removes a group→role mapping. `204` whether or not a row existed —
   * deleting an absent mapping is not an error (matches this codebase's
   * general idempotent-delete convention, e.g. `DomainClaims.revokeDomain`).
   */
  @Delete('groups')
  @HttpCode(204)
  async removeGroup(
    @Param('slug') slug: string,
    @Query('groupName') groupName: string | undefined,
    @Req() req: SessionRequest,
  ): Promise<void> {
    const normalized = (groupName ?? '').trim();
    if (!normalized) {
      throw new BadRequestException('groupName is required');
    }
    const { actorUserId } = await this.resolve(slug, req);
    await this.scim.removeGroupRoleMapping(actorUserId, slug, normalized);
  }

  /** Resolves the acting admin's internal user id (mirrors `DomainClaimController`). */
  private async resolve(
    slug: string,
    req: SessionRequest,
  ): Promise<{ actorUserId: string }> {
    // #1166: SECURITY DEFINER resolver — a bare by-slug read matches zero
    // rows under the landfall_app FORCE-RLS role.
    const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    if (!tenantId) throw new NotFoundException({ error: 'not_found' });
    const actorUserId = await this.me.resolveUserId(req.user!.sub, req.user!.issuer);
    if (!actorUserId) throw new NotFoundException({ error: 'not_found' });
    return { actorUserId };
  }
}
