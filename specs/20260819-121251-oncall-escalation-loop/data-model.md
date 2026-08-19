# Data Model: On-Call Escalation Loop — Standing Pre-Approval + Timer Sweep

Every shape below is either (a) already shipped and cited by file:line, reused as-is, or (b) new,
marked **NEW**. See `research.md` for the verification evidence behind each reuse claim.

## 1. Already-shipped types reused as-is (`libs/oncall/src/types.ts`)

- `OnCallResponder { responderId, displayName, email?, slackHandle?, slackReachable, role, escalationPolicyRef, provenance }`
- `EscalationChainSource = 'pagerduty-policy' | 'org-fallback' | 'none'`
- `EscalationOutcome = 'next-level' | 'chain-exhausted' | 'no-chain'`
- `EscalationLevel { level: number; responders: OnCallResponder[] }`
- `EscalationChain { source: EscalationChainSource; policyRef: string; levels: EscalationLevel[] }`
- `EscalationStep { outcome, chainSource, policyRef, level: number | null, responders: OnCallResponder[], attemptedLevels: number[], totalLevels: number, detail? }`
- `JoinStatus = 'not-joined' | 'acknowledged' | 'joined-present' | 'joined-left'`
- `JoinState { responderId, displayName, role, join: JoinStatus, initials }`

## 2. Fix to a shipped shape (`libs/oncall/src/events.ts`) — R11.2 defect

**`escalationPagedEvent`** — payload gains `resolutionSeq` (already present on its sibling
`escalationExhaustedEvent`):

```ts
// BEFORE (shipped, defective — incident-scoped, not round-scoped)
function escalationPagedEvent(level, responderIds, chainSource, policyRef, at): BuiltEvent
// payload: { level, responderIds, chainSource, policyRef, at }

// AFTER
function escalationPagedEvent(
  resolutionSeq: number,   // NEW, first param — matches escalationExhaustedEvent's ordering
  level: number,
  responderIds: string[],
  chainSource: EscalationChainSource,
  policyRef: string,
  at: string,
): BuiltEvent
// payload: { resolutionSeq, level, responderIds, chainSource, policyRef, at }
```

**`attemptedEscalationLevels`** gains an optional round filter, backward compatible (omitted =
old incident-wide behavior, preserved for any existing caller — there are none outside tests today,
confirmed by research.md R0):

```ts
function attemptedEscalationLevels(events: OnCallEvent[], resolutionSeq?: number): number[]
```

When `resolutionSeq` is supplied, only `oncall.escalation.paged` events whose payload
`resolutionSeq` matches are folded — a stale prior round's levels no longer count as attempted for
the current round.

## 3. New pure types (`libs/oncall/src/types.ts`, **NEW**)

```ts
/** Admin-entered fallback responder — the minimal shape an admin can type; the service widens it
 * to a full OnCallResponder (slackReachable/slackHandle/role/provenance) before it reaches
 * buildEscalationChain, the same widening OnCallService.mapResponders() already does for
 * PagerDuty-sourced responders (research.md R4). */
export interface FallbackResponder {
  responderId: string;
  displayName: string;
  email?: string;
}

/** Per-org escalation configuration, read from `organizations` columns (never a dedicated table —
 * research.md R2). NULL columns resolve to these documented defaults in the reading code. */
export interface EscalationConfig {
  timeoutMinutes: number;         // NULL column -> 5 (FR-016)
  fallbackResponders: FallbackResponder[]; // NULL column -> [] (FR-017)
}

/** The deterministic content hash an approval is bound to — same DJB2 shape as
 * libs/comms/src/messages.ts's versionOf (research.md R7), applied to this org's OWN stored
 * config only. PagerDuty-side policy content is never part of this hash (2026-08-19 clarification). */
export type EscalationPolicyVersion = string; // e.g. "v1a2b3c4d"

/** The current validity of an org's standing approval, as read by the sweep. */
export type StandingApprovalStatus =
  | { valid: true; version: EscalationPolicyVersion; approvedByUserId: string; approvedByName: string; approvedAt: string }
  | { valid: false; reason: 'no-approval' | 'approval-revoked' | 'approval-version-mismatch' };
```

## 4. New pure functions (**NEW**)

`libs/oncall/src/escalation-outstanding.ts`:

```ts
/** Is this paged responder still outstanding (not-joined AND not acknowledged) past the org's
 * configured timeout, as of `now`? Pure: takes the already-assembled JoinState + the page's own
 * `at` timestamp, reads no clock internally except via the `now` parameter (FR-007, SC-005). */
export function isOutstandingPastTimeout(
  join: JoinStatus,
  pagedAt: string,
  timeoutMinutes: number,
  now: Date,
): boolean;
```

`libs/oncall/src/escalation-approval.ts`:

