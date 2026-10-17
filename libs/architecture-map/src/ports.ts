// ports.ts — the Architecture Map's three ports. Framework-free (plain
// Symbols for DI tokens, mirroring libs/org-memory/src/ports.ts's own
// MEMORY_STORE/MEMORY_RETRIEVER pattern exactly).
import type { RelevantEntries } from '@landfall/org-memory';
import type {
  ArchitectureConflict,
  ArchitectureElement,
  ArchitectureEvent,
  ArchitectureEvidence,
  ArchitectureElementType,
  ArchitectureExternalKind,
  ArchitectureRelationship,
  ArchitectureSource,
  ArchitectureTargetType,
  ProcessProfile,
} from './types';

// ---------------------------------------------------------------------------
// ArchitectureMapStore — the CRUD/event-append port used by the controller.
// ---------------------------------------------------------------------------

export interface CreateSourceInput {
  tenantId: string;
  domain: 'code' | 'infrastructure' | 'security' | 'business';
  filename: string;
  contentType: string;
  /** null for a `status: 'duplicate'` row (data-model.md §7a) — no bytes are
   * ever stored for a byte-identical re-upload, since it is a documented
   * no-op that references the pre-existing source instead. */
  objectKey: string | null;
  sha256: string;
  sizeBytes: number;
  supersedesSourceId: string | null;
  uploadedByUserId: string;
  uploadedByName: string;
}

/** One admitted finding an observation rests on, quoted by the host. */
export interface ObservationEvidence {
  seq: number;
  quote: string;
  /** When the finding was stated. */
  at: string;
}

/** What one finished incident revealed about the architecture
 * (specs/20261002-second-brain-learning-cycle, FR-017). */
export interface IncidentObservationInput {
  incidentId: string;
  /** The close of the incident this observation belongs to. Kept on what the
   * observation creates, so a retried pass for the same close still reports
   * those rows as new and a later close does not. */
  closeSeq?: number;
  /** What a reader sees as the source, e.g. the incident's display id and title. */
  label: string;
  actor: string;
  elements: Array<{
    key: string;
    elementType: ArchitectureElementType;
    externalKind?: ArchitectureExternalKind;
    title: string;
    reasoning: string;
    evidence: ObservationEvidence[];
  }>;
  /** `fromKey` depends on `toKey`. Each key is an element of this input or one the map already holds. */
  relationships: Array<{ fromKey: string; toKey: string; reasoning: string; evidence: ObservationEvidence[] }>;
}

export interface IncidentObservationResult {
  sourceId: string;
  /** One per input element, in order. `elementId` is null when the map holds a
   * deleted element of that name, which learning leaves alone. */
  elements: Array<{ key: string; elementId: string | null; title: string; elementType: ArchitectureElementType; isNew: boolean }>;
  /** One per input relationship, in order. `relationshipId` is null when an
   * endpoint could not be resolved or the relationship was deleted. */
  relationships: Array<{ fromKey: string; toKey: string; relationshipId: string | null; fromTitle: string; toTitle: string; isNew: boolean }>;
}

export interface ArchitectureMapStore {
  readonly name: string;

  createUploadSource(input: CreateSourceInput): Promise<ArchitectureSource>;
  markDuplicate(tenantId: string, sourceId: string, existingSourceId: string): Promise<void>;
  markProcessing(tenantId: string, sourceId: string): Promise<void>;
  markProcessed(tenantId: string, sourceId: string, redactedText: string, secretsRedactedCount: number): Promise<void>;
  markProcessedEmpty(tenantId: string, sourceId: string, reason: string): Promise<void>;
  markFailed(tenantId: string, sourceId: string, reason: string): Promise<void>;

  getSource(tenantId: string, sourceId: string): Promise<ArchitectureSource | null>;
  listSources(tenantId: string): Promise<ArchitectureSource[]>;
  listStalledProcessing(tenantId: string, olderThan: Date): Promise<ArchitectureSource[]>;
  deleteSource(tenantId: string, sourceId: string): Promise<void>;

