// zep-memory-store.ts — the `MemoryStore` over Zep Cloud (pluggable-core
// T073, research.md R15; `@getzep/zep-cloud@3.28.0`). One graph per tenant,
// created lazily through `graph.create` on the first touch; every entry state
// is one JSON episode written with `graph.add` (see zep-mapping.ts for the
// model). Zep runs its own extraction over what it is given (`extractsItself:
// true`), which is why admission runs BEFORE this store is reached, in the
// port's shared guard (FR-009): only admitted claims are ever handed to Zep.
//
// What is Zep-native here: applyWrite, createManual, correct, delete,
// downgrade (all `graph.add`), getById / listAll / listVisible / listActive /
// listExistingForExtraction / listActiveSourceClaimRefs (a fold over
// `graph.episode.getByGraphId`). What falls back to Postgres: recordCitation
// and listCitations — Zep has no citation concept (an edge's `episodes` are
// its provenance, not "who consulted it later"), so the existing
// `org_memory_citations` table is kept through the composed Postgres store.
//
// specs/20261002-second-brain-learning-cycle. The learned writes (a lesson's
// lens, reasoning and evidence, corroborate, supersede, withdrawEvidence) are
// Zep-native: they are fields of the entry document, folded like every other
// state. Links and citation outcomes go to the same Postgres side tables as
// citations, for the same reason. `listEvents` answers empty: this backend
// stores entry STATES, not events, so it has no per-entry history to return,
// and saying so is more honest than synthesizing one (spec.md Assumptions:
// history parity on Zep is deferred).
//
// Reads fold the graph's episodes (up to MAX_EPISODES, newest first) on every
// call rather than caching: correctness over speed for a backend that is
// opt-in and still measured against the Postgres default.
import { Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ZepError, type ZepClient } from '@getzep/zep-cloud';
import {
  markWithdrawn,
  MemoryNotFoundError,
  MemoryUnavailableError,
  nextStatus,
  supportingIncidentIds,
  unionEvidence,
  type DowngradeOptions,
  type ExistingEntryForExtraction,
  type ManualEntryInput,
  type MemoryCapabilities,
  type MemoryCitation,
  type MemoryCitationRow,
  type MemoryEntry,
  type MemoryEventRecord,
  type MemoryEvidenceItem,
  type MemoryLink,
  type MemoryLinkInput,
  type MemoryOfferedVia,
  type MemoryStore,
  type MemoryUseOutcome,
  type MemoryWrite,
  type SourceClaimRef,
} from '@landfall/org-memory';
import { entryToEpisode, foldEpisodes, graphIdFor, ZEP_DOCUMENT_KIND, type FoldedEntry, type ZepEntryDocument } from './zep-mapping';
import { errorMessage } from '../../common/error-message';

/** The most episodes one tenant graph is read back with (`lastn`). A tenant
 * with more entry states than this would need cursor paging through
 * `graph.episode.listByGraphId`, which is a follow-up, not a silent truncation:
 * the count is logged when it is hit. */
export const MAX_EPISODES = 5000;

/** What Zep cannot host and the composed Postgres store keeps instead:
 * citations (with how they were offered and what came of them) and the links
 * between beliefs. */
export type CitationSideTable = Pick<MemoryStore, 'recordCitation' | 'listCitations' | 'recordCitationOutcome' | 'findCitations' | 'link' | 'listLinks'>;

export class ZepMemoryStore implements MemoryStore {
  readonly name = 'zep';
  private readonly logger = new Logger(ZepMemoryStore.name);
  private readonly knownGraphs = new Set<string>();

  constructor(
    private readonly client: ZepClient,
    /** The Postgres store, for the citation and link methods Zep cannot host. */
    private readonly citations: CitationSideTable,
  ) {}

  capabilities(): MemoryCapabilities {
    return { embeddingDimensions: null, temporal: true, extractsItself: true };
  }

  private unavailable(op: string, e: unknown): MemoryUnavailableError {
    const detail = errorMessage(e);
    const status = e instanceof ZepError && e.statusCode ? ` (HTTP ${e.statusCode})` : '';
    return new MemoryUnavailableError('zep', `${op}${status}: ${detail}`);
  }

