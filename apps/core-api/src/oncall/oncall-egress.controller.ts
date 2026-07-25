// oncall-egress.controller.ts — the ADMIN, per-tenant real-egress toggle
// (feature 028, US4 / FR-016). Real Slack/PagerDuty egress is DEFAULT-OFF; only an
// org admin can enable/disable it, and the change is recorded by the global
// AuditInterceptor (same gate as the guest-join + SSO admin settings). No secret is
// read or written here — provider CREDENTIALS are configured via the 018
// Integrations wizard; this only flips the enablement flag.
import { Body, Controller, Get, HttpCode, Param, Put, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { IntegrationsService } from '../integrations/integrations.service';

@Controller('o/:slug/oncall/egress')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('admin', { objectType: 'organization', param: 'slug' })
export class OnCallEgressController {
  constructor(private readonly integrations: IntegrationsService) {}

  /** The current per-tenant egress posture (no secret values). Admin only. */
  @Get()
  status(@Param('slug') slug: string) {
    return this.integrations.getEgressStatus(slug);
  }

  /** Enable/disable real egress for this tenant (admin only; audited). Default-OFF;
   * `realEgressEnabled` only takes effect once Slack creds are also configured. */
  @Put()
  @HttpCode(200)
  set(@Param('slug') slug: string, @Body() body: { enabled: boolean }) {
    return this.integrations.setRealEgress(slug, Boolean(body?.enabled));
  }
}