  /**
   * Business processes (specs/20261017-business-process-impact) are EXCLUDED unless a caller asks for them, and
   * so are links that touch one. Every existing consumer (the Architecture page, the topology graph, the
   * resources list, the learning pass, the vault export, the agent's relevance read) was written for technical
   * elements and maps `elementType` to a label or a node kind, so none of them should meet a process by surprise.
   * Only the business-impact service passes `includeProcesses`.
   */
  listActiveElements(tenantId: string, opts?: { includeProcesses?: boolean }): Promise<ArchitectureElement[]>;
  listActiveRelationships(tenantId: string, opts?: { includeProcesses?: boolean }): Promise<ArchitectureRelationship[]>;

  // -- specs/20261017-business-process-impact --------------------------------
  /** The business profile of every process of the tenant that has one, keyed by element id. */
  listProcessProfiles(tenantId: string): Promise<Record<string, ProcessProfile>>;
  /** Replace one process's profile (the full profile is the unit) and append `element.profile_updated`. */
  setProcessProfile(tenantId: string, elementId: string, profile: ProcessProfile, actor: string): Promise<ProcessProfile>;
  getElement(tenantId: string, elementId: string): Promise<ArchitectureElement | null>;
  getRelationship(tenantId: string, relationshipId: string): Promise<ArchitectureRelationship | null>;
  findElementByKey(tenantId: string, elementType: ArchitectureElementType, elementKey: string): Promise<ArchitectureElement | null>;
  /** 20260921-112107 (research R4): every ACTIVE element whose key is one of
   * `keys`, any element type — one query instead of four types × two key forms. */
  findElementByKeys(tenantId: string, keys: string[]): Promise<ArchitectureElement[]>;
  findRelationshipByKey(tenantId: string, relationshipKey: string): Promise<ArchitectureRelationship | null>;

  /** Applies data-model.md §7's decision for one candidate: create / revise /
   * conflict. `sourceId` is null for a manual admin creation. */
  upsertElement(
    tenantId: string,
    candidate: { elementType: ArchitectureElementType; elementKey: string; title: string; summary: string; externalKind?: ArchitectureExternalKind; confidence: ArchitectureElement['confidence'] },
    actor: string,
    sourceId: string | null,
  ): Promise<{ element: ArchitectureElement; conflict?: ArchitectureConflict }>;

  upsertRelationship(
    tenantId: string,
    candidate: { fromElementId: string; toElementId: string; relationshipType: 'depends_on'; confidence: ArchitectureRelationship['confidence'] },
    actor: string,
    sourceId: string | null,
  ): Promise<{ relationship: ArchitectureRelationship; conflict?: ArchitectureConflict }>;

  correctElement(tenantId: string, elementId: string, patch: Record<string, unknown>, actorUserId: string): Promise<ArchitectureElement>;
  correctRelationship(tenantId: string, relationshipId: string, patch: Record<string, unknown>, actorUserId: string): Promise<ArchitectureRelationship>;

  /** data-model.md §7d: applied when supersedesSourceId names a prior source
   * whose attested content is absent from the new candidate set. */
  applyDeletionPass(tenantId: string, supersededSourceId: string, newSourceId: string, survivingElementKeys: readonly string[], survivingRelationshipKeys: readonly string[]): Promise<void>;

  listConflicts(tenantId: string): Promise<ArchitectureConflict[]>;
  resolveConflict(tenantId: string, conflictId: string, resolution: 'keep_existing' | 'accept_incoming', actorUserId: string): Promise<void>;

  /** M8/data-model.md §9: markNotObserved's bookkeeping-only event —
   * `.attestation_stale` — appended for a target already known by id. Never
   * touches status/sourceIds/lastObservedAt (the sibling auto-mapping
   * feature's own FR-016: "never deletes"). Shared by every
   * ArchitectureMapWritePort implementation so there is exactly one place
   * this event is appended, not one per adapter. */
  appendAttestationStale(tenantId: string, targetType: ArchitectureTargetType, targetId: string, actor: string, payload: Record<string, unknown>): Promise<void>;

  // -- specs/20261002-second-brain-learning-cycle ---------------------------

  /**
   * Record what an incident revealed, without ever changing what is already
   * known (FR-018). NOT `upsertElement`: this never revises a title or a
   * summary, never changes a status and never raises a conflict.
   *
   * - One `architecture_sources` row per incident, origin `incident`.
   * - An element is matched by key, then by title. No match: created
   *   `unconfirmed`. A match: the incident is added as a source and
   *   `lastObservedAt` moves, nothing else. A human-corrected match is not
   *   touched at all. A deleted match is skipped.
   * - `architecture_evidence` is written for every target that exists and is
   *   not deleted, the human-corrected ones included.
   * - Idempotent per incident: a second call with the same input writes
   *   nothing new. `isNew` stays true for what THIS close created, so a pass
   *   retried after a crash still counts its own new assumptions.
   */
  observeFromIncident(tenantId: string, input: IncidentObservationInput): Promise<IncidentObservationResult>;

