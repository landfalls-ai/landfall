// workflow-step-subscriber.ts — the NATS subscription that drives the workflow
// runner (pluggable-core T118, research R24). Split out of
// WorkflowStepRunnerService so the runner stays a pure port implementation:
// this class injects WORKFLOW_RUNNER and calls the port, which means whichever
// runner the selector bound (steps or memory) is exercised by the SAME
// subscription path. Injecting the token into the step runner itself would be
// a self-injection cycle when it is the bound runner.
//
// The event-bus-reactive shape (not a direct call from IncidentsService) is the
// one WorkflowStepRunnerService's header documents: WorkflowsModule imports
// IncidentsModule one-directionally and subscribes for itself at startup.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { EVENT_BUS, type DomainEvent, type EventBus } from '@landfall/events';
import { PrismaService, orgByTenantId } from '@landfall/persistence';
import { WORKFLOW_RUNNER, type WorkflowRunner } from './runner.port';
import type { LifecycleStage } from './workflow-config.types';

export const INCIDENT_SUBJECT = 'landfall.events.*.incident.*';
/** Same vocabulary org-memory extraction / org-metrics already use for "is this
 * status resolved-like?" — matched here, not `TERMINAL_INCIDENT_STATUSES`
 * (narrower, disagrees), per the workflows feature's own senior-review correction (M3). */
const RESOLVED_STATUSES = new Set(['resolved', 'closed', 'mitigated', 'recovered', 'done']);

@Injectable()
export class WorkflowStepSubscriber implements OnModuleInit {
  private readonly logger = new Logger(WorkflowStepSubscriber.name);

  constructor(
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    private readonly prisma: PrismaService,
    @Inject(WORKFLOW_RUNNER) private readonly runner: WorkflowRunner,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.bus.subscribe(INCIDENT_SUBJECT, (e) => this.onEvent(e));
      this.logger.log(`workflow step runner "${this.runner.name}" listening on ${INCIDENT_SUBJECT}`);
    } catch (err) {
      this.logger.warn(`workflow step runner subscribe failed (continuing without it): ${(err as Error).message}`);
    }
  }

  /** Exposed (not private) so the dispatch path is unit-testable with a plain DomainEvent. */
  async onEvent(event: DomainEvent): Promise<void> {
    try {
      if (!event?.streamKey?.startsWith('incident:')) return;
      const stage = this.effectiveStage(event);
      if (!stage) return;

      const incidentId = event.streamKey.slice('incident:'.length);
      const slug = await this.slugForTenant(event.tenantId);
      if (!slug) return;

      await this.runner.runStage(slug, incidentId, stage);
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
}
