// related-incidents.service.ts — related past incidents as hypothesis cards
// (specs/20260921-101054-war-room-chat-context, T054, FR-029, research.md
// R12). A continuous reactor, same shape as `chat-reaction.service.ts` and
// `org-memory-extraction.service.ts`: subscribes to the tenant-wide incident
// wildcard, and on `agent.run.started` calls the ONE org-memory read seam
// (`OrgMemoryReadService.findRelevant`, `org-memory-read.service.ts`'s own
// header) with the incident's title + entity hint, maps the returned
// entries' `sourceIncidentIds` to up to three DISTINCT past incidents of this
// tenant, and appends `related.suggested { candidates[] }` ONCE PER INCIDENT
// — never re-suggested on a later run of the same incident.
//
// THE BRAIN SPEAKS UP (specs/20261002-second-brain-learning-cycle, FR-025):
// the same card also carries up to three relevant BELIEFS, each with its
// maturity, and each is recorded as offered to this incident
// (`offered_via = 'room-open'`). When the incident is later learned, every
// offered belief gets an outcome. The card is appended when there is at least
// one related incident OR one belief.
//
// OCC CLAIM MARKER, same idiom as `org-memory-extraction.service.ts`'s
// `claimStart`/`ChatReactionService.claim()`, but simpler: `related.suggested`
// is its own marker — there is no separate started/completed pair, because
// (unlike extraction) a partial failure here has no state to clean up, only
// a missed suggestion a later run's own attempt would naturally retry. The
// append is attempted at `expectedSeq`; a 409 re-reads the timeline and, if a
// `related.suggested` row already landed (this instance's own retry, or a
// concurrent replica's), the append is simply skipped — matching R12's "a
// conflict re-reads the timeline and stops if one already exists" verbatim.
//
// `related.judged` (human-only, FR-029's "Related"/"Not related" controls)
// upserts a `related_incident_judgments` row (migration 0068) — unique on
// (tenant, incident, related incident, actor), so a later judgment by the
// SAME actor on the SAME candidate replaces their earlier one, exactly the
// data-model's stated contract. This is the table
// `postgres-memory-retriever.ts`'s `findRelevant` reads to boost/penalize a
// future ranking (T054's other half).
import { ConflictException, Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { orgByTenantId, PrismaService, withTenant } from '@landfall/persistence';
import { EVENT_BUS, type DomainEvent, type EventBus } from '@landfall/events';
import type { RelatedBelief, RelatedCandidate, RelatedOpenFollowUp } from '@landfall/contracts';
import { MEMORY_STORE, isSyntheticRoom, type MemoryEntry, type MemoryStore } from '@landfall/org-memory';
import { isArchitectureEntryId } from '@landfall/architecture-map';
import { IncidentsService } from '../incidents/incidents.service';
import { OrgMemoryReadService } from './org-memory-read.service';
import { deriveOpeningNarrative, type NarrativeRow } from '../diagnosis/opening-context';
import { formatIncidentDisplayId } from '../incidents/incident-display-id';

const AGENT_ACTOR = 'system:related-incidents';
const RELATED_SUGGESTED_EVENT = 'related.suggested';
const RELATED_JUDGED_EVENT = 'related.judged';
/** FR-029: "up to three". */
const MAX_CANDIDATES = 3;
/** specs/20261002-second-brain-learning-cycle (FR-025): up to three beliefs
 * offered beside the related incidents. */
const MAX_BELIEFS = 3;
const BELIEF_SUMMARY_CHARS = 400;
/** specs/20261017-120818-jira-follow-ups (research R7): at most five open
 * follow-ups per related incident on the card. */
const MAX_OPEN_FOLLOW_UPS = 5;
/** Wildcard subject for every tenant's incident events (streamKey `incident:{id}`). */
const INCIDENT_SUBJECT = 'landfall.events.*.incident.*';

@Injectable()
export class RelatedIncidentsService implements OnModuleInit {
  private readonly logger = new Logger(RelatedIncidentsService.name);
  /** One suggestion pass in flight per incident at a time (mirrors
   * `ChatReactionService.inFlight` — defends against a duplicate delivery
   * landing while the first is still computing, on top of the durable
   * "already suggested" check below). */
  private readonly inFlight = new Set<string>();

  constructor(
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    private readonly incidents: IncidentsService,
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly orgMemory: OrgMemoryReadService,
    // specs/20261002-second-brain-learning-cycle (FR-025): the citation write
    // that records a belief as OFFERED to this incident. The backend-neutral
    // port, never a concrete store.
    @Inject(MEMORY_STORE) private readonly store: MemoryStore,
  ) {}

  async onModuleInit(): Promise<void> {
    // Same role gate as every other NATS-subscribing reactor in this codebase
    // (20260825-service-extraction-roadmap, design-review F14): an ephemeral
    // deliver-new consumer means every subscribing process reacts to every
    // event, so the background worker importing OrgMemoryModule would suggest
    // (and judge-record) TWICE without this gate.
    if (!this.config.runsBackgroundRole('reactors')) {
      this.logger.log('related-incidents reactor left to the background-worker (BACKGROUND_ROLES)');
      return;
    }
    try {
      await this.bus.subscribe(INCIDENT_SUBJECT, (e) => this.onEvent(e));
      this.logger.log(`related-incidents reactor listening on ${INCIDENT_SUBJECT}`);
    } catch (err) {
      this.logger.warn(`related-incidents subscribe failed (continuing without it): ${(err as Error).message}`);
    }
  }

  /** Best-effort (throwing would nack + redeliver); never throws to the bus. */
  private async onEvent(event: DomainEvent): Promise<void> {
    try {
      if (!event?.streamKey?.startsWith('incident:')) return;
      if (event.type === RELATED_JUDGED_EVENT) {
        await this.recordJudgment(event);
        return;
      }
      if (event.type !== 'agent.run.started') return;

      const incidentId = event.streamKey.slice('incident:'.length);
      if (this.inFlight.has(incidentId)) return;
      const slug = await this.slugForTenant(event.tenantId);
      if (!slug) return;

      this.inFlight.add(incidentId);
      try {
        await this.suggestRelated(slug, incidentId, event.tenantId);
      } finally {
        this.inFlight.delete(incidentId);
      }
    } catch (err) {
      this.logger.warn(`related-incidents reactor error: ${(err as Error).message}`);
    }
  }

  /**
   * On `agent.run.started`: look up the org's memory for something like this
   * incident, map hits to up to three distinct past incidents, and append the
   * card ONCE for the lifetime of this incident. Skips silently (FR-029: "up
   * to three" — zero is a valid, unremarkable outcome) when there is nothing
   * to suggest, and equally silently when a suggestion already exists.
   */
  private async suggestRelated(slug: string, incidentId: string, tenantId: string): Promise<void> {
    const tl = await this.incidents.getTimeline(slug, incidentId);
    if (tl.some((e) => e.type === RELATED_SUGGESTED_EVENT)) return; // once per incident (R12)
    // A demo room (the guided demo or a Demo sandbox room) gets no card at all:
    // nothing real is shown inside a simulated incident, no belief is offered to
    // it, and with no card nobody can file a judgment from it that would move a
    // real memory's ranking. The same predicate the learning pass skips by.
    if (isSyntheticRoom(tl)) return;

    const state = await this.incidents.getState(slug, incidentId).catch(() => null);
    const title = typeof (state?.state as Record<string, unknown> | undefined)?.['title'] === 'string' ? String((state!.state as Record<string, unknown>)['title']) : '';
    const narrative = deriveOpeningNarrative(tl as unknown as NarrativeRow[]);
    const topic = [title, narrative.entityHint].filter(Boolean).join(' ').trim();
    if (!topic) return;

    const entries = await this.orgMemory.findRelevant(tenantId, topic).catch((err: Error) => {
      this.logger.warn(`related-incidents findRelevant failed for ${incidentId}: ${err.message}`);
      return [] as MemoryEntry[];
    });
    if (!entries.length) return;

    const candidates = await this.buildCandidates(tenantId, incidentId, entries);
    const beliefs = await this.buildBeliefs(tenantId, incidentId, entries);
    if (!candidates.length && !beliefs.length) return;

    const appended = await this.appendOnce(slug, incidentId, RELATED_SUGGESTED_EVENT, { candidates, ...(beliefs.length ? { beliefs } : {}) });
    if (!appended) return; // another replica's card is the one in the room: its offer is the one on record
    // Recorded AFTER the card is on the timeline, so "offered" is only ever
    // said of a belief the room was actually shown. When this incident is
    // itself learned, each offered belief gets an outcome (helped, did not
    // apply, wrong). Best-effort: a failed write costs an outcome, never the card.
    await Promise.allSettled(beliefs.map((b) => this.store.recordCitation(tenantId, b.entryId, incidentId, 'room-open')));
  }

  /**
   * specs/20261002-second-brain-learning-cycle (FR-025): the up to three most
   * relevant BELIEFS, best first, with how mature each is. Architecture
   * context the read seam merges in is not a belief and is left out; so is a
   * belief this same incident taught on an earlier close (it would be offering
   * the room its own conclusion back as memory).
   */
  private async buildBeliefs(tenantId: string, incidentId: string, entries: readonly MemoryEntry[]): Promise<RelatedBelief[]> {
    const picked = entries
      .filter((e) => !isArchitectureEntryId(e.id) && e.status === 'active')
      .filter((e) => !(e.sourceIncidentIds.length > 0 && e.sourceIncidentIds.every((id) => id === incidentId)))
      .slice(0, MAX_BELIEFS);
    if (picked.length === 0) return [];
    const stats = await this.orgMemory.beliefStats(tenantId, picked).catch((err: Error) => {
      this.logger.warn(`related-incidents beliefStats failed for ${incidentId}: ${err.message}`);
      return new Map<string, { maturity: RelatedBelief['maturity']; corroborations: number }>();
    });
    return picked.map((e) => ({
      entryId: e.id,
      title: e.title,
      summary: e.summary.length > BELIEF_SUMMARY_CHARS ? `${e.summary.slice(0, BELIEF_SUMMARY_CHARS - 3)}...` : e.summary,
      maturity: stats.get(e.id)?.maturity ?? 'seedling',
      corroborations: stats.get(e.id)?.corroborations ?? e.sourceIncidentIds.length,
    }));
  }

  /**
   * Map ranked memory entries (best-first — `findRelevant`'s own contract) to
   * up to `MAX_CANDIDATES` DISTINCT past incidents, excluding the incident
   * being investigated itself. `findRelevant` exposes no raw numeric score to
   * this caller (`OrgMemoryReadService.findRelevant` returns `MemoryEntry[]`,
   * already ordered, not `RankedEntry[]`), so a rank-derived score
   * (`1 / (rank + 1)`, best entry first) stands in — monotonic with the
   * retriever's own ordering, which is all a hypothesis card needs to sort
   * by. A candidate cited by more than one entry keeps every citing entry's
   * id in `entryIds` and the BEST (lowest-rank) score of the two.
   */
  private async buildCandidates(tenantId: string, incidentId: string, entries: readonly MemoryEntry[]): Promise<RelatedCandidate[]> {
    const byIncident = new Map<string, { score: number; entryIds: string[] }>();
    entries.forEach((entry, rank) => {
      const score = 1 / (rank + 1);
      for (const sourceId of entry.sourceIncidentIds) {
        if (sourceId === incidentId) continue; // never suggest the incident to itself
        const existing = byIncident.get(sourceId);
        if (existing) {
          existing.entryIds.push(entry.id);
          existing.score = Math.max(existing.score, score);
          continue;
        }
        if (byIncident.size >= MAX_CANDIDATES) continue; // stop admitting NEW distinct incidents past the cap; existing ones above still accrue their entries
        byIncident.set(sourceId, { score, entryIds: [entry.id] });
      }
    });
    if (byIncident.size === 0) return [];

    const orgName = (await orgByTenantId(this.prisma, tenantId, { name: true }))?.name ?? '';
    const ids = [...byIncident.keys()];
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.incident.findMany({ where: { tenantId, id: { in: ids } }, select: { id: true, number: true, title: true } }),
    );
    const byId = new Map(rows.map((r) => [r.id, r]));

    const picked = ids
      .filter((id) => byId.has(id)) // a stale/deleted incident id is silently dropped, never surfaced broken
      .map((id) => ({ id, ...byIncident.get(id)! }))
      .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
      .slice(0, MAX_CANDIDATES);
    const openFollowUps = await this.openFollowUpsFor(tenantId, picked.map((c) => c.id)).catch((err: Error) => {
      // Best-effort: a failed read costs the follow-ups, never the card.
      this.logger.warn(`related-incidents open follow-ups read failed for ${incidentId}: ${err.message}`);
      return new Map<string, RelatedOpenFollowUp[]>();
    });
    return picked.map((c) => {
      const row = byId.get(c.id)!;
      const open = openFollowUps.get(c.id);
      return {
        incidentId: c.id,
        displayId: formatIncidentDisplayId(orgName, row.number),
        title: row.title ?? '',
        score: c.score,
        entryIds: c.entryIds,
        ...(open?.length ? { openFollowUps: open } : {}),
      };
    });
  }

  /**
   * specs/20261017-120818-jira-follow-ups (research R7, FR-016/FR-017): each
   * related incident's follow-ups still open or in progress, from the
   * `incident_follow_ups` projection, at most five each, newest change first.
   * A snapshot at suggestion time, as the card itself is. Read inside
   * `withTenant` AND with an explicit tenant filter, so another organization's
   * follow-ups can never appear, even on a connection RLS does not bind.
   */
  async openFollowUpsFor(tenantId: string, incidentIds: readonly string[]): Promise<Map<string, RelatedOpenFollowUp[]>> {
    const out = new Map<string, RelatedOpenFollowUp[]>();
    if (!incidentIds.length) return out;
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.incidentFollowUp.findMany({
        where: { tenantId, incidentId: { in: [...incidentIds] }, status: { in: ['open', 'in-progress'] } },
        select: { tenantId: true, incidentId: true, description: true, ownerName: true, status: true, issueKey: true, issueUrl: true },
        orderBy: { updatedAt: 'desc' },
      }),
    );
    for (const r of rows) {
      if (r.tenantId !== tenantId) continue; // belt and braces beside the filter
      const list = out.get(r.incidentId) ?? [];
      if (list.length >= MAX_OPEN_FOLLOW_UPS) continue;
      list.push({
        description: r.description,
        ...(r.ownerName ? { ownerName: r.ownerName } : {}),
        status: r.status === 'in-progress' ? 'in-progress' : 'open',
        ...(r.issueKey ? { issueKey: r.issueKey } : {}),
        ...(r.issueUrl ? { issueUrl: r.issueUrl } : {}),
      });
      out.set(r.incidentId, list);
    }
    return out;
  }

  /**
   * `related.judged` (human-only): upsert the judgment row, unique on
   * (tenant, incident, related incident, actor) — a later judgment by the
   * same actor on the same candidate REPLACES the earlier one (data-model.md,
   * migration 0068), never accumulates a history of flip-flops.
   * `payload.incidentId` names the CANDIDATE incident (the table's
   * `related_incident_id`); the investigated incident is the event's own
   * `streamKey` (the table's `incident_id`) — the payload field and the
   * column are deliberately named from two different vantage points (the
   * card is "about" the candidate; the row is "for" the investigation), see
   * `contracts/events.md`'s `related.judged` row.
   */
  private async recordJudgment(event: DomainEvent): Promise<void> {
    const payload = (event.payload ?? {}) as Record<string, unknown>;
    const relatedIncidentId = typeof payload['incidentId'] === 'string' ? payload['incidentId'] : '';
    const verdict = payload['verdict'] === 'related' || payload['verdict'] === 'not_related' ? (payload['verdict'] as string) : '';
    const actorId = typeof event.actorId === 'string' ? event.actorId : '';
    if (!relatedIncidentId || !verdict || !actorId) return;
    const incidentId = event.streamKey.slice('incident:'.length);

    try {
      await withTenant(this.prisma, event.tenantId, (tx) =>
        tx.relatedIncidentJudgment.upsert({
          where: {
            tenantId_incidentId_relatedIncidentId_actorId: {
              tenantId: event.tenantId,
              incidentId,
              relatedIncidentId,
              actorId,
            },
          },
          create: { tenantId: event.tenantId, incidentId, relatedIncidentId, actorId, verdict },
          update: { verdict },
        }),
      );
    } catch (err) {
      this.logger.warn(`related.judged upsert failed for incident ${incidentId}: ${(err as Error).message}`);
    }
  }

  private async slugForTenant(tenantId: string): Promise<string | null> {
    const org = await orgByTenantId(this.prisma, tenantId, { slug: true });
    return org?.slug ?? null;
  }

  /** Append with OCC retry; skips (does not retry/throw) once a
   * `related.suggested` for this incident is already present — the "claim
   * marker" IS the event itself, per R12. Resolves true only when THIS call
   * appended the event. */
  private async appendOnce(slug: string, incidentId: string, type: string, payload: Record<string, unknown>): Promise<boolean> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      if (tl.some((e) => e.type === type)) return false;
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendSystemEvent(slug, incidentId, { type, expectedSeq, payload }, AGENT_ACTOR);
        return true;
      } catch (e) {
        if (e instanceof ConflictException) continue; // concurrent writer — re-read and reassess
        throw e;
      }
    }
    this.logger.warn(`could not append ${type} for incident ${incidentId} after retries`);
    return false;
  }
}
