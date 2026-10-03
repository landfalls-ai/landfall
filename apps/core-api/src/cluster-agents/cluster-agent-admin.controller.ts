// cluster-agent-admin.controller.ts: the administrator routes for cluster connections
// (specs/20261003-020000-k8s-cluster-agent, task S3). Admin-gated on the organization like
// every other integrations write; audited by the global interceptor (never the token: the
// interceptor records method, path, actor and outcome only).
//
//   GET    /o/:slug/integrations/kubernetes/clusters
//   POST   /o/:slug/integrations/kubernetes/connections/:connectionId/agent-token          mint or rotate (201)
//   DELETE /o/:slug/integrations/kubernetes/connections/:connectionId/agent-token          revoke
//   POST   /o/:slug/integrations/kubernetes/connections/:connectionId/agent-token/rebind   clear the binding
import { Controller, Delete, Get, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { ClusterAgentAdminService, type ClusterConnectionView, type MintedAgentToken } from './cluster-agent-admin.service';

@Controller('o/:slug/integrations/kubernetes')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('admin', { objectType: 'organization', param: 'slug' })
export class ClusterAgentAdminController {
  constructor(private readonly admin: ClusterAgentAdminService) {}

  @Get('clusters')
  clusters(@Param('slug') slug: string): Promise<{ clusters: ClusterConnectionView[] }> {
    return this.admin.list(slug);
  }

  @Post('connections/:connectionId/agent-token')
  @HttpCode(201)
  mint(@Param('slug') slug: string, @Param('connectionId') connectionId: string, @Req() req: SessionRequest): Promise<MintedAgentToken> {
    return this.admin.mint(slug, connectionId, req.user!.sub, req.headers as Record<string, string | string[] | undefined>);
  }

  @Delete('connections/:connectionId/agent-token')
  @HttpCode(200)
  revoke(@Param('slug') slug: string, @Param('connectionId') connectionId: string): Promise<{ revoked: boolean }> {
    return this.admin.revoke(slug, connectionId);
  }

  @Post('connections/:connectionId/agent-token/rebind')
  @HttpCode(200)
  rebind(@Param('slug') slug: string, @Param('connectionId') connectionId: string): Promise<{ rebound: true }> {
    return this.admin.rebind(slug, connectionId);
  }
}
