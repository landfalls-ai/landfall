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

/**
 * Extra margin past the run deadline before a started-but-not-terminal run is
 * treated as ABANDONED and recoverable. Comfortably beyond any legitimate
 * in-flight run (which self-terminates at its deadline via withDeadline), so
 * recovery can never race a live worker's own conclusion.
 */
const RECOVERY_MARGIN_MS = 60_000;

const TERMINAL_TYPES = new Set(['agent.run.concluded', 'agent.run.gaveup']);

interface LifecycleRow {
  seq?: number;
  type?: string;
  occurredAt?: string;
}

/**
 * True when this job's request has been genuinely SATISFIED: a run STARTED at
 * or after the request AND that run reached a terminal event. A bare
 * `agent.run.started` with no later terminal is NOT satisfaction — it is
 * either a run still in flight (the claim refuses duplicates) or the crash
 * window this consumer's redelivery exists to recover (PR #2008 review,
 * blocking finding 1: the first draft treated a start alone as satisfied,
 * silently dropping exactly the redeliveries ACK_WAIT_MS promises to recover
 * and wedging the incident forever). Exported for the unit spec.
 */
export function jobSatisfied(timeline: readonly LifecycleRow[], requestedAt: string): boolean {
  const started = [...timeline]
    .reverse()
    .find(
      (e) =>
        e.type === 'agent.run.started' &&
        typeof e.occurredAt === 'string' &&
        e.occurredAt >= requestedAt,
    );
  if (!started) return false;
  return timeline.some(
    (e) => TERMINAL_TYPES.has(e.type ?? '') && (e.seq ?? -1) > (started.seq ?? -1),
  );
}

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
   *  - request SATISFIED (a run started at/after it AND reached a terminal
   *    event — jobSatisfied above) → ack, drop;
   *  - otherwise execute; terminal state reached (executeRun's own catch
   *    guarantees it never rejects for a run failure) → ack;
   *  - the claim refuses (ConflictException — a run is "active"): if that run
   *    is ABANDONED (started, no terminal, past deadline + margin), append its
   *    `gaveup` under the claim lock (DiagnosisService.recoverAbandonedRun)
   *    and execute THIS job in its place — the crash-window recovery
   *    ACK_WAIT_MS exists for; a FRESH in-flight run → ack, drop (its own
   *    worker owns it and will terminate it);
   *  - anything else (timeline read failure, claim infra failure, recovery
   *    failure) → NO ack, so JetStream redelivers after ackWait.
   */
  private async onJob(event: DomainEvent, ack: () => void): Promise<void> {
    if (event.type !== DIAGNOSIS_RUN_REQUESTED) {
      // Filter subject should make this unreachable; ack rather than wedge
      // the stream on a foreign event.
      ack();
      return;
    }
    const job = event.payload as unknown as DiagnosisRunRequested;
    const staleAfterMs = this.config.diagnosisRunTimeoutMs + RECOVERY_MARGIN_MS;
    try {
      const timeline = await this.incidents.getTimeline(job.slug, job.incidentId);
      if (jobSatisfied(timeline, job.requestedAt)) {
        ack();
        this.logger.debug?.(
          `job for incident ${job.incidentId} already satisfied by a concluded run started after ${job.requestedAt} — dropped`,
        );
        return;
      }
      await this.diagnosis.executeRun(job.slug, job.incidentId, job.requestedBy);
      ack();
      this.logger.log(`run finished for incident ${job.incidentId} (org ${job.slug})`);
    } catch (e) {
      if (e instanceof ConflictException) {
        try {
          const recovered = await this.diagnosis.recoverAbandonedRun(job.slug, job.incidentId, staleAfterMs);
          if (recovered) {
            await this.diagnosis.executeRun(job.slug, job.incidentId, job.requestedBy).catch((again) => {
              // A second Conflict means another claimant won the recovered
              // slot — that run satisfies the incident. executeRun cannot
              // reject for a run failure, so claimed-elsewhere is the only
              // meaning here.
              this.logger.debug?.(
                `post-recovery claim for incident ${job.incidentId} taken elsewhere: ${(again as Error).message}`,
              );
            });
            ack();
            this.logger.warn(`recovered abandoned run and re-executed job for incident ${job.incidentId}`);
            return;
          }
        } catch (recoveryError) {
          this.logger.warn(
            `abandoned-run recovery failed for incident ${job.incidentId}; leaving unacked for redelivery: ${
              (recoveryError as Error).message
            }`,
          );
          return; // no ack — redeliver
        }
        ack();
        this.logger.debug?.(
          `redelivered/duplicate job for incident ${job.incidentId} dropped (a fresh run is genuinely in flight)`,
        );
        return;
      }
      this.logger.warn(
        `run claim failed for incident ${job.incidentId}; leaving unacked for redelivery: ${(e as Error).message}`,
      );
    }
  }
}
