// practice.controller.ts: Demo sandbox (specs/20261002-124029-practice-rooms).
//
// The REST surface under `/o/:slug/practice`, exactly as the feature's
// `contracts/rest.md` describes it. Same guard pair as every other member route:
// a session, and organization membership.
//
// When the feature is off for the organization, `status` answers `{ enabled: false }`
// with a 200 (the Incidents page asks on every load, and a 404 there would put a red
// line in every console) and every other route is a 404: off leaves no trace.
import { Body, Controller, Get, HttpCode, NotFoundException, Param, Post, Req, UseGuards } from '@nestjs/common';
import { OrgTenantId, PoliciesGuard, RequirePermission } from '@landfall/auth';
import {
  StartPracticeRunSchema,
  type PracticeCatalogView,
  type PracticeRunView,
  type PracticeStatusView,
  type StartPracticeRun,
} from '@landfall/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { ReadOnlyRoleGuard } from '../organizations/read-only-role.guard';
import { PracticeRunsService } from './practice-runs.service';

@Controller('o/:slug/practice')
@UseGuards(SessionAuthGuard, PoliciesGuard, ReadOnlyRoleGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class PracticeController {
  constructor(private readonly runs: PracticeRunsService) {}

  /** Whether the Demo sandbox exists for this organization, and its demo in progress if any. */
  @Get('status')
  status(@Param('slug') slug: string, @OrgTenantId() tenantId: string): Promise<PracticeStatusView> {
    return this.runs.status(slug, tenantId);
  }

  /** The general explanation and every scenario card, playable or coming soon. */
  @Get('catalog')
  catalog(@Param('slug') slug: string): PracticeCatalogView {
    this.assertEnabled(slug);
    return this.runs.catalog();
  }

  /** Start a scenario: 201 with the run as `preparing`; the page polls `status`. */
  @Post('runs')
  @HttpCode(201)
  start(
    @Param('slug') slug: string,
    @OrgTenantId() tenantId: string,
    @Body(new ZodValidationPipe(StartPracticeRunSchema)) body: StartPracticeRun,
    @Req() req: SessionRequest,
  ): Promise<PracticeRunView> {
    this.assertEnabled(slug);
    return this.runs.start(slug, tenantId, req.user!.sub, body.scenario);
  }

  /** The run a room belongs to (the room's guide card); ended runs included. */
  @Get('runs/by-incident/:incidentId')
  byIncident(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @OrgTenantId() tenantId: string,
  ): Promise<PracticeRunView> {
    this.assertEnabled(slug);
    return this.runs.byIncident(slug, tenantId, incidentId);
  }

  @Get('runs/:id')
  get(@Param('slug') slug: string, @Param('id') id: string, @OrgTenantId() tenantId: string): Promise<PracticeRunView> {
    this.assertEnabled(slug);
    return this.runs.get(slug, tenantId, id);
  }

  /** Open the next hint, for everyone in the demo. */
  @Post('runs/:id/hints/next')
  @HttpCode(200)
  nextHint(
    @Param('slug') slug: string,
    @Param('id') id: string,
    @OrgTenantId() tenantId: string,
    @Req() req: SessionRequest,
  ): Promise<PracticeRunView> {
    this.assertEnabled(slug);
    return this.runs.nextHint(slug, tenantId, id, req.user!.sub);
  }

  /** End the demo: the simulation stops, the sandbox is released, the room is closed. */
  @Post('runs/:id/end')
  @HttpCode(204)
  async end(
    @Param('slug') slug: string,
    @Param('id') id: string,
    @OrgTenantId() tenantId: string,
    @Req() req: SessionRequest,
  ): Promise<void> {
    this.assertEnabled(slug);
    await this.runs.end(slug, tenantId, id, req.user!.sub);
  }

  private assertEnabled(slug: string): void {
    if (!this.runs.enabledFor(slug)) throw new NotFoundException();
  }
}
