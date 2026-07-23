// multi-source.controller.ts — feature 011 endpoints (extends the feature-002
// trigger gateway): provider normalization + similar-incident retrieval + paging
// drafts. Session + member-scoped; read-only. Paging is sent via feature-009's
// approval-gated dry-run egress (not from here).
import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { MultiSourceTriggersService } from './multi-source.service';

@Controller('o/:slug/triggers/:source')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class MultiSourceTriggerController {
  constructor(private readonly triggers: MultiSourceTriggersService) {}

  /** Normalize a Datadog/Coralogix/Grafana alert payload into the canonical trigger. */
  @Post('normalize')
  @HttpCode(200)
  normalize(@Param('source') source: string, @Body() body: Record<string, unknown>) {
    return this.triggers.normalize(source, body);
  }
}

@Controller('o/:slug/incidents/:incidentId')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class SimilarIncidentsController {
  constructor(private readonly triggers: MultiSourceTriggersService) {}

  /** Similar past incidents (read-only, ranked). */
  @Get('similar')
  similar(@Param('slug') slug: string, @Param('incidentId') incidentId: string) {
    return this.triggers.similar(slug, incidentId);
  }

  /** A paging draft (entity + severity + join link); send via the approval-gated comms egress. */
  @Get('page-draft')
  pageDraft(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Query('baseUrl') baseUrl?: string) {
    return this.triggers.pageDraft(slug, incidentId, baseUrl);
  }
}
