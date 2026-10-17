// types.ts — the pure, framework-free type surface for the Architecture Map
// (specs/20260825-architecture-map). Confidence reuses org-memory's OWN
// `MemoryConfidence` vocabulary ('established' | 'unconfirmed',
// libs/org-memory/src/types.ts:39) — NOT `@landfall/mcp-gateway`'s `Confidence`
// type, which is a different vocabulary ('established' | 'working-theory').
// This distinction is the fix for senior design review S1.
import type { MemoryConfidence } from '@landfall/org-memory';

export type { MemoryConfidence };

/** spec.md Key Entities. */
export type ArchitectureElementType = 'service' | 'component' | 'data_store' | 'external_dependency' | 'business_process';

/** Preserves the sibling auto-mapping feature's own 'external-managed'/'external-saas'
 * distinction without widening ArchitectureElementType (senior design review M8). Only
 * meaningful when elementType === 'external_dependency'. */
export type ArchitectureExternalKind = 'managed' | 'saas';

/** v1 has exactly one relationship kind (spec.md doesn't ask for more). Underscore,
 * not the sibling auto-mapping feature's own '-'-separated spelling (M8). */
export type ArchitectureRelationshipType = 'depends_on';

/** `incident`: what one finished incident revealed
 * (specs/20261002-second-brain-learning-cycle, FR-017). One source per
 * incident, the same way `derived` has one per connection. An element or a
 * relationship whose every source is an incident is an ASSUMPTION, drawn
 * differently from one known from inventory or a document. */
export type ArchitectureSourceOrigin = 'upload' | 'derived' | 'incident';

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
  // An incident's learning pass saw this element again: evidence was added
  // and `lastObservedAt` moved, nothing else (FR-018).
  | 'element.observed'
  // A business process's profile (owner, tier, recovery target, workaround, who is
  // affected) changed. The full new values ride in the payload
  // (specs/20261017-business-process-impact, research.md R6).
  | 'element.profile_updated'
  | 'relationship.created'
  | 'relationship.revised'
  | 'relationship.corrected'
  | 'relationship.conflict_flagged'
  | 'relationship.deleted'
  | 'relationship.attestation_stale'
  | 'relationship.observed';

export type ArchitectureNodeStatus = 'active' | 'conflicted' | 'deleted';

export type ArchitectureConflictStatus = 'open' | 'resolved' | 'dismissed';

/** data-model.md §1. One ingested document (origin: 'upload') or one connected
 * integration's connection (origin: 'derived', M8). */
export interface ArchitectureSource {
  id: string;
  tenantId: string;
  origin: ArchitectureSourceOrigin;
  domain: 'code' | 'infrastructure' | 'security' | 'business';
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
  /** Set only for `origin: 'incident'`: the incident this source stands for. */
  incidentId: string | null;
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

/**
 * Why a resource or a dependency is believed
 * (specs/20261002-second-brain-learning-cycle, FR-017/FR-020): one admitted
 * finding of one incident, quoted by the host, with the reasoning that tied
 * it to the target. Append-only; unique per target, incident and finding.
 */
export interface ArchitectureEvidence {
  id: string;
  tenantId: string;
  targetType: ArchitectureTargetType;
  targetId: string;
  incidentId: string;
  /** The finding's seq on that incident's timeline. */
  seq: number;
  quote: string;
  reasoning: string;
  sourceId: string | null;
  /** When the finding was stated. */
  at: string;
  createdAt: string;
}


// ---------------------------------------------------------------------------
// Business-process impact (specs/20261017-business-process-impact, data-model.md)
// ---------------------------------------------------------------------------

/** The business attributes of one `business_process` element. All optional. */
export interface ProcessProfile {
  owner: string | null;
  /** 1 (most critical) to 4. */
  criticalityTier: number | null;
  /** Recovery-time target in minutes. Stored, not acted on in v1. */
  rtoMinutes: number | null;
  workaround: string | null;
  affectedWho: string | null;
}

/** `observed`: evidence the process itself is failing. `at-risk`: reachable only
 * through a dependency of something the incident touches. */
export type BusinessImpactLabel = 'observed' | 'at-risk';

export type BusinessImpactEvidence =
  | { kind: 'member-report'; by: string }
  | { kind: 'claim'; seq: number }
  /** specs/20261017-business-impact-v2 slice 2: a bound SLO crossed a fast-burn threshold during the incident. */
  | { kind: 'slo-burn'; slo: string; burnMultiple: number; window: 'fast' | 'slow'; authoritative: boolean };

export interface AffectedProcess {
  processId: string;
  title: string;
  tier: number | null;
  rtoMinutes: number | null;
  owner: string | null;
  label: BusinessImpactLabel;
  /** True only for an `observed` entry whose process, every link on `path` and
   * evidence are established. An `at-risk` entry is never established. */
  established: boolean;
  /** Process title first, the incident's technical element last. */
  path: string[];
  /** Present (non-empty) only when `label` is `observed`. */
  evidence: BusinessImpactEvidence[];
  /** specs/20261017-business-impact-v2: the worst level the standing reports state (`null`: affected,
   * level not stated, or `at-risk`). `restored` once every standing report says the process works again. */
  level?: 'degraded' | 'partial' | 'full' | 'restored' | null;
  /** When the reported impact started and, once restored, ended. Absent without timed reports. */
  impactWindow?: { startedAt: string; endedAt: string | null } | null;
  /** The recovery-time target as a clock: `targetAt` = start + RTO. `running` while open and within target
   * (or when no current time was supplied), `met`/`breached` once judged. Absent without both an RTO and a window. */
  recovery?: { targetAt: string; state: 'running' | 'met' | 'breached' } | null;
  /** specs/20261017-business-impact-v2 slice 3: `false` for a process a member reported affected although no
   * link reaches it from what the incident touches ("unmapped impact"). Its `path` is the process alone. Absent
   * (meaning mapped) on every other entry, so v1 output is unchanged. */
  mapped?: false;
}

export interface BusinessImpact {
  /** `not-known`: the organization has no processes. `none-mapped`: processes
   * exist but none reaches what the incident touches. */
  state: 'impacted' | 'none-mapped' | 'not-known';
  entries: AffectedProcess[];
  truncated: boolean;
  omittedCount: number;
  affectedResourceCount: number;
}
