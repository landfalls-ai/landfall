// ports.ts — the organization-memory ports (pluggable-core Phase 2, research.md
// R15, contracts/phase-2-ports.md, contracts/plugin-contract.md §1).
//
// `MemoryStore` is the REAL public surface of what used to be
// `apps/core-api/src/org-memory/org-memory.repository.ts` (its store side),
// `MemoryRetriever` its search side plus the `findRelevant`/`summary` folds
// the read service used to compose. Framework-free: no `@nestjs/*` import in
// this file (the tokens are plain Symbols; the interfaces have no runtime
// value Nest could key a provider on, the same reason `EMBEDDING_PROVIDER`
// is a Symbol).
//
// Every method is tenant-scoped by its `tenantId` argument, exactly as the
// repository was — an implementation never infers the tenant from anything
// else.
import type { ExistingEntryForExtraction, MemoryEntry, MemoryWrite, OrgMemorySummary, SourceClaimRef } from './types';

/** What an implementation declares about itself (contracts/phase-2-ports.md). */
export interface MemoryCapabilities {
  /**
   * The vector width the store persists, or `null` when the backend embeds
   * on its own (Zep) or not at all (in-memory). When a number, the resolver
   * requires it to equal `EmbeddingProvider.dimensions` (FR-025).
   */
  embeddingDimensions: number | null;
  /** The backend tracks a validity window per fact (`validFrom`/`validTo`). */
  temporal: boolean;
  /** The backend extracts facts itself from what it is given. Landfall still
   * runs admission BEFORE any entry reaches such a backend (FR-009). */
  extractsItself: boolean;
}

/** One later incident that consulted an entry (the repository's own shape). */
export interface MemoryCitation {
  citingIncidentId: string;
  citedAt: Date;
}

/** Input to {@link MemoryStore.createManual} — an admin's hand-written entry,
 * or (specs/20260921-101054-war-room-chat-context, T052b/T057) an accepted
 * in-room memory proposal. */
export interface ManualEntryInput {
  subjectType: string;
  subjectKey: string;
  title: string;
  summary: string;
  tags: string[];
  /** T057: an optional expiry (`org_memory_entries.expires_at`); `null`/
   * `undefined` means it never expires. */
  expiresAt?: Date | null;
  /** T052b: the incident(s) this entry rests on — set by `MemoryProposalService`
   * for a proposal accepted/edited out of a room; an admin's hand-written entry
   * via `org-memory-admin.controller.ts` has none and omits this (defaults to
   * `[]`, unchanged from before this field existed). */
  sourceIncidentIds?: string[];
}

export interface MemoryStore {
  /** The implementation id (`'postgres'`, `'zep'`, `'memory'`). Callers never branch on it. */
  readonly name: string;
  capabilities(): MemoryCapabilities;

  /** Apply one proposed write (from `buildMemoryWrites`): create / revise / conflict. */
  applyWrite(tenantId: string, write: MemoryWrite, actor: string): Promise<void>;
  /** Every `active` entry in the narrow shape the extraction fold reads. */
  listExistingForExtraction(tenantId: string): Promise<ExistingEntryForExtraction[]>;
  /** Every `active` entry that rests on at least one source claim, with those claims. */
  listActiveSourceClaimRefs(tenantId: string): Promise<Array<{ entryId: string; refs: SourceClaimRef[] }>>;
  /** Every entry, any status, newest-updated first (the admin audit view). */
  listAll(tenantId: string): Promise<MemoryEntry[]>;
  /** Every entry a member may browse: everything but `deleted`. */
  listVisible(tenantId: string): Promise<MemoryEntry[]>;
  /** Only `active` entries — the eligible set for every read-only consumer. */
  listActive(tenantId: string): Promise<MemoryEntry[]>;
  getById(tenantId: string, entryId: string): Promise<MemoryEntry | null>;
  /** Idempotent per `(tenantId, entryId, citingIncidentId)`. */
  recordCitation(tenantId: string, entryId: string, citingIncidentId: string): Promise<void>;
  /** Newest first. */
  listCitations(tenantId: string, entryId: string): Promise<MemoryCitation[]>;
  /** Admin correction; resolves a conflict back to `active`. Throws
   * {@link MemoryNotFoundError} for an unknown id or an invalid transition. */
  correct(tenantId: string, entryId: string, actorUserId: string, patch: { title?: string; summary?: string }): Promise<MemoryEntry>;
  /** Admin deletion; event-sourced, the row is retained as `deleted`. Throws
   * {@link MemoryNotFoundError} for an unknown id or an invalid transition. */
  delete(tenantId: string, entryId: string, actorUserId: string): Promise<void>;
  createManual(tenantId: string, input: ManualEntryInput, actorUserId: string, actorName: string): Promise<MemoryEntry>;
  /** Downgrade (retained forever). A no-op for an unknown id or an entry that
   * is not in a downgradeable status. */
  downgrade(tenantId: string, entryId: string, opts?: { reason?: string; actor?: string }): Promise<void>;
}