```ts
/** DJB2 content hash of an org's OWN stored escalation configuration — the value a standing
 * approval is bound to (FR-002). Deterministic: same config -> same version, always. Mirrors
 * libs/comms/src/messages.ts's versionOf exactly (research.md R7). */
export function escalationPolicyVersionOf(config: EscalationConfig): EscalationPolicyVersion;
```

## 5. Persistence — Prisma schema additions (**NEW**, migration `0045`)

### 5a. `organizations` columns (config — mirrors 0033/0043's precedent, research.md R2)

```prisma
model Organization {
  // ...existing fields...
  escalationTimeoutMinutes     Int?  @map("escalation_timeout_minutes")
  escalationFallbackResponders Json? @map("escalation_fallback_responders")
}
```

- `escalationTimeoutMinutes`: NULLABLE, no default — NULL means "use the platform default of 5
  minutes" (FR-016), resolved in the reading code (`EscalationConfigService.get()`), same pattern as
  0033's `onCallHandoffWarningMinutes`.
- `escalationFallbackResponders`: NULLABLE JSON array of `FallbackResponder`. NULL/empty means "no
  fallback list configured" (FR-017/FR-018), also resolved in reading code.
- No RLS policy change needed — both are columns on `organizations`, already covered by that
  table's existing tenant policy (research.md R2).
- Validation (enforced in `EscalationConfigService.set()`, not the DB): `timeoutMinutes` must be a
  positive integer; each fallback entry must have a non-empty `responderId` and `displayName`.

### 5b. `OnCallEscalationApproval` (**NEW** table — append-only history, research.md R2)

```prisma
model OnCallEscalationApproval {
  id             String   @id @default(uuid(7)) @db.Uuid
  tenantId       String   @map("tenant_id") @db.Uuid
  action         String   // 'granted' | 'revoked'
  policyVersion  String   @map("policy_version")   // escalationPolicyVersionOf() output at action time
  actorUserId    String   @map("actor_user_id") @db.Uuid
  actorName      String   @map("actor_name")        // resolved server-side (prisma.user), never a raw email fallback silently assumed correct — research.md R10
  createdAt      DateTime @default(now()) @map("created_at") @db.Timestamptz(6)

  organization Organization @relation(fields: [tenantId], references: [id])

  @@index([tenantId, createdAt])
  @@map("oncall_escalation_approvals")
}
```

- Append-only: one row per grant, one row per revoke. "Current status" is a fold — the latest row
  for a tenant, `action === 'granted'` AND `policyVersion === escalationPolicyVersionOf(currentConfig)`
  → valid; anything else (latest is `'revoked'`, or `policyVersion` mismatches current config) →
  invalid, with the named reason distinguishing revoked-vs-version-mismatch (FR-003, FR-002, R7).
- `FORCE ROW LEVEL SECURITY`, standard tenant policy — mirrors `0042_org_memory_citations_and_manual`
  verbatim (research.md R2).
- No `UPDATE`/`DELETE` path in application code — history is immutable, consistent with Principle IV.

### 5c. Migration SQL shape (`libs/persistence/prisma/migrations/0045_.../migration.sql`)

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
```

### 5d. Tenant-discovery function (for the sweep's fan-out, research.md R1)

```sql
CREATE OR REPLACE FUNCTION "landfall_list_open_incident_tenant_ids"()
  RETURNS TABLE(tenant_id uuid)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public
AS $$
  SELECT DISTINCT tenant_id FROM incidents
  WHERE status IS NULL OR lower(status) NOT IN ('resolved', 'closed');
$$;
COMMENT ON FUNCTION "landfall_list_open_incident_tenant_ids"() IS
  'Narrows the escalation sweep to tenants with a plausibly-open incident. Incident.status is a
   read-model projection column and is NOT the authority for "is this incident open" at escalation
   time — that authority is OnCallService.isOpen(), consulted per-incident after this narrowing
   (research.md R1). This function only reduces which tenants get a full per-incident check.';
GRANT EXECUTE ON FUNCTION "landfall_list_open_incident_tenant_ids"() TO "landfall_app";
```

## 6. Key entity summary (traces back to spec.md's Key Entities)

| spec.md entity | Representation |
|---|---|
| Standing escalation-policy approval | `OnCallEscalationApproval` rows (5b), folded to `StandingApprovalStatus` (§3) |
| Per-organization escalation configuration | `organizations.escalation_timeout_minutes` / `escalation_fallback_responders` (5a), read as `EscalationConfig` (§3) |
| Escalation round | Not a new type — derived per-call from `resolution.lookupSeq` + the existing `EscalationChain`/`EscalationStep`/`JoinState` fold (research.md R5) |
| Escalation-exhausted event | Already shipped: `escalationExhaustedEvent` (`events.ts:141`) |
| Escalation-refused event | **NEW** — `escalationRefusedEvent(resolutionSeq, reason: 'no-approval' \| 'approval-revoked' \| 'approval-version-mismatch', at)`, same file, same style as its siblings |
