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
// Admission (R1) is decided where the findings are read, in
// `org-learning.service.ts`, through the platform's one chokepoint: no second,
// competing admission judgment lives here.
//
// LEARN, DO NOT PROPOSE (specs/20261002-second-brain-learning-cycle, operator
// decision 2026-10-02, which reverses T052a of 2026-09-21). Between those two
// dates this service appended `memory.proposed` (up to three findings, word
// for word) and waited for a member to accept each one. It now hands the
// close to `OrgLearningService.run`, which writes what the incident taught
// straight into memory, with no accept step: a person corrects or retires a
// belief afterwards. `memory.proposed` is no longer emitted by the product;
// `MemoryProposalService` stays for the proposals already on past timelines.
// What this file still owns is the TRIGGER and "at most once per close": the
// OCC claim-marker pattern below (`claimStart`/`markCompleted`) is unchanged.
//
// PER CLOSE (feature 20260904-095747, D6; research R5). The completion marker
// carries the closing `status.changed` seq, so a reopen-and-close runs the
// pass again for the new close. The learning pass adds what is new and
// duplicates nothing (it matches a lesson to what is already held by its
// finding, lens and subject). The other two corrections of that feature,
// admitted-only and subjects derived from provenance, moved with the fold
// into `org-learning.service.ts`.
import { ConflictException, Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { EVENT_BUS, type DomainEvent, type EventBus } from '@landfall/events';
import type { TimelineEvent } from '@landfall/contracts';
import { IncidentsService } from '../incidents/incidents.service';
import { orgByTenantId, PrismaService } from '@landfall/persistence';
import { OrgLearningService } from './org-learning.service';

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
/** How many closes one call learns back to back. A third reopen-and-close
 * inside one call is left to its own event or to the recovery sweep. */
const MAX_ROUNDS = 3;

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
    private readonly learning: OrgLearningService,
  ) {}

  async onModuleInit(): Promise<void> {
    // 20260825-service-extraction-roadmap (design-review F14): ephemeral
    // deliver-new subscriber: a second subscribing process would run the
    // learning pass TWICE per incident close. Role-gated like the sweeps:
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
      const slug = await this.slugForTenant(event.tenantId);
      if (!slug) return;
      await this.process(slug, event.tenantId, incidentId);
    } catch (err) {
      // extract() threw: `started` is on the timeline but `completed` never
      // will be. A later attempt recognizes that as abandoned once
      // ABANDON_AFTER_MS has passed (claimStart below): this incident's next
      // event, a redelivery, or the recovery sweep
      // (`org-learning-recovery.sweep.ts`), which is what makes the retry
      // happen even when no further event ever arrives.
      this.logger.warn(`org-memory extraction error: ${(err as Error).message}`);
    }
  }

  /**
   * Finish whatever is unfinished for this incident's latest close. The
   * recovery sweep's entry point; the same guarded path a bus event takes, so
   * a pass that is completed, or freshly claimed by someone else, is left
   * alone. Throws what the pass throws.
   */
  async resume(slug: string, tenantId: string, incidentId: string): Promise<void> {
    await this.process(slug, tenantId, incidentId);
  }

  /**
   * Claim, learn, mark, and then LOOK AGAIN (review round 2026-10-02, R5).
   *
   * The completion marker is stamped with the close the pass actually learned,
   * read once, right after the claim. It used to be stamped with whatever the
   * latest close was when the pass finished: a reopen and a second close
   * during a two-minute pass was then recorded as learned although nothing
   * had read it, and its own bus event had been dropped by the in-flight
   * guard. So after marking, the timeline is read once more, and a close newer
   * than the one learned gets its own pass, here, now.
   */
  private async process(slug: string, tenantId: string, incidentId: string): Promise<void> {
    if (this.inFlight.has(incidentId)) return;
    this.inFlight.add(incidentId);
    try {
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const claimed = await this.claimStart(slug, incidentId);
        if (!claimed) return; // already completed, or another replica is actively on it
        const { closeSeq, result } = await this.extract(slug, tenantId, incidentId);
        await this.markCompleted(slug, incidentId, closeSeq, result);
        const after = await this.incidents.getTimeline(slug, incidentId);
        if (this.closingSeq(after) <= closeSeq) return;
      }
    } finally {
      this.inFlight.delete(incidentId);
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

  /** Appended only once `extract()` has returned without throwing. Stamped
   * with the close that was LEARNED (never with whatever is latest now) and
   * with how the pass ended, which is what lets the learning read say why a
   * close has no review. */
  private async markCompleted(slug: string, incidentId: string, closeSeq: number, result: string): Promise<void> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      if (tl.some((e) => e.type === COMPLETED_EVENT && ((e.payload ?? {}) as Record<string, unknown>)['closeSeq'] === closeSeq)) return;
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendSystemEvent(
          slug,
          incidentId,
          { type: COMPLETED_EVENT, expectedSeq, payload: { at: new Date().toISOString(), closeSeq, result } },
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

  /**
   * Hand this close to the learning pass. The close it belongs to is read
   * from the timeline here, AFTER the claim, so the pass and the completion
   * marker name the same `closeSeq`. A throw leaves `started` without
   * `completed`, which a later delivery recognizes as abandoned and retries;
   * the pass keeps its validated draft, so the retry finishes the same work
   * rather than drafting it again.
   */
  private async extract(slug: string, tenantId: string, incidentId: string): Promise<{ closeSeq: number; result: string }> {
    const tl = await this.incidents.getTimeline(slug, incidentId);
    const closeSeq = this.closingSeq(tl);
    // Reopened between the event and the claim: nothing is closed. The marker
    // still closes this claim (stamped -1), so nothing retries it for nothing.
    if (closeSeq < 0) return { closeSeq, result: 'not-closed' };
    const result = await this.learning.run(slug, tenantId, incidentId, closeSeq);
    this.logger.log(`org-memory learning for incident ${incidentId} close ${closeSeq}: ${result.status}`);
    return { closeSeq, result: result.status };
  }

  private async slugForTenant(tenantId: string): Promise<string | null> {
    // #1303 class: bare by-id read matches zero rows under FORCE RLS.
    const org = await orgByTenantId(this.prisma, tenantId, { slug: true });
    return org?.slug ?? null;
  }
}
