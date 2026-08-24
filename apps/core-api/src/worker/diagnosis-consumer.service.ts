// diagnosis-consumer.service.ts — 20260825-service-extraction-roadmap US1:
// the background worker's durable queue consumer for investigation runs
// (contracts/diagnosis-job.md).
import { ConflictException, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { NatsEventBus, type DomainEvent } from '@landfall/events';
import { DIAGNOSIS_RUN_REQUESTED, type DiagnosisRunRequested } from '../diagnosis/diagnosis-launcher';
import { DiagnosisService } from '../diagnosis/diagnosis.service';
import { IncidentsService } from '../incidents/incidents.service';

/** Matches every job the launcher enqueues, across all tenants. */
const FILTER_SUBJECT = 'landfall.events.*.diagnosis-run.>';

/** Server-side durable name: deliveries are load-balanced across worker replicas. */
const DURABLE_NAME = 'background-worker-diagnosis';

/**
 * One attempt's ack deadline. Sized ABOVE the run's own hard deadline
 * (DIAGNOSIS_RUN_TIMEOUT_MS, default 120s) with margin, so an in-progress run
 * is never redelivered out from under itself; a worker that CRASHES mid-run
 * leaves the delivery unacked and JetStream redelivers after this window.
 */
const ACK_WAIT_MS = 180_000;

@Injectable()
export class DiagnosisConsumerService implements OnModuleInit {
  private readonly logger = new Logger(DiagnosisConsumerService.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly bus: NatsEventBus,
    private readonly diagnosis: DiagnosisService,
    private readonly incidents: IncidentsService,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!this.config.runsBackgroundRole('diagnosis')) {
      this.logger.log('diagnosis role not assigned to this process (BACKGROUND_ROLES) — consumer not started');
      return;
    }
    await this.bus.subscribeDurable(FILTER_SUBJECT, {
      durableName: DURABLE_NAME,
      ackWaitMs: ACK_WAIT_MS,
      handler: (event, ack) => this.onJob(event, ack),
    });
    this.logger.log(`diagnosis consumer started (${DURABLE_NAME} on ${FILTER_SUBJECT})`);
  }

  /**
   * At-least-once handler. The ack discipline IS the crash-recovery story:
   *  - run reached a terminal state (concluded/gaveup — executeRun's own catch
   *    guarantees it never rejects for a run failure) → ack;
   *  - the run CLAIM says one is already active or done (ConflictException)
   *    → ack and drop: this is the redelivery-idempotency path, the claim is
   *    atomic server-side state, not a local guess;
   *  - anything else (the claim itself failed — DB unreachable, tenant
   *    unresolvable) → NO ack, so JetStream redelivers after ackWait.
   */
  private async onJob(event: DomainEvent, ack: () => void): Promise<void> {
    if (event.type !== DIAGNOSIS_RUN_REQUESTED) {
      // Filter subject should make this unreachable; ack rather than wedge
      // the stream on a foreign event.
      ack();
      return;
    }
    const job = event.payload as unknown as DiagnosisRunRequested;
    try {
      // Redelivery idempotency, the ALREADY-TERMINAL half (the claim inside
      // executeRun only refuses a run that is still ACTIVE): a run that
      // STARTED at or after this job was requested means this request has
      // been satisfied — a crash-after-terminal-before-ack redelivery, or a
      // duplicate enqueue — and must be dropped, not re-run. Compared on
      // occurredAt >= requestedAt so a genuinely new later request (which
      // carries a later requestedAt than every prior start) still executes.
      const timeline = await this.incidents.getTimeline(job.slug, job.incidentId);
      const satisfied = timeline.some(
        (e) =>
          e.type === 'agent.run.started' &&
          typeof e.occurredAt === 'string' &&
          e.occurredAt >= job.requestedAt,
      );
      if (satisfied) {
        ack();
        this.logger.debug?.(
          `job for incident ${job.incidentId} already satisfied by a run started after ${job.requestedAt} — dropped`,
        );
        return;
      }
      await this.diagnosis.executeRun(job.slug, job.incidentId, job.requestedBy);
      ack();
      this.logger.log(`run finished for incident ${job.incidentId} (org ${job.slug})`);
    } catch (e) {
      if (e instanceof ConflictException) {
        ack();
        this.logger.debug?.(
          `redelivered/duplicate job for incident ${job.incidentId} dropped (run already active or concluded)`,
        );
        return;
      }
      this.logger.warn(
        `run claim failed for incident ${job.incidentId}; leaving unacked for redelivery: ${(e as Error).message}`,
      );
    }
  }
}
