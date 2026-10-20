// business-impact.controller.ts — specs/20261017-business-process-impact, contracts/business-impact.md.
// Only registered when BUSINESS_IMPACT_ENABLED=true (business-impact.module.ts): when off these routes do not exist.
import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { ReadOnlyRoleGuard } from '../organizations/read-only-role.guard';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { BusinessImpactService } from './business-impact.service';

// Request shapes. These check the SHAPE; the service owns the rules (tier 1 to 4, positive recovery target,
// redaction, length caps) so a rule has one home and the same 400 whoever calls it.
const ProfileSchema = z.object({
  owner: z.string().nullish(),
  criticalityTier: z.number().nullish(),
  rtoMinutes: z.number().nullish(),
  workaround: z.string().nullish(),
  affectedWho: z.string().nullish(),
});
const CreateProcessSchema = z.object({ title: z.string(), summary: z.string().optional(), profile: ProfileSchema.optional() });
const UpdateProcessSchema = CreateProcessSchema.partial();
const LinkSchema = z.object({ processId: z.string(), dependsOnElementId: z.string() });
const QuestionnaireSchema = z.object({
  answers: z.array(z.object({ question: z.string().max(500).optional(), lines: z.array(z.string().max(500)).max(50) })).max(50),
});
const SloBindingSchema = z.object({ authoritative: z.boolean().optional() });
const SubscriptionSchema = z.object({ channel: z.string().max(200) });
const ReportSchema = z.object({
  processId: z.string(),
  withdrawn: z.boolean().optional(),
  level: z.enum(['degraded', 'partial', 'full', 'restored']).optional(),
  startedAt: z.string().max(40).optional(),
});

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

  // specs/20261017-business-impact-v2 slice 5: every process affected or at risk across the open incidents.
  @Get('business-status')
  businessStatus(@Param('slug') slug: string) {
    return this.service.businessStatus(slug);
  }

  // specs/20261017-business-impact-v2 slice 3: how predictions held up across recent closed incidents.
  @Get('process-calibration')
  calibration(@Param('slug') slug: string) {
    return this.service.calibration(slug);
  }

  @Post('processes')
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  create(@Param('slug') slug: string, @Body(new ZodValidationPipe(CreateProcessSchema)) body: z.infer<typeof CreateProcessSchema>, @Req() req: SessionRequest) {
    return this.service.createProcess(slug, body, req.user!.sub);
  }

  @Patch('processes/:processId')
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  update(@Param('slug') slug: string, @Param('processId') processId: string, @Body(new ZodValidationPipe(UpdateProcessSchema)) body: z.infer<typeof UpdateProcessSchema>, @Req() req: SessionRequest) {
    return this.service.updateProcess(slug, processId, body, req.user!.sub);
  }

  @Post('processes/:processId/confirm')
  @HttpCode(200)
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  confirm(@Param('slug') slug: string, @Param('processId') processId: string, @Req() req: SessionRequest) {
    return this.service.confirmProcess(slug, processId, req.user!.sub);
  }

  @Post('process-links')
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  createLink(@Param('slug') slug: string, @Body(new ZodValidationPipe(LinkSchema)) body: z.infer<typeof LinkSchema>, @Req() req: SessionRequest) {
    return this.service.createLink(slug, body, req.user!.sub);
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

  // specs/20261017-business-impact-v2 slice 2: which SLOs measure a process.
  @Put('processes/:processId/slos/:sloId')
  @HttpCode(204)
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  async bindSlo(
    @Param('slug') slug: string,
    @Param('processId') processId: string,
    @Param('sloId') sloId: string,
    @Body(new ZodValidationPipe(SloBindingSchema)) body: z.infer<typeof SloBindingSchema>,
  ) {
    await this.service.bindSlo(slug, processId, sloId, body.authoritative === true);
  }

  @Delete('processes/:processId/slos/:sloId')
  @HttpCode(204)
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  async unbindSlo(@Param('slug') slug: string, @Param('processId') processId: string, @Param('sloId') sloId: string) {
    await this.service.unbindSlo(slug, processId, sloId);
  }

  // specs/20261017-business-impact-v2 slice 6: channels that get automatic updates (the approved rule).
  @Post('processes/:processId/subscriptions')
  @HttpCode(200)
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  subscribe(
    @Param('slug') slug: string,
    @Param('processId') processId: string,
    @Body(new ZodValidationPipe(SubscriptionSchema)) body: z.infer<typeof SubscriptionSchema>,
    @Req() req: SessionRequest,
  ) {
    return this.service.subscribe(slug, processId, body.channel, req.user!.sub);
  }

  @Delete('processes/:processId/subscriptions/:channel')
  @HttpCode(204)
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  async unsubscribe(@Param('slug') slug: string, @Param('processId') processId: string, @Param('channel') channel: string) {
    await this.service.unsubscribe(slug, processId, channel);
  }

  @Post('process-questionnaire')
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  questionnaire(@Param('slug') slug: string, @Body(new ZodValidationPipe(QuestionnaireSchema)) body: z.infer<typeof QuestionnaireSchema>, @Req() req: SessionRequest) {
    return this.service.importQuestionnaire(slug, body, req.user!.sub);
  }
}

/** Per incident: any member of the organization reads the impact and reports or withdraws their own report. */
@Controller('o/:slug/incidents/:incidentId')
@UseGuards(SessionAuthGuard, PoliciesGuard, ReadOnlyRoleGuard)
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
    @Body(new ZodValidationPipe(ReportSchema)) body: z.infer<typeof ReportSchema>,
    @Req() req: SessionRequest,
  ) {
    await this.service.reportImpact(
      slug,
      incidentId,
      { processId: body.processId, withdrawn: body.withdrawn === true, ...(body.level ? { level: body.level } : {}), ...(body.startedAt ? { startedAt: body.startedAt } : {}) },
      { id: req.user!.sub, displayName: req.user!.displayName?.trim() || 'a member' },
    );
  }
}
