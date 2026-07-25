// edge.controller.ts — the edge-consolidation REST surface (feature 006). The
// Edge Bridge (landfall serve, follow-up) calls these; humanActorId is ALWAYS the
// verified session subject, never the body. Same /o/:slug guard pattern as the
// incidents/dashboards controllers; audited by the global AuditInterceptor.
import { Body, Controller, Get, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { EdgeService } from './edge.service';
import { EdgeShareService } from './edge-share.service';

interface JoinBody { edgeAgentLabel?: string }
interface HeartbeatBody { agentInstanceId: string; doing?: string }
interface LeaveBody { agentInstanceId: string }
interface ContributeBody { agentInstanceId: string; kind: string; [k: string]: unknown }

@Controller('o/:slug/incidents/:incidentId/edge')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class EdgeController {
  constructor(
    private readonly edge: EdgeService,
    private readonly share: EdgeShareService,
  ) {}

  /** Mint the agent "magic link" (single-use join ticket + instruction block) — 021. */
  @Post('share-link')
  @HttpCode(201)
  shareLink(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Req() req: SessionRequest) {
    return this.share.mint(slug, incidentId, req.user!);
  }

  @Post('join')
  @HttpCode(201)
  join(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Body() body: JoinBody, @Req() req: SessionRequest) {
    return this.edge.join(slug, incidentId, req.user!.sub, body.edgeAgentLabel);
  }

  @Post('heartbeat')
  @HttpCode(202)
  heartbeat(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Body() body: HeartbeatBody, @Req() req: SessionRequest) {
    return this.edge.heartbeat(slug, incidentId, req.user!.sub, body.agentInstanceId, body.doing);
  }

  @Post('leave')
  @HttpCode(202)
  leave(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Body() body: LeaveBody, @Req() req: SessionRequest) {
    return this.edge.leave(slug, incidentId, req.user!.sub, body.agentInstanceId);
  }

  @Post('contributions')
  @HttpCode(202)
  contribute(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Body() body: ContributeBody, @Req() req: SessionRequest) {
    const { agentInstanceId, kind, ...rest } = body;
    return this.edge.contribute(slug, incidentId, req.user!.sub, agentInstanceId, kind, rest);
  }

  @Get('presence')
  presence(@Param('slug') slug: string, @Param('incidentId') incidentId: string) {
    return this.edge.getPresence(slug, incidentId);
  }

  @Get('summary')
  summary(@Param('slug') slug: string, @Param('incidentId') incidentId: string) {
    return this.edge.getSummary(slug, incidentId);
  }
}
