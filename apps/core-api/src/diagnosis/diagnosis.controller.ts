import { ConflictException, Controller, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { presenceFromTimeline } from '../oncall/oncall-presence';
import { DiagnosisService } from './diagnosis.service';
import { IncidentsService } from '../incidents/incidents.service';

@Controller('o/:slug/incidents/:incidentId')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class DiagnosisController {
  constructor(
    private readonly diagnosis: DiagnosisService,
    private readonly incidents: IncidentsService,
  ) {}

  @Post('diagnose')
  @HttpCode(202)
  async diagnose(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Req() req: SessionRequest) {
    await this.guardDemoGate(slug, incidentId);
    return this.diagnosis.startRun(slug, incidentId, req.user!.sub);
  }

  /**
   * #1031 (feature 036 FR-009): a guided-demo incident promises "the
   * investigation starts the moment both [LocalStack and your coding agent]
   * are live" (DemoWizard's own copy) — enforced today only for the
   * wizard-driven auto-start (DemoConnectionService.checkAndMaybeStart, which
   * re-polls on every `GET /o/:slug/demo`). This manual trigger — the war
   * room header's always-available "Start investigation" button — had no
   * idea that gate existed: a human could run the whole investigate ->
   * hypothesize -> propose -> approve -> execute loop to completion before
   * their own coding agent ever redeemed its join ticket, leaving nothing
   * left for it to investigate by the time it connected.
   *
   * Reads straight off THIS incident's own timeline rather than injecting
   * DemoSeedService/DemoConnectionService — DemoModule already imports
   * DiagnosisModule (for DiagnosisService), so the reverse import would be a
   * module cycle. An ordinary incident carries no `demo.marked` event and is
   * completely unaffected; a finished/skipped demo (`archived`) is also
   * unaffected — the gate only applies to a still-live, not-yet-connected
   * one. Deliberately does NOT also start the run itself when the gate turns
   * out to already be satisfied — the existing poll does that; this only
   * ever refuses a premature one.
   */
  private async guardDemoGate(slug: string, incidentId: string): Promise<void> {
    const timeline = await this.incidents.getTimeline(slug, incidentId);
    if (!timeline.some((e) => e.type === 'demo.marked')) return;

    const { state } = await this.incidents.getState(slug, incidentId);
    if (state?.status === 'archived') return;

    const localstackConfirmed = timeline.some((e) => e.type === 'demo.localstack.confirmed');
    const agentConnected = presenceFromTimeline(timeline).some((p) => p.status !== 'left');
    if (!localstackConfirmed || !agentConnected) {
      throw new ConflictException(
        'Guided demo: the investigation starts once both your LocalStack CLI and your coding agent are connected.',
      );
    }
  }
}