/** One retrieval hit. `validFrom`/`validTo` are set only by a `temporal` backend. */
export interface RankedEntry {
  entry: MemoryEntry;
  /** Combined rank score, higher is better. Comparable within one result only. */
  score: number;
  /** The lexical (tag-overlap) signal ranked this entry. */
  lexical: boolean;
  /** The vector (embedding) signal ranked this entry. */
  vector: boolean;
  validFrom?: string;
  validTo?: string;
}

export interface RelevantEntries {
  entries: RankedEntry[];
  /** True when the embedder failed or timed out and only the lexical signal
   * was used (FR-007: never an empty result over an embedding failure). */
  degraded: boolean;
}

export interface MemoryRetriever {
  readonly name: string;
  capabilities(): MemoryCapabilities;

  /** Hybrid (lexical + vector where available) relevance lookup over `active` entries. */
  findRelevant(tenantId: string, topic: string, opts?: { limit?: number }): Promise<RelevantEntries>;
  /** Ids of `active` entries nearest to `queryEmbedding`, nearest first, within
   * the backend's relevance floor. Empty for a backend without vectors. */
  findRelevantByEmbedding(tenantId: string, queryEmbedding: readonly number[], candidatePool: number): Promise<string[]>;
  /** The computed organization summary over `active` entries. */
  summary(tenantId: string): Promise<OrgMemorySummary>;
  /** (Re)build the retrieval index for one entry after its content changed.
   * Resolves even when the embedder degrades (the entry stays retrievable
   * lexically); rejects only on a backend failure. */
  indexEntry(tenantId: string, entry: { id: string; title: string; summary: string }): Promise<void>;
}

// ── errors (plugin-contract §1) ──────────────────────────────────────────────

/** The selected store's vector width disagrees with the embedding provider's (FR-025). */
export class MemoryBackendMismatchError extends Error {
  constructor(
    readonly storeName: string,
    readonly storeDimensions: number,
    readonly providerDimensions: number,
  ) {
    super(
      `org-memory backend '${storeName}' persists ${storeDimensions}-dimensional embeddings but EMBEDDING_PROVIDER produces ${providerDimensions}-dimensional ones (ORG_MEMORY_BACKEND / FR-025)`,
    );
    this.name = 'MemoryBackendMismatchError';
  }
}

/** A write rested on a source claim that is not admitted (plugin-contract §6). */
export class MemoryAdmissionError extends Error {
  constructor(readonly ref: SourceClaimRef) {
    super(`org-memory write rejected: source claim ${ref.incidentId}#${ref.seq} is not admitted`);
    this.name = 'MemoryAdmissionError';
  }
}

/** The backend could not be reached or answered with a transport/server failure. */
export class MemoryUnavailableError extends Error {
  constructor(readonly backend: string, detail: string) {
    super(`org-memory backend '${backend}' unavailable: ${detail}`);
    this.name = 'MemoryUnavailableError';
  }
}

/** No such entry for this tenant, or the entry is not in a state the
 * operation accepts (the repository's byte-identical-404 rule). */
export class MemoryNotFoundError extends Error {
  constructor(readonly entryId: string) {
    super(`org memory entry not found: ${entryId}`);
    this.name = 'MemoryNotFoundError';
  }
}

// ── tokens ───────────────────────────────────────────────────────────────────

export const MEMORY_STORE = Symbol('MEMORY_STORE');
export const MEMORY_RETRIEVER = Symbol('MEMORY_RETRIEVER');
