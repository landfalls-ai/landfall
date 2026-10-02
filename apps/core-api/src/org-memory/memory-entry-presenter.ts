// memory-entry-presenter.ts: a memory entry as the second brain's routes
// return it (specs/20261002-second-brain-learning-cycle, contracts/rest.md
// section 1). One place builds the list item and the "why" detail, so the
// list, the detail and the retire route cannot return three different ideas
// of the same entry.
//
// Everything here is a READ. Maturity, the use counts and "contested" come
// from `OrgMemoryReadService.beliefStats` (derived, never stored). The
// evidence and the history come from the entry's own event log, so what a
// person sees as "why" is what was actually recorded, not a summary kept
// beside it.
import { Inject, Injectable } from '@nestjs/common';
import { orgByTenantId, PrismaService, withTenant } from '@landfall/persistence';
import {
  MEMORY_STORE,
  foldEvidence,
  type MemoryEntry,
  type MemoryEventRecord,
  type MemoryEvidenceItem,
  type MemoryLens,
  type MemoryMaturity,
  type MemoryRelation,
  type MemoryStore,
  type MemoryUseOutcome,
} from '@landfall/org-memory';
import { formatIncidentDisplayId } from '../incidents/incident-display-id';
import type { BeliefStats } from './belief-stats';
import { OrgMemoryReadService } from './org-memory-read.service';

/** `GET /o/:slug/memory/entries` item: the fields the list always had, plus
 * the ones contracts/rest.md section 1 adds. */
export interface MemoryEntryListItem {
  id: string;
  subjectType: string;
  subjectKey: string;
  tags: string[];
  title: string;
  summary: string;
  confidence: string;
  status: string;
  revision: number;
  sourceIncidents: Array<{ incidentId: string; incidentDisplayId: string }>;
  createdByName?: string;
  createdAt: string;
  updatedAt: string;
  expiresAt: string | null;
  kind: 'fact' | 'lesson';
  lens: MemoryLens | null;
  maturity: MemoryMaturity;
  corroborations: number;
  uses: { total: number; helped: number; wrong: number };
  contested: boolean;
  evidenceCount: number;
  humanCorrected: boolean;
  supersededBy: string | null;
  lastConfirmedAt: string | null;
}

export interface MemoryEntryDetail {
  entry: MemoryEntryListItem;
  reasoning: string | null;
  evidence: Array<{
    incidentId: string;
    incidentDisplayId: string | null;
    incidentTitle: string | null;
    seq: number;
    quote: string;
    at: string;
    stillAdmitted: boolean;
  }>;
  history: Array<{
    seq: number;
    type: string;
    actor: string;
    at: string;
    summary: string;
    incidentId?: string;
    incidentDisplayId?: string | null;
    previous?: { title: string; summary: string };
  }>;
  links: Array<{
    direction: 'out' | 'in';
    relation: MemoryRelation;
    reason: string;
    entry: { id: string; title: string; maturity: MemoryMaturity; status: string };
  }>;
  citations: Array<{
    incidentId: string;
    incidentDisplayId: string | null;
    citedAt: string;
    offeredVia: 'query' | 'room-open';
    outcome: MemoryUseOutcome | null;
  }>;
}

/** What a belief with no stats reads as: a plain entry nothing is known about. */
const NO_STATS: BeliefStats = {
  maturity: 'seedling',
  corroborations: 0,
  uses: { total: 0, helped: 0, wrong: 0 },
  contested: false,
  evidenceCount: 0,
  lastConfirmedAt: null,
};

interface IncidentLabel {
  displayId: string;
  title: string | null;
}

function payloadText(payload: Record<string, unknown>, key: string): string {
  const v = payload[key];
  return typeof v === 'string' ? v.trim() : '';
}

/** Who made a change, in words. A user id is never returned: the name a
 * person acted under is on the event (a retirement) or on the entry (a
 * hand-written one), and anything else is simply "A person". */
function actorLabel(event: MemoryEventRecord, entry: MemoryEntry): string {
  if (event.actor.startsWith('user:')) {
    return payloadText(event.payload, 'actorName') || (event.eventType === 'memory.entry.created' ? (entry.createdByName ?? '') : '') || 'A person';
  }
  switch (event.actor) {
    case 'system:learning':
    case 'system:extraction':
      return 'Learning pass';
    case 'system:downgrade-detector':
      return 'Evidence check';
    case 'system:backfill':
      return 'Admission backfill';
    default:
      return 'Landfall';
  }
}

const RELATION_WORDS: Record<string, string> = {
  confirms: 'confirms',
  refines: 'refines',
  contradicts: 'contradicts',
  replaces: 'replaces',
};

