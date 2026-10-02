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

/**
 * `incidentSourceIds` (review round 2026-10-02, R9): the ids of sources whose
 * origin is an incident. They are NOT attestation. An incident saw the
 * resource; it never said the resource still exists. Counting one as "another
 * source still attests it" would keep a resource alive forever after the
 * document that described it dropped it, merely because an incident once
 * mentioned it.
 */
export function decideDeletion(
  row: Pick<ArchitectureElement | ArchitectureRelationship, 'sourceIds' | 'humanCorrected'>,
  supersededSourceId: string,
  incidentSourceIds: ReadonlySet<string> = new Set(),
): DeletionDecision {
  const others = row.sourceIds.filter((id) => id !== supersededSourceId && !incidentSourceIds.has(id));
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

// ---------------------------------------------------------------------------
// Observation from an incident (specs/20261002-second-brain-learning-cycle,
// FR-017/FR-018). Deliberately NOT `decideElementMatch`: that decision can
// revise a row's text or raise a conflict, which is right for a document a
// person uploaded and wrong for an unattended pass that learned something
// from an incident. An observation may only ADD: a new unconfirmed row, or
// evidence and a last-observed time on an existing one.
// ---------------------------------------------------------------------------

/**
 * The existing element an incident's resource is, if the map already holds
 * it: by key as given, then by normalized key, then by title. Keys written by
 * the auto-mapping feature are provider-namespaced and stored verbatim, so
 * the title match is what keeps "checkout-api" from an incident from landing
 * beside "aws:ecs:checkout-api" as a second node. A row that still exists is
 * preferred over a deleted one with the same name.
 */
export function findObservedElement<T extends Pick<ArchitectureElement, 'elementKey' | 'title' | 'status'>>(
  elements: readonly T[],
  candidate: { key: string; title: string },
): T | undefined {
  const key = candidate.key.trim();
  const normalizedKey = normalizeElementKey(candidate.key);
  const normalizedTitle = normalizeElementKey(candidate.title);
  const live = (list: T[]): T | undefined => list.find((e) => e.status !== 'deleted') ?? list[0];
  const byKey = elements.filter((e) => e.elementKey === key);
  if (byKey.length) return live(byKey);
  const byNormalizedKey = elements.filter((e) => normalizeElementKey(e.elementKey) === normalizedKey);
  if (byNormalizedKey.length) return live(byNormalizedKey);
  const byTitle = elements.filter((e) => normalizeElementKey(e.title) === normalizedTitle || normalizeElementKey(e.title) === normalizedKey);
  return byTitle.length ? live(byTitle) : undefined;
}

/** What an incident's observation does to a row. */
export type ObservationDecision =
  /** Nothing matches: a new row, unconfirmed, sourced from the incident. */
  | { kind: 'create' }
  /** The row exists: add the incident as a source and move `lastObservedAt`. */
  | { kind: 'observe' }
  /** A person corrected the row: record the evidence beside it, leave the row untouched. */
  | { kind: 'evidence_only' }
  /** The row was deleted: learning does not bring it back or attach to it. */
  | { kind: 'skip' };

export function decideObservation(existing: Pick<ArchitectureElement | ArchitectureRelationship, 'status' | 'humanCorrected'> | undefined): ObservationDecision {
  if (!existing) return { kind: 'create' };
  if (existing.status === 'deleted') return { kind: 'skip' };
  if (existing.humanCorrected) return { kind: 'evidence_only' };
  return { kind: 'observe' };
}
