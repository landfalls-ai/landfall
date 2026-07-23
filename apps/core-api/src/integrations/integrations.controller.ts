// integrations.controller.ts — the Integrations REST surface (feature 018b). Org
// admins list providers and run a provider health check with wizard-entered config;
// the UI shows connected ✓ (approve) / failed ✗ (deny). Real APIs are only reached
// with the user's own config at request time — never by the autopilot.
import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { IntegrationsService } from './integrations.service';

interface HealthCheckBody { config?: Record<string, unknown> }

@Controller('o/:slug/integrations')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('admin', { objectType: 'organization', param: 'slug' })
export class IntegrationsController {
  constructor(private readonly integrations: IntegrationsService) {}

  @Get()
  list(@Param('slug') slug: string, @Query('capability') capability?: string) {
    return this.integrations.listProviders(slug, capability);
  }

  @Post(':id/health-check')
  @HttpCode(200)
  healthCheck(@Param('slug') slug: string, @Param('id') id: string, @Body() body: HealthCheckBody) {
    return this.integrations.healthCheck(slug, id, body.config ?? {});
  }

  /** Persist a provider's config (secrets partitioned away; never returned). */
  @Post(':id/configure')
  @HttpCode(201)
  configure(@Param('slug') slug: string, @Param('id') id: string, @Body() body: HealthCheckBody) {
    return this.integrations.configure(slug, id, body.config ?? {});
  }
}
