// matching.ts — the full match/conflict/deletion algorithm (data-model.md §7,
// senior design review M9). Pure, framework-free, exhaustively unit-testable:
// no I/O, callers pass in already-fetched rows and get back a decision to
// apply. This is the ONE place both the upload-ingestion path
// (architecture-ingest-consumer.service.ts) and the sibling auto-mapping
// feature's write-port implementation (postgres-architecture-map-write-port.ts)
// go through — no parallel matching logic exists for the derived path (M8).

import type { ArchitectureElement, ArchitectureElementType, ArchitectureRelationship } from './types';

/** §7c: normalize a candidate name into the matching identity key for an
 * uploaded document's extraction output. A derived element's elementKey is
 * instead the caller's own already-collision-safe subjectKey, stored verbatim
 * — this function is never applied to it (data-model.md §3). */
export function normalizeElementKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function relationshipKeyOf(fromElementId: string, toElementId: string, relationshipType: string): string {
  return `${fromElementId}::${relationshipType}::${toElementId}`;
}

export interface ElementCandidate {
  elementType: ArchitectureElementType;
  elementKey: string;
  title: string;
  summary?: string;
  externalKind?: 'managed' | 'saas';
}

export interface RelationshipCandidate {
  fromElementId: string;
  toElementId: string;
  relationshipType: 'depends_on';
}

/** The outcome of matching one candidate against the current map (§7c). */
export type MatchDecision =
  | { kind: 'create' }
  | { kind: 'revise' }
  | { kind: 'conflict'; reason: 'structural_change' | 'human_corrected' };

/**
 * §7c: decide create / revise / conflict for an ELEMENT candidate against an
 * already-matched existing row (same tenantId+elementType+elementKey), or
 * `undefined` if no existing row matched.
 *
 * The ONLY structural test for an element: a changed `elementType` is a real
 * claim change; everything else (title/summary/externalKind wording) is
 * always a silent revise — this is the fix for the review's core M9 finding
 * that two LLM extraction runs over genuinely different bytes can differ in
 * wording without that being a contradiction.
 */
export function decideElementMatch(
  existing: Pick<ArchitectureElement, 'elementType' | 'humanCorrected'> | undefined,
  candidate: Pick<ElementCandidate, 'elementType'>,
): MatchDecision {
  if (!existing) return { kind: 'create' };
  if (existing.humanCorrected) return { kind: 'conflict', reason: 'human_corrected' };
  if (existing.elementType !== candidate.elementType) return { kind: 'conflict', reason: 'structural_change' };
  return { kind: 'revise' };
}

/**
 * §7c: a relationship's existence AT A GIVEN IDENTITY KEY is the only
 * structural fact it carries — there is no field that can structurally
 * contradict itself at the same (fromElementId, toElementId, relationshipType)
 * triple. A repeat observation is always a revise (attestation accumulates);
 * `humanCorrected` still forces an unconditional conflict, matching the
 * element rule.
 */
export function decideRelationshipMatch(
  existing: Pick<ArchitectureRelationship, 'humanCorrected'> | undefined,
): MatchDecision {
  if (!existing) return { kind: 'create' };
  if (existing.humanCorrected) return { kind: 'conflict', reason: 'human_corrected' };
  return { kind: 'revise' };
}

/** §7d: for a `supersedesSourceId`-linked revision, decide what happens to a
 * row that was attested by the superseded source but is absent from the new
 * candidate set. */
export type DeletionDecision =
  | { kind: 'no_op' } // other sources still attest it
  | { kind: 'shrink_sources' } // remove supersededSourceId from sourceIds, still revise-event
  | { kind: 'delete' } // humanCorrected = false, no other attestation
  | { kind: 'conflict_absent' }; // humanCorrected = true — never silently retire a human's correction

export function decideDeletion(
  row: Pick<ArchitectureElement | ArchitectureRelationship, 'sourceIds' | 'humanCorrected'>,
  supersededSourceId: string,
): DeletionDecision {
  const others = row.sourceIds.filter((id) => id !== supersededSourceId);
  if (others.length > 0) {
    return row.sourceIds.includes(supersededSourceId) ? { kind: 'shrink_sources' } : { kind: 'no_op' };
  }
  if (!row.sourceIds.includes(supersededSourceId)) return { kind: 'no_op' };
  return row.humanCorrected ? { kind: 'conflict_absent' } : { kind: 'delete' };
}

/** §7a: byte-identical re-upload short-circuit. */
export function isDuplicateUpload(existingSha256ForTenant: readonly string[], newSha256: string): boolean {
  return existingSha256ForTenant.includes(newSha256);
}

/** Accumulate a source id into a row's sourceIds set, deduplicated (data-model.md §3/§4 — a SET). */
export function withAttestation(sourceIds: readonly string[], sourceId: string): string[] {
  return sourceIds.includes(sourceId) ? [...sourceIds] : [...sourceIds, sourceId];
}

export function withoutAttestation(sourceIds: readonly string[], sourceId: string): string[] {
  return sourceIds.filter((id) => id !== sourceId);
}
