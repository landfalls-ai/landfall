// business-impact.controller.ts — specs/20261017-business-process-impact, contracts/business-impact.md.
// Only registered when BUSINESS_IMPACT_ENABLED=true (business-impact.module.ts): when off these routes do not exist.
import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { BusinessImpactService } from './business-impact.service';

/** Catalog: members read, administrators write. The same gates as the architecture map's own routes. */
@Controller('o/:slug/architecture-map')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class BusinessCatalogController {
  constructor(private readonly service: BusinessImpactService) {}

  @Get('processes')
  list(@Param('slug') slug: string) {
    return this.service.listProcesses(slug);
  }

  @Post('processes')
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  create(@Param('slug') slug: string, @Body() body: { title?: unknown; summary?: unknown; profile?: unknown }, @Req() req: SessionRequest) {
    return this.service.createProcess(slug, body ?? {}, req.user!.sub);
  }

  @Patch('processes/:processId')
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  update(@Param('slug') slug: string, @Param('processId') processId: string, @Body() body: { title?: unknown; summary?: unknown; profile?: unknown }, @Req() req: SessionRequest) {
    return this.service.updateProcess(slug, processId, body ?? {}, req.user!.sub);
  }

  @Post('processes/:processId/confirm')
  @HttpCode(200)
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  confirm(@Param('slug') slug: string, @Param('processId') processId: string, @Req() req: SessionRequest) {
    return this.service.confirmProcess(slug, processId, req.user!.sub);
  }

  @Post('process-links')
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  createLink(@Param('slug') slug: string, @Body() body: { processId?: unknown; dependsOnElementId?: unknown }, @Req() req: SessionRequest) {
    return this.service.createLink(slug, body ?? {}, req.user!.sub);
  }

  @Post('process-links/:linkId/confirm')
  @HttpCode(204)
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  async confirmLink(@Param('slug') slug: string, @Param('linkId') linkId: string, @Req() req: SessionRequest) {
    await this.service.confirmLink(slug, linkId, req.user!.sub);
  }

  @Delete('process-links/:linkId')
  @HttpCode(204)
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  async deleteLink(@Param('slug') slug: string, @Param('linkId') linkId: string, @Req() req: SessionRequest) {
    await this.service.deleteLink(slug, linkId, req.user!.sub);
  }

  @Post('process-questionnaire')
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  questionnaire(@Param('slug') slug: string, @Body() body: { answers?: unknown }, @Req() req: SessionRequest) {
    return this.service.importQuestionnaire(slug, body ?? {}, req.user!.sub);
  }
}

/** Per incident: any member of the organization reads the impact and reports or withdraws their own report. */
@Controller('o/:slug/incidents/:incidentId')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class BusinessImpactController {
  constructor(private readonly service: BusinessImpactService) {}

  @Get('business-impact')
  get(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Req() req: SessionRequest) {
    return this.service.forIncident(slug, incidentId, req.user!.sub);
  }

  @Post('process-impact')
  @HttpCode(204)
  async report(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Body() body: { processId?: string; withdrawn?: boolean },
    @Req() req: SessionRequest,
  ) {
    await this.service.reportImpact(
      slug,
      incidentId,
      { processId: String(body?.processId ?? ''), withdrawn: body?.withdrawn === true },
      { id: req.user!.sub, displayName: req.user!.displayName?.trim() || 'a member' },
    );
  }
}
