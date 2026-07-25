// live-metrics.controller.ts — feature 022. Widget-ready LIVE telemetry the web
// canvas polls; each call reads LocalStack through the signals plugin. Guarded
// like the other incident routes (session + org membership).
import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { LiveMetricsService } from './live-metrics.service';

@Controller('o/:slug/incidents/:incidentId/live-metrics')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class LiveMetricsController {
  constructor(private readonly live: LiveMetricsService) {}

  @Get()
  get(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Query('profile') profile?: string,
  ) {
    return this.live.getWidgets(slug, incidentId, profile === 'payments' ? 'payments' : 'cloudfront');
  }
}
