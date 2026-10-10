// diagnosis-consumer.service.ts — 20260825-service-extraction-roadmap US1:
// the background worker's durable queue consumer for investigation runs
// (contracts/diagnosis-job.md).
import { ConflictException, Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { EVENT_BUS, type DomainEvent, type EventBus } from '@landfall/events';
import { DIAGNOSIS_RUN_REQUESTED, type DiagnosisRunRequested } from '../diagnosis/diagnosis-launcher';
import { DiagnosisService } from '../diagnosis/diagnosis.service';
import { AiGuardrailException } from '../ai-guardrails/ai-guardrail.exception';
import { IncidentsService } from '../incidents/incidents.service';

/** Matches every job the launcher enqueues, across all tenants. */
const FILTER_SUBJECT = 'landfall.events.*.diagnosis-run.>';

/** Server-side durable name: deliveries are load-balanced across worker replicas. */
const DURABLE_NAME = 'background-worker-diagnosis';

/**
 * Extra margin past the run deadline before a started-but-not-terminal run is
 * treated as ABANDONED and recoverable. Comfortably beyond any legitimate
 * in-flight run (which self-terminates at its deadline via withDeadline), so
 * recovery can never race a live worker's own conclusion.
 */
const RECOVERY_MARGIN_MS = 60_000;

/**
 * PR #2008 review round 2, blocking finding 1: the ack deadline is DERIVED
 * from the configured run deadline — staleness threshold (deadline + one
 * margin) strictly BELOW the ack wait (deadline + two margins) — so by the
 * time JetStream first redelivers a crashed worker's delivery, the abandoned
 * run is deterministically past the recovery threshold, at EVERY configured
 * DIAGNOSIS_RUN_TIMEOUT_MS (the schema puts no upper bound on it; a
 * hardcoded 180s ackWait made recovery a race at the default and a
 * guaranteed miss above it).
 */
const ackWaitMsFor = (runTimeoutMs: number): number => runTimeoutMs + 2 * RECOVERY_MARGIN_MS;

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
 * silently dropping exactly the redeliveries the ack wait promises to
 * recover, wedging the incident forever). Exported for the unit spec.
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
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    private readonly diagnosis: DiagnosisService,
    private readonly incidents: IncidentsService,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!this.config.runsBackgroundRole('diagnosis')) {
      this.logger.log('diagnosis role not assigned to this process (BACKGROUND_ROLES) — consumer not started');
      return;
    }
    const ackWaitMs = ackWaitMsFor(this.config.diagnosisRunTimeoutMs);
    await this.bus.subscribeDurable(FILTER_SUBJECT, {
      durableName: DURABLE_NAME,
      ackWaitMs,
      handler: (event, ack) => this.onJob(event, ack),
    });
    this.logger.log(`diagnosis consumer started (${DURABLE_NAME} on ${FILTER_SUBJECT}, ackWait ${ackWaitMs}ms)`);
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
   *    and execute THIS job in its place — the crash-window recovery the
   *    derived ackWait exists for; a FRESH in-flight run → NO ack (review
   *    round 2): the next redelivery either finds it satisfied/terminal, or
   *    finds it stale and recovers — acking here was the last path that
   *    could permanently drop a recovering delivery;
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
      await this.diagnosis.executeRun(job.slug, job.incidentId, job.requestedBy, job.focus ? { focus: job.focus } : {});
      ack();
      this.logger.log(`run finished for incident ${job.incidentId} (org ${job.slug})`);
    } catch (e) {
      // specs/20261010-cost-guardrails: the guard refused this run (a cap, the kill switch, an
      // unverified email). A redelivery would be refused the same way, and a daily cap that frees up
      // hours later must not resurrect a request nobody is waiting for any more, so the job is acked,
      // not left for JetStream to redeliver. The room is told why no investigation started.
      if (e instanceof AiGuardrailException) {
        await this.refused(job, e);
        ack();
        return;
      }
      if (e instanceof ConflictException) {
        try {
          const recovered = await this.diagnosis.recoverAbandonedRun(job.slug, job.incidentId, staleAfterMs);
          if (recovered) {
            try {
              await this.diagnosis.executeRun(job.slug, job.incidentId, job.requestedBy, job.focus ? { focus: job.focus } : {});
            } catch (again) {
              if (again instanceof AiGuardrailException) {
                await this.refused(job, again);
                ack();
                return;
              }
              if (!(again instanceof ConflictException)) {
                // Non-conflict = the CLAIM infra failed post-recovery
                // (review round 2, non-blocking): the gaveup is appended, so
                // leaving this unacked lets a later redelivery execute
                // cleanly rather than silently acking away the request.
                this.logger.warn(
                  `post-recovery claim infra failure for incident ${job.incidentId}; leaving unacked: ${
                    (again as Error).message
                  }`,
                );
                return;
              }
              // A second Conflict means another claimant won the recovered
              // slot — that run satisfies the incident.
              this.logger.debug?.(
                `post-recovery claim for incident ${job.incidentId} taken elsewhere: ${(again as Error).message}`,
              );
            }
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
        // A FRESH conflict is NOT acked (review round 2, finding 1's second
        // belt): the in-flight run either terminates (a later redelivery
        // drops this job via jobSatisfied, or executes it if it was a
        // genuinely newer request) or crashes (a later redelivery finds it
        // past the staleness threshold and recovers). Acking here was the
        // path that could permanently drop the one delivery that would have
        // recovered a wedged incident.
        this.logger.debug?.(
          `job for incident ${job.incidentId} left unacked behind an in-flight run — will redeliver`,
        );
        return;
      }
      this.logger.warn(
        `run claim failed for incident ${job.incidentId}; leaving unacked for redelivery: ${(e as Error).message}`,
      );
    }
  }

  /** Tells the room why the run did not start, and logs it. Never throws. */
  private async refused(job: DiagnosisRunRequested, e: AiGuardrailException): Promise<void> {
    this.logger.warn(`run for incident ${job.incidentId} refused by an AI guardrail (${e.refusal.code}); job dropped`);
    await this.diagnosis.recordRefusedRun(job.slug, job.incidentId, e.refusal);
  }
}
