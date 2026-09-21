// agent-definition.controller.ts — feature 20260819 (Org-Editable Agent
// Definitions, "Beacon"). Both routes are `admin`-gated since feature
// 20260904-091743 (organization settings for admins): the only client of the
// read is the Settings → Beacon panel, which is itself an admin-only area now,
// and a settings-only read that any member could hit was exactly the kind of
// route that let a member land on a form they could not save. (Feature
// 20260819 originally kept GET at `member`; nothing outside the settings panel
// ever read it.)
import { Body, Controller, Get, Param, Put, Req, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { AgentDefinitionService, type AgentDefinitionView } from './agent-definition.service';

@Controller('o/:slug/agent-definition')
@UseGuards(SessionAuthGuard, PoliciesGuard)
export class AgentDefinitionController {
  constructor(private readonly agentDefinition: AgentDefinitionService) {}

  @Get()
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  get(@Param('slug') slug: string): Promise<AgentDefinitionView> {
    return this.agentDefinition.get(slug);
  }

  @Put()
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  put(
    @Param('slug') slug: string,
    // `baseVersion` is required (PR review finding, concurrent-edit data
    // loss): the version this write's caller last read from `GET`'s
    // `version`. A stale one is refused with a 409 by `InstructionsService
    // .save()` rather than silently overwriting a concurrent edit.
    @Body() body: { orgInstructions: string | null; baseVersion: number },
    // specs/20260921-101054-war-room-chat-context (FR-025): every save is a
    // new instructions version credited to the member who made it.
    @Req() req: { user?: { sub?: string } },
  ): Promise<AgentDefinitionView> {
    return this.agentDefinition.put(slug, body.orgInstructions, body.baseVersion, req.user?.sub ?? 'unknown');
  }
}
