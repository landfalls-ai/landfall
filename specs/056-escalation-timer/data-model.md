# Phase 1 Data Model: Escalation Timer

**Revision note (2026-08-19)**: this document originally proposed a dedicated
`OnCallEscalationConfig` table and an `EscalationChainResolution` union that predates
`libs/oncall/src/escalation.ts` actually shipping. Both are superseded below — see research.md R2/R6
for the full reasoning. The standing-approval entity (formerly story #211, out of scope for this
document) is added. Sections are rewritten in place rather than appended as a diff, to keep this
document usable as the single current data model.

## Persisted entities

### `organizations` — two new nullable columns (config; REVISED 2026-08-19, was a dedicated table)

No new table. Per research.md R2, mirroring migrations `0033`/`0043`'s precedent:

```prisma
model Organization {
  // ...existing fields...
  escalationTimeoutMinutes     Int?  @map("escalation_timeout_minutes")      // NULL -> 5 (FR-001)
  escalationFallbackResponders Json? @map("escalation_fallback_responders")  // NULL/[] -> "no fallback configured" (FR-005/FR-006)
}
```

- `escalationTimeoutMinutes`: NULLABLE, no default — NULL means "use the platform default of 5
  minutes" (FR-001), resolved in the reading code (`EscalationConfigService.get()`), not a DB
  default, so the distinction between "never configured" and "explicitly set to the same value as
  the default" stays visible if ever needed.
- `escalationFallbackResponders`: NULLABLE JSON array of `{ responderId: string; displayName: string; email?: string }` — the minimal shape an admin enters; the reading service widens each entry to a full
  `OnCallResponder` (adding `slackReachable`/`slackHandle`/`role`/`provenance`) before it reaches
  `buildEscalationChain`, the same widening `OnCallService.mapResponders()` already does for
  PagerDuty-sourced responders (`oncall.service.ts:148-178`). Empty/NULL is valid and distinct from
  "not configured" is not a meaningful distinction here — both resolve to "no fallback list" (FR-006
  when PD is also unavailable).
- No RLS policy change needed — both are columns on `organizations`, already covered by that table's
  existing tenant policy.

### `OnCallEscalationApproval` (new Prisma model, new migration — standing approval, formerly story #211)

Tenant-scoped, `FORCE ROW LEVEL SECURITY`, **append-only** — one row per grant, one row per revoke
(not one mutable row with a `revokedAt`), so "who approved / who revoked / which version" stays a
pure fold over immutable rows, consistent with Principle IV. Mirrors
`0042_org_memory_citations_and_manual`'s RLS shape.

```prisma
model OnCallEscalationApproval {
  id            String   @id @default(uuid(7)) @db.Uuid
  tenantId      String   @map("tenant_id") @db.Uuid
  action        String   // 'granted' | 'revoked'
  policyVersion String   @map("policy_version")   // escalationPolicyVersionOf() output at action time (research.md R7)
  actorUserId   String   @map("actor_user_id") @db.Uuid
  actorName     String   @map("actor_name")        // resolved server-side against prisma.user, never a raw email fallback assumed correct
  createdAt     DateTime @default(now()) @map("created_at") @db.Timestamptz(6)

  organization Organization @relation(fields: [tenantId], references: [id])

  @@index([tenantId, createdAt])
  @@map("oncall_escalation_approvals")
}
```

("Current status" for a tenant = fold the latest row: `action === 'granted'` AND
`policyVersion === escalationPolicyVersionOf(currentConfig)` → valid; anything else → invalid, with
`action === 'revoked'` on the latest row vs. a version mismatch giving the two distinct named
refusal reasons FR-007/R7 require.)

Migration SQL shape (mirrors `0042` exactly):

