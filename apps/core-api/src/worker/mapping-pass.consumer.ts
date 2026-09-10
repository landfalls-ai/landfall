// mapping-pass.consumer.ts — 20260825-architecture-auto-mapping (T028).
//
// The `on-demand` trigger's durable half. Modeled directly on
// `apps/core-api/src/worker/diagnosis-consumer.service.ts` (`DiagnosisConsumerService`) — the
// one existing precedent for "core-api HTTP request hands off real work to a background-role
// process" via the transactional outbox + a durable JetStream consumer (senior design review
// M6, research R16).
//
// DELIBERATELY lives under `apps/core-api/src/worker/` (not `apps/core-api/src/architecture/`)
// and is registered as a root `provider` of `WorkerAppModule` ONLY — never dual-imported into
// `app.module.ts`, never part of the shared `ArchitectureModule` — mirroring
// `DiagnosisConsumerService`'s own placement exactly. Everything else this feature owns
// (the sweep job, the connection-changed reactor) is fine dual-imported and runtime-gated via
// `runsBackgroundRole` (the VoiceModule/OrgMemoryModule precedent) because it is either a
// `ScheduledJob` (gated by `ScheduledJobRegistry`) or an ephemeral reactor with its own gate;
// this file is neither — it is a genuine durable-queue consumer, the one shape in this
// codebase that gets the stronger module-exclusion treatment instead.
import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { EVENT_BUS, type DomainEvent, type EventBus } from '@landfall/events';
import { PrismaService, withTenant } from '@landfall/persistence';
import { MappingPassService } from '../architecture/mapping-pass.service';
import { MAPPING_PASS_REQUESTED_EVENT, type MappingPassRequestedPayload } from '../architecture/mapping-pass.types';

const FILTER_SUBJECT = 'landfall.events.*.mapping-pass.>';
const DURABLE_NAME = 'background-worker-architecture-mapping';
/** Generous relative to a pass's own 30-minute lock TTL (mapping-pass.types.ts) — an unacked
 * delivery is redelivered well after any legitimate in-flight pass would have finished. */
const ACK_WAIT_MS = 40 * 60 * 1000;

@Injectable()
export class MappingPassConsumerService implements OnModuleInit {
  private readonly logger = new Logger(MappingPassConsumerService.name);

  constructor(
    private readonly config: AppConfigService,
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    private readonly prisma: PrismaService,
    private readonly mappingPass: MappingPassService,
  ) {}

  async onModuleInit(): Promise<void> {
    // Defense in depth, mirroring DiagnosisConsumerService: this service is only ever
    // registered in WorkerAppModule (module-exclusion is the primary guarantee), but the
    // runtime check costs nothing and keeps the same shape as every other gated service here.
    if (!this.config.runsBackgroundRole('reactors')) {
      this.logger.log('architecture-mapping on-demand consumer not started (BACKGROUND_ROLES)');
      return;
    }
    await this.bus.subscribeDurable(FILTER_SUBJECT, {
      durableName: DURABLE_NAME,
      ackWaitMs: ACK_WAIT_MS,
      handler: (event, ack) => this.onJob(event, ack),
    });
    this.logger.log(`architecture-mapping on-demand consumer started (${DURABLE_NAME} on ${FILTER_SUBJECT})`);
  }

  private async onJob(event: DomainEvent, ack: () => void): Promise<void> {
    if (event.type !== MAPPING_PASS_REQUESTED_EVENT) {
      ack();
      return;
    }
    const job = event.payload as unknown as MappingPassRequestedPayload;
    try {
      // Idempotency: a MappingPass already in a terminal state must not be re-run on
      // redelivery — MappingPassService.runOne itself checks this (mirrors
      // DiagnosisConsumerService's jobSatisfied check), so this handler only needs to confirm
      // the row still exists before delegating.
      const exists = await withTenant(this.prisma, job.tenantId, (tx) =>
        tx.mappingPass.findFirst({ where: { id: job.mappingPassId, tenantId: job.tenantId }, select: { id: true } }),
      );
      if (!exists) {
        this.logger.warn(`mapping pass ${job.mappingPassId} for tenant ${job.tenantId} no longer exists — dropping job`);
        ack();
        return;
      }
      await this.mappingPass.runOne(job.tenantId, 'on-demand', job.mappingPassId);
      ack();
    } catch (e) {
      // No ack — leave for redelivery after ACK_WAIT_MS, mirroring DiagnosisConsumerService's
      // own "an unexplained failure should not be silently dropped" posture.
      this.logger.warn(`architecture-mapping on-demand job failed for mapping pass ${job.mappingPassId}; leaving unacked for redelivery: ${(e as Error).message}`);
    }
  }
}
