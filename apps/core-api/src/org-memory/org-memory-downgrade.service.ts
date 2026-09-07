// org-memory-downgrade.service.ts — FR-015/R5: when a claim a memory entry
// rested on is later quarantined or demoted — even after the source incident
// has already closed — mark the entry downgraded. Retained forever, never
// deleted (the user's explicit direction during clarification).
//
// Event-reactive, same subscription as extraction (R3/R5): reacts only to the
// specific vetting-decision event types that can invalidate a previously
// admitted claim (`context.quarantined`, `claim.demoted`, `claim.withdrawn`),
// not every event — a downgrade check has a real cost (recomputing
// quarantine/admission for that incident) and most events are irrelevant to it.
import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { EVENT_BUS, type DomainEvent, type EventBus } from '@landfall/events';
import { projectVetting, projectClaims, VETTING_EVENT_TYPES, CLAIM_EVENT_TYPES, type VettingEvent } from '@landfall/vetting';
import { isSourceClaimStillAdmitted, MEMORY_STORE, type MemoryStore, type SourceClaimRef } from '@landfall/org-memory';
import { IncidentsService } from '../incidents/incidents.service';
import { orgByTenantId, PrismaService, withTenant } from '@landfall/persistence';
import { AdmissionService } from '../vetting/admission.service';
import { verifiedSeqsOf } from './claim-mapping';

const INCIDENT_SUBJECT = 'landfall.events.*.incident.*';
/** Only these can invalidate a claim already admitted into memory.
 * `context.quarantined` is the DERIVED transition a corroborated flag/vote
 * produces; `context.override` is the human override path (`decision:
 * 'quarantine'` beats the tally directly, without a derived event of its
 * own) — both must be watched, or a human override would silently fail to
 * ever downgrade anything. */
const DOWNGRADE_TRIGGER_TYPES = new Set<string>([
  VETTING_EVENT_TYPES.quarantined,
  VETTING_EVENT_TYPES.override,
  CLAIM_EVENT_TYPES.demoted,
  CLAIM_EVENT_TYPES.withdrawn,
]);
const RESOLVED_STATUSES = new Set(['resolved', 'closed', 'mitigated', 'recovered', 'done']);

@Injectable()
export class OrgMemoryDowngradeService implements OnModuleInit {
  private readonly logger = new Logger(OrgMemoryDowngradeService.name);

  constructor(
    private readonly config: AppConfigService,
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    private readonly incidents: IncidentsService,
    private readonly prisma: PrismaService,
    private readonly admission: AdmissionService,
    // pluggable-core T075: the backend-neutral port, never a concrete store.
    @Inject(MEMORY_STORE) private readonly repo: MemoryStore,
  ) {}

  async onModuleInit(): Promise<void> {
    // 20260825-service-extraction-roadmap (design-review F14): role-gated like
    // every other NATS live reactor the background worker's module graph
    // duplicates — unset = legacy (run here), 'none' = the worker owns it.
    if (!this.config.runsBackgroundRole('reactors')) {
      this.logger.log('org-memory downgrade detector left to the background-worker (BACKGROUND_ROLES)');
      return;
    }
    try {
      await this.bus.subscribe(INCIDENT_SUBJECT, (e) => this.onEvent(e));
      this.logger.log(`org-memory downgrade detector listening on ${INCIDENT_SUBJECT}`);
    } catch (err) {
      this.logger.warn(`org-memory downgrade subscribe failed (continuing without it): ${(err as Error).message}`);
    }
  }

  private async onEvent(event: DomainEvent): Promise<void> {
    try {
      if (!event?.streamKey?.startsWith('incident:')) return;
      if (!DOWNGRADE_TRIGGER_TYPES.has(event.type)) return;
      const incidentId = event.streamKey.slice('incident:'.length);
      const slug = await this.slugForTenant(event.tenantId);
      if (!slug) return;

      // Only relevant on an ALREADY-CLOSED incident (R5) — a still-open
      // incident's claims haven't been extracted into memory yet at all.
      const state = (await this.incidents.getState(slug, incidentId).catch(() => null)) as { state?: { status?: string | null } } | null;
      if (!state || !RESOLVED_STATUSES.has(String(state.state?.status ?? '').toLowerCase())) return;

      await this.checkAndDowngrade(slug, incidentId, event.tenantId);
    } catch (err) {
      this.logger.warn(`org-memory downgrade error: ${(err as Error).message}`);
    }
  }

  private async checkAndDowngrade(slug: string, incidentId: string, tenantId: string): Promise<void> {
    // Find every active entry whose source_claim_ref points at this incident.
    const candidateEntryIds = await withTenant(this.prisma, tenantId, (tx) =>
      tx.orgMemoryEvent.findMany({
        where: { tenantId, sourceIncidentId: incidentId },
        select: { entryId: true, sourceClaimRef: true },
      }),
    );
    if (candidateEntryIds.length === 0) return;

    const events = await this.incidents.getTimeline(slug, incidentId);
    const vetting = projectVetting(events as unknown as VettingEvent[]);
    const quarantinedSeqs = new Set(vetting.quarantinedSeqs);
    const gate = await this.admission.effectiveGate(slug).catch(() => ({ gateEnabled: false }) as { gateEnabled: boolean });
    const claimsProjection = projectClaims(events as unknown as VettingEvent[], {
      gateEnabled: gate.gateEnabled,
      now: new Date().toISOString(),
    });
    const admittedSeqs = new Set(claimsProjection.admittedSeqs);
    // PR #464 review finding: a claim admitted purely via `claim.verified`
    // (never in `admittedSeqs`) was being wrongly downgraded the moment any
    // OTHER claim on the same incident triggered a recheck, because this
    // fourth argument was never supplied and silently defaulted to empty.
    const verifiedSeqs = verifiedSeqsOf(events);

    const checked = new Set<string>();
    for (const row of candidateEntryIds) {
      if (checked.has(row.entryId)) continue;
      checked.add(row.entryId);
      const ref = row.sourceClaimRef as SourceClaimRef | null;
      if (!ref || typeof ref.seq !== 'number') continue;
      if (isSourceClaimStillAdmitted(ref, quarantinedSeqs, admittedSeqs, verifiedSeqs)) continue;
      await this.repo.downgrade(tenantId, row.entryId);
    }
  }

  private async slugForTenant(tenantId: string): Promise<string | null> {
    // #1303 class: bare by-id read matches zero rows under FORCE RLS.
    const org = await orgByTenantId(this.prisma, tenantId, { slug: true });
    return org?.slug ?? null;
  }
}
