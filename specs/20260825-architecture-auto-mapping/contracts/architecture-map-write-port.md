# Contract: `ArchitectureMapWritePort` — the interface between this feature and the sibling `20260825-architecture-map` feature

**Status**: this feature (auto-mapping) is the **consumer** of this port. The sibling feature
(architecture-map) is the **implementer**, against its own `ArchitectureElement` /
`ArchitectureRelationship` / `ArchitectureSource` / `Correction` / `Conflict` models — none of
which exist yet as of this plan (research R7). This contract exists so both features can be
planned and built against a stable interface without either one having to read the other's
internal schema. Implementation of this port is **not a task in this feature's `tasks.md`** —
it is a dependency this feature's implementation tasks are blocked on.

> **Revision 2026-09-10 (senior design review M5, research R17)**: `subjectKey`'s example shapes
> below now carry the connection/account dimension. An earlier draft used bare names
> (`"service:checkout"`), which silently assumed exactly one connection per provider —
> `IntegrationConfig` explicitly supports several (comment: "Multi-connection exists because
> AWS needs it (several accounts)"), so two AWS accounts' identically-named ECS service
> `checkout` would otherwise collide into one `upsertDerived` call and one would be lost.

## Interface

```ts
export interface ArchitectureMapWritePort {
  upsertDerived(input: UpsertDerivedInput): Promise<UpsertDerivedResult>;
  markNotObserved(input: MarkNotObservedInput): Promise<void>;
}

export interface UpsertDerivedInput {
  tenantId: string;
  /** Stable identity for the subject across passes, carrying the connection/account dimension
   * so two AWS accounts' or two connections' identically-named resources never collide
   * (revised 2026-09-10, senior design review M5, research R17) — e.g.
   * "service:aws:conn-a:111122223333:ecs:prod/checkout" for an AWS-derived element,
   * "service:github:conn-a:repo:checkout-service" for a GitHub-derived one, or
   * "service:aws:conn-a:111122223333:ecs:prod/checkout->ext:aws:conn-a:111122223333:rds:prod-orders"
   * for a relationship. This feature computes it deterministically from what it observed
   * (never a random id) so FR-015's "revise in place, never duplicate" holds across
   * re-derivation, and never from a bare resource name alone, which would collide across an
   * org's multiple connections/accounts. */
  subjectKey: string;
  kind: 'element' | 'relationship';
  /** Element: { elementType: 'service'|'external-managed'|'external-saas', name, ... }
   *  Relationship: { fromSubjectKey, toSubjectKey, relationshipType: 'depends-on', ... }
   * Shape owned by the sibling feature's data model; this feature supplies whatever attrs its
   * own inference produced and does not assume a specific attrs shape beyond kind. */
  attrs: Record<string, unknown>;
  /** This feature only ever passes 'unconfirmed' (FR-009, research R9). */
  confidenceState: 'unconfirmed';
  /** FR-005/FR-006: every attestation this call rests on. The port MUST append to, not
   * replace, existing attestations on the same subjectKey — multiple integrations observing
   * the same real element must accumulate as one element with multiple attestations. */
  attestations: Array<{ observationId: string; mappingPassId: string }>;
}

export interface UpsertDerivedResult {
  written: boolean;
  /** true when the port refused the write because a human correction exists on this
   * subjectKey (FR-011/FR-014) and instead raised a Conflict (FR-012) for human resolution.
   * The caller (this feature) MUST treat `conflict: true` as success, not an error — a
   * correction winning is the contract working as intended, not a failure of this call. */
  conflict?: true;
}

export interface MarkNotObservedInput {
  tenantId: string;
  subjectKey: string;
  asOfPassId: string;
}
```

## Behavioral requirements this feature relies on (owed by the implementer)

1. **Idempotent per `(tenantId, subjectKey)`** (FR-015): calling `upsertDerived` twice with the
   same `subjectKey` across two passes revises the same underlying row; it never creates a
   second one. This feature computes `subjectKey` deterministically for exactly this reason.
2. **Human-correction-wins** (FR-011/FR-014, the sibling spec's own FR-014): if a human has
   corrected the subject this call targets, the write is refused and a `Conflict` is raised
   instead of applied — never applied silently, never dropped silently either. This is the
   single most safety-critical behavior this feature depends on (spec's own words: "the single
   most damaging failure mode this feature has" if absent).
3. **Multi-attestation accumulation** (FR-006): a second call for a `subjectKey` already
   attested by a different integration adds an attestation rather than replacing the element.
4. **`markNotObserved` never deletes** (FR-016): it records last-observed bookkeeping only.

## What this feature does NOT assume

- The exact `attrs` shape for an element or relationship (owned by the sibling's data model).
- Any particular persistence technology behind the port (Prisma, another store) — this feature
  calls the TypeScript interface above, injected via Nest DI, exactly as `ChatPort`/`OnCallReadPort`
  are injected in `libs/integrations/src/capability-ports.ts` (research R4's neighboring
  pattern) rather than reaching into another feature's repository directly.
- That the port is synchronous/fast — this feature's Mapping Pass already treats every step as
  fallible per-item (research R5's per-tenant `try/catch` shape extended to per-subject), so a
  slow or failing `upsertDerived` call for one subject is caught and recorded in `skipped`
  (contract: `mapping-pass-lifecycle.md`) rather than aborting the whole pass.

## Standalone testability before the sibling feature ships

Per constitution Definition-of-Done item 5 (local runnability) and this feature's own test
strategy, this feature's tests inject an in-memory fake implementing this exact interface
(recording every call for assertions) rather than depending on the sibling feature's real
implementation landing first. See `quickstart.md`.
