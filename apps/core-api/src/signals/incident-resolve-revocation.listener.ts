// incident-resolve-revocation.listener.ts — feature 20260823-105523 (FR-005,
// User Story 3, task T023).
//
// DEFENSE IN DEPTH, not the primary enforcement — say that plainly, because
// it's easy to read a NATS listener like this as THE mechanism. The primary
// enforcement is `SignalsController.invoke`'s own per-request `isIncidentOpen`
// check (`incident-open.util.ts`), which runs on every call regardless of
// whether this listener has fired, is delayed, or is down entirely. This
// listener's job is narrower: keep `SignalsProxyGrant.revokedAt` honest for
// reporting/audit once an incident resolves, using the SAME subscription
// pattern and resolved-status vocabulary `OrgMemoryExtractionService`
// (`org-memory-extraction.service.ts`) already established for exactly this
// event — subscribe to `landfall.events.*.incident.*`, react to a
// `status.changed` transition into a resolved-like status.
import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { EVENT_BUS, type DomainEvent, type EventBus } from '@landfall/events';
import { DEFAULT_RESOLVED_STATUSES } from '@landfall/org-metrics';
import { SignalsProxyGrantService } from './signals-proxy-grant.service';

const INCIDENT_SUBJECT = 'landfall.events.*.incident.*';
const RESOLVED_STATUSES = new Set(DEFAULT_RESOLVED_STATUSES);

@Injectable()
export class IncidentResolveRevocationListener implements OnModuleInit {
  private readonly logger = new Logger(IncidentResolveRevocationListener.name);

  constructor(
    private readonly config: AppConfigService,
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    private readonly signalsProxyGrants: SignalsProxyGrantService,
  ) {}

  async onModuleInit(): Promise<void> {
    // 20260825-service-extraction-roadmap (design-review F17, the rebase-time
    // sibling of F14): this is a NATS live reactor on an ephemeral
    // deliver-new consumer, and the background worker's module graph imports
    // EdgeModule → SignalsProxyGrantModule — so without this gate every
    // worker process would run a second copy. Same three-way semantics as
    // the other four gated reactors: unset BACKGROUND_ROLES = legacy (run
    // here as before), 'none' = the worker owns it. Revocation is
    // idempotent, so this is ownership hygiene, not corruption protection.
    if (!this.config.runsBackgroundRole('reactors')) {
      this.logger.log('incident-resolve revocation left to the background-worker (BACKGROUND_ROLES)');
      return;
    }
    // Matches OrgMemoryExtractionService's own onModuleInit exactly: a
    // subscribe failure is logged and swallowed, never thrown — this
    // listener existing at all is a bonus on top of the per-request check,
    // not something request-handling should ever depend on booting.
    try {
      await this.bus.subscribe(INCIDENT_SUBJECT, (e) => this.onEvent(e));
      this.logger.log(`incident-resolve revocation listening on ${INCIDENT_SUBJECT}`);
    } catch (err) {
      this.logger.warn(`incident-resolve revocation subscribe failed (continuing without it): ${(err as Error).message}`);
    }
  }

  private async onEvent(event: DomainEvent): Promise<void> {
    try {
      if (!event?.streamKey?.startsWith('incident:')) return;
      if (event.type !== 'status.changed') return;
      const status = String((event.payload as Record<string, unknown> | null)?.['status'] ?? '');
      if (!RESOLVED_STATUSES.has(status.toLowerCase())) return;

      const incidentId = event.streamKey.slice('incident:'.length);
      await this.signalsProxyGrants.revokeAllForIncident(event.tenantId, incidentId);
    } catch (err) {
      // Best-effort, matching the per-request check being the real
      // enforcement layer — a failure here never blocks or reverts the
      // incident-resolve transition itself.
      this.logger.warn(`incident-resolve revocation sweep failed: ${(err as Error).message}`);
    }
  }
}
