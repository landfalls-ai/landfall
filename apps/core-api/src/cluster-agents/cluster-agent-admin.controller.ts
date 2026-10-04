// cluster-agent-admin.controller.ts: the administrator routes for agent connections
// (specs/20261003-020000-k8s-cluster-agent, task S3; specs/20261003-030000-mysql-signals).
// Admin-gated on the organization like every other integrations write; audited by the global
// interceptor (never the token: the interceptor records method, path, actor and outcome only).
// The same routes for each agent product, under its own integration:
//
//   GET    /o/:slug/integrations/{kubernetes|mysql}/agents                                     (kubernetes also: /clusters)
//   POST   /o/:slug/integrations/{kubernetes|mysql}/connections/:connectionId/agent-token          mint or rotate (201)
//   DELETE /o/:slug/integrations/{kubernetes|mysql}/connections/:connectionId/agent-token          revoke
//   POST   /o/:slug/integrations/{kubernetes|mysql}/connections/:connectionId/agent-token/rebind   clear the binding
import { Controller, Delete, Get, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import type { AgentIntegrationId } from './agent-integrations';
import { ClusterAgentAdminService, type ClusterConnectionView, type MintedAgentToken } from './cluster-agent-admin.service';

abstract class AgentAdminRoutes {
  protected abstract readonly integrationId: AgentIntegrationId;
  constructor(protected readonly admin: ClusterAgentAdminService) {}

  @Get('agents')
  agents(@Param('slug') slug: string): Promise<{ clusters: ClusterConnectionView[] }> {
    return this.admin.list(slug, Date.now(), this.integrationId);
  }

  @Post('connections/:connectionId/agent-token')
  @HttpCode(201)
  mint(@Param('slug') slug: string, @Param('connectionId') connectionId: string, @Req() req: SessionRequest): Promise<MintedAgentToken> {
    return this.admin.mint(slug, connectionId, req.user!.sub, req.headers as Record<string, string | string[] | undefined>, new Date(), this.integrationId);
  }

  @Delete('connections/:connectionId/agent-token')
  @HttpCode(200)
  revoke(@Param('slug') slug: string, @Param('connectionId') connectionId: string): Promise<{ revoked: boolean }> {
    return this.admin.revoke(slug, connectionId, new Date(), this.integrationId);
  }

  @Post('connections/:connectionId/agent-token/rebind')
  @HttpCode(200)
  rebind(@Param('slug') slug: string, @Param('connectionId') connectionId: string): Promise<{ rebound: true }> {
    return this.admin.rebind(slug, connectionId, this.integrationId);
  }
}

@Controller('o/:slug/integrations/kubernetes')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('admin', { objectType: 'organization', param: 'slug' })
export class ClusterAgentAdminController extends AgentAdminRoutes {
  protected readonly integrationId = 'kubernetes' as const;
  constructor(admin: ClusterAgentAdminService) {
    super(admin);
  }

  @Get('clusters')
  clusters(@Param('slug') slug: string): Promise<{ clusters: ClusterConnectionView[] }> {
    return this.admin.list(slug, Date.now(), 'kubernetes');
  }
}

@Controller('o/:slug/integrations/mysql')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('admin', { objectType: 'organization', param: 'slug' })
export class MysqlAgentAdminController extends AgentAdminRoutes {
  protected readonly integrationId = 'mysql' as const;
  constructor(admin: ClusterAgentAdminService) {
    super(admin);
  }
}
