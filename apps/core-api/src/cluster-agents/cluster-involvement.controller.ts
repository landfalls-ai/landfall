// cluster-involvement.controller.ts: a person adds a cluster to the investigation or takes it
// out (task S9). Member-gated on the organization, like the room-context routes; refused
// for an edge or guest principal (an agent), because which clusters a room may read is the
// people's call. 201 with the appended event.
//
//   POST /o/:slug/incidents/:incidentId/clusters/:connectionId/involve
//   POST /o/:slug/incidents/:incidentId/clusters/:connectionId/uninvolve
//   POST /o/:slug/incidents/:incidentId/agents/:integrationId/:connectionId/involve     (kubernetes | mysql)
//   POST /o/:slug/incidents/:incidentId/agents/:integrationId/:connectionId/uninvolve
import { BadRequestException, Controller, ForbiddenException, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import type { TimelineEvent } from '@landfall/contracts';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { ReadOnlyRoleGuard } from '../organizations/read-only-role.guard';
import { ClusterInvolvementService } from './cluster-involvement.service';
import { isAgentIntegrationId, type AgentIntegrationId } from './agent-integrations';

function integrationOf(value: string): AgentIntegrationId {
  if (!isAgentIntegrationId(value)) throw new BadRequestException(`${value} is not an agent integration (kubernetes or mysql)`);
  return value;
}

@Controller('o/:slug/incidents/:incidentId')
@UseGuards(SessionAuthGuard, PoliciesGuard, ReadOnlyRoleGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class ClusterInvolvementController {
  constructor(private readonly involvement: ClusterInvolvementService) {}

  @Post('clusters/:connectionId/involve')
  @HttpCode(201)
  involve(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Param('connectionId') connectionId: string,
    @Req() req: SessionRequest,
  ): Promise<TimelineEvent> {
    if (req.user?.edge) throw new ForbiddenException('a person adds a cluster to the investigation');
    return this.involvement.involve(slug, incidentId, connectionId, req.user!.sub);
  }

  @Post('clusters/:connectionId/uninvolve')
  @HttpCode(201)
  uninvolve(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Param('connectionId') connectionId: string,
    @Req() req: SessionRequest,
  ): Promise<TimelineEvent> {
    if (req.user?.edge) throw new ForbiddenException('a person takes a cluster out of the investigation');
    return this.involvement.uninvolve(slug, incidentId, connectionId, req.user!.sub);
  }

  @Post('agents/:integrationId/:connectionId/involve')
  @HttpCode(201)
  involveAgent(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Param('integrationId') integrationId: string,
    @Param('connectionId') connectionId: string,
    @Req() req: SessionRequest,
  ): Promise<TimelineEvent> {
    if (req.user?.edge) throw new ForbiddenException('a person adds a database or cluster to the investigation');
    return this.involvement.involve(slug, incidentId, connectionId, req.user!.sub, integrationOf(integrationId));
  }

  @Post('agents/:integrationId/:connectionId/uninvolve')
  @HttpCode(201)
  uninvolveAgent(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Param('integrationId') integrationId: string,
    @Param('connectionId') connectionId: string,
    @Req() req: SessionRequest,
  ): Promise<TimelineEvent> {
    if (req.user?.edge) throw new ForbiddenException('a person takes a database or cluster out of the investigation');
    return this.involvement.uninvolve(slug, incidentId, connectionId, req.user!.sub, integrationOf(integrationId));
  }
}
