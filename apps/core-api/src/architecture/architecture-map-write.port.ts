// architecture-map-write.port.ts — 20260825-architecture-auto-mapping (T005).
//
// This feature (auto-mapping) is the CONSUMER of this port. The sibling
// `20260825-architecture-map` feature is the IMPLEMENTER, against its own
// ArchitectureElement/ArchitectureRelationship/ArchitectureSource/Conflict models — none of
// which exist yet (research R7, this worktree verified 2026-09-10). This interface exists so
// both features can be planned and built against a stable contract without either one having
// to read the other's internal schema — see
// specs/20260825-architecture-auto-mapping/contracts/architecture-map-write-port.md for the
// full behavioral contract this file's callers rely on.
//
// Injected via Nest DI exactly like ChatPort/OnCallReadPort are injected in
// libs/integrations/src/capability-ports.ts (research R4's neighboring pattern) — never a
// concrete class reached into directly.

export const ARCHITECTURE_MAP_WRITE_PORT = Symbol('ARCHITECTURE_MAP_WRITE_PORT');

export interface UpsertDerivedInput {
  tenantId: string;
  /**
   * Stable identity for the subject across passes, carrying the connection/account dimension
   * so two AWS accounts' or two connections' identically-named resources never collide
   * (revised 2026-09-10, senior design review M5, research R17) — e.g.
   * "service:aws:conn-a:111122223333:ecs:prod/checkout" for an AWS-derived element,
   * "service:github:conn-a:repo:checkout-service" for a GitHub-derived one. This feature
   * computes it deterministically from what it observed (never a random id) so FR-015's
   * "revise in place, never duplicate" holds across re-derivation.
   */
  subjectKey: string;
  kind: 'element' | 'relationship';
  /**
   * Element: { elementType: 'service'|'external-managed'|'external-saas', name, ... }
   * Relationship: { fromSubjectKey, toSubjectKey, relationshipType: 'depends-on', ... }
   * Shape owned by the sibling feature's data model; this feature supplies whatever attrs its
   * own inference produced and does not assume a specific attrs shape beyond kind.
   */
  attrs: Record<string, unknown>;
  /** This feature only ever passes 'unconfirmed' (FR-009, research R9). */
  confidenceState: 'unconfirmed';
  /**
   * FR-005/FR-006: every attestation this call rests on. The port MUST append to, not
   * replace, existing attestations on the same subjectKey — multiple integrations observing
   * the same real element must accumulate as one element with multiple attestations.
   */
  attestations: Array<{ observationId: string; mappingPassId: string }>;
}

export interface UpsertDerivedResult {
  written: boolean;
  /**
   * true when the port refused the write because a human correction exists on this
   * subjectKey (FR-011/FR-014) and instead raised a Conflict (FR-012) for human resolution.
   * The caller (this feature) MUST treat `conflict: true` as success, not an error.
   */
  conflict?: true;
}

export interface MarkNotObservedInput {
  tenantId: string;
  subjectKey: string;
  asOfPassId: string;
}

export interface ArchitectureMapWritePort {
  /**
   * Upsert one element or relationship derived from a Mapping Pass. Idempotent per
   * (tenantId, subjectKey): re-deriving the same subject on a later pass revises the existing
   * row (FR-015), never duplicates it. Must apply architecture-map's own FR-014
   * (human-correction-wins): if `subjectKey` carries a human correction, this call MUST NOT
   * overwrite it and MUST instead surface a Conflict (FR-012).
   */
  upsertDerived(input: UpsertDerivedInput): Promise<UpsertDerivedResult>;

  /**
   * FR-016: record a previously-observed subject as no longer observed as of this pass,
   * WITHOUT deleting it. Never called on a subject this pass simply didn't attempt to read
   * (e.g. a provider that failed entirely this run) — only on one it looked for and did not
   * find, per the spec's edge case distinguishing a read failure from a real disappearance.
   */
  markNotObserved(input: MarkNotObservedInput): Promise<void>;
}
