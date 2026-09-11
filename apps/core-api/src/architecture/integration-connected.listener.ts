// integration-connected.listener.ts — 20260825-architecture-auto-mapping (T026).
//
// The `connection-changed` trigger (FR-013). Ephemeral (deliver-new, not durable)
// `bus.subscribe`, exactly like `OrgMemoryExtractionService`/`IncidentResolveRevocationListener`
// (research R16) — gated on `runsBackgroundRole('reactors')` inside `onModuleInit`, so this
// listener's code (and the mapping pass it calls into) only ever runs inside
// background-worker, never core-api, WITHOUT needing a second queue hop on top of the event
// bus (senior design review M4/M6). `IntegrationsModule` never imports this module or anything
// in it — the coupling is entirely through the event bus.
//
// A dropped delivery here only costs the org the same-day freshness SC-006 asks for: FR-013's
// already-required 24-hour scheduled pass (mapping-pass-sweep.job.ts) is an unconditional
// backstop, so ephemeral (at-most-once) delivery is a deliberate, documented trade-off, not an
// oversight (research R16).
import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { EVENT_BUS, type DomainEvent, type EventBus } from '@landfall/events';
import { MappingPassService } from './mapping-pass.service';
import { INTEGRATION_CONNECTED_EVENT, type IntegrationConnectedPayload } from './mapping-pass.types';

const INTEGRATION_SUBJECT = 'landfall.events.*.integration.*';
const MAPPABLE_INTEGRATIONS = new Set(['aws', 'github']);

@Injectable()
export class IntegrationConnectedListener implements OnModuleInit {
  private readonly logger = new Logger(IntegrationConnectedListener.name);

  constructor(
    private readonly config: AppConfigService,
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    private readonly mappingPass: MappingPassService,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!this.config.runsBackgroundRole('reactors')) {
      this.logger.log('architecture-mapping connection-changed trigger left to the background-worker (BACKGROUND_ROLES)');
      return;
    }
    try {
      await this.bus.subscribe(INTEGRATION_SUBJECT, (e) => this.onEvent(e));
      this.logger.log(`architecture-mapping connection-changed listener started on ${INTEGRATION_SUBJECT}`);
    } catch (err) {
      this.logger.warn(`architecture-mapping connection-changed subscribe failed (continuing without it): ${(err as Error).message}`);
    }
  }

  private async onEvent(event: DomainEvent): Promise<void> {
    try {
      if (event.type !== INTEGRATION_CONNECTED_EVENT) return;
      const payload = event.payload as unknown as IntegrationConnectedPayload;
      if (!MAPPABLE_INTEGRATIONS.has(payload.integrationId)) return;
      await this.mappingPass.runOne(payload.tenantId, 'connection-changed');
    } catch (err) {
      // Fire-and-forget, best-effort (research R3's own precedent for exactly this class of
      // pass) — a failure here must never disturb the event bus or the connection flow that
      // already succeeded; the daily scheduled pass is the backstop.
      this.logger.warn(`architecture-mapping connection-changed trigger failed: ${(err as Error).message}`);
    }
  }
}
