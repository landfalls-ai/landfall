// memory-proposal.service.ts — specs/20260921-101054-war-room-chat-context
// (T052b, FR-028, research.md R11): the ONE place that turns an accepted or
// edited in-room memory proposal into an actual `org_memory_entries` write.
//
// HISTORY ONLY SINCE 20261002 (specs/20261002-second-brain-learning-cycle).
// The product no longer emits `memory.proposed`: the learning pass writes what
// an incident taught without an accept step. This service stays for the
// proposals already on past timelines (a decision on one still has to be
// honoured, and `foldDecisions` still replays them), with one guard against a
// double write, in `applyDecision`.
//
// What it was built for: `org-memory-extraction.service.ts` used to append
// `memory.proposed` (up to 3 candidate facts) to the incident's
// own timeline on resolution. A member decides each fact via the human-only
// `memory.proposal.decided {proposedSeq, factKey, decision, edited?,
// expiresAt?}` (schema: `libs/contracts/src/dto/room-events.ts`). THIS
// service reacts to that decision:
//   - `accepted`/`edited` → `MemoryStore.createManual`, extended with
//     `expiresAt` and `sourceIncidentIds: [incidentId]`.
//   - `rejected` → records the decision, writes nothing.
//
// AT MOST ONCE PER (incidentId, proposedSeq, factKey) — first decision wins.
// `memory_proposal_decisions` (migration 0068) is the guard: this service
// INSERTS a row there (unique on tenant+incident+proposedSeq+factKey) BEFORE
// calling `createManual`. A concurrent decider (two replicas both reacting to
// a redelivered event, or a genuine race between two members deciding the
// same fact) hits the unique constraint and skips — `MemoryStore.createManual`
// itself has no such guard (it always creates), so the ordering here is load-
// bearing: claim the tuple FIRST, write the entry SECOND. This is two
// statements, not one Postgres transaction spanning the `MemoryStore` port
// boundary (that port is backend-neutral — Zep/in-memory have no
// `memory_proposal_decisions` table to share a transaction with) — the
// unique-index claim is still what makes "first decision wins" true, a
// crash between the two leaves an orphaned guard row with `entryId: null`
// for what was actually written, which is a bookkeeping gap, never a
// duplicate entry.
//
// DELIVER-NEW ONLY (same EventBus limitation `org-memory-extraction.service.
// ts` documents): a decision made while this reactor was down is never
// delivered. `foldDecisions(tenantId, incidentId)` is the compensating
// replay — every `memory.proposed`/`memory.proposal.decided` pair on one
// incident's timeline, applied through the same `applyDecision` the live
// path uses (idempotent via the same guard). Called from the per-incident
// memory read (`org-memory-summary.controller.ts`'s
// `OrgMemoryIncidentHistoryController.history()`) so a member who opens that
// incident's memory tab always sees a decision made during an outage,
// without waiting for a sweep. A full fold across every OPEN incident at
// this service's own `onModuleInit` was considered and rejected: it needs an
// incident-agnostic "list incidents with an undecided proposal" query
// `IncidentsService` doesn't have, and it would spend a table scan at every
// process start for a gap the read-path fold already closes for any incident
// a human actually revisits — an accepted, bounded limitation, same class as
// `org-memory-extraction.service.ts`'s own abandoned-marker window.
import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { EVENT_BUS, type DomainEvent, type EventBus } from '@landfall/events';
import { Prisma, PrismaService, withTenant } from '@landfall/persistence';
import { computeTags, MEMORY_STORE, type MemoryStore } from '@landfall/org-memory';
import type { MemoryProposalDecidedPayload, MemoryProposedFact } from '@landfall/contracts';
import { IncidentsService } from '../incidents/incidents.service';

const INCIDENT_SUBJECT = 'landfall.events.*.incident.*';
const DECIDED_TYPE = 'memory.proposal.decided';
const PROPOSED_TYPE = 'memory.proposed';

@Injectable()
export class MemoryProposalService implements OnModuleInit {
  private readonly logger = new Logger(MemoryProposalService.name);

