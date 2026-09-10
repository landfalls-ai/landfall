# Contract: `ArchitectureMapWritePort` — authoritative definition (this feature is the implementer)

**Status**: this feature (`20260825-architecture-map`) **owns and implements** this port, against
its own `ArchitectureSource`/`ArchitectureEvent`/`ArchitectureElement`/`ArchitectureRelationship`/
`ArchitectureConflict` tables (`data-model.md`). The sibling `20260825-architecture-auto-mapping`
feature (#2028) is the **consumer** — its Mapping Pass calls this port once per derived
element/relationship. This is the M8 fix from the mandatory senior design review: the two
features' own draft contracts disagreed on keying and vocabulary
(`20260825-architecture-auto-mapping`'s `contracts/architecture-map-write-port.md` used a flat
`subjectKey` string for everything, `'external-managed'`/`'external-saas'` element types, hyphenated
`'depends-on'`, and attestations shaped `{observationId, mappingPassId}` with no home in this
feature's `sourceIds: UUID[]`). This file is the resolution — the one either feature's plan should
target from now on. The sibling's own review already fixed its `subjectKey`'s collision-safety
(2026-09-10, its own M5) independently of this reconciliation; that fix is preserved below.

## Interface

```ts
export interface ArchitectureMapWritePort {
  upsertDerived(input: UpsertDerivedInput): Promise<UpsertDerivedResult>;
  markNotObserved(input: MarkNotObservedInput): Promise<void>;
}

/** Which integration connection this call's evidence came from — resolved/upserted into one
 * `ArchitectureSource` row of `origin: 'derived'` per (tenantId, integrationId, connectionId),
 * never one row per call (data-model.md §1/§9). Both fields mirror `IntegrationConfig`'s own
 * field names verbatim (`schema.prisma:1041`) — this feature never invents a second naming for
 * the same concept. */
export interface DerivationOrigin {
  /** `IntegrationConfig.integrationId` — the provider registry id ('aws' | 'github' | …). */
  integrationId: string;
  /** `IntegrationConfig.connectionId` — which connection of that provider (defaults to
   * 'default' upstream; this feature stores whatever string it is given verbatim). */
  connectionId: string;
}

export type UpsertDerivedInput = UpsertDerivedElementInput | UpsertDerivedRelationshipInput;

export interface UpsertDerivedElementInput {
  kind: 'element';
  tenantId: string;
  /** Caller-computed, collision-safe identity (the auto-mapping feature's own `subjectKey`,
   * already revised by that feature's 2026-09-10 review to carry the connection/account
   * dimension, e.g. "aws:conn-a:111122223333:ecs:prod/checkout") — stored verbatim as
   * `ArchitectureElement.elementKey`. This feature never re-derives or reformats it. */
  elementKey: string;
  /** CANONICAL vocabulary only (data-model.md §3) — the caller maps its own richer
   * categorization onto this closed set; there is no fifth value and no negotiation. */
  elementType: 'service' | 'component' | 'data_store' | 'external_dependency';
  /** Meaningful only when elementType === 'external_dependency'. This is where the caller's own
   * 'external-managed'/'external-saas' distinction (if it has one) is preserved, instead of
   * becoming a wider elementType enum (M8). */
  externalKind?: 'managed' | 'saas';
  title: string;
  summary?: string;
  /** The auto-mapping feature only ever passes 'unconfirmed' (its own FR-009) — enforced here
   * too: any other value is rejected, not silently accepted. */
  confidenceState: 'unconfirmed';
  origin: DerivationOrigin;
  /** Every attestation this call rests on, full-fidelity provenance recorded on the
   * ArchitectureEvent this call appends (data-model.md §2) — never lost, never squeezed into the
   * coarser ArchitectureSource/sourceIds granularity, which stays per-connection. The caller
   * accumulates these across repeated observations of the same real element; this port never
   * requires more than the ONE call's own attestation(s) — accumulation onto sourceIds/the event
   * log is this feature's job, not the caller's. */
  attestations: Array<{ observationId: string; mappingPassId: string }>;
}

export interface UpsertDerivedRelationshipInput {
  kind: 'relationship';
  tenantId: string;
  /** Both MUST already have been upserted (as elements) for this tenant, in this pass or an
   * earlier one — see "Sequencing requirement" below. */
  fromElementKey: string;
  toElementKey: string;
  /** The ONE canonical value (data-model.md §4) — underscore, not the caller's own
   * internal 'depends-on' spelling if it has one. */
  relationshipType: 'depends_on';
  confidenceState: 'unconfirmed';
  origin: DerivationOrigin;
  attestations: Array<{ observationId: string; mappingPassId: string }>;
}

export interface UpsertDerivedResult {
  written: boolean;
  /** Set on kind: 'element' success (created or revised). */
  elementId?: string;
  /** Set on kind: 'relationship' success (created or revised). */
  relationshipId?: string;
  /** true when the port refused the write because a human correction exists on this
   * identity key (FR-011/FR-014 of THIS feature's spec) and instead raised an
   * ArchitectureConflict for human resolution. The caller MUST treat `conflict: true` as
   * success, not an error — a correction winning is the contract working as intended. */
  conflict?: true;
}

export interface MarkNotObservedSubject {
  kind: 'element';
  elementKey: string;
} | {
  kind: 'relationship';
  fromElementKey: string;
  toElementKey: string;
  relationshipType: 'depends_on';
}

export interface MarkNotObservedInput {
  tenantId: string;
  subject: MarkNotObservedSubject;
  origin: DerivationOrigin;
  asOfPassId: string;
}
```

## Error modes

`upsertDerived` for `kind: 'relationship'` **throws** `UnknownElementKeyError` (with the
offending key named) if `fromElementKey` or `toElementKey` has never been upserted as an element
for this tenant. This is a deliberate, typed rejection, not a silent auto-vivified placeholder
element — see "Sequencing requirement" below for why the caller is expected to catch this as a
normal, recordable per-item outcome rather than treat it as a system defect.

## Sequencing requirement (owed by the caller)

The auto-mapping feature's Mapping Pass MUST upsert both endpoint elements of a relationship
(even at minimal `confidenceState: 'unconfirmed'` fidelity) before upserting the relationship
between them, within the scope it discovers them. This port does not — and, per data-model.md
§9, deliberately will not — auto-create a placeholder element with no real `attrs` just to satisfy
a relationship reference; that would put a phantom, attribute-less row into the map a human could
see and correct without ever having been told anything real about it. A violation of this
ordering is expected to be caught by the caller's own per-item `try`/`catch` (its
`mapping-pass-lifecycle.md`'s "a slow or failing `upsertDerived` call for one subject is caught
and recorded in `skipped`") — it is a normal, recordable per-item outcome for this pass, not a
crash.

## Behavioral requirements this feature guarantees (owed to the caller)

1. **Idempotent per `(tenantId, elementKey)` / `(tenantId, fromElementKey, toElementKey,
   relationshipType)`** (FR-015 of this feature's own spec): calling `upsertDerived` twice with
   the same identity across two passes revises the same underlying row; it never creates a second
   one. Matching runs through the exact same `data-model.md` §7c decision an uploaded document's
   re-ingestion candidates go through — no parallel matching logic exists for the derived path.
2. **Human-correction-wins** (FR-011/FR-014 of this feature's own spec): if a human has corrected
   the element/relationship this call targets (`humanCorrected = true`), the write is refused and
   an `ArchitectureConflict` is raised instead of applied — never applied silently, never dropped
   silently either (`conflict: true` is returned, not an error).
3. **Multi-attestation accumulation** (this feature's own FR-008): a second call for an identity
   key already attested by a different connection adds to `sourceIds` (deduplicated) rather than
   replacing the element; a second call from the SAME connection revises in place.
4. **`markNotObserved` never deletes and never mutates `status`/`sourceIds`/`lastObservedAt`**
   (the auto-mapping feature's own FR-016): it appends a bookkeeping-only `.attestation_stale`
   event (data-model.md §2/§9) — a retirement decision stays a human correction in v1.
5. **`confidenceState` other than `'unconfirmed'` is rejected**, not silently coerced — this port
   is derivation-only; `'established'` content only ever enters the map through a human-supplied
   document or a human correction, never through this call.

## What this feature does NOT assume about the caller

- The exact discovery/inference logic that produced an `elementKey`, `attrs` (title/summary), or
  an `attestations` entry — owned entirely by the auto-mapping feature.
- That calls arrive in any particular order across DIFFERENT subjects (element/relationship pairs
  unrelated to each other) — only the same-pass element-before-relationship ordering above, which
  is scoped to one subject graph, not a global ordering requirement.
- That the caller retries a rejected/thrown call — retried or not is the caller's own per-item
  policy (`mapping-pass-lifecycle.md`).

## Injection

Injected via Nest DI exactly as `ChatPort`/`OnCallReadPort` are injected elsewhere in this
codebase (`libs/integrations/src/capability-ports.ts`'s pattern) — the auto-mapping feature
depends on the TypeScript interface above, never on this feature's Prisma models or internal
services directly. Token: `ARCHITECTURE_MAP_WRITE_PORT`, exported from `libs/architecture-map`.

## Standalone testability

This feature's own test suite exercises the real implementation directly (it owns it). The
auto-mapping feature's tests inject an in-memory fake implementing this exact interface
(recording every call for assertions) rather than depending on this feature's real implementation
landing first — unchanged from that feature's own stated test strategy, since this contract's
shape is what changed, not that expectation.