  /** `graph.create` on first touch; a 404 from `graph.get` is the only signal
   * the SDK offers for "does not exist yet". */
  private async ensureGraph(tenantId: string): Promise<string> {
    const graphId = graphIdFor(tenantId);
    if (this.knownGraphs.has(graphId)) return graphId;
    try {
      await this.client.graph.get(graphId);
    } catch (e) {
      if (!(e instanceof ZepError) || e.statusCode !== 404) throw this.unavailable('graph.get', e);
      try {
        await this.client.graph.create({ graphId, name: `Landfall org memory ${tenantId}`, description: 'Landfall organization memory (admitted claims only)' });
      } catch (createErr) {
        // Another process created it between our get and create.
        if (!(createErr instanceof ZepError) || createErr.statusCode !== 409) throw this.unavailable('graph.create', createErr);
      }
    }
    this.knownGraphs.add(graphId);
    return graphId;
  }

  /** The tenant's entries folded to their latest revision. Public so the
   * retriever (same backend) shares one fold implementation. */
  async loadFolded(tenantId: string): Promise<Map<string, FoldedEntry>> {
    const graphId = await this.ensureGraph(tenantId);
    let episodes;
    try {
      episodes = (await this.client.graph.episode.getByGraphId(graphId, { lastn: MAX_EPISODES })).episodes ?? [];
    } catch (e) {
      throw this.unavailable('graph.episode.getByGraphId', e);
    }
    if (episodes.length >= MAX_EPISODES) this.logger.warn(`zep graph ${graphId} returned ${episodes.length} episodes (MAX_EPISODES); older entry states may be missing from the fold`);
    return foldEpisodes(episodes);
  }

  private async write(tenantId: string, document: ZepEntryDocument): Promise<void> {
    const graphId = await this.ensureGraph(tenantId);
    try {
      await this.client.graph.add(entryToEpisode(graphId, document));
    } catch (e) {
      throw this.unavailable('graph.add', e);
    }
  }

  private async mustGet(tenantId: string, entryId: string): Promise<FoldedEntry> {
    const current = (await this.loadFolded(tenantId)).get(entryId);
    if (!current) throw new MemoryNotFoundError(entryId);
    return current;
  }

  private nextDocument(current: FoldedEntry, patch: Partial<MemoryEntry>, refs: SourceClaimRef[] = current.sourceClaimRefs): ZepEntryDocument {
    return {
      kind: ZEP_DOCUMENT_KIND,
      entry: { ...current.entry, ...patch, revision: current.entry.revision + 1, updatedAt: new Date().toISOString() },
      ...(current.createdByUserId ? { createdByUserId: current.createdByUserId } : {}),
      sourceClaimRefs: refs,
    };
  }

  private addRef(refs: SourceClaimRef[], ref: SourceClaimRef): SourceClaimRef[] {
    return refs.some((r) => r.incidentId === ref.incidentId && r.seq === ref.seq) ? refs : [...refs, ref];
  }

  async applyWrite(tenantId: string, write: MemoryWrite, _actor: string): Promise<void> {
    if (write.kind === 'create') {
      const now = new Date().toISOString();
      await this.write(tenantId, {
        kind: ZEP_DOCUMENT_KIND,
        entry: {
          id: write.entryId ?? randomUUID(),
          subjectType: write.subjectType,
          subjectKey: write.subjectKey,
          tags: write.tags,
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
        },
        sourceClaimRefs: [write.sourceClaimRef],
      });
      return;
    }
    if (write.kind === 'revise') {
      const current = await this.mustGet(tenantId, write.entryId);
      const status = nextStatus(current.entry.status, 'memory.entry.revised');
      if (!status) return;
      // A learned refinement never rewrites what a person corrected (FR-013).
      if (write.learned && current.entry.humanCorrected) return;
      await this.write(
        tenantId,
        this.nextDocument(
          current,
          {
            subjectType: write.subjectType,
            subjectKey: write.subjectKey,
            title: write.title,
            summary: write.summary,
            confidence: write.confidence,
            status,
            sourceIncidentIds: Array.from(new Set([...current.entry.sourceIncidentIds, write.sourceIncidentId])),
            ...(write.learned
              ? {
                  kind: 'lesson' as const,
                  lens: current.entry.lens ?? write.learned.lens,
                  reasoning: write.learned.reasoning,
                  evidence: unionEvidence(current.entry.evidence ?? [], write.learned.evidence),
                }
              : {}),
          },
          this.addRef(current.sourceClaimRefs, write.sourceClaimRef),
        ),
      );
      return;
    }
    if (write.kind === 'corroborate') {
      const current = await this.mustGet(tenantId, write.entryId);
      const status = nextStatus(current.entry.status, 'memory.entry.corroborated');
      if (!status) return;
      const sourceIncidentIds = Array.from(new Set([...current.entry.sourceIncidentIds, write.sourceIncidentId]));
      await this.write(
        tenantId,
        this.nextDocument(
          current,
          {
            sourceIncidentIds,
            evidence: unionEvidence(this.evidenceOf(current), write.evidence),
            ...(sourceIncidentIds.length >= 2 ? { confidence: 'established' as const } : {}),
          },
          this.addRef(current.sourceClaimRefs, write.sourceClaimRef),
        ),
      );
      return;
    }
    if (write.kind === 'supersede') {
      const current = await this.mustGet(tenantId, write.entryId);
      const status = nextStatus(current.entry.status, 'memory.entry.superseded');
      // An entry a person corrected is never retired by learning.
      if (!status || current.entry.humanCorrected) return;
      // The contradicting claim is NOT added to the refs: it is not support.
      await this.write(tenantId, this.nextDocument(current, { status, supersededBy: write.supersededBy }));
      return;
    }
    if (write.kind === 'conflict') {
      const current = await this.mustGet(tenantId, write.entryId);
      const status = nextStatus(current.entry.status, 'memory.entry.conflict_flagged');
      if (!status) return;
      await this.write(tenantId, this.nextDocument(current, { status }, this.addRef(current.sourceClaimRefs, write.sourceClaimRef)));
    }
  }