  constructor(
    private readonly config: AppConfigService,
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    private readonly prisma: PrismaService,
    private readonly incidents: IncidentsService,
    // pluggable-core T075: the backend-neutral port, never a concrete store.
    @Inject(MEMORY_STORE) private readonly store: MemoryStore,
  ) {}

  async onModuleInit(): Promise<void> {
    // Same role gate as org-memory-extraction.service.ts (design-review
    // F14): an ephemeral deliver-new subscriber — a second subscribing
    // process would race two writes for the same decision (the unique-index
    // guard below still makes that safe, but there is no reason to pay for
    // two subscriptions).
    if (!this.config.runsBackgroundRole('reactors')) {
      this.logger.log('memory-proposal decisions left to the background-worker (BACKGROUND_ROLES)');
      return;
    }
    try {
      await this.bus.subscribe(INCIDENT_SUBJECT, (e) => this.onEvent(e));
      this.logger.log(`memory-proposal listening on ${INCIDENT_SUBJECT}`);
    } catch (err) {
      this.logger.warn(`memory-proposal subscribe failed (continuing without it): ${(err as Error).message}`);
    }
  }

  private async onEvent(event: DomainEvent): Promise<void> {
    try {
      if (!event?.streamKey?.startsWith('incident:')) return;
      if (event.type !== DECIDED_TYPE) return;
      const incidentId = event.streamKey.slice('incident:'.length);
      const payload = event.payload as unknown as MemoryProposalDecidedPayload;
      if (typeof payload?.proposedSeq !== 'number' || typeof payload?.factKey !== 'string') return;

      const fact = await this.findFact(event.tenantId, incidentId, payload.proposedSeq, payload.factKey);
      if (!fact) {
        this.logger.warn(
          `memory-proposal: no matching fact for incident ${incidentId} proposedSeq ${payload.proposedSeq} factKey ${payload.factKey}`,
        );
        return;
      }
      await this.applyDecision(event.tenantId, incidentId, event.actorId, payload, fact);
    } catch (err) {
      this.logger.warn(`memory-proposal decision error: ${(err as Error).message}`);
    }
  }

  /**
   * Replays every `memory.proposal.decided` on this incident's timeline
   * against its `memory.proposed` facts, applying any pair not yet in
   * `memory_proposal_decisions` — the compensating path for a decision made
   * while this reactor was not subscribed (deliver-new EventBus). Safe to
   * call any number of times: `applyDecision`'s guard-row insert is what
   * makes every replay after the first a no-op.
   */
  async foldDecisions(tenantId: string, incidentId: string): Promise<void> {
    const [proposedEvents, decidedEvents] = await Promise.all([
      this.incidents.getTimelineByTenant(tenantId, incidentId, undefined, [PROPOSED_TYPE]),
      this.incidents.getTimelineByTenant(tenantId, incidentId, undefined, [DECIDED_TYPE]),
    ]);
    const factsBySeq = new Map<number, MemoryProposedFact[]>();
    for (const e of proposedEvents) {
      if (typeof e.seq !== 'number') continue;
      const facts = ((e.payload as { facts?: MemoryProposedFact[] } | undefined)?.facts ?? []) as MemoryProposedFact[];
      factsBySeq.set(e.seq, facts);
    }
    for (const e of decidedEvents) {
      const payload = e.payload as unknown as MemoryProposalDecidedPayload | undefined;
      if (!payload || typeof payload.proposedSeq !== 'number' || typeof payload.factKey !== 'string') continue;
      const fact = factsBySeq.get(payload.proposedSeq)?.find((f) => f.key === payload.factKey);
      if (!fact) continue;
      try {
        await this.applyDecision(tenantId, incidentId, e.actorId ?? 'system', payload, fact);
      } catch (err) {
        this.logger.warn(`memory-proposal fold error (incident ${incidentId}, seq ${e.seq}): ${(err as Error).message}`);
      }
    }
  }

