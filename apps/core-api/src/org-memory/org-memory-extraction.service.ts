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
//
// PROPOSE, NEVER WRITE (specs/20260921-101054-war-room-chat-context, T052a,
// FR-028, research.md R11): this service used to call `buildMemoryWrites` +
// `MemoryStore.applyWrite` directly from the same candidates this file still
// computes below. It no longer writes org memory at all — it appends
// `memory.proposed` (up to 3 facts, `origin: 'resolution'`) to the incident's
// OWN timeline instead, and a member decides via `memory.proposal.decided`.
// `MemoryProposalService` (`memory-proposal.service.ts`) is the one place
// that now calls `MemoryStore.createManual`. The OCC claim-marker pattern
// below (`claimStart`/`markCompleted`) is unchanged — it still guarantees
// AT MOST ONE `memory.proposed` per incident close, same as it guaranteed at
// most one set of writes before.
//
// ADMITTED ONLY, REAL SUBJECTS, PER-CLOSE (feature 20260904-095747, D6,
// FR-017/FR-018; research R5). Three corrections to the above, each caught by
// verification D6 on a real incident:
//   • Only claims IN THE MAIN CONTEXT at close are extracted. `classifyClaims`
//     drops quarantined claims but keeps staged ones as `working-theory`, and
//     those used to be stored as `unconfirmed` entries — a claim the room never
//     accepted was being offered to the next incident as a lead. Now a
//     candidate must be in `admittedSeqs` (which, under the real gate, is the
//     Context tab's "in context" set in every gate mode).
//   • The subject comes from the claim's structured origin (`deriveSubject`
//     over its provenance), never from statement words.
//   • The completion marker is PER CLOSE: it carries the closing
//     `status.changed` seq, so a reopen-and-close re-runs extraction (a claim
//     admitted between the two closes is added; `buildMemoryWrites` revises by
//     `sourceClaimRef`, so nothing duplicates and an unchanged entry is not
//     touched).
import { ConflictException, Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { EVENT_BUS, type DomainEvent, type EventBus } from '@landfall/events';
import { classifyClaims, type ConfidenceInputs } from '@landfall/mcp-gateway';
import { projectClaims, projectVetting, type Claim, type VettingEvent } from '@landfall/vetting';
import { computeTags, deriveSubject, type CandidateMemoryFact } from '@landfall/org-memory';
import type { MemoryProposedFact, TimelineEvent } from '@landfall/contracts';
import { IncidentsService } from '../incidents/incidents.service';
import { orgByTenantId, PrismaService } from '@landfall/persistence';
import { AdmissionService } from '../vetting/admission.service';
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
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    private readonly incidents: IncidentsService,
    private readonly prisma: PrismaService,
    private readonly admission: AdmissionService,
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
        await this.extract(slug, incidentId);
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

  /** The seq of the LATEST resolved-like `status.changed` — the close this
   * extraction run belongs to. -1 when the incident was never closed. */
  private closingSeq(tl: TimelineEvent[]): number {
    let last = -1;
    for (const e of tl) {
      if (e.type !== 'status.changed') continue;
      const status = String(((e.payload ?? {}) as Record<string, unknown>)['status'] ?? '').toLowerCase();
      if (RESOLVED_STATUSES.has(status) && typeof e.seq === 'number' && e.seq > last) last = e.seq;
    }
    return last;
  }

  /**
   * True if a `completed` marker exists FOR THE CURRENT CLOSE (feature
   * 20260904-095747, research R5): the marker's `closeSeq` is the closing
   * `status.changed` seq it ran for, so a later close (higher seq) is a new
   * run. A marker written before this feature carried no `closeSeq`; it is
   * read by its own position instead (it landed after the close it belongs
   * to), so no historical incident is re-extracted merely for predating it.
   */
  private isCompleted(tl: TimelineEvent[]): boolean {
    const closeSeq = this.closingSeq(tl);
    return tl.some((e) => {
      if (e.type !== COMPLETED_EVENT) return false;
      const marked = ((e.payload ?? {}) as Record<string, unknown>)['closeSeq'];
      if (typeof marked === 'number') return marked >= closeSeq;
      return typeof e.seq === 'number' && e.seq > closeSeq;
    });
  }

  /** The most recent `started` marker for the CURRENT close with no matching
   * `completed`, or null. A `started` from an earlier close is not in flight. */
  private openStart(tl: TimelineEvent[]): TimelineEvent | null {
    if (this.isCompleted(tl)) return null;
    const closeSeq = this.closingSeq(tl);
    const starts = tl.filter((e) => e.type === STARTED_EVENT && typeof e.seq === 'number' && e.seq > closeSeq);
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
          { type: COMPLETED_EVENT, expectedSeq, payload: { at: new Date().toISOString(), closeSeq: this.closingSeq(tl) } },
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

  private async extract(slug: string, incidentId: string): Promise<void> {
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

    // FR-017: only what was IN THE MAIN CONTEXT at close. `classifyClaims`
    // keeps computing the established confidence; the projection's own `Claim`
    // (which carries provenance, unlike `ClaimLike`) is looked up by seq for
    // the subject.
    const claimBySeq = new Map<number, Claim>(claimsProjection.claims.map((c) => [c.seq, c]));
    const candidates: CandidateMemoryFact[] = classified
      .filter((c) => admittedSeqs.has(c.seq))
      .map((c) => {
        const claim = claimBySeq.get(c.seq);
        // FR-018: the subject is what the claim is ABOUT, read from its
        // structured origin; the fallback is the incident, never the words.
        const subject = claim ? deriveSubject(claim, events, incidentId) : { subjectType: 'other' as const, subjectKey: `incident-${incidentId}` };
        return {
          ...subject,
          // tags stay text-derived: they are the LEXICAL retrieval signal,
          // not the subject (research R5).
          tags: computeTags(c.statement),
          title: c.statement.length > 80 ? `${c.statement.slice(0, 79)}…` : c.statement,
          summary: c.statement,
          confidence: c.confidence,
          sourceIncidentId: incidentId,
          sourceClaimRef: { incidentId, seq: c.seq },
        };
      });
    if (candidates.length === 0) return; // nothing was in the main context at close — nothing to remember

    // T052a/FR-028: propose, never write. Up to 3 facts — the same cap
    // `MemoryProposedPayloadSchema` enforces (`libs/contracts/src/dto/
    // room-events.ts`) — keyed `f1`.. so `memory.proposal.decided` can refer
    // to one by `factKey`. `sourceClaimRefs` carries only `seq`: the ref lives
    // on THIS incident's own timeline, so `incidentId` is implicit (unlike
    // `CandidateMemoryFact.sourceClaimRef`, which is cross-incident-safe for
    // the old direct-write path this replaces).
    const facts: MemoryProposedFact[] = candidates.slice(0, 3).map((c, i) => ({
      key: `f${i + 1}`,
      title: c.title,
      summary: c.summary,
      subjectType: c.subjectType,
      subjectKey: c.subjectKey,
      sourceClaimRefs: [{ seq: c.sourceClaimRef.seq }],
    }));
    await this.appendProposal(slug, incidentId, facts);
  }

  /** Appends `memory.proposed` — best-effort OCC retry, same shape as
   * {@link markCompleted}'s. Called at most once per close: `extract()` runs
   * only after `claimStart()` has won this incident's close, so no separate
   * idempotency check is needed here (T052a). */
  private async appendProposal(slug: string, incidentId: string, facts: MemoryProposedFact[]): Promise<void> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendSystemEvent(
          slug,
          incidentId,
          { type: 'memory.proposed', expectedSeq, payload: { facts, origin: 'resolution' } },
          AGENT_ACTOR,
        );
        return;
      } catch (e) {
        if (e instanceof ConflictException) continue;
        throw e;
      }
    }
    this.logger.warn(`org-memory: could not append memory.proposed for incident ${incidentId} after retries`);
  }

  private async slugForTenant(tenantId: string): Promise<string | null> {
    // #1303 class: bare by-id read matches zero rows under FORCE RLS.
    const org = await orgByTenantId(this.prisma, tenantId, { slug: true });
    return org?.slug ?? null;
  }
}
