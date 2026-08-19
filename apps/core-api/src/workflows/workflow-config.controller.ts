// workflow-config.controller.ts — feature 20260818 (incident-lifecycle-workflows).
// Admin-gated exactly like every other admin-only settings surface in this
// platform (org-memory-admin.controller.ts, SSO config) — no new permission tier.
import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Put, Query, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { WorkflowConfigService } from './workflow-config.service';
import type { WorkflowConfig } from './workflow-config.types';

@Controller('o/:slug/workflow-config')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('admin', { objectType: 'organization', param: 'slug' })
export class WorkflowConfigController {
  constructor(private readonly workflowConfig: WorkflowConfigService) {}

  @Get()
  get(@Param('slug') slug: string): Promise<WorkflowConfig> {
    return this.workflowConfig.get(slug);
  }

  @Put()
  put(@Param('slug') slug: string, @Body() body: WorkflowConfig): Promise<WorkflowConfig> {
    return this.workflowConfig.put(slug, body);
  }

  /** Feature 20260818, senior review M6: the query-step operation picker's
   * data source — a target integration's live operations, not a hardcoded
   * list this feature invents. */
  @Get('operations')
  async operations(@Param('slug') slug: string, @Query('integrationId') integrationId?: string) {
    if (!integrationId) throw new BadRequestException('integrationId is required');
    const ops = await this.workflowConfig.operationsFor(slug, integrationId);
    if (!ops) throw new NotFoundException(`"${integrationId}" is not agent-readable today`);
    return { operations: ops };
  }
}
