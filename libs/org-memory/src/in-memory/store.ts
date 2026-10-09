// in-memory/store.ts — the in-process `MemoryStore` (pluggable-core T070,
// contracts/plugin-contract.md §5). A faithful, framework-free model of what
// the Postgres store does over `org_memory_events`/`org_memory_entries`: the
// same `nextStatus` state machine, the same event-per-write seq allocation,
// the same "rows are never physically removed" rule, tenant scoping by the
// `tenantId` argument alone. Refuses to construct under NODE_ENV=production.
//
// Exists for the lib's own conformance run and for `ORG_MEMORY_BACKEND=memory`
// in tests and local runs; never a production backend.
import { randomUUID } from 'node:crypto';
import { assertNotProduction } from '@landfall/config';
import { nextStatus } from '../state-machine';
import { foldEvidence, markWithdrawn, previousTextFor, supportingIncidentIds, unionEvidence } from '../evidence';
import {
  MemoryNotFoundError,
  type DowngradeOptions,
  type ManualEntryInput,
  type MemoryCapabilities,
  type MemoryCitation,
  type MemoryCitationRow,
  type MemoryEventRecord,
  type MemoryLink,
  type MemoryLinkInput,
  type MemoryStore,
} from '../ports';
import {
  SUPPORTING_EVENT_TYPES,
  type ExistingEntryForExtraction,
  type MemoryEntry,
  type MemoryEntryStatus,
  type MemoryEventType,
  type MemoryOfferedVia,
  type MemoryUseOutcome,
  type MemoryWrite,
  type SourceClaimRef,
} from '../types';

interface StoredEntry extends MemoryEntry {
  createdByUserId?: string;
}

interface StoredEvent {
  entryId: string;
  seq: number;
  eventType: MemoryEventType;
  actor: string;
  sourceIncidentId: string | null;
  sourceClaimRef: SourceClaimRef | null;
  payload: Record<string, unknown>;
  createdAt: Date;
}

interface StoredCitation {
  entryId: string;
  citingIncidentId: string;
  citedAt: Date;
  offeredVia: MemoryOfferedVia;
  outcome: MemoryUseOutcome | null;
  outcomeAt: Date | null;
}

interface TenantState {
  entries: Map<string, StoredEntry>;
  events: StoredEvent[];
  citations: Map<string, StoredCitation>;
  links: MemoryLink[];
}

export class InMemoryMemoryStore implements MemoryStore {
  readonly name = 'memory';
  private readonly tenants = new Map<string, TenantState>();

  constructor(options: { nodeEnv?: string } = {}) {
    assertNotProduction('InMemoryMemoryStore', options.nodeEnv ?? process.env.NODE_ENV);
  }

  capabilities(): MemoryCapabilities {
    return { embeddingDimensions: null, temporal: false, extractsItself: false };
  }

  private tenant(tenantId: string): TenantState {
    let state = this.tenants.get(tenantId);
    if (!state) {
      state = { entries: new Map(), events: [], citations: new Map(), links: [] };
      this.tenants.set(tenantId, state);
    }
    return state;
  }

  private appendEvent(
    tenantId: string,
    entryId: string,
    eventType: MemoryEventType,
    actor: string,
    sourceIncidentId: string | null,
    sourceClaimRef: SourceClaimRef | null,
    payload: Record<string, unknown>,
  ): number {
    const state = this.tenant(tenantId);
    const last = state.events.filter((e) => e.entryId === entryId).reduce((max, e) => Math.max(max, e.seq), 0);
    const seq = last + 1;
    state.events.push({ entryId, seq, eventType, actor, sourceIncidentId, sourceClaimRef, payload, createdAt: new Date() });
    return seq;
  }

  private sourceClaimRefsByEntry(tenantId: string, entryIds: string[]): Map<string, SourceClaimRef[]> {
    const out = new Map<string, SourceClaimRef[]>();
    const wanted = new Set(entryIds);
    for (const e of [...this.tenant(tenantId).events].sort((a, b) => a.seq - b.seq)) {
      if (!wanted.has(e.entryId)) continue;
      // Only the events whose claim the entry rests on (see SUPPORTING_EVENT_TYPES).
      if (!SUPPORTING_EVENT_TYPES.has(e.eventType)) continue;
      const ref = e.sourceClaimRef;
      if (!ref || typeof ref.incidentId !== 'string' || typeof ref.seq !== 'number') continue;
      const list = out.get(e.entryId) ?? [];
      if (!list.some((r) => r.incidentId === ref.incidentId && r.seq === ref.seq)) list.push({ incidentId: ref.incidentId, seq: ref.seq });
      out.set(e.entryId, list);
    }
    return out;
  }

