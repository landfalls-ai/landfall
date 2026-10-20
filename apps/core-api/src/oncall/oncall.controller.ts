// oncall.controller.ts — on-call resolution + paging + channel + join-state surface
// (feature 028). Same /o/:slug incident-scoped, tenant-isolated guards as the rest
// of the incident API. Paging DRAFTS are created here; approval + send reuse the
// EXISTING feature-009 comms endpoints (so the egress gate is not duplicated). No
// credential endpoint is introduced — real egress is configured via the 018 wizard.
import { Body, Controller, Get, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { ReadOnlyRoleGuard } from '../organizations/read-only-role.guard';
import { OnCallService, type ResolveArgs } from './oncall.service';
import { CatchUpService } from './catch-up.service';

@Controller('o/:slug/incidents/:incidentId/oncall')
@UseGuards(SessionAuthGuard, PoliciesGuard, ReadOnlyRoleGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class OnCallController {
  constructor(
    private readonly oncall: OnCallService,
    private readonly catchUp: CatchUpService,
  ) {}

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

  /**
   * The late-join catch-up (specs/20261017-103618-handoff-brief, US2): what is
   * known, what was tried and what is still pending, for the room audience with
   * unanswered pages. A read-only projection that records nothing; it is
   * returned for a closed incident too, and the client hides the card.
   */
  @Get('catch-up')
  catchUpView(@Param('slug') slug: string, @Param('incidentId') incidentId: string) {
    return this.catchUp.readCatchUp(slug, incidentId, 'room');
  }

  /** Draft a targeted, idempotent page per (still-unpaged) responder. Approve/send
   * via the existing comms endpoints. */
  @Post('page')
  @HttpCode(200)
  page(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Body() body: { responderId?: string }, @Req() req: SessionRequest) {
    return this.oncall.pageResponders(slug, incidentId, { sub: req.user!.sub, email: req.user!.email }, body?.responderId);
  }

  /**
   * Acknowledge the current page from inside the room (feature 055, US2).
   *
   * Takes NO body: the responder is derived from the authenticated session and
   * nowhere else. A `responderId` field here would let any room member answer a
   * page on a colleague's behalf, and the timeline would then record that the
   * on-call engineer responded when they did not (FR-006). The service refuses a
   * caller who is not on the current roster.
   */
  @Post('ack')
  @HttpCode(200)
  ack(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Req() req: SessionRequest) {
    return this.oncall.ack(slug, incidentId, {
      sub: req.user!.sub,
      email: req.user!.email,
      displayName: req.user!.displayName,
    });
  }

  /** Ensure/bind the dedicated Slack incident channel; appends `oncall.channel.bound`. */
  @Post('channel/ensure')
  @HttpCode(200)
  ensureChannel(@Param('slug') slug: string, @Param('incidentId') incidentId: string) {
    return this.oncall.ensureChannel(slug, incidentId);
  }

  /**
   * Run a PagerDuty SCHEDULE read + append `oncall.schedule.resolved` (story
   * #212/#213, epic #193 P0-3). Body is optional — an empty body falls back to
   * the org's default `escalationPolicyIds` (FR-012).
   */
  @Post('schedule-resolution')
  @HttpCode(200)
  resolveSchedule(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Body() body: { escalationPolicyIds?: string[] } | undefined) {
    return this.oncall.resolveSchedule(slug, incidentId, body ?? {});
  }

  /** The current schedule resolution + live handoff warning (read-only projection). */
  @Get('schedule-resolution')
  scheduleResolution(@Param('slug') slug: string, @Param('incidentId') incidentId: string) {
    return this.oncall.getScheduleResolution(slug, incidentId);
  }
}