  /** The `memory.proposed` fact `proposedSeq`/`factKey` refers to, or null if
   * the proposal event is missing or never carried that key. */
  private async findFact(tenantId: string, incidentId: string, proposedSeq: number, factKey: string): Promise<MemoryProposedFact | null> {
    const events = await this.incidents.getTimelineByTenant(tenantId, incidentId, undefined, [PROPOSED_TYPE]);
    const ev = events.find((e) => e.seq === proposedSeq);
    if (!ev) return null;
    const facts = ((ev.payload as { facts?: MemoryProposedFact[] } | undefined)?.facts ?? []) as MemoryProposedFact[];
    return facts.find((f) => f.key === factKey) ?? null;
  }

  /**
   * Claims `(tenantId, incidentId, proposedSeq, factKey)` via the unique
   * index FIRST (first decision wins; a losing concurrent caller returns
   * silently), THEN — only for `accepted`/`edited` — writes the entry and
   * back-fills the guard row's `entryId`. `rejected` claims the tuple and
   * writes nothing else.
   */
  private async applyDecision(
    tenantId: string,
    incidentId: string,
    actorId: string,
    payload: MemoryProposalDecidedPayload,
    fact: MemoryProposedFact,
  ): Promise<void> {
    const { proposedSeq, factKey, decision, edited, expiresAt, displayName } = payload;
    try {
      await withTenant(this.prisma, tenantId, (tx) =>
        tx.memoryProposalDecision.create({
          data: { tenantId, incidentId, proposedSeq, factKey, entryId: null, decision },
        }),
      );
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return; // already decided — first writer wins
      throw e;
    }

    if (decision === 'rejected') return;

    // specs/20261002-second-brain-learning-cycle: since the learning pass
    // writes what an incident taught without an accept step, a finding on an
    // old proposal card may ALREADY be in memory by the time someone accepts
    // it (or by the time `foldDecisions` replays a decision made before that
    // feature). Writing it again would file a twin beside the learned lesson.
    // When an active entry already rests on one of the fact's findings, that
    // entry is the answer: the guard row is pointed at it and nothing is written.
    const already = await this.entryRestingOn(tenantId, incidentId, fact);
    if (already) {
      await this.backfillEntry(tenantId, incidentId, proposedSeq, factKey, already);
      return;
    }

    const title = edited?.title?.trim() || fact.title;
    const summary = edited?.summary?.trim() || fact.summary;
    const tags = computeTags([title, summary, fact.subjectKey].join(' '));
    const entry = await this.store.createManual(
      tenantId,
      {
        subjectType: fact.subjectType,
        subjectKey: fact.subjectKey,
        title,
        summary,
        tags,
        expiresAt: expiresAt ? new Date(expiresAt) : null,
        sourceIncidentIds: [incidentId],
      },
      actorId,
      displayName || actorId,
    );

    await this.backfillEntry(tenantId, incidentId, proposedSeq, factKey, entry.id);
  }

  /** The active entry that already rests on one of this fact's findings
   * (`{ incidentId, seq }`), if there is one. */
  private async entryRestingOn(tenantId: string, incidentId: string, fact: MemoryProposedFact): Promise<string | null> {
    const seqs = new Set((fact.sourceClaimRefs ?? []).map((r) => r.seq));
    if (seqs.size === 0) return null;
    const existing = await this.store.listExistingForExtraction(tenantId);
    // Written from the finding, or citing it among its evidence: either way
    // the finding is already in memory.
    const holder = existing.find((e) => [...(e.sourceClaimRefs ?? []), ...(e.evidence ?? [])].some((r) => r.incidentId === incidentId && seqs.has(r.seq)));
    return holder?.id ?? null;
  }

  /** Record which entry a decided proposal ended up as. */
  private async backfillEntry(tenantId: string, incidentId: string, proposedSeq: number, factKey: string, entryId: string): Promise<void> {
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.memoryProposalDecision.update({
        where: { tenantId_incidentId_proposedSeq_factKey: { tenantId, incidentId, proposedSeq, factKey } },
        data: { entryId },
      }),
    );
  }
}
