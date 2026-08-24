// org-memory-extraction.service.ts — US1: on incident close, extract
// already-corroborated facts into the organization's memory (feature 054).
//
// Event-reactive (R3), not a periodic sweep: subscribes to the same
// `landfall.events.*.incident.*` wildcard `ChatReactionService` already uses,
// and reacts to a `status.changed` transition into a resolved-like status
// (R2 — there is no separate "postmortem finalized" signal in this codebase).
//
// TWO-PHASE MARKER (PR #464 review finding, fixed): a single
// `memory.extraction.completed` marker appended *before* the actual writes
// meant a crash or a thrown error partway through `extract()` left the
// incident permanently unretriable — the marker's mere presence was read as
// "done", forever, with no sweep and no compensating action. This is now
// `memory.extraction.started` (claimed via the same OCC-append-and-retry race
// `ChatReactionService.claim()` uses, which is what keeps concurrent
// replicas from duplicating routine work) followed by `memory.extraction.
// completed`, appended only after `extract()` returns without throwing. A
// `started` marker older than `ABANDON_AFTER_MS` with no matching `completed`
// is treated as abandoned (the claimer crashed or errored) and is eligible to
// be re-claimed — self-healing, no sweep, no new infrastructure: eligibility
// is only re-checked when a future event arrives on that same incident, which
// is a real, accepted, bounded limitation, not a claimed guarantee.
//
// Admission reuses the platform's existing chokepoint verbatim (R1): the same
// `projectVetting`/`projectClaims`/`classifyClaims` composition
// `incident-reader.ts`'s `managerBrief()` already uses to build `ClaimLike[]`
// and `ConfidenceInputs` — no second, competing admission judgment.
import { ConflictException, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { NatsEventBus, type DomainEvent } from '@landfall/events';
import { classifyClaims, type ConfidenceInputs } from '@landfall/mcp-gateway';
import { projectClaims, projectVetting, type VettingEvent } from '@landfall/vetting';
import { computeTags, buildMemoryWrites, type CandidateMemoryFact } from '@landfall/org-memory';
import type { TimelineEvent } from '@landfall/contracts';
import { IncidentsService } from '../incidents/incidents.service';
import { orgByTenantId, PrismaService } from '@landfall/persistence';
import { AdmissionService } from '../vetting/admission.service';
import { OrgMemoryRepository } from './org-memory.repository';
import { toClaimLikes, verifiedSeqsOf } from './claim-mapping';

const AGENT_ACTOR = 'system:extraction';
const INCIDENT_SUBJECT = 'landfall.events.*.incident.*';
const STARTED_EVENT = 'memory.extraction.started';
const COMPLETED_EVENT = 'memory.extraction.completed';
/** How long a `started`-with-no-`completed` marker is trusted before it's
 * treated as abandoned. Extraction normally completes in well under a
 * second; this is a generous, conservative bound against false retries on
 * ordinary slowness, not a tuned SLA. */
const ABANDON_AFTER_MS = 5 * 60_000;
/** Same vocabulary org-metrics already uses for "is this status resolved-like?" (R2). */
const RESOLVED_STATUSES = new Set(['resolved', 'closed', 'mitigated', 'recovered', 'done']);

@Injectable()
export class OrgMemoryExtractionService implements OnModuleInit {
  private readonly logger = new Logger(OrgMemoryExtractionService.name);
  /** Incidents currently being extracted (one at a time each — defends
   * against a duplicate delivery landing while the first is still in flight,
   * on top of the durable marker check). */
  private readonly inFlight = new Set<string>();

  constructor(
    private readonly config: AppConfigService,
    private readonly bus: NatsEventBus,
    private readonly incidents: IncidentsService,
    private readonly prisma: PrismaService,
    private readonly admission: AdmissionService,
    private readonly repo: OrgMemoryRepository,
  ) {}

  async onModuleInit(): Promise<void> {
    // 20260825-service-extraction-roadmap (design-review F14): ephemeral
    // deliver-new subscriber — a second subscribing process would EXTRACT
    // ORG MEMORY TWICE per incident close. Role-gated like the sweeps:
    // unset = legacy (run here), 'none' = the worker owns reactors.
    if (!this.config.runsBackgroundRole('reactors')) {
      this.logger.log('org-memory extraction left to the background-worker (BACKGROUND_ROLES)');
      return;
    }
    try {
      await this.bus.subscribe(INCIDENT_SUBJECT, (e) => this.onEvent(e));
      this.logger.log(`org-memory extraction listening on ${INCIDENT_SUBJECT}`);
    } catch (err) {
      this.logger.warn(`org-memory extraction subscribe failed (continuing without it): ${(err as Error).message}`);
    }
  }

  private async onEvent(event: DomainEvent): Promise<void> {
    try {
      if (!event?.streamKey?.startsWith('incident:')) return;
      if (event.type !== 'status.changed') return;
      const status = String((event.payload as Record<string, unknown> | null)?.['status'] ?? '');
      if (!RESOLVED_STATUSES.has(status.toLowerCase())) return;

      const incidentId = event.streamKey.slice('incident:'.length);
      if (this.inFlight.has(incidentId)) return;
      const slug = await this.slugForTenant(event.tenantId);
      if (!slug) return;

      this.inFlight.add(incidentId);
      try {
        const claimed = await this.claimStart(slug, incidentId);
        if (!claimed) return; // already completed, or another replica is actively on it
        await this.extract(slug, incidentId, event.tenantId);
        await this.markCompleted(slug, incidentId);
      } finally {
        this.inFlight.delete(incidentId);
      }
    } catch (err) {
      // extract() threw: `started` is on the timeline but `completed` never
      // will be — exactly the state a LATER attempt (this incident's next
      // event, or a redelivery) recognizes as abandoned once ABANDON_AFTER_MS
      // has passed, per claimStart() below.
      this.logger.warn(`org-memory extraction error: ${(err as Error).message}`);
    }
  }

  /** True if `completed` is on the timeline (real success, never re-run). */
  private isCompleted(tl: TimelineEvent[]): boolean {
    return tl.some((e) => e.type === COMPLETED_EVENT);
  }

  /** The most recent `started` marker with no matching `completed`, or null. */
  private openStart(tl: TimelineEvent[]): TimelineEvent | null {
    if (this.isCompleted(tl)) return null;
    const starts = tl.filter((e) => e.type === STARTED_EVENT);
    return starts.length ? starts[starts.length - 1] : null;
  }

  /**
   * Attempt to claim extraction for this incident. False when it's already
   * completed, or when another replica's claim is still fresh (within
   * `ABANDON_AFTER_MS`) — genuinely in flight, not our turn. Races the same
   * way `ChatReactionService.claim()` does: whoever wins the OCC append on
   * the next seq proceeds; everyone else backs off.
   */
  private async claimStart(slug: string, incidentId: string): Promise<boolean> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      if (this.isCompleted(tl)) return false;
      const open = this.openStart(tl);
      if (open && Date.now() - Date.parse(open.occurredAt ?? '') < ABANDON_AFTER_MS) return false;

      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendSystemEvent(
          slug,
          incidentId,
          { type: STARTED_EVENT, expectedSeq, payload: { at: new Date().toISOString() } },
          AGENT_ACTOR,
        );
        return true;
      } catch (e) {
        if (e instanceof ConflictException) continue; // someone else just appended — re-read and reassess
        throw e;
      }
    }
    return false;
  }

  /** Appended only once `extract()` has returned without throwing. */
  private async markCompleted(slug: string, incidentId: string): Promise<void> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      if (this.isCompleted(tl)) return;
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendSystemEvent(
          slug,
          incidentId,
          { type: COMPLETED_EVENT, expectedSeq, payload: { at: new Date().toISOString() } },
          AGENT_ACTOR,
        );
        return;
      } catch (e) {
        if (e instanceof ConflictException) continue;
        throw e;
      }
    }
    this.logger.warn(`org-memory: could not append completion marker for incident ${incidentId} after retries`);
  }

  private async extract(slug: string, incidentId: string, tenantId: string): Promise<void> {
    const events = await this.incidents.getTimeline(slug, incidentId);

    const vetting = projectVetting(events as unknown as VettingEvent[]);
    const quarantinedSeqs = new Set(vetting.quarantinedSeqs);

    const gate = await this.admission.effectiveGate(slug).catch(() => ({ gateEnabled: false }) as { gateEnabled: boolean; policy?: unknown; gateEnabledAt?: string });
    const claimsProjection = projectClaims(events as unknown as VettingEvent[], {
      ...('policy' in gate && gate.policy ? { policy: gate.policy as never } : {}),
      gateEnabled: gate.gateEnabled,
      ...('gateEnabledAt' in gate && gate.gateEnabledAt ? { gateEnabledAt: gate.gateEnabledAt } : {}),
      now: new Date().toISOString(),
    });
    const admittedSeqs = new Set(claimsProjection.admittedSeqs);
    const verifiedSeqs = verifiedSeqsOf(events);

    const claims = toClaimLikes(claimsProjection.claims as never);
    if (claims.length === 0) return; // nothing was ever staged for this incident — nothing to remember (edge case)

    const inputs: ConfidenceInputs = { gateEnabled: gate.gateEnabled, admittedSeqs, quarantinedSeqs, verifiedSeqs };
    const classified = classifyClaims(claims, inputs); // quarantined claims are already dropped (return null) inside this call — FR-003

    const candidates: CandidateMemoryFact[] = classified.map((c) => {
      // V1 subject-identification heuristic (spec.md Assumptions): tag-derived
      // grouping key from the claim's own statement text. A smarter version
      // (e.g. resolving the claim's provenance back to an `agent.finding`'s
      // structured `resource` field) is a natural follow-up, not required for
      // this feature's admission/isolation guarantees.
      const tags = computeTags(c.statement);
      const subjectKey = tags.slice(0, 3).join('-') || `incident-${incidentId}`;
      return {
        subjectType: 'other',
        subjectKey,
        tags,
        title: c.statement.length > 80 ? `${c.statement.slice(0, 79)}…` : c.statement,
        summary: c.statement,
        confidence: c.confidence,
        sourceIncidentId: incidentId,
        sourceClaimRef: { incidentId, seq: c.seq },
      };
    });

    // Re-fetched fresh on every call (including a post-crash retry), so a
    // partially-completed prior attempt is reflected here as `existing`
    // entries — a retry converges via `revise`, it does not duplicate.
    const existing = await this.repo.listExistingForExtraction(tenantId);
    const writes = buildMemoryWrites(candidates, existing);
    for (const write of writes) await this.repo.applyWrite(tenantId, write, AGENT_ACTOR);
  }

  private async slugForTenant(tenantId: string): Promise<string | null> {
    // #1303 class: bare by-id read matches zero rows under FORCE RLS.
    const org = await orgByTenantId(this.prisma, tenantId, { slug: true });
    return org?.slug ?? null;
  }
}
