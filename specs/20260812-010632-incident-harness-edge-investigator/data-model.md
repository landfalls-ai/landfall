# Phase 1 Data Model

No new database tables. Every entity below is either a pure in-memory value (harness/assertion output, divergence/status snapshots) or an additive field on an existing, already-persisted event/projection. This is deliberate — FR-020 forbids a second voting/admission model, and D9/D13 in research.md record why an additive field beats a new event type or table everywhere one was considered.

## 1. Pitfall Assertion (in-memory, `libs/incident-sim`)

Not persisted. Produced fresh on every harness run.

| Field | Type | Notes |
|---|---|---|
| `id` | `'A1'..'A8'` | Stable id, matches spec.md FR-008–015 |
| `verdict` | `'pass' \| 'fail'` | |
| `evidence` | `{ seq?: number, dbRow?: { table: string, id: string } }` | At least one of `seq`/`dbRow` MUST be present on any verdict — FR-032 |
| `shortfall` | `string \| null` | Human-readable reason on `fail`; `null` on `pass` |

**Validation rule**: an assertion function is pure — same `HarnessRun` input always yields the same `PitfallAssertion[]` output, with no wall-clock or random component (FR-004).

## 2. HarnessRun (in-memory, harness → `libs/incident-sim` boundary)

The single input shape every assertion closes over.

| Field | Type | Notes |
|---|---|---|
| `events` | `TimelineEvent[]` | The incident's full timeline, as read by `read_timeline` today |
| `toolCallLog` | `{ tool: string, args: unknown, result: unknown, atMs: number }[]` | Every `McpProcess.call(...)` the scripted edge investigator made, in order |
| `dbSnapshot` | `{ incident: IncidentRow, incidentMetrics: IncidentMetricsRow, auditLog: AuditLogEntry[] }` | Row state the timeline alone cannot show — this is what closes the gap Appendix A item 8 identified (the failed-artifact-upload case that left a trace only in `AuditLogEntry`) |

## 3. Claim Admission State (existing projection, read-only reuse)

Not a new entity — `projectClaims()`'s existing output (`libs/vetting/src/claims.ts:138`), consumed by the gate (D4) and the divergence detector (D8). Recorded here only to name the fields this feature actually reads:

| Field (existing) | Used by |
|---|---|
| `claims[].state: 'admitted' \| 'staged' \| 'contested'` | Gate (FR-016), divergence "established direction" (FR-022) |
| `claims[].class: 'causal' \| ...` | Gate restricts to `causal`-class claims only (FR-008); divergence restricts to admitted `causal` claims |
| `claims[].statement`, `claims[].provenance[].sourceSeq` | Divergence subject extraction (D7) |
| `shortfall` (from `decideAdmission`) | Gate's refusal message (FR-016: "names the specific shortfall") |

## 4. Approval Override (additive field on the existing `remediation.approved` event)

**Not a new event type** (D9). The existing event's `data` payload gains one new optional field:

```ts
// apps/core-api/src/remediation/remediation.service.ts — RemediationApprovedPayload (extended)
{
  // ...existing fields unchanged (remediationId, version, approvedBy, at)...
  override?: {
    actorId: string;      // the human who invoked the override — always a human, never an agent instance id (D6)
    unmetBar: string;     // the exact admission shortfall that was overridden, e.g. "1/2 corroborators, no member corroborator"
    reason: string;       // free-text, required, non-empty — the stated justification (FR-018)
  };
}
```

**Validation rules**:
- `override` is present **if and only if** the approval bypassed the admission gate (FR-016/FR-018). An approval of an already-admitted claim MUST NOT carry an `override` field — its absence is itself the "distinguishable from a corroborated approval" signal (FR-018), enforced by construction rather than a separate boolean.
- `override.actorId` MUST resolve to a `User`, never an agent instance — enforced at the REST/CLI entry points (D6), not by this field's shape alone.
- The override is **per-approval only** (clarified 2026-08-12): it grants no state that outlives this single `remediation.approved` event. A second proposal citing the same still-unadmitted claim requires its own override, its own reason, its own audit entry.

**State transition this affects**: `RemediationService.approve()`'s existing id/version check gains a precondition — `isAdmitted(claim) OR override.reason is non-empty` — before the event is appended. No new state machine; the existing proposed → approved → executing → executed sequence is unchanged in shape, only in what gates entry to `approved`.

## 5. Established Direction (derived, not persisted)

Computed fresh per divergence check from claim-admission state (§3), never cached or stored.

| Field | Type | Notes |
|---|---|---|
| `subjects` | `string[]` | Extracted (D7) from every currently-admitted `causal` claim's statement + cited provenance. Empty array ⇒ divergence detector is silent (FR-025 edge case) |

## 6. Investigator Subject (derived, ephemeral, per tool call)

| Field | Type | Notes |
|---|---|---|
| `subject` | `string \| null` | Extracted (D7) from one read call's arguments. `null` when extraction is ambiguous — counts as **neither** on- nor off-subject, does not advance or reset the consecutive-divergence counter (spec.md Edge Cases) |

## 7. Divergence Session State (ephemeral, server-side, per CLI session)

Not a database row — held for the lifetime of one `landfall serve` session's server-side counterpart (i.e., scoped the same way the existing vetting-attention read is scoped). Reset on session end; never replicated across sessions.

| Field | Type | Notes |
|---|---|---|
| `consecutiveOffSubjectCount` | `integer` | Strict-consecutive (clarified 2026-08-12): any on-subject or ambiguous-subject-with-reset-exempt read does NOT increment; an on-subject read resets to `0` |
| `announcedPairs` | `Set<{established, observed}>` | Prevents FR-025's "MUST NOT repeat for a subject pair already announced" |

## 8. Edge Status Snapshot (ephemeral, `landfall status` response shape)

| Field | Type | Notes |
|---|---|---|
| `incidentId` | `string \| null` | `null` when no room is joined |
| `newEventCount` | `integer` | Unconsumed room events since last read |
| `votesAwaited` | `integer` | Existing vote-request count, reused from `attention.mjs`'s existing computation |
| `divergence` | `{ diverging: boolean, establishedSubject?: string, observedSubject?: string } \| null` | `null` when no admitted causal claim exists yet (§5) |

**Delivery contract** (FR-027/SC-012): bounded by the existing 250ms socket timeout; on timeout, the CLI returns its last-known snapshot rather than blocking or erroring; when `landfall serve` is not running at all, the status command returns nothing (silent absence, not an error line).

## 9. Templated-Content Flag (additive field, chat/widget responses)

```ts
// apps/core-api/src/diagnosis/chat-reaction.service.ts response shape (extended)
{
  // ...existing text field unchanged...
  synthesized: boolean;   // false for the fixed-slot template path (chat-reaction.service.ts:252-259);
                           // true for genuine model-generated content
}
```

Consumed by the canvas (WidgetCard-equivalent no-evidence tag, FR-014) and, per FR-029, by the terminal digest — the same flag, two presentation surfaces, one source of truth.