```sql
ALTER TABLE "organizations" ADD COLUMN "escalation_timeout_minutes" INTEGER;
ALTER TABLE "organizations" ADD COLUMN "escalation_fallback_responders" JSONB;

CREATE TABLE "oncall_escalation_approvals" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "policy_version" TEXT NOT NULL,
    "actor_user_id" UUID NOT NULL,
    "actor_name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    CONSTRAINT "oncall_escalation_approvals_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "oncall_escalation_approvals" ADD CONSTRAINT "oncall_escalation_approvals_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "oncall_escalation_approvals_tenant_id_created_at_idx"
  ON "oncall_escalation_approvals"("tenant_id", "created_at");
ALTER TABLE "oncall_escalation_approvals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "oncall_escalation_approvals" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "oncall_escalation_approvals"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);

CREATE OR REPLACE FUNCTION "landfall_list_open_incident_tenant_ids"()
  RETURNS TABLE(tenant_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT DISTINCT tenant_id FROM incidents
  WHERE status IS NULL OR lower(status) NOT IN ('resolved', 'closed');
$$;
GRANT EXECUTE ON FUNCTION "landfall_list_open_incident_tenant_ids"() TO "landfall_app";
```

**Note**: `Organization` needs the matching back-relation added for the Prisma schema to validate
(`escalationApprovals OnCallEscalationApproval[]`) — a one-sided `@relation` fails Prisma validation.

**Migration slot**: confirm the next free number at task-start time — `0044_agent_instructions` was
last confirmed as-of 2026-08-19; treat any specific number here as provisional (CLAUDE.md records
recent same-day renumbering collisions between concurrently-developed features).

### `oncall.escalation.paged` (existing event type — payload FIXED 2026-08-19, see research.md R8)

```ts
// libs/oncall/src/events.ts — escalationPagedEvent, corrected signature
function escalationPagedEvent(
  resolutionSeq: number,   // NEW — first param, matches escalationExhaustedEvent's existing shape
  level: number,
  responderIds: string[],
  chainSource: EscalationChainSource,  // shipped union: 'pagerduty-policy' | 'org-fallback' | 'none'
  policyRef: string,
  at: string,
): BuiltEvent
// payload: { resolutionSeq, level, responderIds, chainSource, policyRef, at }
```

`attemptedEscalationLevels(events, resolutionSeq?)` gains a matching optional round filter,
backward-compatible (omitted = old incident-wide behavior; no existing non-test caller today per
research.md R0, so nothing breaks).

### `oncall.escalation.exhausted` (existing event type — already shipped correctly, no change)

Confirmed at `libs/oncall/src/events.ts:141-158`, already takes `resolutionSeq` and an ASCENDING
ARRAY (not a count) of levels tried:

| Payload field | Type | Notes |
|---|---|---|
| `resolutionSeq` | `number` | The paging round this exhaustion applies to. |
| `levelsTried` | `number[]` | **Corrects this document's original `number` (a count).** The shipped shape is an ascending list, produced by `attemptedEscalationLevels()` — "levels 1 and 3" and "2 levels" are different, operator-relevant facts on an out-of-order timeline. |
| `chainSource` | `EscalationChainSource` (shipped: `'pagerduty-policy' \| 'org-fallback' \| 'none'`) | Corrects this document's original `'pagerduty' \| 'fallback-list' \| 'no-chain'` naming. |
| `policyRef` | `string?` | Omitted entirely (not empty string) when there is none — matches the shipped builder. |
| `at` | `string` (ISO) | |

Guarded by the same idempotency discipline as every other append here: `resolveNextEscalation()`'s
`'chain-exhausted'` outcome (research.md R3) is checked against the timeline for an existing
exhaustion event for that `resolutionSeq` before appending, so a repeated sweep tick never appends a
second one (FR-011).

### `oncall.escalation.refused` (NEW event type, 2026-08-19 — FR-007/FR-011a)

```ts
function escalationRefusedEvent(
  resolutionSeq: number,
  reason: 'no-approval' | 'approval-revoked' | 'approval-version-mismatch',
  at: string,
): BuiltEvent
// payload: { resolutionSeq, reason, at }
```

Appended instead of a page/exhaustion event when the standing-approval check (R7/R9) fails — never
conflated with `chain-exhausted` (FR-007).

### Escalation page timeline events (extension of existing shape — no new event family)

Each next-level page rides the existing feature-009 `comms.message.*` draft/**approve**/send events
(2026-08-19: the **approve** step is not optional — research.md R9 — an escalation page that is only
drafted, never approved+sent, has not actually escalated). This feature adds fields to that existing
payload when the message `kind` is an escalation page:

