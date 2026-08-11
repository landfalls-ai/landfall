# Phase 1 Data Model: Escalation Timer

## Persisted entities

### `OnCallEscalationConfig` (new Prisma model, new migration `00NN_oncall_escalation_config`)

Tenant-scoped, `FORCE ROW LEVEL SECURITY`, one row per organization (created lazily on first admin write; absence = "use documented defaults").

| Field | Type | Notes |
|---|---|---|
| `id` | `String @id @default(uuid())` | |
| `tenantId` | `String` | FK to `Organization.id`; RLS partition key, same convention as `integration_configs` (0017) / `voice_recordings` (0027). |
| `timeoutMinutes` | `Int @default(5)` | FR-001. Admin-editable; read fresh at every sweep tick (FR-013) — never copied onto a per-round record. |
| `fallbackResponders` | `Json` | Ordered array of `{ responderId, displayName, contactRef }` (shape reuses `OnCallResponder`'s identifying fields from `libs/oncall/src/types.ts` where practical). Used only when no PagerDuty escalation policy resolves (FR-005). Empty array is valid and distinct from "not configured" (`null` row) — both resolve to "no chain configured" per FR-006 when PD is also unavailable. |
| `createdAt` / `updatedAt` | `DateTime` | Standard audit timestamps; the value change itself is additionally captured by the global `AuditInterceptor` (Principle IV), consistent with `oncall-egress`'s admin-write audit trail. |

Constraints: `@@unique([tenantId])`. No soft-delete needed — an admin edit just overwrites the row (mirrors `integration_configs`' "rotation replaces the secret set wholesale" precedent from feature 041, applied here to config, not secrets).

**Why not extend `Organization` with columns directly**: consistent with the repo's existing precedent of small dedicated per-capability config models (`SloDefinition`, `integration_configs`) rather than growing the `Organization` row indefinitely; also keeps this feature's migration additive and reviewable in isolation.

### `oncall.escalation.exhausted` (new timeline event type — no new table)

Not a table — an entry in the existing incident timeline/event-store, following the same append-only shape every other `oncall.*` event already uses (`libs/oncall/src/events.ts`).

| Payload field | Type | Notes |
|---|---|---|
| `resolutionSeq` | `number` | The paging round this exhaustion applies to (feature 028's rotation key). |
| `levelsTried` | `number` | How many chain levels were attempted before exhaustion. |
| `chainSource` | `'pagerduty' \| 'fallback-list' \| 'no-chain'` | Provenance (Principle IV) — which source resolved the chain that got exhausted. |
| `policyRef` | `string?` | The PagerDuty policy id, when `chainSource === 'pagerduty'`. |
| `at` | `string` (ISO) | |

Guarded by the same idempotency discipline as every other append here: `isExhausted()` (research.md R3) is re-checked against the timeline itself before appending, so a repeated sweep tick never appends a second exhaustion event for an already-exhausted round (FR-011).

### Escalation page timeline events (extension of existing shape — no new event family)

Each next-level page rides the existing feature-009 `comms.message.*` draft/send events (the same mechanism story #209's and feature 028's own pages already use — see spec Assumptions). This feature adds two fields to that existing payload when the message `kind` is an escalation:

| New payload field | Type | Notes |
|---|---|---|
| `escalationLevel` | `number` | 1-indexed level within the chain (FR-009). |
| `chainRef` | `{ source: 'pagerduty' \| 'fallback-list', policyRef?: string }` | What produced this responder (FR-009). |
| `standingApprovalVersion` | `string \| number` | The version of story #211's approval that authorized this send (FR-009) — present only on an escalation page, since an initial page (feature 028) is human-approved per-send and has no standing-approval concept. |

## In-memory / derived (not persisted) shapes

Defined in `libs/oncall/src/types.ts` (extended) and consumed only by the pure functions in `escalation.ts`/`escalation-sweep.ts`:

```ts
/** Resolved "who's next" — never a fabricated responder (spec Key Entities).
 * `substitutedAfterLookupFailure` (FR-005/FR-014) distinguishes "fell back to the
 * list because PD simply isn't configured" from "fell back because a CONFIGURED
 * PD lookup just failed" — both use source: 'fallback-list', but only the second
 * carries this flag, so the timeline event (data-model.md, chainRef) and any
 * operator-facing surface can tell the two apart rather than reading identically. */
type EscalationChainResolution =
  | { outcome: 'resolved'; responder: OnCallResponder; level: number; source: 'pagerduty'; policyRef: string }
  | { outcome: 'resolved'; responder: OnCallResponder; level: number; source: 'fallback-list'; substitutedAfterLookupFailure?: boolean }
  | { outcome: 'chain-exhausted'; levelsTried: number; source: 'pagerduty' | 'fallback-list' }
  | { outcome: 'no-chain-configured' }
  | { outcome: 'lookup-failed'; detail: string }; // only when PD lookup fails AND no fallback list is configured either

/** One outstanding-page round derived from a timeline snapshot (escalation-sweep.ts). */
interface EscalationRoundState {
  incidentId: string;
  tenantId: string;
  resolutionSeq: number;
  currentLevel: number;
  pagedResponderId: string;
  pagedAt: string;       // when the current level's page was sent
  acked: boolean;        // per feature 055's round-scoped ack
  joined: boolean;        // per join-state.ts, current round only
  timeoutMinutes: number; // the org's CURRENT config value (FR-013), not a captured one
}
```

No new table backs `EscalationChainResolution` or `EscalationRoundState` — both are pure, request-scoped computations over the timeline + `OnCallEscalationConfig` + story #211's approval-read + story #212's PD-policy-read, consistent with Principle IV ("current state is a projection of the log, not an independently mutated record").

## Validation rules (from Functional Requirements)

- `timeoutMinutes` MUST be a positive integer; the admin write endpoint (contracts/escalation-timer.md) rejects `<= 0` (FR-001).
- `fallbackResponders` entries MUST each carry a non-empty `responderId` — an entry with no identifiable responder is rejected at write time rather than silently producing an unreachable escalation later (defends FR-006's "no chain configured" honesty; an entry that can't identify anyone is treated the same as not being configured).
- An `EscalationChainResolution` of `'resolved'` MUST always carry a real `OnCallResponder`, never a placeholder — enforced structurally (the union type has no variant that allows `responder` to be absent while `outcome === 'resolved'`).