  async listExistingForExtraction(tenantId: string): Promise<ExistingEntryForExtraction[]> {
    return [...(await this.loadFolded(tenantId)).values()]
      .filter((f) => f.entry.status === 'active')
      .map((f) => ({
        id: f.entry.id,
        subjectType: f.entry.subjectType,
        subjectKey: f.entry.subjectKey,
        status: f.entry.status,
        confidence: f.entry.confidence,
        title: f.entry.title,
        summary: f.entry.summary,
        sourceClaimRefs: f.sourceClaimRefs,
        sourceIncidentIds: f.entry.sourceIncidentIds,
        kind: f.entry.kind ?? 'fact',
        lens: f.entry.lens ?? null,
        evidence: f.entry.evidence ?? [],
        humanTouched: !!f.entry.createdByName || f.entry.humanCorrected === true,
        supersededBy: f.entry.supersededBy ?? null,
      }));
  }

  /** The entry's evidence. An entry written before the learning cycle has
   * only claim refs; its own text is the quote, because those entries stored
   * the finding word for word. */
  private evidenceOf(f: FoldedEntry): MemoryEvidenceItem[] {
    const stored = f.entry.evidence ?? [];
    const legacy = f.sourceClaimRefs
      .filter((r) => !stored.some((e) => e.incidentId === r.incidentId && e.seq === r.seq))
      .map((r) => ({ incidentId: r.incidentId, seq: r.seq, quote: f.entry.summary, at: f.entry.createdAt }));
    return [...legacy, ...stored];
  }

  async listActiveSourceClaimRefs(tenantId: string): Promise<Array<{ entryId: string; refs: SourceClaimRef[] }>> {
    return [...(await this.loadFolded(tenantId)).values()]
      .filter((f) => f.entry.status === 'active' && f.sourceClaimRefs.length > 0)
      .map((f) => ({ entryId: f.entry.id, refs: f.sourceClaimRefs }));
  }

  private async entries(tenantId: string, keep: (e: MemoryEntry) => boolean): Promise<MemoryEntry[]> {
    return [...(await this.loadFolded(tenantId)).values()]
      .map((f) => f.entry)
      .filter(keep)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
  }

  listAll(tenantId: string): Promise<MemoryEntry[]> {
    return this.entries(tenantId, () => true);
  }
  listVisible(tenantId: string): Promise<MemoryEntry[]> {
    return this.entries(tenantId, (e) => e.status !== 'deleted');
  }
  listActive(tenantId: string): Promise<MemoryEntry[]> {
    return this.entries(tenantId, (e) => e.status === 'active');
  }

  async getById(tenantId: string, entryId: string): Promise<MemoryEntry | null> {
    return (await this.loadFolded(tenantId)).get(entryId)?.entry ?? null;
  }

