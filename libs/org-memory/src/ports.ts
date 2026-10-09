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
import type {
  ExistingEntryForExtraction,
  MemoryEntry,
  MemoryEventType,
  MemoryOfferedVia,
  MemoryRelation,
  MemoryUseOutcome,
  MemoryWrite,
  OrgMemorySummary,
  SourceClaimRef,
} from './types';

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
  /** specs/20261002-second-brain-learning-cycle (FR-025). Optional so a
   * backend or a fixture from before that feature still satisfies the type;
   * absent reads as `query` with no outcome yet. */
  offeredVia?: MemoryOfferedVia;
  outcome?: MemoryUseOutcome | null;
  outcomeAt?: Date | null;
}

/** A citation with the entry it belongs to, for the reads that span entries. */
export interface MemoryCitationRow extends MemoryCitation {
  entryId: string;
}

/** A reasoned relation from one belief to another (FR-012). */
export interface MemoryLink {
  fromEntryId: string;
  toEntryId: string;
  relation: MemoryRelation;
  reason: string;
  /** The incident whose learning pass drew the relation, when one did. */
  incidentId: string | null;
  createdAt: Date;
}

export interface MemoryLinkInput {
  fromEntryId: string;
  toEntryId: string;
  relation: MemoryRelation;
  reason: string;
  incidentId?: string | null;
  /** The claim the linking lesson rests on, kept on the event for the audit trail. */
  sourceClaimRef?: SourceClaimRef | null;
}

/** One row of an entry's append-only history (FR-016). */
export interface MemoryEventRecord {
  entryId: string;
  seq: number;
  eventType: MemoryEventType;
  actor: string;
  sourceIncidentId: string | null;
  sourceClaimRef: SourceClaimRef | null;
  payload: Record<string, unknown>;
  createdAt: Date;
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

/** Why and by whom an entry is downgraded. `actorName` is the display name of
 * a person who retired it (specs/20261002-second-brain-learning-cycle,
 * FR-021), kept on the event so the entry's history can say who without a
 * later lookup of a user id. */
export interface DowngradeOptions {
  reason?: string;
  actor?: string;
  actorName?: string;
}

export interface MemoryStore {
  /** The implementation id (`'postgres'`, `'zep'`, `'memory'`). Callers never branch on it. */
  readonly name: string;
  capabilities(): MemoryCapabilities;

  /** Apply one proposed write: create / revise / conflict from
   * `buildMemoryWrites`, plus corroborate / supersede from `buildLearningWrites`. */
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
  /** Idempotent per `(tenantId, entryId, citingIncidentId)`. `offeredVia`
   * says how the entry reached the incident and is kept from the FIRST record:
   * a belief offered when the room opened stays `room-open` when Beacon also
   * asks for it later. */
  recordCitation(tenantId: string, entryId: string, citingIncidentId: string, offeredVia?: MemoryOfferedVia): Promise<void>;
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
  downgrade(tenantId: string, entryId: string, opts?: DowngradeOptions): Promise<void>;

  // ── specs/20261002-second-brain-learning-cycle ─────────────────────────────

  /** Record a relation between two beliefs. Idempotent per
   * `(tenantId, fromEntryId, toEntryId, relation)`: a second call writes nothing. */
  link(tenantId: string, input: MemoryLinkInput, actor: string): Promise<void>;
  /** Every link of the tenant, or only those touching one of `entryIds`. Oldest first. */
  listLinks(tenantId: string, entryIds?: readonly string[]): Promise<MemoryLink[]>;
  /** An entry's history, oldest first. Empty for an unknown entry, and for a
   * backend that keeps no per-entry log. */
  listEvents(tenantId: string, entryId: string): Promise<MemoryEventRecord[]>;
  /**
   * One finding an entry rested on is no longer admitted, and something else
   * still supports the entry (FR-015). Marks that evidence withdrawn, drops
   * the incident from the entry's supporting incidents when nothing else from
   * it remains, and leaves text and status alone. Idempotent per ref; a no-op
   * for an unknown or deleted entry. Whether to retire the entry instead is
   * the caller's decision (`downgrade`).
   *
   * When the withdrawn finding is the one a learned refinement was written
   * from, and the entry still carries that refinement's wording, the wording
   * it replaced is restored (`previousTextFor`).
   */
  withdrawEvidence(tenantId: string, entryId: string, ref: SourceClaimRef, opts?: { reason?: string; actor?: string }): Promise<void>;
  /**
   * Put a SUPERSEDED entry back in force, because the claim that superseded
   * it was withdrawn. A no-op for anything else: an entry a person retired, or
   * one retired for lost evidence, carries no `supersededBy` and stays retired.
   */
  reinstate(tenantId: string, entryId: string, opts?: { reason?: string; actor?: string }): Promise<void>;
  /** What a later incident showed about an entry it was offered. A no-op when
   * the entry was never cited by that incident. */
  recordCitationOutcome(tenantId: string, entryId: string, citingIncidentId: string, outcome: MemoryUseOutcome): Promise<void>;
  /** Citations across entries: everything one incident was offered, or (no
   * filter) every citation of the tenant for the per-entry use counts. Newest first. */
  findCitations(tenantId: string, filter?: { citingIncidentId?: string }): Promise<MemoryCitationRow[]>;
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
