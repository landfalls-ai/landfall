// comms.controller.ts — stakeholder comms surface (feature 009). Draft + gated
// send + inbound context. Same /o/:slug guard; approver/sender = req.user.sub (an
// agent has no session → cannot approve/send). Outbound is simulation-only here.
import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { OrgTenantId, PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { ReadOnlyRoleGuard } from '../organizations/read-only-role.guard';
import { CommsService } from './comms.service';
import { PagingLinkService } from './paging-link.service';

interface DraftBody { channel: string; body?: string; kind?: string; milestone?: string; detail?: string; nextUpdateMins?: number; impact?: string }
interface ApproveBody { version: string }
interface InboundBody { author: string; text: string; channel: string }

@Controller('o/:slug/incidents/:incidentId/comms')
@UseGuards(SessionAuthGuard, PoliciesGuard, ReadOnlyRoleGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class CommsController {
  constructor(
    private readonly comms: CommsService,
    private readonly pagingLinks: PagingLinkService,
  ) {}

  /** 195-paging-sync (T019): what this room is linked to, for the paging action
   * buttons to know what to draft against. Member-readable (this controller's
   * existing guard). Nulls when unlinked — no create-flow exception (M2/M3). */
  @Get('paging-links')
  async pagingLinks_(
    @Param('slug') slug: string,
    @OrgTenantId() tenantId: string,
    @Param('incidentId') incidentId: string,
  ) {
    const [pagerDutyIncidentId, opsgenieAlertId] = await Promise.all([
      this.pagingLinks.resolvePagerDutyIncidentId(slug, incidentId),
      this.pagingLinks.resolveOpsgenieAlertId(tenantId, incidentId),
    ]);
    return { pagerDutyIncidentId, opsgenieAlertId };
  }

  /** The Comms tab's draft, built from the incident's state, plus whether the
   * tab's channel is connected (`delivery`). `channel` defaults server-side. */
  @Get('status-update')
  statusUpdate(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Query('impact') impact?: string,
    @Query('nextUpdateMins') nextUpdateMins?: string,
    @Query('channel') channel?: string,
  ) {
    const mins = nextUpdateMins ? Number(nextUpdateMins) : undefined;
    return this.comms.statusUpdate(slug, incidentId, { impact, nextUpdateMins: mins !== undefined && Number.isFinite(mins) ? mins : undefined, channel });
  }

  @Post('messages')
  @HttpCode(201)
  draft(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Body() body: DraftBody, @Req() req: SessionRequest) {
    return this.comms.draft(slug, incidentId, req.user!.sub, body);
  }

  @Post('messages/:messageId/approve')
  @HttpCode(202)
  approve(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Param('messageId') messageId: string, @Body() body: ApproveBody, @Req() req: SessionRequest) {
    return this.comms.approve(slug, incidentId, req.user!.sub, messageId, body.version);
  }

  @Post('messages/:messageId/send')
  @HttpCode(202)
  send(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Param('messageId') messageId: string, @Req() req: SessionRequest) {
    return this.comms.send(slug, incidentId, req.user!.sub, messageId);
  }

  @Post('inbound')
  @HttpCode(202)
  inbound(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Body() body: InboundBody, @Req() req: SessionRequest) {
    return this.comms.inbound(slug, incidentId, body.author, body.text, body.channel, req.user!.sub);
  }

  @Get('messages')
  list(@Param('slug') slug: string, @Param('incidentId') incidentId: string) {
    return this.comms.list(slug, incidentId);
  }
}
