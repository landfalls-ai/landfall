// dashboards.controller.ts — the per-incident dashboard REST surface (feature
// 003, T050). Mirrors the incidents controller's /o/:slug guard pattern; every
// mutation is audited automatically by the global AuditInterceptor. Read-only
// with respect to external systems (constitution V).
import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, ParseIntPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { BuildDashboardSchema, WIDGET_ID_PARAM, WidgetsDataSchema, type BuildDashboard, type WidgetsDataBody } from '@landfall/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { AllowReadOnlyRole, ReadOnlyRoleGuard } from '../organizations/read-only-role.guard';
import { DashboardsService } from './dashboards.service';

@Controller('o/:slug/incidents/:incidentId')
@UseGuards(SessionAuthGuard, PoliciesGuard, ReadOnlyRoleGuard)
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
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const window = from && to ? { from, to } : undefined;
    return this.dashboards.getWidgetData(slug, incidentId, widgetId, req.user!.sub, window);
  }

  /**
   * 20260921-092354 (widget menu and info view): one widget's build record
   * (contracts/widget-detail-api.md). Read-only; 400 on a malformed id, 404 when
   * no `agent.widget.*` event on this incident names it.
   */
  @Get('widgets/:widgetId/detail')
  async widgetDetail(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Param('widgetId') widgetId: string) {
    if (!WIDGET_ID_PARAM.test(widgetId)) throw new BadRequestException('widgetId must match [A-Za-z0-9_.:-]{1,128}');
    return this.dashboards.getWidgetDetail(slug, incidentId, widgetId);
  }

  /**
   * Feature 20260904-130050: one call per refresh cycle for the whole canvas.
   * A POST only because the widget list is long; it reads, so a read-only role
   * may call it (`@AllowReadOnlyRole()`).
   */
  @Post('widgets/data')
  @AllowReadOnlyRole()
  @HttpCode(200)
  async widgetsData(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Body(new ZodValidationPipe(WidgetsDataSchema)) body: WidgetsDataBody,
    @Req() req: SessionRequest,
  ) {
    return this.dashboards.getWidgetsData(slug, incidentId, body.widgetIds, req.user!.sub, body.window, body.windows);
  }
}
