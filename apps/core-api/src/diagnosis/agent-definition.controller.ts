// agent-definition.controller.ts — feature 20260819 (Org-Editable Agent
// Definitions, "Beacon"). Two permission levels on the SAME controller,
// deliberately per-method (senior review M2): reading the real default is
// not sensitive — it's the exact text this feature's own User Story 1
// publishes for anyone to see — so GET is `member`-gated, mirroring
// ScribeController's own read gate ("any org member may work an incident").
// Writing a custom override is an org-wide behavior change, so PUT stays
// `admin`-gated, same bar as every other org-settings write in this codebase.
import { Body, Controller, Get, Param, Put, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { AgentDefinitionService, type AgentDefinitionView } from './agent-definition.service';

@Controller('o/:slug/agent-definition')
@UseGuards(SessionAuthGuard, PoliciesGuard)
export class AgentDefinitionController {
  constructor(private readonly agentDefinition: AgentDefinitionService) {}

  @Get()
  @RequirePermission('member', { objectType: 'organization', param: 'slug' })
  get(@Param('slug') slug: string): Promise<AgentDefinitionView> {
    return this.agentDefinition.get(slug);
  }

  @Put()
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  put(
    @Param('slug') slug: string,
    @Body() body: { orgInstructions: string | null },
  ): Promise<AgentDefinitionView> {
    return this.agentDefinition.put(slug, body.orgInstructions);
  }
}
