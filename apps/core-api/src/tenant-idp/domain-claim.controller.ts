// domain-claim.controller.ts — feature 043, task T036.
//
// Also a CONFIGURATION surface, so it also carries the `sso` entitlement gate
// (FR-059). Verification performs a DNS lookup, which is why it is throttled
// harder than a plain read: it is an amplification surface otherwise.

import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { ClaimDomainSchema, type ClaimDomain } from '@landfall/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { MeService } from '../onboarding/me.service';
import { resolveOrgActor } from '../common/org-actor';
import { EntitlementsGuard, RequiresEntitlement } from '../billing/entitlements.guard';
import { DomainClaimService } from './domain-claim.service';

@Controller('o/:slug/domains')
@UseGuards(SessionAuthGuard, PoliciesGuard, EntitlementsGuard)
@RequirePermission('admin', { objectType: 'organization', param: 'slug' })
@RequiresEntitlement('sso')
export class DomainClaimController {
  constructor(
    private readonly service: DomainClaimService,
    private readonly me: MeService,
  ) {}

  @Post()
  @HttpCode(201)
  @Throttle({ default: { limit: 20, ttl: 3_600_000 } })
  async claim(
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(ClaimDomainSchema)) body: ClaimDomain,
    @Req() req: SessionRequest,
  ) {
    const { tenantId, actorUserId } = await resolveOrgActor(this.me, req);
    return this.service.claim(tenantId, actorUserId, body.domain);
  }

  /** DNS lookups are cheap for us; the tighter limit is anti-amplification. */
  @Post(':domain/verify')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 3_600_000 } })
  async verify(
    @Param('slug') slug: string,
    @Param('domain') domain: string,
    @Req() req: SessionRequest,
  ) {
    const { tenantId, actorUserId } = await resolveOrgActor(this.me, req);
    return this.service.verify(tenantId, actorUserId, domain);
  }

  @Get()
  async list(@Param('slug') slug: string, @Req() req: SessionRequest) {
    const { tenantId } = await resolveOrgActor(this.me, req);
    return this.service.list(tenantId);
  }

  @Delete(':domain')
  @HttpCode(204)
  async revoke(
    @Param('slug') slug: string,
    @Param('domain') domain: string,
    @Req() req: SessionRequest,
  ) {
    const { tenantId, actorUserId } = await resolveOrgActor(this.me, req);
    await this.service.revoke(tenantId, actorUserId, domain);
  }

}
