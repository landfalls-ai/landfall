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
//
// WITHDRAW BEFORE RETIRING (specs/20261002-second-brain-learning-cycle,
// FR-015). A belief can now rest on several findings and several incidents.
// This service used to read only the FIRST event of each entry and downgrade
// the whole entry on it, which would retire a belief three incidents support
// because one finding of one of them was withdrawn. It now checks EVERY
// finding of this incident the entry rests on, and:
//   - when something still supports the entry (another finding of this
//     incident, or any other incident), each lost finding is withdrawn from it
//     (`memory.entry.evidence_withdrawn`): the entry stays, with that evidence
//     shown as withdrawn;
//   - only when nothing is left does it retire the entry, as before.
// "Only assertions directly affected should be retracted" (research.md G).
//
// REVIEW ROUND 2026-10-02.
//   - The check is `checkIncident`, callable by the learning pass, which runs
//     it at the start of EVERY pass. The bus path below only reacts while the
//     incident is closed, so a finding withdrawn during a reopen used to be
//     missed for good: the second close learned again and the first close's
//     lesson stayed active on a finding that was gone.
//   - Admission is projected exactly as the learning pass projects it
//     (`projectAdmission`: the organization's policy and the moment its gate
//     was switched on), so the two can never disagree about a finding.
//   - A lost finding also undoes what it did to OTHER beliefs: the wording it
//     refined is restored (the store does that inside `withdrawEvidence`), and
//     a belief it superseded is reinstated.
import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { EVENT_BUS, type DomainEvent, type EventBus } from '@landfall/events';
import { VETTING_EVENT_TYPES, CLAIM_EVENT_TYPES } from '@landfall/vetting';
import { foldEvidence, MEMORY_STORE, type MemoryStore } from '@landfall/org-memory';
import { IncidentsService } from '../incidents/incidents.service';
import { orgByTenantId, PrismaService, withTenant } from '@landfall/persistence';
import { AdmissionService } from '../vetting/admission.service';
import { projectAdmission } from './admission-view';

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
/** What the entry's history says when one finding is withdrawn from it. */
export const EVIDENCE_WITHDRAWN_REASON = 'The finding is no longer in the incident\'s main context.';
/** What a reinstated entry's history says. */
export const REINSTATED_REASON = 'The finding that replaced it is no longer in the incident\'s main context.';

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

      await this.checkIncident(slug, event.tenantId, incidentId, 'gate-off');
    } catch (err) {
      this.logger.warn(`org-memory downgrade error: ${(err as Error).message}`);
    }
  }

  /**
   * Bring every belief this incident touched in line with what is in the
   * incident's main context now. Idempotent: a finding already withdrawn is
   * not withdrawn again, an entry already retired or reinstated is left alone.
   *
   * `onGateFailure` is the caller's stance when the organization's gate
   * cannot be read (see `projectAdmission`): the learning pass throws and is
   * retried, the bus reaction degrades to removing less.
   */
  async checkIncident(slug: string, tenantId: string, incidentId: string, onGateFailure: 'throw' | 'gate-off'): Promise<void> {
    // Every entry with an event sourced from this incident: the candidates.
    // Since the learning cycle every learned event names its incident here
    // (a corroboration and a supersede included), so an entry this incident
    // only SUPPORTED, or retired, is found as well as one it created.
    const sourced = await withTenant(this.prisma, tenantId, (tx) =>
      tx.orgMemoryEvent.findMany({
        where: { tenantId, sourceIncidentId: incidentId },
        select: { entryId: true },
      }),
    );
    const entryIds = [...new Set(sourced.map((r) => r.entryId))];
    if (entryIds.length === 0) return;

    const events = await this.incidents.getTimeline(slug, incidentId);
    const view = await projectAdmission(this.admission, slug, events, onGateFailure);

    for (const entryId of entryIds) {
      const entry = await this.repo.getById(tenantId, entryId);
      if (!entry) continue;
      const history = await this.repo.listEvents(tenantId, entryId);

      // A belief this incident SUPERSEDED comes back when the finding that
      // replaced it is gone: the reason it was retired no longer stands.
      if (entry.status === 'downgraded' && entry.supersededBy) {
        const superseded = [...history].reverse().find((e) => e.eventType === 'memory.entry.superseded');
        const ref = superseded?.sourceClaimRef;
        if (ref && ref.incidentId === incidentId && view.isLost(ref.seq)) {
          await this.repo.reinstate(tenantId, entryId, { reason: REINSTATED_REASON });
        }
        continue;
      }

      // Only an entry still in force has support to lose.
      if (entry.status !== 'active' && entry.status !== 'conflicted') continue;

      // What the entry rests on NOW, from its own history: every finding of
      // every incident, minus what was already withdrawn. A backend with no
      // history answers with what the entry itself stores.
      const evidence = (history.length > 0 ? foldEvidence(history, entry.summary) : (entry.evidence ?? [])).filter((e) => e.admitted !== false);
      const lost = evidence.filter((e) => e.incidentId === incidentId && view.isLost(e.seq));
      if (lost.length === 0) continue; // a manual entry (no claim), or nothing it rests on changed

      const stillSupported = evidence.length > lost.length;
      if (!stillSupported) {
        await this.repo.downgrade(tenantId, entryId);
        continue;
      }
      for (const e of lost) {
        await this.repo.withdrawEvidence(tenantId, entryId, { incidentId, seq: e.seq }, { reason: EVIDENCE_WITHDRAWN_REASON });
      }
    }
  }

  private async slugForTenant(tenantId: string): Promise<string | null> {
    // #1303 class: bare by-id read matches zero rows under FORCE RLS.
    const org = await orgByTenantId(this.prisma, tenantId, { slug: true });
    return org?.slug ?? null;
  }
}
