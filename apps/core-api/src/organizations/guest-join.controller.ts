// guest-join.controller.ts — the org-wide "guest join" admin setting (feature
// 024, US3). Same OpenFGA-admin gate as the SSO config: only an org admin can
// read/change it, and the global AuditInterceptor records the change. Enforcement
// of the setting itself happens server-side at ticket redemption (EdgeShareService).
import { Body, Controller, Get, Param, Put, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SetGuestJoinSchema, type GuestJoinView, type SetGuestJoin } from '@landfall/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { OrganizationsService } from './organizations.service';

@Controller('o/:slug/guest-join')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('admin', { objectType: 'organization', param: 'slug' })
export class GuestJoinController {
  constructor(private readonly organizations: OrganizationsService) {}

  /** Read the current guest-join setting (admin only). */
  @Get()
  get(@Param('slug') slug: string): Promise<GuestJoinView> {
    return this.organizations.getGuestJoin(slug);
  }

  /** Turn guest join on/off (admin only; audited by the global interceptor). */
  @Put()
  set(
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(SetGuestJoinSchema)) body: SetGuestJoin,
  ): Promise<GuestJoinView> {
    return this.organizations.setGuestJoin(slug, body.guestJoinEnabled);
  }
}
