// metrics.controller.ts — org dashboard operational metrics (feature 019b). A
// READ-ONLY projection: MTTR/MTTA + incident counts folded from the event-sourced
// timeline. Member-gated + tenant-scoped (tenant resolved from :slug).
import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { IncidentsService } from '../incidents/incidents.service';
import { privateCache } from '../common/private-cache';

@Controller('o/:slug/metrics')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class MetricsController {
  constructor(private readonly incidents: IncidentsService) {}

  /** GET /o/:slug/metrics → org MTTR/MTTA + incident aggregates. */
  @Get()
  // Derived from the timeline and moves slowly; nothing the page writes changes it.
  @privateCache(30, 60)
  metrics(@Param('slug') slug: string) {
    return this.incidents.getOrgMetrics(slug);
  }
}
