// types.ts — the pure, framework-free type surface for the Architecture Map
// (specs/20260825-architecture-map). Confidence reuses org-memory's OWN
// `MemoryConfidence` vocabulary ('established' | 'unconfirmed',
// libs/org-memory/src/types.ts:39) — NOT `@landfall/mcp-gateway`'s `Confidence`
// type, which is a different vocabulary ('established' | 'working-theory').
// This distinction is the fix for senior design review S1.
import type { MemoryConfidence } from '@landfall/org-memory';

export type { MemoryConfidence };

/** spec.md Key Entities. */
export type ArchitectureElementType = 'service' | 'component' | 'data_store' | 'external_dependency';

/** Preserves the sibling auto-mapping feature's own 'external-managed'/'external-saas'
 * distinction without widening ArchitectureElementType (senior design review M8). Only
 * meaningful when elementType === 'external_dependency'. */
export type ArchitectureExternalKind = 'managed' | 'saas';

/** v1 has exactly one relationship kind (spec.md doesn't ask for more). Underscore,
 * not the sibling auto-mapping feature's own '-'-separated spelling (M8). */
export type ArchitectureRelationshipType = 'depends_on';

export type ArchitectureSourceOrigin = 'upload' | 'derived';

export type ArchitectureSourceStatus =
  | 'pending'
  | 'processing'
  | 'processed'
  | 'processed_empty'
  | 'duplicate'
  | 'failed';

export type ArchitectureTargetType = 'element' | 'relationship';

export type ArchitectureEventType =
  | 'element.created'
  | 'element.revised'
  | 'element.corrected'
  | 'element.conflict_flagged'
  | 'element.deleted'
  | 'element.attestation_stale'
  | 'relationship.created'
  | 'relationship.revised'
  | 'relationship.corrected'
  | 'relationship.conflict_flagged'
  | 'relationship.deleted'
  | 'relationship.attestation_stale';

export type ArchitectureNodeStatus = 'active' | 'conflicted' | 'deleted';

export type ArchitectureConflictStatus = 'open' | 'resolved' | 'dismissed';

/** data-model.md §1. One ingested document (origin: 'upload') or one connected
 * integration's connection (origin: 'derived', M8). */
export interface ArchitectureSource {
  id: string;
  tenantId: string;
  origin: ArchitectureSourceOrigin;
  domain: 'code' | 'infrastructure' | 'security';
  filename: string | null;
  contentType: string | null;
  objectKey: string | null;
  redactedText: string | null;
  redactedSummary: string | null;
  sha256: string | null;
  sizeBytes: number | null;
  status: ArchitectureSourceStatus;
  failureReason: string | null;
  secretsRedactedCount: number;
  supersedesSourceId: string | null;
  connectionId: string | null;
  integrationId: string | null;
  uploadedByUserId: string | null;
  uploadedByName: string | null;
  createdAt: string;
  updatedAt: string;
}

/** data-model.md §2. */
export interface ArchitectureEvent {
  id: string;
  tenantId: string;
  targetType: ArchitectureTargetType;
  targetId: string;
  seq: number;
  eventType: ArchitectureEventType;
  actor: string;
  sourceId: string | null;
  payload: Record<string, unknown>;
  createdAt: string;
}

/** data-model.md §3. */
export interface ArchitectureElement {
  id: string;
  tenantId: string;
  elementType: ArchitectureElementType;
  externalKind: ArchitectureExternalKind | null;
  elementKey: string;
  title: string;
  summary: string;
  confidence: MemoryConfidence;
  status: ArchitectureNodeStatus;
  revision: number;
  sourceIds: string[];
  lastObservedAt: string;
  humanCorrected: boolean;
  createdByUserId: string | null;
  createdByName: string | null;
  createdAt: string;
  updatedAt: string;
}

/** data-model.md §4. */
export interface ArchitectureRelationship {
  id: string;
  tenantId: string;
  fromElementId: string;
  toElementId: string;
  relationshipType: ArchitectureRelationshipType;
  relationshipKey: string;
  confidence: MemoryConfidence;
  status: ArchitectureNodeStatus;
  revision: number;
  sourceIds: string[];
  lastObservedAt: string;
  humanCorrected: boolean;
  createdByUserId: string | null;
  createdByName: string | null;
  createdAt: string;
  updatedAt: string;
}

/** data-model.md §5. */
export interface ArchitectureConflict {
  id: string;
  tenantId: string;
  targetType: ArchitectureTargetType;
  targetId: string;
  existingSnapshot: Record<string, unknown>;
  incomingSnapshot: Record<string, unknown> | { absent: true };
  incomingSourceId: string;
  status: ArchitectureConflictStatus;
  resolvedByUserId: string | null;
  resolvedAt: string | null;
  createdAt: string;
}
