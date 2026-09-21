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
import { MemoryNotFoundError, type ManualEntryInput, type MemoryCapabilities, type MemoryCitation, type MemoryStore } from '../ports';
import type { ExistingEntryForExtraction, MemoryEntry, MemoryEntryStatus, MemoryEventType, MemoryWrite, SourceClaimRef } from '../types';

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
}

interface TenantState {
  entries: Map<string, StoredEntry>;
  events: StoredEvent[];
  citations: Map<string, { citingIncidentId: string; citedAt: Date }>;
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
      state = { entries: new Map(), events: [], citations: new Map() };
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
    state.events.push({ entryId, seq, eventType, actor, sourceIncidentId, sourceClaimRef, payload });
    return seq;
  }

  private sourceClaimRefsByEntry(tenantId: string, entryIds: string[]): Map<string, SourceClaimRef[]> {
    const out = new Map<string, SourceClaimRef[]>();
    const wanted = new Set(entryIds);
    for (const e of [...this.tenant(tenantId).events].sort((a, b) => a.seq - b.seq)) {
      if (!wanted.has(e.entryId)) continue;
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
    return { ...entry, tags: [...entry.tags], sourceIncidentIds: [...entry.sourceIncidentIds] };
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
      const entryId = randomUUID();
      this.appendEvent(tenantId, entryId, 'memory.entry.created', actor, write.sourceIncidentId, write.sourceClaimRef, {
        title: write.title,
        summary: write.summary,
        confidence: write.confidence,
        subjectType: write.subjectType,
        subjectKey: write.subjectKey,
        tags: write.tags,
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
      });
      return;
    }

    if (write.kind === 'revise') {
      const current = this.mustGet(tenantId, write.entryId);
      const status = nextStatus(current.status, 'memory.entry.revised');
      if (!status) return;
      const seq = this.appendEvent(tenantId, write.entryId, 'memory.entry.revised', actor, write.sourceIncidentId, write.sourceClaimRef, {
        title: write.title,
        summary: write.summary,
        confidence: write.confidence,
        subjectType: write.subjectType,
        subjectKey: write.subjectKey,
      });
      this.touch(current, {
        subjectType: write.subjectType,
        subjectKey: write.subjectKey,
        title: write.title,
        summary: write.summary,
        confidence: write.confidence,
        revision: seq,
        sourceIncidentIds: Array.from(new Set([...current.sourceIncidentIds, write.sourceIncidentId])),
      });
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

  async downgrade(tenantId: string, entryId: string, opts?: { reason?: string; actor?: string }): Promise<void> {
    const current = this.tenant(tenantId).entries.get(entryId);
    if (!current) return;
    const status = nextStatus(current.status, 'memory.entry.downgraded');
    if (!status) return;
    const seq = this.appendEvent(tenantId, entryId, 'memory.entry.downgraded', opts?.actor ?? 'system:downgrade-detector', null, null, opts?.reason ? { reason: opts.reason } : {});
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
    this.touch(current, { ...(patch.title ? { title: patch.title } : {}), ...(patch.summary ? { summary: patch.summary } : {}), status, revision: seq });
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

  async recordCitation(tenantId: string, entryId: string, citingIncidentId: string): Promise<void> {
    const state = this.tenant(tenantId);
    const key = `${entryId}|${citingIncidentId}`;
    if (!state.citations.has(key)) state.citations.set(key, { citingIncidentId, citedAt: new Date() });
  }

  async listCitations(tenantId: string, entryId: string): Promise<MemoryCitation[]> {
    return [...this.tenant(tenantId).citations.entries()]
      .filter(([key]) => key.startsWith(`${entryId}|`))
      .map(([, c]) => ({ ...c }))
      .sort((a, b) => b.citedAt.getTime() - a.citedAt.getTime());
  }
}
