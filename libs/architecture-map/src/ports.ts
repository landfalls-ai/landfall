// ports.ts — the Architecture Map's three ports. Framework-free (plain
// Symbols for DI tokens, mirroring libs/org-memory/src/ports.ts's own
// MEMORY_STORE/MEMORY_RETRIEVER pattern exactly).
import type { RelevantEntries } from '@landfall/org-memory';
import type {
  ArchitectureConflict,
  ArchitectureElement,
  ArchitectureElementType,
  ArchitectureExternalKind,
  ArchitectureRelationship,
  ArchitectureSource,
  ArchitectureTargetType,
} from './types';

// ---------------------------------------------------------------------------
// ArchitectureMapStore — the CRUD/event-append port used by the controller.
// ---------------------------------------------------------------------------

export interface CreateSourceInput {
  tenantId: string;
  domain: 'code' | 'infrastructure' | 'security';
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

  listActiveElements(tenantId: string): Promise<ArchitectureElement[]>;
  listActiveRelationships(tenantId: string): Promise<ArchitectureRelationship[]>;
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
