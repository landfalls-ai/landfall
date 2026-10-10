// diagnosis-launcher.ts — 20260825-service-extraction-roadmap US1: THE seam
// between "someone wants an investigation" and "where it executes".
//
// Every run starter goes through here (design-review F3 counted three:
// DiagnosisController's human endpoint, TriggersService's autostart, and the
// demo seed) — a guard spec (diagnosis-launcher-only.spec.ts) keeps it that
// way. `DIAGNOSIS_EXECUTION` decides the path:
//
//   inline (default) — delegate to DiagnosisService.startRun, byte-identical
//     to pre-extraction behavior, including ConflictException propagating to
//     the HTTP caller as a 409.
//   queue — write a `diagnosis-run:{incidentId}` DomainEvent through the
//     transactional outbox; the fixed subjectForEvent mapping publishes it as
//     `landfall.events.{tenantId}.diagnosis-run.{incidentId}` and the
//     background worker's durable consumer executes it
//     (contracts/diagnosis-job.md). The run CLAIM (the atomic "is one already
//     active" check) then happens in the worker at execution time, not here —
//     a duplicate enqueue is resolved by the worker's claim, acked, dropped.
//
// Enqueue failure falls back INLINE with a warning rather than dropping the
// run (spec edge case: bus/DB unavailability must degrade to today's
// behavior, never to a silently lost investigation).
import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AppConfigService } from '@landfall/config';
import { OutboxService, type DomainEvent } from '@landfall/events';
import { PrismaService, resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import { DiagnosisService, type RunStartOptions } from './diagnosis.service';

/** Event type carried by the job envelope (consumed, never projected to UI). */
export const DIAGNOSIS_RUN_REQUESTED = 'diagnosis.run.requested';

/** streamKey prefix — subjectForEvent maps it to `...{tenantId}.diagnosis-run.{incidentId}`. */
export const diagnosisRunStreamKey = (incidentId: string): string => `diagnosis-run:${incidentId}`;

/** Payload shape of a run-request job (data-model.md). */
export interface DiagnosisRunRequested {
  tenantId: string;
  slug: string;
  incidentId: string;
  requestedBy: string;
  requestedAt: string;
  /**
   * specs/20260921-101054-war-room-chat-context (FR-027): the starter's
   * suspicion line, carried so the queue path can record it on
   * `agent.run.started` exactly as the inline path does. Optional and
   * additive; a job without it (every pre-existing envelope) is unchanged.
   * The consumer (`worker/diagnosis-consumer.service.ts`) hands it to
   * `executeRun` as `{ focus }`; a job without it falls back to the newest
   * un-consumed `steer.recorded`.
   */
  focus?: string;
}

@Injectable()
export class DiagnosisLauncher {
  private readonly logger = new Logger(DiagnosisLauncher.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    private readonly diagnosis: DiagnosisService,
  ) {}

  /**
   * Tells the room an investigation was refused by the AI guard (review S2): for the callers that start runs
   * inline and fire-and-forget (the monitoring webhook path), where the refusal would otherwise only be a
   * log line. The queue consumer does the same through DiagnosisService directly.
   */
  async recordRefused(slug: string, incidentId: string, refusal: Parameters<DiagnosisService['recordRefusedRun']>[2]): Promise<void> {
    await this.diagnosis.recordRefusedRun(slug, incidentId, refusal);
  }

  /**
   * Launch an investigation for `slug`/`incidentId` on behalf of `actor`.
   * `tenantId` may be passed when the caller already holds it (the trigger
   * pipeline does); otherwise it is resolved from the slug — through
   * `resolveTenantIdBySlug`, since a bare slug read 404s under RLS. `opts`
   * (FR-027) carries the human endpoint's optional `{ focus }`.
   */
  async launch(
    slug: string,
    incidentId: string,
    actor: string,
    tenantId?: string,
    opts: RunStartOptions = {},
  ): Promise<{ status: string; incidentId: string }> {
    const focus = (opts.focus ?? '').trim();
    const runOpts: RunStartOptions = focus ? { focus } : {};
    if (this.config.diagnosisExecution !== 'queue') {
      return this.diagnosis.startRun(slug, incidentId, actor, runOpts);
    }

    try {
      const tenant = tenantId ?? (await resolveTenantIdBySlug(this.prisma, slug));
      if (!tenant) {
        throw new Error(`could not resolve tenant for slug ${slug}`);
      }
      const requestedAt = new Date().toISOString();
      const event: DomainEvent = {
        id: randomUUID(),
        tenantId: tenant,
        type: DIAGNOSIS_RUN_REQUESTED,
        streamKey: diagnosisRunStreamKey(incidentId),
        seq: 0, // assigned by OutboxService.enqueue
        actorType: 'system',
        actorId: actor,
        // Shape: DiagnosisRunRequested (the consumer's contract).
        payload: { tenantId: tenant, slug, incidentId, requestedBy: actor, requestedAt, ...(focus ? { focus } : {}) },
        occurredAt: requestedAt,
      };
      // outbox_events is FORCE RLS — the write must happen inside the
      // tenant's own scope (the same reason OutboxService's relay re-enters
      // via withTenant per tenant).
      await withTenant(this.prisma, tenant, (tx) => this.outbox.enqueue(tx, event));
      return { status: 'queued', incidentId };
    } catch (e) {
      this.logger.warn(
        `diagnosis enqueue failed (${(e as Error).message}) — falling back to inline execution`,
      );
      return this.diagnosis.startRun(slug, incidentId, actor, runOpts);
    }
  }
}
