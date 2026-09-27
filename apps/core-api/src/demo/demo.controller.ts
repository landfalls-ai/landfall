// demo.controller.ts — feature 036: the wizard's REST surface. Same /o/:slug
// guard pattern as every other tenant-scoped controller (contracts/demo-api.md).
import { Body, Controller, Get, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { IncidentsService } from '../incidents/incidents.service';
import { DemoSeedService } from './demo-seed.service';
import { DemoConnectionService } from './demo-connection.service';

@Controller('o/:slug/demo')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class DemoController {
  constructor(
    private readonly incidents: IncidentsService,
    private readonly demoSeed: DemoSeedService,
    private readonly connection: DemoConnectionService,
  ) {}

  /**
   * GET /o/:slug/demo — the tenant's demo incident + its dual-connection status,
   * if any (contracts/demo-api.md). The wizard polls this on an interval, and
   * `confirmLocalstack` isn't the only thing that can complete the pair — the
   * agent can join AFTER LocalStack was already confirmed reachable — so this
   * re-runs the same check-and-maybe-start on every poll (idempotent; a no-op
   * once already started) rather than a passive status read.
   */
  @Get()
  async get(@Param('slug') slug: string, @Req() req: SessionRequest) {
    const tenantId = await this.incidents.resolveTenantId(slug);
    const incidentId = await this.demoSeed.findDemoIncidentId(tenantId);
    // No demo is the normal answer for most organizations, not an error: a 404
    // here put a red "Failed to load resource" in the console of every page
    // load that asks (the org dashboard and every war room, 2026-09-27). An
    // empty 200 says the same thing quietly; the client reads both.
    if (!incidentId) return null;
    const [{ state }, connection] = await Promise.all([
      this.incidents.getState(slug, incidentId),
      this.connection.checkAndMaybeStart(slug, incidentId, req.user!.sub),
    ]);
    return {
      incidentId,
      status: state?.status === 'archived' ? 'archived' : 'active',
      connection,
    };
  }

  /**
   * POST /o/:slug/demo/start — a member-initiated replay of the guided demo,
   * for showing a teammate the dual-connection join flow outside the org's
   * one-time, automatic first-run seed. Reuses the live demo incident if one
   * is already in progress; otherwise seeds a fresh one with a clean
   * connection state (`DemoSeedService.startDemo`).
   */
  @Post('start')
  @HttpCode(200)
  async start(@Param('slug') slug: string, @Req() req: SessionRequest) {
    const tenantId = await this.incidents.resolveTenantId(slug);
    return this.demoSeed.startDemo(slug, tenantId, req.user!.sub);
  }

  /**
   * POST /o/:slug/demo/:incidentId/localstack-confirmed — the wizard reports its
   * own client-side `/_localstack/health` success (FR-010/research.md Decision 3).
   * Starts the investigator once this AND the agent-join gate are both true (FR-009).
   */
  @Post(':incidentId/localstack-confirmed')
  @HttpCode(200)
  confirmLocalstack(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Req() req: SessionRequest) {
    return this.connection.confirmLocalstack(slug, incidentId, req.user!.sub);
  }

  /** POST /o/:slug/demo/:incidentId/finish — archive on wizard completion or skip (FR-012). */
  @Post(':incidentId/finish')
  @HttpCode(204)
  async finish(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Body() body: { reason?: 'completed' | 'skipped' },
    @Req() req: SessionRequest,
  ) {
    const timeline = await this.incidents.getTimeline(slug, incidentId);
    const expectedSeq = timeline.length ? Math.max(...timeline.map((e) => e.seq ?? 0)) + 1 : 0;
    await this.incidents.appendEvent(
      slug,
      incidentId,
      { type: 'status.changed', expectedSeq, payload: { status: 'archived', reason: body?.reason ?? 'skipped' } },
      req.user!.sub,
    );
  }
}