  /** Postgres side table (see file header). */
  recordCitation(tenantId: string, entryId: string, citingIncidentId: string, offeredVia?: MemoryOfferedVia): Promise<void> {
    return this.citations.recordCitation(tenantId, entryId, citingIncidentId, offeredVia);
  }
  /** Postgres side table (see file header). */
  recordCitationOutcome(tenantId: string, entryId: string, citingIncidentId: string, outcome: MemoryUseOutcome): Promise<void> {
    return this.citations.recordCitationOutcome(tenantId, entryId, citingIncidentId, outcome);
  }
  /** Postgres side table (see file header). */
  findCitations(tenantId: string, filter?: { citingIncidentId?: string }): Promise<MemoryCitationRow[]> {
    return this.citations.findCitations(tenantId, filter);
  }
  /** Postgres side table (see file header). The link is kept; neither entry
   * gets a history row, because this backend keeps no history. */
  link(tenantId: string, input: MemoryLinkInput, actor: string): Promise<void> {
    return this.citations.link(tenantId, input, actor);
  }
  /** Postgres side table (see file header). */
  listLinks(tenantId: string, entryIds?: readonly string[]): Promise<MemoryLink[]> {
    return this.citations.listLinks(tenantId, entryIds);
  }
  /** No per-entry event log on this backend (see file header). */
  async listEvents(_tenantId: string, _entryId: string): Promise<MemoryEventRecord[]> {
    return [];
  }

  async withdrawEvidence(tenantId: string, entryId: string, ref: SourceClaimRef, _opts?: { reason?: string; actor?: string }): Promise<void> {
    const current = (await this.loadFolded(tenantId)).get(entryId);
    if (!current) return;
    if (!nextStatus(current.entry.status, 'memory.entry.evidence_withdrawn')) return;
    const before = this.evidenceOf(current);
    const item = before.find((e) => e.incidentId === ref.incidentId && e.seq === ref.seq);
    if (!item || item.admitted === false) return;
    const evidence = markWithdrawn(before, ref);
    const stillSupporting = supportingIncidentIds(evidence);
    await this.write(
      tenantId,
      this.nextDocument(current, {
        evidence,
        sourceIncidentIds: current.entry.sourceIncidentIds.filter((id) => id !== ref.incidentId || stillSupporting.includes(id)),
      }),
    );
  }
  /** Postgres side table (see file header). */
  listCitations(tenantId: string, entryId: string): Promise<MemoryCitation[]> {
    return this.citations.listCitations(tenantId, entryId);
  }

  /** A superseded entry back in force. This backend keeps no history, so it
   * cannot restore a refinement's earlier wording on withdrawal; it can put a
   * superseded entry back, which is a field of the entry itself. */
  async reinstate(tenantId: string, entryId: string, _opts?: { reason?: string; actor?: string }): Promise<void> {
    const current = (await this.loadFolded(tenantId)).get(entryId);
    if (!current || !current.entry.supersededBy) return;
    const status = nextStatus(current.entry.status, 'memory.entry.reinstated');
    if (!status) return;
    await this.write(tenantId, this.nextDocument(current, { status, supersededBy: null }));
  }

  async correct(tenantId: string, entryId: string, _actorUserId: string, patch: { title?: string; summary?: string }): Promise<MemoryEntry> {
    const current = await this.mustGet(tenantId, entryId);
    const status = nextStatus(current.entry.status, 'memory.entry.corrected');
    if (!status) throw new MemoryNotFoundError(entryId);
    const document = this.nextDocument(current, { ...(patch.title ? { title: patch.title } : {}), ...(patch.summary ? { summary: patch.summary } : {}), status, humanCorrected: true });
    await this.write(tenantId, document);
    return document.entry;
  }

  async delete(tenantId: string, entryId: string, _actorUserId: string): Promise<void> {
    const current = await this.mustGet(tenantId, entryId);
    const status = nextStatus(current.entry.status, 'memory.entry.deleted');
    if (!status) throw new MemoryNotFoundError(entryId);
    await this.write(tenantId, this.nextDocument(current, { status }));
  }

  async createManual(tenantId: string, input: ManualEntryInput, actorUserId: string, actorName: string): Promise<MemoryEntry> {
    const now = new Date().toISOString();
    const document: ZepEntryDocument = {
      kind: ZEP_DOCUMENT_KIND,
      entry: {
        id: randomUUID(),
        subjectType: input.subjectType as MemoryEntry['subjectType'],
        subjectKey: input.subjectKey,
        tags: input.tags,
        title: input.title,
        summary: input.summary,
        confidence: 'established',
        status: 'active',
        revision: 1,
        sourceIncidentIds: [],
        createdByName: actorName,
        createdAt: now,
        updatedAt: now,
      },
      createdByUserId: actorUserId,
      sourceClaimRefs: [],
    };
    await this.write(tenantId, document);
    return document.entry;
  }

  async downgrade(tenantId: string, entryId: string, _opts?: DowngradeOptions): Promise<void> {
    const current = (await this.loadFolded(tenantId)).get(entryId);
    if (!current) return;
    const status = nextStatus(current.entry.status, 'memory.entry.downgraded');
    if (!status) return;
    await this.write(tenantId, this.nextDocument(current, { status }));
  }
}
