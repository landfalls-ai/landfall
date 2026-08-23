# Data Model: Per-Incident Credential Proxy for War-Room Investigators

**Revision note (2026-08-23)**: rewritten after senior design review found the original
`EdgeAgentSession` foreign key pointed at a table that does not exist in this schema. See
`research.md` D3 for the correction. This version has one genuinely new table
(`SignalsProxyGrant`) and otherwise only extends existing rows/columns.

## Proxy Grant → `SignalsProxyGrant` (new table, standalone)

Not foreign-keyed to any presence table — edge presence is event-sourced, not a durable
row (`research.md` D3). This table *is* the durable record; nothing else backs it.

| Field | Type | Notes |
|---|---|---|
| `id` | uuid | PK. |
| `tenantId` | uuid | RLS-scoped, same discipline as every other tenant-owned table. |
| `incidentId` | uuid | The war room this grant is scoped to. |
| `humanActorId` | uuid | The authorizing human (verified session subject at `join`, never client-supplied). |
| `agentInstanceId` | uuid | Server-issued at `join` via `randomUUID()` (matches how `EdgeService` already issues it for presence — this table adds a durable partner record, it doesn't change how the id is minted). |
| `createdAt` | timestamptz | When `join` minted this grant. |
| `revokedAt` | timestamptz? | Null while live. Set by: (a) matching `leave` call for this exact `agentInstanceId`, (b) the incident-resolve listener (`research.md` D5, defense-in-depth), (c) the per-request "incident still open" check failing (D5's *primary* enforcement — see below). |

Index: `(tenantId, incidentId)` for the revocation sweep; `(tenantId, incidentId,
humanActorId, agentInstanceId)` unique, so `join` is idempotent for the same investigator
re-joining with the same instance.

**Enforcement is fresh-per-request, not solely row-state.** Even a not-yet-`revokedAt` row
is denied if a live read of the incident's own status shows it resolved — the revocation
listener (D5) keeps the row's state honest for reporting/audit, but a request never trusts
`revokedAt = null` alone as proof the incident is still open; it re-checks status directly
the same request, which is what makes the 60-second bound in SC-003 achievable even if the
listener is delayed or down.

## Existing route, extended: `SignalsController` / `SignalsService`

No new route. `apps/core-api/src/signals/signals.controller.ts`'s existing
`POST /o/:slug/incidents/:id/plugins/:source/invoke` gains, ahead of its existing call into
`SignalsService.invoke`:

1. A `SignalsProxyGrant` lookup for `(tenantId, incidentId=:id, humanActorId=req.user.sub,
   agentInstanceId=<from request>)` — must be live.
2. The incident-still-open check (`research.md` D5/D6).
3. On failure: `{ status: 403, error: 'out-of-scope' }` (matching
   `WidgetDataController`'s existing shape) **and** the new denial-visibility write (below)
   — instead of, not in addition to, silently falling through to the existing
   `PoliciesGuard` edge-session short-circuit that made this route over-reachable in the
   first place (`research.md` D2). Closing that gap is this change's own job, not a
   side effect.

`connectionId`/`accountId` continue to flow through exactly as `InvokeBody` already
supports — the first draft's proposed request shape dropped these; corrected here to keep
parity with the route it's extending, not regress management-account/multi-connection
support.

## Access Event → extend the existing `SignalsService.recordInvoke` audit write

No new audit action string. `SignalsService.recordInvoke` already writes `action:
'signal.invoke'` with `metadata: { source, operation, params, incidentId, connectionId,
partial, error }` (`AuditEntryInput`, `libs/observability/src/audit/audit.service.ts`).
Extend the same call:

| `AuditEntryInput` field | New/changed value |
|---|---|
| `actorType` | `'agent'` — genuinely unused by any audit-log call site today (44 `human`, 21 `system`, 0 `agent` across the codebase), first real use. |
| `actorId` | The acting `agentInstanceId` (previously the human subject; the human moves into `metadata` alongside the agent so both survive in one record, matching how `mcp-gateway.service.ts` already puts `{tool, grantId}` in `metadata` rather than splitting `actorId`). |
| `metadata` | Existing fields unchanged, **plus** `humanActorId`, `agentInstanceId`, `agentClientName?`, `agentClientVersion?`. |
| `outcome` | Existing `allowed`/`denied` — `denied` now also covers the new grant/incident-open checks, not only provider failures. |

Appended to the same hash chain feature 001 already computes — confirmed no schema change
needed beyond populating fields that already exist on `AuditEntryInput`.

## Audit read surface — small, bounded extension (new; makes SC-002 achievable)

Verified: `GET /o/:slug/audit` → `AuditQueryService.query` → `toContract()` currently
projects `{id, actorType, actorId, action, targetType, targetId, outcome, occurredAt}` —
**no `metadata`**, no `incidentId`/`actorType` filter. Without this, a reviewer cannot see
which human, which incident, or the denial reason for any Access Event — User Story 2 as
specified is not achievable through the only existing read path.

- `AuditLogEntrySchema` (`libs/contracts/src/dto/audit.ts`) gains an optional `metadata`
  field.
- `AuditQueryService.query` gains optional `incidentId` and `actorType` filter params.

Scoped narrowly to what SC-002's acceptance scenarios need (filter to
agent-initiated calls, see the incident/human/reason) — not a general-purpose audit UI
redesign.

## Timeline visibility on denial (new; FR-008)

One new event type, appended through the same mechanism `EdgeService` already uses for
`edge.participant.joined`/`.left` (`@landfall/edge-consolidation`): `edge.signals.denied`,
carrying `{ humanActorId, agentInstanceId, source, operation, reason }`. Written **only on
denial**, not on every allowed read — an allowed read is unremarkable investigation
activity; a denial is the thing FR-008 says the room needs to see without opening a
separate audit log.

## Deferred (not part of this data model): connector `McpGrant` changes

`research.md` D4 defers the hosted-connector surface. No changes to `McpGrant`,
`McpScopeName`, `libs/auth/src/mcp-token.ts`, `registration-policy.ts`, or the consent
screen in this feature. `McpGrant.incidentId` remains as-is (already real, already
enforced for the connector's existing read tools) — a future feature picks this surface
back up once the redaction-pipeline question (D4) has its own design.

## Explicitly out of scope: write/remediation credentials

`remediation.service.ts`'s `AwsRemediationAdapter` continues to be built from process-wide
`AppConfigService.aws` config, unchanged by this feature (`research.md` D8). Recorded as a
known, separately-tracked gap — not silently assumed solved.

## Entity relationships

```text
Organization ──< Connected Integration (existing, unchanged)
Organization ──< Membership (existing; org-level)
Incident ──< SignalsProxyGrant (NEW; standalone, keyed by incident+human+agent-instance)
Incident ── NATS 'landfall.events.*.incident.*' resolve → revokes matching SignalsProxyGrant rows (defense-in-depth; primary enforcement is per-request)
SignalsProxyGrant ──< Access Event (AuditLogEntry, existing table, existing 'signal.invoke' action, extended metadata)
SignalsProxyGrant, denied ──< Timeline Event ('edge.signals.denied', NEW event type, existing append mechanism)
Incident ──< McpGrant (existing; connector surface; UNCHANGED — deferred, D4)
```