/** One history row, in a sentence. `from` is the incident's display id, or ''. */
function historySummary(event: MemoryEventRecord, from: string): string {
  const p = event.payload;
  const reason = payloadText(p, 'reason');
  const byIncident = from ? ` from ${from}` : '';
  switch (event.eventType) {
    case 'memory.entry.created':
      if (event.actor.startsWith('user:')) return 'Added by a person.';
      return p['kind'] === 'lesson' ? `Learned${byIncident}.` : `Recorded${byIncident}.`;
    case 'memory.entry.revised':
      return p['previous'] ? `Refined with what was found${byIncident ? ` in ${from}` : ''}. The earlier wording is kept here.` : `Revised${byIncident}.`;
    case 'memory.entry.corroborated':
      // The reason is the model's own, or the host's when it matched the two
      // lessons automatically (it then says so, with the distance).
      return [from ? `Supported again by ${from}.` : 'Supported again by a later incident.', reason].filter(Boolean).join(' ');
    case 'memory.entry.superseded':
      return reason ? `Replaced by a later lesson: ${reason}` : 'Replaced by a later lesson.';
    case 'memory.entry.linked': {
      const relation = RELATION_WORDS[payloadText(p, 'relation')] ?? 'relates to';
      const sentence = p['direction'] === 'in' ? `Another belief ${relation} this one.` : `This belief ${relation} another one.`;
      return reason ? `${sentence} ${reason}` : sentence;
    }
    case 'memory.entry.evidence_withdrawn':
      return [`A finding${byIncident} it rested on was withdrawn.`, reason, p['restored'] ? 'The earlier wording was restored.' : ''].filter(Boolean).join(' ');
    case 'memory.entry.reinstated':
      return reason ? `Back in force: ${reason}` : 'Back in force.';
    case 'memory.entry.corrected':
      return 'Corrected by a person.';
    case 'memory.entry.downgraded':
      return reason ? `Retired: ${reason}` : 'Retired: a finding it rested on is no longer admitted.';
    case 'memory.entry.conflict_flagged':
      return `A later finding${byIncident} disagreed with it.`;
    case 'memory.entry.deleted':
      return 'Deleted by a person.';
    default:
      return '';
  }
}

@Injectable()
export class MemoryEntryPresenter {
  constructor(
    private readonly prisma: PrismaService,
    private readonly read: OrgMemoryReadService,
    @Inject(MEMORY_STORE) private readonly store: MemoryStore,
  ) {}

  /** Display id and title for a set of this tenant's incidents. An id that no
   * longer resolves is simply absent from the map. */
  private async incidentLabels(tenantId: string, incidentIds: readonly string[]): Promise<Map<string, IncidentLabel>> {
    const ids = [...new Set(incidentIds)].filter(Boolean);
    if (ids.length === 0) return new Map();
    const [org, rows] = await Promise.all([
      orgByTenantId(this.prisma, tenantId, { name: true }),
      withTenant(this.prisma, tenantId, (tx) => tx.incident.findMany({ where: { tenantId, id: { in: ids } }, select: { id: true, number: true, title: true } })),
    ]);
    const orgName = org?.name ?? '';
    return new Map(rows.map((r) => [r.id, { displayId: formatIncidentDisplayId(orgName, r.number), title: r.title ?? null }]));
  }

  private toItem(e: MemoryEntry, stats: BeliefStats, labels: ReadonlyMap<string, IncidentLabel>): MemoryEntryListItem {
    // Explicit field list, NOT `...e`: `sourceIncidentIds` (raw) is replaced
    // by `sourceIncidents` (paired), and `evidence` (raw incident ids) is
    // never part of the list item (research.md R16/S9 of the Grandbo epic).
    return {
      id: e.id,
      subjectType: e.subjectType,
      subjectKey: e.subjectKey,
      tags: e.tags,
      title: e.title,
      summary: e.summary,
      confidence: e.confidence,
      status: e.status,
      revision: e.revision,
      // The raw id is the fallback label for an incident that no longer
      // resolves, the same choice `toIncidentDisplayIds` makes.
      sourceIncidents: e.sourceIncidentIds.map((id) => ({ incidentId: id, incidentDisplayId: labels.get(id)?.displayId ?? id })),
      ...(e.createdByName ? { createdByName: e.createdByName } : {}),
      createdAt: e.createdAt,
      updatedAt: e.updatedAt,
      expiresAt: e.expiresAt ?? null,
      kind: e.kind ?? 'fact',
      lens: e.lens ?? null,
      maturity: stats.maturity,
      corroborations: stats.corroborations,
      uses: stats.uses,
      contested: stats.contested,
      evidenceCount: stats.evidenceCount,
      humanCorrected: e.humanCorrected === true,
      supersededBy: e.supersededBy ?? null,
      lastConfirmedAt: stats.lastConfirmedAt,
    };
  }