  /** Every piece of evidence of the tenant, or of one target. Oldest first. */
  listEvidence(tenantId: string, target?: { targetType: ArchitectureTargetType; targetId: string }): Promise<ArchitectureEvidence[]>;

  /** One target's history, oldest first. */
  listEvents(tenantId: string, targetType: ArchitectureTargetType, targetId: string): Promise<ArchitectureEvent[]>;

  /** How much evidence, from how many incidents, stands behind each target,
   * counted by the database: the picture needs the numbers, not the rows. */
  evidenceCounts(tenantId: string): Promise<Array<{ targetType: ArchitectureTargetType; targetId: string; evidenceCount: number; incidentCount: number }>>;
}

export const ARCHITECTURE_MAP_STORE = Symbol('ARCHITECTURE_MAP_STORE');

// ---------------------------------------------------------------------------
// ArchitectureRelevancePort — the M1/M2 fix: a second, independent
// findRelevant, merged (not mixed by list position) into OrgMemoryReadService.
// ---------------------------------------------------------------------------

export interface ArchitectureRelevancePort {
  findRelevant(tenantId: string, topic: string, candidatePool: number): Promise<RelevantEntries>;
}

export const ARCHITECTURE_RELEVANCE_PORT = Symbol('ARCHITECTURE_RELEVANCE_PORT');

// ---------------------------------------------------------------------------
// ArchitectureMapWritePort — contracts/architecture-map-write-port.md (M8),
// the authoritative interface the sibling auto-mapping feature (#2028) must
// conform to.
// ---------------------------------------------------------------------------

export interface DerivationOrigin {
  integrationId: string;
  connectionId: string;
}

export interface Attestation {
  observationId: string;
  mappingPassId: string;
}

export interface UpsertDerivedElementInput {
  kind: 'element';
  tenantId: string;
  elementKey: string;
  elementType: ArchitectureElementType;
  externalKind?: ArchitectureExternalKind;
  title: string;
  summary?: string;
  confidenceState: 'unconfirmed';
  origin: DerivationOrigin;
  attestations: Attestation[];
}

export interface UpsertDerivedRelationshipInput {
  kind: 'relationship';
  tenantId: string;
  fromElementKey: string;
  toElementKey: string;
  relationshipType: 'depends_on';
  confidenceState: 'unconfirmed';
  origin: DerivationOrigin;
  attestations: Attestation[];
}

export type UpsertDerivedInput = UpsertDerivedElementInput | UpsertDerivedRelationshipInput;

export interface UpsertDerivedResult {
  written: boolean;
  elementId?: string;
  relationshipId?: string;
  conflict?: true;
}

export type MarkNotObservedSubject =
  | { kind: 'element'; elementKey: string }
  | { kind: 'relationship'; fromElementKey: string; toElementKey: string; relationshipType: 'depends_on' };

export interface MarkNotObservedInput {
  tenantId: string;
  subject: MarkNotObservedSubject;
  origin: DerivationOrigin;
  asOfPassId: string;
}

/** Thrown by upsertDerived('relationship', ...) when an endpoint elementKey
 * was never upserted for this tenant — a typed rejection, never a silently
 * auto-vivified placeholder element (contracts/architecture-map-write-port.md
 * "Sequencing requirement"). */
export class UnknownElementKeyError extends Error {
  constructor(public readonly elementKey: string) {
    super(`unknown element key: ${elementKey} — upsert it as an element before referencing it in a relationship`);
    this.name = 'UnknownElementKeyError';
  }
}

export interface ArchitectureMapWritePort {
  upsertDerived(input: UpsertDerivedInput): Promise<UpsertDerivedResult>;
  markNotObserved(input: MarkNotObservedInput): Promise<void>;
}

export const ARCHITECTURE_MAP_WRITE_PORT = Symbol('ARCHITECTURE_MAP_WRITE_PORT');
