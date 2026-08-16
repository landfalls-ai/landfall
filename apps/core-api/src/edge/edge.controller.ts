// edge.controller.ts — the edge-consolidation REST surface (feature 006). The
// Edge Bridge (landfall serve, follow-up) calls these; humanActorId is ALWAYS the
// verified session subject, never the body. Same /o/:slug guard pattern as the
// incidents/dashboards controllers; audited by the global AuditInterceptor.
import { BadRequestException, Body, Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { EdgeService } from './edge.service';
import { EdgeShareService } from './edge-share.service';
import { RoomStateService } from './room-state.port';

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
    private readonly roomState: RoomStateService,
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

  /**
   * The war-room context frame (feature 116, US1, FR-003/FR-004):
   * title/severity/status, an established-vs-open brief, and current
   * participants — in one call, replacing what `join_war_room`/`get_brief`
   * render today (a bare event-type count). Same guard stack as every other
   * route on this controller; controller does zero logic (mirrors
   * `vetting.controller.ts`'s `divergence` route shape exactly) —
   * `RoomStateService.readFrame` composes the timeline, the gate, and presence.
   */
  @Get('context/frame')
  contextFrame(@Param('slug') slug: string, @Param('incidentId') incidentId: string) {
    return this.roomState.readFrame(slug, incidentId);
  }

  /**
   * What changed since `sinceVersion` (feature 116, US2, FR-006/FR-007/FR-008),
   * classified into addressed / substantive / routine-counted-only — replacing
   * today's "newest 5, rest counted" rule. `agentInstanceId` is verified
   * against this incident's join grant, the SAME #249/#252 discipline
   * `vetting.controller.ts`'s `divergence` route already uses; a plain member
   * session omits it.
   */
  @Get('context/delta')
  contextDelta(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Query('sinceVersion') sinceVersion: string | undefined,
    @Query('agentInstanceId') agentInstanceId: string | undefined,
    @Req() req: SessionRequest,
  ) {
    const since = Number.isFinite(Number(sinceVersion)) ? Number(sinceVersion) : 0;
    return this.roomState.readDelta(slug, incidentId, req.user!.sub, agentInstanceId, since);
  }

  /**
   * Real search hits (feature 116, US1, FR-005) — replaces `search_context`'s
   * current count-only response. `q` is required and non-empty.
   */
  @Get('context/search')
  contextSearch(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Query('q') q: string | undefined,
    @Query('agentInstanceId') agentInstanceId: string | undefined,
    @Req() req: SessionRequest,
  ) {
    if (!q || !q.trim()) throw new BadRequestException('a non-empty search query `q` is required');
    return this.roomState.search(slug, incidentId, req.user!.sub, agentInstanceId, q).then((hits) => ({ hits }));
  }
}
