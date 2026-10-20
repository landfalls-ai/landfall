import { Body, ConflictException, Controller, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { DiagnoseBodySchema, type DiagnoseBody } from '@landfall/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { ReadOnlyRoleGuard } from '../organizations/read-only-role.guard';
import { presenceFromTimeline } from '../oncall/oncall-presence';
import { isGuidedDemoMarker } from '../incidents/incident-events';
import { DiagnosisLauncher } from './diagnosis-launcher';
import { IncidentsService } from '../incidents/incidents.service';

@Controller('o/:slug/incidents/:incidentId')
@UseGuards(SessionAuthGuard, PoliciesGuard, ReadOnlyRoleGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class DiagnosisController {
  constructor(
    private readonly launcher: DiagnosisLauncher,
    private readonly incidents: IncidentsService,
  ) {}

  /**
   * specs/20260921-101054-war-room-chat-context (FR-027, contracts/http.md):
   * the body is optional — `{ focus?: string }` (≤ 500), a person's suspicion
   * line the run records as `focus`/`focusedBy` on `agent.run.started` and
   * hands the investigator as untrusted DATA. An empty body (every
   * pre-existing caller) behaves exactly as before.
   */
  @Post('diagnose')
  @HttpCode(202)
  async diagnose(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Req() req: SessionRequest,
    @Body(new ZodValidationPipe(DiagnoseBodySchema)) body: DiagnoseBody = {},
  ) {
    await this.guardDemoGate(slug, incidentId);
    // 112-diagnosis-run-scope-fix (US3): "is a run already active" used to
    // be guarded HERE, as a read-then-decide check before calling
    // startRun() — a classic check-then-act race an automated review
    // correctly caught (PR #1928): two concurrent requests could both read
    // "no active run" before either had written anything, both pass, and
    // both start independent investigations against the same incident. The
    // guard now lives INSIDE DiagnosisService.startRun() itself, atomic with
    // the `agent.run.started` write under a Postgres advisory lock
    // (`withRunStartLock`) — a controller-level pre-check cannot be made
    // atomic with a write that happens inside a different service's
    // transaction, so it isn't attempted here at all.
    //
    // 20260825-service-extraction-roadmap US1 (design-review F3 — this human
    // endpoint was the missed third starter): routed through the launcher so
    // DIAGNOSIS_EXECUTION=queue sends the run to the background worker. In
    // queue mode the atomic claim happens at execution time in the worker;
    // inline mode keeps the 409-on-active behavior byte-identical.
    return this.launcher.launch(slug, incidentId, req.user!.sub, undefined, body?.focus ? { focus: body.focus } : {});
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
    // The GUIDED demo only (specs/20261002-124029-practice-rooms). A Demo sandbox
    // room carries the same `demo.marked` type with a `practice` run on it; it has
    // no wizard and no dual-connection gate, and its "Start investigation" button
    // works like any room's.
    if (!timeline.some(isGuidedDemoMarker)) return;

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
