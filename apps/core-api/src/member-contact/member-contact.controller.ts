// member-contact.controller.ts — on-call contact details routes
// (specs/20261017-oncall-contact-details, plan.md M5/M6/S5).
//
// Self routes (`/o/:slug/me/contact`) are member-gated and keyed by the
// caller's RESOLVED `User.id` (the native on-call controller's pattern): they
// take no user id from the request, so nobody can read or write another
// person's details through them.
//
// Admin routes (`/o/:slug/members/contact-status`, `/o/:slug/members/:userId/contact`)
// are admin-gated. The status route answers states only; the per-member route
// returns values and every call is audited by the service.
//
// The global AuditInterceptor records method and URL only, never a body, so a
// PUT here leaves no value in the audit trail.
import { Body, Controller, Get, HttpCode, Param, Post, Put, Req, UseGuards } from '@nestjs/common';
import { OrgTenantId, PoliciesGuard, RequirePermission } from '@landfall/auth';
import {
  MemberContactPutSchema,
  type MemberContactPut,
  type MemberContactStatusResponse,
  type MemberContactView,
} from '@landfall/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { MeService } from '../onboarding/me.service';
import { MemberContactService } from './member-contact.service';

const ORG = { objectType: 'organization', param: 'slug' } as const;

/** The caller's `User.id`: for a Keycloak session `sub` is not it, so it is
 * resolved, never assumed (native-oncall.controller.ts). */
async function actorOf(me: MeService, req: SessionRequest): Promise<string> {
  const sub = req.user!.sub;
  return (await me.resolveUserId(sub, req.user!.issuer).catch(() => null)) ?? sub;
}

@Controller('o/:slug/me/contact')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('member', ORG)
export class MemberContactSelfController {
  constructor(
    private readonly contact: MemberContactService,
    private readonly me: MeService,
  ) {}

  @Get()
  async get(@OrgTenantId() tenantId: string, @Req() req: SessionRequest): Promise<MemberContactView> {
    return this.contact.getSelf(tenantId, await actorOf(this.me, req));
  }

  @Put()
  async put(
    @OrgTenantId() tenantId: string,
    @Body(new ZodValidationPipe(MemberContactPutSchema)) body: MemberContactPut,
    @Req() req: SessionRequest,
  ): Promise<MemberContactView> {
    return this.contact.putSelf(tenantId, await actorOf(this.me, req), body);
  }

  @Post('skip')
  @HttpCode(200)
  async skip(@OrgTenantId() tenantId: string, @Req() req: SessionRequest): Promise<MemberContactView> {
    return this.contact.skipSelf(tenantId, await actorOf(this.me, req));
  }
}

@Controller('o/:slug/members')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('admin', ORG)
export class MemberContactAdminController {
  constructor(
    private readonly contact: MemberContactService,
    private readonly me: MeService,
  ) {}

  @Get('contact-status')
  contactStatus(@OrgTenantId() tenantId: string): Promise<MemberContactStatusResponse> {
    return this.contact.contactStatus(tenantId);
  }

  @Get(':userId/contact')
  async reveal(
    @OrgTenantId() tenantId: string,
    @Param('userId') userId: string,
    @Req() req: SessionRequest,
  ): Promise<MemberContactView> {
    return this.contact.getForAdmin(tenantId, await actorOf(this.me, req), userId);
  }
}
