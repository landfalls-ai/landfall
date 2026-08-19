// workflow-step-runner.service.ts — feature 20260818 (incident-lifecycle-workflows).
//
// CORRECTED DURING IMPLEMENTATION from the design in contracts.md's first
// draft (a direct fire-and-forget call from IncidentsService.appendInternal):
// that shape would require WorkflowsModule to import IncidentsModule (for
// IncidentsService) WHILE IncidentsModule would need to import WorkflowsModule
// (to inject WorkflowStepRunnerService into IncidentsService) — a circular
// module dependency, exactly the class of mistake this codebase's own
// `module-exports.spec.ts` and the Grandbo feature's own recorded
// OnboardingModule cycle both exist to catch. `OrgMemoryExtractionService`
// (feature 054) already solved this identical problem — "something needs to
// react to an incident event, without the incident module knowing it exists"
// — by being EVENT-BUS-REACTIVE (`NatsEventBus.subscribe` on the same
// `landfall.events.*.incident.*` wildcard `ChatReactionService`/org-memory
// already use) rather than directly injected into `IncidentsService`. This
// service follows that exact, precedented shape instead: WorkflowsModule
// imports IncidentsModule (one-directional, no cycle), and this service
// subscribes for itself at startup.
import { ConflictException, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { NatsEventBus, type DomainEvent } from '@landfall/events';
import { PrismaService, orgByTenantId, resolveTenantIdBySlug } from '@landfall/persistence';
import { IncidentsService } from '../incidents/incidents.service';
import { projectState } from '../incidents/incident-events';
import { SignalsService } from '../signals/signals.service';
import { RemediationService } from '../remediation/remediation.service';
import { INTEGRATION_TO_SOURCE } from '../signals/tenant-credential-resolver';
import {
  WORKFLOW_FINDING_EVENT_TYPE,
  WORKFLOW_STEPS_STARTED_EVENT_TYPE,
  WORKFLOW_SYSTEM_ACTOR,
  type ActionStepConfig,
  type LifecycleStage,
  type QueryStepConfig,
  type WorkflowConfig,
  type WorkflowFindingPayload,
} from './workflow-config.types';

const INCIDENT_SUBJECT = 'landfall.events.*.incident.*';
/** Same vocabulary org-memory extraction / org-metrics already use for "is this
 * status resolved-like?" — matched here, not `TERMINAL_INCIDENT_STATUSES`
 * (narrower, disagrees), per this feature's own senior-review correction (M3). */
const RESOLVED_STATUSES = new Set(['resolved', 'closed', 'mitigated', 'recovered', 'done']);

@Injectable()
export class WorkflowStepRunnerService implements OnModuleInit {
  private readonly logger = new Logger(WorkflowStepRunnerService.name);

  constructor(
    private readonly bus: NatsEventBus,
    private readonly prisma: PrismaService,
    private readonly incidents: IncidentsService,
    private readonly signals: SignalsService,
    private readonly remediation: RemediationService,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.bus.subscribe(INCIDENT_SUBJECT, (e) => this.onEvent(e));
      this.logger.log(`workflow step runner listening on ${INCIDENT_SUBJECT}`);
    } catch (err) {
      this.logger.warn(`workflow step runner subscribe failed (continuing without it): ${(err as Error).message}`);
    }
  }

  private async onEvent(event: DomainEvent): Promise<void> {
    try {
      if (!event?.streamKey?.startsWith('incident:')) return;
      const stage = this.effectiveStage(event);
      if (!stage) return;

      const incidentId = event.streamKey.slice('incident:'.length);
      const slug = await this.slugForTenant(event.tenantId);
      if (!slug) return;

      await this.runStage(slug, incidentId, stage);
    } catch (err) {
      this.logger.warn(`workflow step run failed: ${(err as Error).message}`);
    }
  }

  /** Which stage (if any) this specific event should trigger steps for.
   * `stage.changed` names its own stage directly; a `status.changed` landing
   * on a resolved-like status is the Landfall trigger (research.md's OR
   * rule — `IncidentState.stage` itself is never rewritten by this, only
   * `runStage`'s own filtering treats it as reached). */
  private effectiveStage(event: DomainEvent): LifecycleStage | null {
    if (event.type === 'stage.changed') {
      const stage = (event.payload as Record<string, unknown> | null)?.['stage'];
      return typeof stage === 'string' ? (stage as LifecycleStage) : null;
    }
    if (event.type === 'status.changed') {
      const status = String((event.payload as Record<string, unknown> | null)?.['status'] ?? '').toLowerCase();
      return RESOLVED_STATUSES.has(status) ? 'landfall' : null;
    }
    return null;
  }

  private async slugForTenant(tenantId: string): Promise<string | null> {
    const org = await orgByTenantId(this.prisma, tenantId, { slug: true });
    return org?.slug ?? null;
  }

  /** Run every enabled, trigger-source-matching step configured for `stage`,
   * for this one incident. Never throws out of `onEvent` — each step is its
   * own try/catch, and the idempotency claim below is the only thing that
   * can make this a no-op. Exposed (not private) so it stays directly
   * unit-testable without constructing a real DomainEvent. */
  async runStage(slug: string, incidentId: string, stage: LifecycleStage): Promise<void> {
    const config = await this.readConfig(slug);
    const stageConfig = config?.stages[stage];
    if (!stageConfig) return; // FR-014: unconfigured stage, no behavior change

    const claimed = await this.claimStage(slug, incidentId, stage);
    if (!claimed) return; // already ran for this incident+stage (senior review S2)

    // NOTE: `IncidentsService.getState()` returns `@landfall/contracts`'s
    // `IncidentState` — a thin `{incidentId?, throughSeq?, state?}` envelope,
    // a DIFFERENT type from this module's own richly-typed `IncidentState`
    // despite the identical name (the same class of same-named-type
    // collision this session's other feature already hit once with
    // `TriggerSource`). Projecting the timeline directly here, with the real
    // `IncidentState`/`projectState` this feature's own `stage` field lives
    // on, avoids depending on that mismatched contract type.
    const tl = await this.incidents.getTimeline(slug, incidentId);
    const state = projectState(tl.map((e) => ({ type: e.type ?? '', payload: (e.payload ?? {}) as Record<string, unknown> })));
    const alertSource = state.alertSource ?? undefined;
    const matches = (scope: string | undefined) => !scope || scope === alertSource;

    for (const step of stageConfig.querySteps) {
      if (!step.enabled || !matches(step.triggerSourceScope)) continue;
      await this.runQueryStep(slug, incidentId, stage, step);
    }
    for (const step of stageConfig.actionSteps) {
      if (!step.enabled || !matches(step.triggerSourceScope)) continue;
      await this.runActionStep(slug, incidentId, stage, step);
    }
    // Landfall's two named closing steps need no call here by design
    // (research.md R3): the postmortem draft is already pull-based/on-demand,
    // and org-memory extraction already reacts to the same status transition
    // independently of this feature — `postmortemPrompt` is read by the web
    // UI directly off the config, never acted on by this service.
  }

  /** RLS-safe read (senior review S6). */
  private async readConfig(slug: string): Promise<WorkflowConfig | null> {
    const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    if (!tenantId) return null;
    const org = await orgByTenantId(this.prisma, tenantId, { workflowConfig: true });
    return (org?.workflowConfig as WorkflowConfig | null) ?? null;
  }

  /**
   * OCC-guarded idempotency claim (senior review S2), a lighter adaptation of
   * `OrgMemoryExtractionService.claimStart`'s started/completed pattern: this
   * feature's steps are a handful of synchronous-within-one-call HTTP
   * round-trips, not a long-running background job, so a single `started`
   * marker per incident+stage is enough — no staleness/abandon window needed.
   */
  private async claimStage(slug: string, incidentId: string, stage: LifecycleStage): Promise<boolean> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      const already = tl.some(
        (e) => e.type === WORKFLOW_STEPS_STARTED_EVENT_TYPE && (e.payload as { stage?: string } | undefined)?.stage === stage,
      );
      if (already) return false;

      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendSystemEvent(
          slug,
          incidentId,
          { type: WORKFLOW_STEPS_STARTED_EVENT_TYPE, expectedSeq, payload: { stage, at: new Date().toISOString() } },
          WORKFLOW_SYSTEM_ACTOR,
        );
        return true;
      } catch (e) {
        if (e instanceof ConflictException) continue; // someone else just appended — re-read and reassess
        throw e;
      }
    }
    return false;
  }

  private async postFinding(slug: string, incidentId: string, payload: WorkflowFindingPayload): Promise<void> {
    const tl = await this.incidents.getTimeline(slug, incidentId);
    const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
    try {
      await this.incidents.appendSystemEvent(
        slug,
        incidentId,
        { type: WORKFLOW_FINDING_EVENT_TYPE, expectedSeq, payload: payload as unknown as Record<string, unknown> },
        WORKFLOW_SYSTEM_ACTOR,
      );
    } catch (e) {
      this.logger.warn(`workflow finding post failed for ${slug}/${incidentId}: ${(e as Error).message}`);
    }
  }

  /** Corrected per senior review M6: `operation`/`params` (not implied by
   * `integrationId` alone), `integrationId` translated to the signals
   * `source` vocabulary via `INTEGRATION_TO_SOURCE`. */
  private async runQueryStep(slug: string, incidentId: string, stage: LifecycleStage, step: QueryStepConfig): Promise<void> {
    const source = INTEGRATION_TO_SOURCE[step.integrationId] ?? step.integrationId;
    try {
      const { ctx } = await this.signals.resolveContext(slug, incidentId, WORKFLOW_SYSTEM_ACTOR);
      const result = await this.signals.invoke(source, step.operation, step.params ?? {}, ctx, incidentId);
      await this.postFinding(slug, incidentId, { stage, stepId: step.id, integrationId: step.integrationId, operation: step.operation, result });
    } catch (err) {
      // Corrected per senior review M6/R5: an unregistered plugin (not
      // agent-readable today) throws the same as any other invoke failure —
      // both land here as a recorded, non-blocking failure/unavailability
      // finding (FR-007/FR-010), never a thrown exception out of runStage.
      await this.postFinding(slug, incidentId, {
        stage,
        stepId: step.id,
        integrationId: step.integrationId,
        operation: step.operation,
        error: (err as Error).message,
        unavailable: true,
      });
    }
  }

  /** Corrected per senior review M1/M7: proposeAsSystem (system actor, no
   * unconditional human stamp), never propose(). Approved execution runs
   * through the existing, unmodified pipeline — today that means the
   * always-registered SimulationWriteAdapter, honestly labeled `simulated:
   * true` on the resulting timeline entry, since no real ticketing adapter
   * exists yet (FR-013). */
  private async runActionStep(slug: string, incidentId: string, stage: LifecycleStage, step: ActionStepConfig): Promise<void> {
    try {
      await this.remediation.proposeAsSystem(slug, incidentId, WORKFLOW_SYSTEM_ACTOR, {
        actionType: step.actionType,
        description: `Workflow step (${stage}): ${step.actionType} via ${step.integrationId}`,
        dryRunPreview: `Would run ${step.actionType} against ${step.integrationId} — awaiting human approval`,
        origin: 'workflow',
      });
    } catch (err) {
      await this.postFinding(slug, incidentId, {
        stage,
        stepId: step.id,
        integrationId: step.integrationId,
        operation: step.actionType,
        error: (err as Error).message,
      });
    }
  }
}
