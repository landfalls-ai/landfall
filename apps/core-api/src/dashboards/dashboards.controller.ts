// dashboards.controller.ts — the per-incident dashboard REST surface (feature
// 003, T050). Mirrors the incidents controller's /o/:slug guard pattern; every
// mutation is audited automatically by the global AuditInterceptor. Read-only
// with respect to external systems (constitution V).
import { Body, Controller, Get, HttpCode, NotFoundException, Param, ParseIntPipe, Post, Req, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { BuildDashboardSchema, type BuildDashboard } from '@landfall/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { DashboardsService } from './dashboards.service';

@Controller('o/:slug/incidents/:incidentId')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class DashboardsController {
  constructor(private readonly dashboards: DashboardsService) {}

  @Get('dashboard')
  async get(@Param('slug') slug: string, @Param('incidentId') incidentId: string) {
    const dash = await this.dashboards.getDashboard(slug, incidentId);
    if (!dash) throw new NotFoundException('no dashboard for this incident yet');
    return dash;
  }

  @Post('dashboard')
  @HttpCode(201)
  async build(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Body(new ZodValidationPipe(BuildDashboardSchema)) body: BuildDashboard,
    @Req() req: SessionRequest,
  ) {
    return this.dashboards.build(slug, incidentId, body.widgets, req.user!.sub);
  }

  @Get('dashboard/versions')
  async versions(@Param('slug') slug: string, @Param('incidentId') incidentId: string) {
    return this.dashboards.listVersions(slug, incidentId);
  }

  @Get('dashboard/versions/:version')
  async version(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Param('version', ParseIntPipe) version: number,
  ) {
    return this.dashboards.getVersion(slug, incidentId, version);
  }

  @Get('widgets/:widgetId/data')
  async widgetData(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Param('widgetId') widgetId: string,
    @Req() req: SessionRequest,
  ) {
    return this.dashboards.getWidgetData(slug, incidentId, widgetId, req.user!.sub);
  }
}
