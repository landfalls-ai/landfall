// demo-connection.service.ts — feature 036 US3: the dual-connection gate.
// Investigation MUST NOT start (FR-009) until BOTH signals are true:
//   1. the browser's own client-side check of the hosted LocalStack's
//      /_localstack/health confirmed reachable, reported here and recorded as
//      an event (research.md Decision 3 — an honest "the shared sandbox is up"
//      signal, never a per-user connection proof);
//   2. the coding agent joined the room (the existing edge presence roster,
//      fed by the unmodified 021 share-link/redeem flow).
// Both signals — and the "already started" marker that makes starting the
// investigator idempotent under concurrent polls — are ordinary timeline
// events, so this reuses the same optimistic-concurrency append pattern as
// EdgeShareService.consume() rather than any new in-memory or persisted state.
import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { presenceFromTimeline } from '../oncall/oncall-presence';
import { IncidentsService } from '../incidents/incidents.service';
import { DiagnosisLauncher } from '../diagnosis/diagnosis-launcher';

export const LOCALSTACK_CONFIRMED_EVENT = 'demo.localstack.confirmed';
export const INVESTIGATION_STARTED_EVENT = 'demo.investigation.started';

export interface DemoConnectionStatus {
  localstackConfirmed: boolean;
  agentConnected: boolean;
  investigationStarted: boolean;
}

@Injectable()
export class DemoConnectionService {
  private readonly logger = new Logger(DemoConnectionService.name);

  constructor(
    private readonly incidents: IncidentsService,
    private readonly diagnosis: DiagnosisLauncher,
  ) {}

  private statusFromTimeline(
    timeline: Array<{ type?: string | null; occurredAt?: string | null; payload?: unknown; seq?: number }>,
  ): DemoConnectionStatus {
    return {
      localstackConfirmed: timeline.some((e) => e.type === LOCALSTACK_CONFIRMED_EVENT),
      // Only a still-present (or idle/"away") participant counts — one who
      // explicitly left is not a live connection anymore.
      agentConnected: presenceFromTimeline(timeline).some((p) => p.status !== 'left'),
      investigationStarted: timeline.some((e) => e.type === INVESTIGATION_STARTED_EVENT),
    };
  }

  /** The incident's current status, folded from its latest `status.changed`. */
  private latestStatus(
    timeline: Array<{ type?: string | null; payload?: unknown; seq?: number }>,
  ): string | undefined {
    let status: string | undefined;
    let bestSeq = -1;
    for (const e of timeline) {
      if (e.type !== 'status.changed') continue;
      const seq = e.seq ?? 0;
      if (seq < bestSeq) continue;
      const value = (e.payload as Record<string, unknown> | undefined)?.['status'];
      if (typeof value === 'string') {
        status = value;
        bestSeq = seq;
      }
    }
    return status;
  }

  /**
   * Records the browser's own /_localstack/health success (FR-010's client-side
   * check reported back). Idempotent — a repeated report is a no-op. Then checks
   * whether both gates are now satisfied and starts the investigator exactly
   * once if so (FR-009).
   */
  async confirmLocalstack(slug: string, incidentId: string, actorUserId: string): Promise<DemoConnectionStatus> {
    await this.appendOnce(slug, incidentId, actorUserId, LOCALSTACK_CONFIRMED_EVENT, {});
    return this.checkAndMaybeStart(slug, incidentId, actorUserId);
  }

  /**
   * Re-checks both gates (e.g. called on a presence-poll tick, not only after
   * confirmLocalstack) and starts the investigator exactly once, the first time
   * both are true. Safe to call repeatedly and concurrently.
   */
  async checkAndMaybeStart(slug: string, incidentId: string, actorUserId: string): Promise<DemoConnectionStatus> {
    const timeline = await this.incidents.getTimeline(slug, incidentId);
    const status = this.statusFromTimeline(timeline);
    // #1048: a skipped guided demo is archived at seq 2 with its scenario data
    // never seeded — auto-starting an investigation there is a guaranteed
    // zero-findings run that reads as "diagnosis is broken" to a new user.
    if (this.latestStatus(timeline) === 'archived') {
      return status;
    }
    if (status.localstackConfirmed && status.agentConnected && !status.investigationStarted) {
      // appendOnce's optimistic-concurrency retry is what makes "start exactly
      // once" safe under concurrent pollers: only the winner of the race to
      // append INVESTIGATION_STARTED_EVENT actually calls startRun.
      const appended = await this.appendOnceReportingWinner(slug, incidentId, actorUserId, INVESTIGATION_STARTED_EVENT, {});
      if (appended) {
        void this.diagnosis
          .launch(slug, incidentId, actorUserId)
          .catch((e) => this.logger.warn(`demo investigator autostart failed for ${incidentId}: ${(e as Error).message}`));
        return { ...status, investigationStarted: true };
      }
    }
    return status;
  }

  /** Appends `type` once (no-op if already present), retrying on concurrent-append conflicts. */
  private async appendOnce(
    slug: string,
    incidentId: string,
    actorUserId: string,
    type: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    await this.appendOnceReportingWinner(slug, incidentId, actorUserId, type, payload);
  }

  /** Same as {@link appendOnce}, but reports whether THIS call was the one that appended it. */
  private async appendOnceReportingWinner(
    slug: string,
    incidentId: string,
    actorUserId: string,
    type: string,
    payload: Record<string, unknown>,
  ): Promise<boolean> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const timeline = await this.incidents.getTimeline(slug, incidentId);
      if (timeline.some((e) => e.type === type)) return false;
      const expectedSeq = timeline.length ? Math.max(...timeline.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendEvent(slug, incidentId, { type, expectedSeq, payload }, actorUserId);
        return true;
      } catch (e) {
        if (e instanceof ConflictException) continue; // concurrent writer — re-read + retry
        throw e;
      }
    }
    throw new ConflictException(`could not record ${type} after retries`);
  }
}