  async toListItems(tenantId: string, entries: readonly MemoryEntry[]): Promise<MemoryEntryListItem[]> {
    if (entries.length === 0) return [];
    const [stats, labels] = await Promise.all([
      this.read.beliefStats(tenantId, entries),
      this.incidentLabels(tenantId, entries.flatMap((e) => e.sourceIncidentIds)).catch(() => new Map<string, IncidentLabel>()),
    ]);
    return entries.map((e) => this.toItem(e, stats.get(e.id) ?? NO_STATS, labels));
  }

  /** The "why" of one entry, or null when it does not exist in the tenant. A
   * deleted entry does not exist for this read, as for the list. */
  async detail(tenantId: string, entryId: string): Promise<MemoryEntryDetail | null> {
    const entry = await this.store.getById(tenantId, entryId);
    if (!entry || entry.status === 'deleted') return null;

    const [events, links, citations] = await Promise.all([
      this.store.listEvents(tenantId, entryId),
      this.store.listLinks(tenantId, [entryId]),
      this.store.listCitations(tenantId, entryId),
    ]);

    // The log is the truth. A backend that keeps no log (Zep) answers with
    // what the entry itself stores.
    const evidence: MemoryEvidenceItem[] = events.length > 0 ? foldEvidence(events, entry.summary) : (entry.evidence ?? []);

    const otherIds = [...new Set(links.map((l) => (l.fromEntryId === entryId ? l.toEntryId : l.fromEntryId)))];
    const others = (await Promise.all(otherIds.map((id) => this.store.getById(tenantId, id)))).filter((e): e is MemoryEntry => !!e);

    const [stats, labels] = await Promise.all([
      this.read.beliefStats(tenantId, [entry, ...others]),
      this.incidentLabels(tenantId, [
        ...entry.sourceIncidentIds,
        ...evidence.map((e) => e.incidentId),
        ...events.flatMap((e) => (e.sourceIncidentId ? [e.sourceIncidentId] : [])),
        ...citations.map((c) => c.citingIncidentId),
      ]),
    ]);

    return {
      entry: this.toItem(entry, stats.get(entry.id) ?? NO_STATS, labels),
      reasoning: entry.reasoning ?? null,
      evidence: evidence.map((e) => ({
        incidentId: e.incidentId,
        incidentDisplayId: labels.get(e.incidentId)?.displayId ?? null,
        incidentTitle: labels.get(e.incidentId)?.title ?? null,
        seq: e.seq,
        quote: e.quote,
        at: e.at,
        // Withdrawn evidence is shown as withdrawn, never hidden (FR-019).
        stillAdmitted: e.admitted !== false,
      })),
      history: events.map((e) => {
        const previous = e.payload['previous'] as { title?: unknown; summary?: unknown } | undefined;
        const from = e.sourceIncidentId ? (labels.get(e.sourceIncidentId)?.displayId ?? '') : '';
        return {
          seq: e.seq,
          type: e.eventType,
          actor: actorLabel(e, entry),
          at: e.createdAt.toISOString(),
          summary: historySummary(e, from),
          ...(e.sourceIncidentId ? { incidentId: e.sourceIncidentId, incidentDisplayId: labels.get(e.sourceIncidentId)?.displayId ?? null } : {}),
          ...(previous && typeof previous.title === 'string' && typeof previous.summary === 'string'
            ? { previous: { title: previous.title, summary: previous.summary } }
            : {}),
        };
      }),
      links: links.flatMap((l) => {
        const out = l.fromEntryId === entryId;
        const other = others.find((o) => o.id === (out ? l.toEntryId : l.fromEntryId));
        // The other side was deleted or is gone: there is nothing to link to.
        if (!other || other.status === 'deleted') return [];
        return [
          {
            direction: out ? ('out' as const) : ('in' as const),
            relation: l.relation,
            reason: l.reason,
            entry: { id: other.id, title: other.title, maturity: (stats.get(other.id) ?? NO_STATS).maturity, status: other.status },
          },
        ];
      }),
      citations: citations.map((c) => ({
        incidentId: c.citingIncidentId,
        incidentDisplayId: labels.get(c.citingIncidentId)?.displayId ?? null,
        citedAt: c.citedAt.toISOString(),
        offeredVia: c.offeredVia ?? 'query',
        outcome: c.outcome ?? null,
      })),
    };
  }
}