  private snapshot(row: StoredEntry): MemoryEntry {
    const { createdByUserId: _omit, ...entry } = row;
    return {
      ...entry,
      tags: [...entry.tags],
      sourceIncidentIds: [...entry.sourceIncidentIds],
      ...(entry.evidence ? { evidence: entry.evidence.map((e) => ({ ...e })) } : {}),
    };
  }

  private humanTouched(tenantId: string, row: StoredEntry): boolean {
    return (
      !!row.createdByName ||
      row.humanCorrected === true ||
      this.tenant(tenantId).events.some((e) => e.entryId === row.id && e.eventType === 'memory.entry.corrected')
    );
  }

  private byUpdatedDesc(rows: StoredEntry[]): MemoryEntry[] {
    return rows
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id))
      .map((r) => this.snapshot(r));
  }

  /** specs/20260921-101054-war-room-chat-context (T052c): mirrors the
   * Postgres store's `listActive`/`listVisible` exclusion — a `null`/
   * `undefined` `expiresAt` never expires. */
  private notExpired(r: StoredEntry): boolean {
    return !r.expiresAt || Date.parse(r.expiresAt) > Date.now();
  }

  async listExistingForExtraction(tenantId: string): Promise<ExistingEntryForExtraction[]> {
    const rows = [...this.tenant(tenantId).entries.values()].filter((r) => r.status === 'active');
    const refs = this.sourceClaimRefsByEntry(tenantId, rows.map((r) => r.id));
    return rows.map((r) => ({
      id: r.id,
      subjectType: r.subjectType,
      subjectKey: r.subjectKey,
      status: r.status,
      confidence: r.confidence,
      title: r.title,
      summary: r.summary,
      sourceClaimRefs: refs.get(r.id) ?? [],
      sourceIncidentIds: [...r.sourceIncidentIds],
      kind: r.kind ?? 'fact',
      lens: r.lens ?? null,
      evidence: (r.evidence ?? []).map((e) => ({ ...e })),
      humanTouched: this.humanTouched(tenantId, r),
      supersededBy: r.supersededBy ?? null,
    }));
  }

  async listActiveSourceClaimRefs(tenantId: string): Promise<Array<{ entryId: string; refs: SourceClaimRef[] }>> {
    const rows = [...this.tenant(tenantId).entries.values()].filter((r) => r.status === 'active');
    const refs = this.sourceClaimRefsByEntry(tenantId, rows.map((r) => r.id));
    return rows.flatMap((r) => {
      const list = refs.get(r.id);
      return list && list.length ? [{ entryId: r.id, refs: list }] : [];
    });
  }

  async listAll(tenantId: string): Promise<MemoryEntry[]> {
    return this.byUpdatedDesc([...this.tenant(tenantId).entries.values()]);
  }

  async listVisible(tenantId: string): Promise<MemoryEntry[]> {
    return this.byUpdatedDesc([...this.tenant(tenantId).entries.values()].filter((r) => r.status !== 'deleted' && this.notExpired(r)));
  }

  async listActive(tenantId: string): Promise<MemoryEntry[]> {
    return [...this.tenant(tenantId).entries.values()]
      .filter((r) => r.status === 'active' && this.notExpired(r))
      .map((r) => this.snapshot(r));
  }

  async getById(tenantId: string, entryId: string): Promise<MemoryEntry | null> {
    const row = this.tenant(tenantId).entries.get(entryId);
    return row ? this.snapshot(row) : null;
  }

  private mustGet(tenantId: string, entryId: string): StoredEntry {
    const row = this.tenant(tenantId).entries.get(entryId);
    if (!row) throw new MemoryNotFoundError(entryId);
    return row;
  }

  private touch(row: StoredEntry, patch: Partial<StoredEntry>): StoredEntry {
    Object.assign(row, patch, { updatedAt: new Date().toISOString() });
    return row;
  }

  async applyWrite(tenantId: string, write: MemoryWrite, actor: string): Promise<void> {
    const state = this.tenant(tenantId);
    if (write.kind === 'create') {
      const entryId = write.entryId ?? randomUUID();
      this.appendEvent(tenantId, entryId, 'memory.entry.created', actor, write.sourceIncidentId, write.sourceClaimRef, {
        title: write.title,
        summary: write.summary,
        confidence: write.confidence,
        subjectType: write.subjectType,
        subjectKey: write.subjectKey,
        tags: write.tags,
        ...(write.learned ? { kind: 'lesson', lens: write.learned.lens, reasoning: write.learned.reasoning, evidence: write.learned.evidence } : {}),
      });
      const now = new Date().toISOString();
      state.entries.set(entryId, {
        id: entryId,
        subjectType: write.subjectType,
        subjectKey: write.subjectKey,
        tags: [...write.tags],
        title: write.title,
        summary: write.summary,
        confidence: write.confidence,
        status: 'active',
        revision: 1,
        sourceIncidentIds: [write.sourceIncidentId],
        createdAt: now,
        updatedAt: now,
        ...(write.learned
          ? { kind: 'lesson' as const, lens: write.learned.lens, reasoning: write.learned.reasoning, evidence: unionEvidence([], write.learned.evidence) }
          : {}),
      });
      return;
    }

    if (write.kind === 'revise') {
      const current = this.mustGet(tenantId, write.entryId);
      const status = nextStatus(current.status, 'memory.entry.revised');
      if (!status) return;
      // A learned refinement never rewrites what a person corrected (FR-013).
      if (write.learned && current.humanCorrected) return;
      const seq = this.appendEvent(tenantId, write.entryId, 'memory.entry.revised', actor, write.sourceIncidentId, write.sourceClaimRef, {
        title: write.title,
        summary: write.summary,
        confidence: write.confidence,
        subjectType: write.subjectType,
        subjectKey: write.subjectKey,
        // A learned refinement keeps what the belief said before (FR-011).
        ...(write.learned
          ? { previous: { title: current.title, summary: current.summary }, lens: write.learned.lens, reasoning: write.learned.reasoning, evidence: write.learned.evidence }
          : {}),
      });
      this.touch(current, {
        subjectType: write.subjectType,
        subjectKey: write.subjectKey,
        title: write.title,
        summary: write.summary,
        confidence: write.confidence,
        revision: seq,
        sourceIncidentIds: Array.from(new Set([...current.sourceIncidentIds, write.sourceIncidentId])),
        ...(write.learned
          ? {
              kind: 'lesson' as const,
              lens: current.lens ?? write.learned.lens,
              reasoning: write.learned.reasoning,
              evidence: unionEvidence(current.evidence ?? [], write.learned.evidence),
            }
          : {}),
      });
      return;
    }

    if (write.kind === 'corroborate') {
      const current = this.mustGet(tenantId, write.entryId);
      const status = nextStatus(current.status, 'memory.entry.corroborated');
      if (!status) return;
      const seq = this.appendEvent(tenantId, write.entryId, 'memory.entry.corroborated', actor, write.sourceIncidentId, write.sourceClaimRef, {
        evidence: write.evidence,
        ...(write.reason ? { reason: write.reason } : {}),
      });
      const sourceIncidentIds = Array.from(new Set([...current.sourceIncidentIds, write.sourceIncidentId]));
      this.touch(current, {
        revision: seq,
        sourceIncidentIds,
        evidence: unionEvidence(current.evidence ?? [], write.evidence),
        // Two independent incidents make an assumption a belief (research.md G, rule 3).
        ...(sourceIncidentIds.length >= 2 ? { confidence: 'established' as const } : {}),
      });
      return;
    }

    if (write.kind === 'supersede') {
      const current = this.mustGet(tenantId, write.entryId);
      const status = nextStatus(current.status, 'memory.entry.superseded');
      // Nothing is recorded, event included, against an entry a person corrected.
      if (!status || current.humanCorrected) return;
      const seq = this.appendEvent(tenantId, write.entryId, 'memory.entry.superseded', actor, write.sourceIncidentId, write.sourceClaimRef, {
        supersededBy: write.supersededBy,
        reason: write.reason,
      });
      this.touch(current, { status, revision: seq, supersededBy: write.supersededBy });
      return;
    }

    if (write.kind === 'conflict') {
      const current = this.mustGet(tenantId, write.entryId);
      const status = nextStatus(current.status, 'memory.entry.conflict_flagged');
      if (!status) return;
      const seq = this.appendEvent(tenantId, write.entryId, 'memory.entry.conflict_flagged', actor, write.sourceIncidentId, write.sourceClaimRef, {
        existingTitle: current.title,
        existingSummary: current.summary,
        proposedTitle: write.proposedTitle,
        proposedSummary: write.proposedSummary,
      });
      this.touch(current, { status, revision: seq });
    }
  }

  async downgrade(tenantId: string, entryId: string, opts?: DowngradeOptions): Promise<void> {
    const current = this.tenant(tenantId).entries.get(entryId);
    if (!current) return;
    const status = nextStatus(current.status, 'memory.entry.downgraded');
    if (!status) return;
    const seq = this.appendEvent(tenantId, entryId, 'memory.entry.downgraded', opts?.actor ?? 'system:downgrade-detector', null, null, {
      ...(opts?.reason ? { reason: opts.reason } : {}),
      ...(opts?.actorName ? { actorName: opts.actorName } : {}),
    });
    this.touch(current, { status, revision: seq });
  }

  async correct(tenantId: string, entryId: string, actorUserId: string, patch: { title?: string; summary?: string }): Promise<MemoryEntry> {
    const current = this.mustGet(tenantId, entryId);
    const status = nextStatus(current.status, 'memory.entry.corrected');
    if (!status) throw new MemoryNotFoundError(entryId);
    const seq = this.appendEvent(tenantId, entryId, 'memory.entry.corrected', `user:${actorUserId}`, null, null, {
      title: patch.title ?? current.title,
      summary: patch.summary ?? current.summary,
    });
    this.touch(current, { ...(patch.title ? { title: patch.title } : {}), ...(patch.summary ? { summary: patch.summary } : {}), status, revision: seq, humanCorrected: true });
    return this.snapshot(current);
  }

  async delete(tenantId: string, entryId: string, actorUserId: string): Promise<void> {
    const current = this.mustGet(tenantId, entryId);
    const status = nextStatus(current.status, 'memory.entry.deleted');
    if (!status) throw new MemoryNotFoundError(entryId);
    const seq = this.appendEvent(tenantId, entryId, 'memory.entry.deleted', `user:${actorUserId}`, null, null, {});
    this.touch(current, { status, revision: seq });
  }

  async createManual(tenantId: string, input: ManualEntryInput, actorUserId: string, actorName: string): Promise<MemoryEntry> {
    const entryId = randomUUID();
    const sourceIncidentIds = input.sourceIncidentIds ?? [];
    this.appendEvent(tenantId, entryId, 'memory.entry.created', `user:${actorUserId}`, sourceIncidentIds[0] ?? null, null, {
      title: input.title,
      summary: input.summary,
      confidence: 'established',
      subjectType: input.subjectType,
      subjectKey: input.subjectKey,
      tags: input.tags,
      ...(input.expiresAt !== undefined ? { expiresAt: input.expiresAt ? input.expiresAt.toISOString() : null } : {}),
    });
    const now = new Date().toISOString();
    const row: StoredEntry = {
      id: entryId,
      subjectType: input.subjectType as MemoryEntry['subjectType'],
      subjectKey: input.subjectKey,
      tags: [...input.tags],
      title: input.title,
      summary: input.summary,
      confidence: 'established',
      status: 'active' as MemoryEntryStatus,
      revision: 1,
      sourceIncidentIds,
      createdByUserId: actorUserId,
      createdByName: actorName,
      createdAt: now,
      updatedAt: now,
      ...(input.expiresAt ? { expiresAt: input.expiresAt.toISOString() } : {}),
    };
    this.tenant(tenantId).entries.set(entryId, row);
    return this.snapshot(row);
  }

  async recordCitation(tenantId: string, entryId: string, citingIncidentId: string, offeredVia: MemoryOfferedVia = 'query'): Promise<void> {
    const state = this.tenant(tenantId);
    const key = `${entryId}|${citingIncidentId}`;
    if (!state.citations.has(key)) {
      state.citations.set(key, { entryId, citingIncidentId, citedAt: new Date(), offeredVia, outcome: null, outcomeAt: null });
    }
  }

  async listCitations(tenantId: string, entryId: string): Promise<MemoryCitation[]> {
    return [...this.tenant(tenantId).citations.values()]
      .filter((c) => c.entryId === entryId)
      .map(({ entryId: _entryId, ...c }) => ({ ...c }))
      .sort((a, b) => b.citedAt.getTime() - a.citedAt.getTime());
  }

  // ── specs/20261002-second-brain-learning-cycle ─────────────────────────────

  async link(tenantId: string, input: MemoryLinkInput, actor: string): Promise<void> {
    const state = this.tenant(tenantId);
    const exists = state.links.some((l) => l.fromEntryId === input.fromEntryId && l.toEntryId === input.toEntryId && l.relation === input.relation);
    if (exists) return;
    state.links.push({
      fromEntryId: input.fromEntryId,
      toEntryId: input.toEntryId,
      relation: input.relation,
      reason: input.reason,
      incidentId: input.incidentId ?? null,
      createdAt: new Date(),
    });
    // Both ends get the link in their history. Only the lesson that draws the
    // relation carries the claim: on the other end that claim is not support.
    const from = state.entries.get(input.fromEntryId);
    if (from && nextStatus(from.status, 'memory.entry.linked')) {
      const seq = this.appendEvent(tenantId, from.id, 'memory.entry.linked', actor, input.incidentId ?? null, input.sourceClaimRef ?? null, {
        direction: 'out',
        otherEntryId: input.toEntryId,
        relation: input.relation,
        reason: input.reason,
      });
      this.touch(from, { revision: seq });
    }
    const to = state.entries.get(input.toEntryId);
    if (to && nextStatus(to.status, 'memory.entry.linked')) {
      const seq = this.appendEvent(tenantId, to.id, 'memory.entry.linked', actor, null, null, {
        direction: 'in',
        otherEntryId: input.fromEntryId,
        relation: input.relation,
        reason: input.reason,
        ...(input.incidentId ? { incidentId: input.incidentId } : {}),
      });
      this.touch(to, { revision: seq });
    }
  }

  async listLinks(tenantId: string, entryIds?: readonly string[]): Promise<MemoryLink[]> {
    const wanted = entryIds ? new Set(entryIds) : null;
    return this.tenant(tenantId)
      .links.filter((l) => !wanted || wanted.has(l.fromEntryId) || wanted.has(l.toEntryId))
      .map((l) => ({ ...l }));
  }

  async listEvents(tenantId: string, entryId: string): Promise<MemoryEventRecord[]> {
    return this.tenant(tenantId)
      .events.filter((e) => e.entryId === entryId)
      .sort((a, b) => a.seq - b.seq)
      .map((e) => ({ ...e, payload: { ...e.payload } }));
  }

  async withdrawEvidence(tenantId: string, entryId: string, ref: SourceClaimRef, opts?: { reason?: string; actor?: string }): Promise<void> {
    const current = this.tenant(tenantId).entries.get(entryId);
    if (!current) return;
    if (!nextStatus(current.status, 'memory.entry.evidence_withdrawn')) return;
    const history = await this.listEvents(tenantId, entryId);
    const before = foldEvidence(history, current.summary);
    const item = before.find((e) => e.incidentId === ref.incidentId && e.seq === ref.seq);
    // Not something the entry rests on, or already withdrawn: nothing to do.
    if (!item || item.admitted === false) return;
    const restored = previousTextFor(history, ref, current);
    const seq = this.appendEvent(tenantId, entryId, 'memory.entry.evidence_withdrawn', opts?.actor ?? 'system:downgrade-detector', ref.incidentId, { incidentId: ref.incidentId, seq: ref.seq }, {
      incidentId: ref.incidentId,
      seq: ref.seq,
      ...(opts?.reason ? { reason: opts.reason } : {}),
      ...(restored ? { restored } : {}),
    });
    const evidence = markWithdrawn(before, ref);
    const stillSupporting = supportingIncidentIds(evidence);
    this.touch(current, {
      revision: seq,
      evidence,
      ...(restored ?? {}),
      // An incident with nothing admitted left no longer supports the entry.
      sourceIncidentIds: current.sourceIncidentIds.filter((id) => id !== ref.incidentId || stillSupporting.includes(id)),
    });
  }

  async reinstate(tenantId: string, entryId: string, opts?: { reason?: string; actor?: string }): Promise<void> {
    const current = this.tenant(tenantId).entries.get(entryId);
    // Only an entry that was SUPERSEDED comes back; any other retirement stands.
    if (!current || !current.supersededBy) return;
    const status = nextStatus(current.status, 'memory.entry.reinstated');
    if (!status) return;
    const seq = this.appendEvent(tenantId, entryId, 'memory.entry.reinstated', opts?.actor ?? 'system:downgrade-detector', null, null, {
      supersededBy: current.supersededBy,
      ...(opts?.reason ? { reason: opts.reason } : {}),
    });
    this.touch(current, { status, revision: seq, supersededBy: null });
  }

  async recordCitationOutcome(tenantId: string, entryId: string, citingIncidentId: string, outcome: MemoryUseOutcome): Promise<void> {
    const citation = this.tenant(tenantId).citations.get(`${entryId}|${citingIncidentId}`);
    if (!citation) return;
    citation.outcome = outcome;
    citation.outcomeAt = new Date();
  }

  async findCitations(tenantId: string, filter?: { citingIncidentId?: string }): Promise<MemoryCitationRow[]> {
    return [...this.tenant(tenantId).citations.values()]
      .filter((c) => !filter?.citingIncidentId || c.citingIncidentId === filter.citingIncidentId)
      .map((c) => ({ ...c }))
      .sort((a, b) => b.citedAt.getTime() - a.citedAt.getTime());
  }
}