| New payload field | Type | Notes |
|---|---|---|
| `escalationLevel` | `number` | 1-indexed level within the chain (FR-009). |
| `chainRef` | `{ source: EscalationChainSource, policyRef?: string }` | What produced this responder (FR-009). Corrects the original `{source: 'pagerduty'\|'fallback-list', policyRef?}` naming to the shipped `EscalationChainSource` union. |
| `standingApprovalVersion` | `string` | The `escalationPolicyVersionOf()` output (R7) of the approval that authorized this send (FR-009) — present only on an escalation page. |

## In-memory / derived (not persisted) shapes

Defined in `libs/oncall/src/types.ts` (extended). **The `EscalationChainResolution`/`EscalationRoundState`
union types originally proposed here are superseded — do not implement them.** Chain resolution
already ships as `EscalationStep`/`EscalationOutcome`/`EscalationChainSource` (`libs/oncall/src/types.ts:192-229`):

```ts
// Already shipped — reuse verbatim, do not re-invent
type EscalationChainSource = 'pagerduty-policy' | 'org-fallback' | 'none';
type EscalationOutcome = 'next-level' | 'chain-exhausted' | 'no-chain';
interface EscalationStep {
  outcome: EscalationOutcome;
  chainSource: EscalationChainSource;
  policyRef: string;
  level: number | null;
  responders: OnCallResponder[];
  attemptedLevels: number[];
  totalLevels: number;
  detail?: string;
}
```

Note there is no `'lookup-failed'` outcome variant in the shipped union (research.md R6) — a PD
lookup failure is caught and recorded by the sweep/timeline-event layer, not represented inside
`EscalationStep` itself.

New types this feature adds (**NEW**):

```ts
/** Admin-entered fallback responder — widened to a full OnCallResponder before reaching
 * buildEscalationChain (research.md R2). */
export interface FallbackResponder {
  responderId: string;
  displayName: string;
  email?: string;
}

/** Per-org escalation configuration, read from `organizations` columns. */
export interface EscalationConfig {
  timeoutMinutes: number;                    // NULL column -> 5 (FR-001)
  fallbackResponders: FallbackResponder[];    // NULL column -> [] (FR-005)
}

/** DJB2 content hash of an org's OWN stored config — research.md R7. */
export function escalationPolicyVersionOf(config: EscalationConfig): string; // e.g. "v1a2b3c4d"

/** The current validity of an org's standing approval, as read by the sweep. */
export type StandingApprovalStatus =
  | { valid: true; version: string; approvedByUserId: string; approvedByName: string; approvedAt: string }
  | { valid: false; reason: 'no-approval' | 'approval-revoked' | 'approval-version-mismatch' };

/** Is this paged responder still outstanding past the org's timeout, as of `now`?
 * Pure — research.md R3. `sentAt` (renamed from an earlier, ambiguous `pagedAt` —
 * analyze-pass fix, 2026-08-19) is DELIBERATELY the page's send timestamp
 * (`comms.message.sent`'s `at`), never its draft timestamp (FR-007a) — a page that
 * was only drafted, not sent (e.g. a `canSend` refusal), must not silently start
 * the escalation countdown for that responder. */
export function isOutstandingPastTimeout(
  join: JoinStatus,
  sentAt: string,
  timeoutMinutes: number,
  now: Date,
): boolean;
```

No new table backs `EscalationConfig` or `StandingApprovalStatus` — both are pure, request-scoped
computations over `organizations` columns + the `OnCallEscalationApproval` fold + the timeline,
consistent with Principle IV.

## Validation rules (from Functional Requirements)

- `timeoutMinutes` MUST be a positive integer; the admin write endpoint (contracts/escalation-timer.md) rejects `<= 0` (FR-001).
- `fallbackResponders` entries MUST each carry a non-empty `responderId` AND `displayName` — an entry with no identifiable responder is rejected at write time rather than silently producing an unreachable escalation later (defends FR-006's "no chain configured" honesty; an entry that can't identify anyone is treated the same as not being configured).
- An `EscalationStep` of `outcome: 'next-level'` MUST always carry a non-empty `responders` array, never a placeholder — enforced structurally by the shipped type + `usableLevels()`'s filter (`escalation.ts:38-43`), which already drops levels with zero reachable responders before a chain is built.
- A standing approval grant (2026-08-19, new) is always computed server-side from the CURRENT config at request time — the version is never accepted from the client (prevents a stale-body approval that doesn't actually match what's live).
