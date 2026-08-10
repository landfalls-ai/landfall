// oncall.controller.ts — on-call resolution + paging + channel + join-state surface
// (feature 028). Same /o/:slug incident-scoped, tenant-isolated guards as the rest
// of the incident API. Paging DRAFTS are created here; approval + send reuse the
// EXISTING feature-009 comms endpoints (so the egress gate is not duplicated). No
// credential endpoint is introduced — real egress is configured via the 018 wizard.
import { Body, Controller, Get, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { OnCallService, type ResolveArgs } from './oncall.service';

@Controller('o/:slug/incidents/:incidentId/oncall')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class OnCallController {
  constructor(private readonly oncall: OnCallService) {}

  /** Run a PagerDuty on-call read + append `oncall.resolved` (honest when empty/failed). */
  @Post('resolve')
  @HttpCode(200)
  resolve(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Body() body: ResolveArgs) {
    return this.oncall.resolveOnCall(slug, incidentId, body ?? {});
  }

  /** The current on-call roster (read-only projection). */
  @Get()
  roster(@Param('slug') slug: string, @Param('incidentId') incidentId: string) {
    return this.oncall.getRoster(slug, incidentId);
  }

  /** Per-responder acknowledged / joined / joined-left / not-joined for the live status page. */
  @Get('join-states')
  joinStates(@Param('slug') slug: string, @Param('incidentId') incidentId: string) {
    return this.oncall.getJoinStates(slug, incidentId);
  }

  /** Draft a targeted, idempotent page per (still-unpaged) responder. Approve/send
   * via the existing comms endpoints. */
  @Post('page')
  @HttpCode(200)
  page(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Body() body: { responderId?: string }, @Req() req: SessionRequest) {
    return this.oncall.pageResponders(slug, incidentId, { sub: req.user!.sub, email: req.user!.email }, body?.responderId);
  }

  /** Ensure/bind the dedicated Slack incident channel; appends `oncall.channel.bound`. */
  @Post('channel/ensure')
  @HttpCode(200)
  ensureChannel(@Param('slug') slug: string, @Param('incidentId') incidentId: string) {
    return this.oncall.ensureChannel(slug, incidentId);
  }
}
