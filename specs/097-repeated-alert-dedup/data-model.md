# Phase 1 Data Model: Repeated-Alert Dedup for Sources With No Stable Identity

## Modified table: `organizations`

One new nullable column, following the `guestJoinEnabled`/`onCallHandoffWarningMinutes` precedent
exactly (research.md R5).

| Column | Type | Notes |
|---|---|---|
| `alert_correlation_window_seconds` | INT, nullable | `NULL` = platform default (300s / 5 min, research.md R5). Admin-gated, audited on write, same guard chain as the existing org-settings routes. |

No new table, no RLS change (existing `organizations` row-level policy already covers it).

## Redis key (not a Postgres entity — ephemeral, TTL-bound)

| Key | `correlation:<tenantId>:<correlationKey>` |
|---|---|
| Value (pending) | `pending:<requestId>` — a request currently resolving the incident to attach to |
| Value (resolved) | `<incidentId>` — the incident this correlation key currently maps to |
| TTL | The organization's configured window (or platform default), set once on first `SET NX` and preserved via `KEEPTTL` on the placeholder→incidentId overwrite (research.md R4) — never extended by a later match, which is what makes the window a true bound rather than a rolling one |

## Correlation Key derivation (pure function, `libs/triggers/src/correlation-key.ts`)

```
correlationKey(tenantId, source, entity, severity) =
  sha256(`${tenantId}:${source}:${entity.kind}:${entity.id}:${severity}`)
```

Inputs are `resolveTrigger()`'s own already-computed `entity`/`proposedSeverity` output
(research.md R3) — this function performs no I/O and no additional resolution of its own.

## Decision table (correlation fallback, evaluated only when 068's own fingerprint is absent)

| Redis key state | Action |
|---|---|
| Does not exist | `SET NX PX <window>` with a `pending:<requestId>` placeholder; create the incident as today; overwrite the key with the real incident id via `SET KEEPTTL`; no `trigger.refired` appended (this is the opening fire) |
| Exists, value is a real incident id, that incident is open | Attach: call 068's `bumpRefireCount(org, incidentId, correlationKey)` — appends `trigger.refired`; no new incident |
| Exists, value is a real incident id, that incident is closed | Create a NEW incident, stamped with `previousIncidentId` (068's own field) pointing at the closed one; overwrite the Redis key with the new incident id, preserving remaining TTL via `KEEPTTL` |
| Exists, value is still a `pending:` placeholder | Poll with a short bounded backoff (research.md R4) until it resolves to a real incident id or a bounded timeout elapses; on timeout, proceed as "does not exist" (fail toward creating an incident, never toward silently dropping the trigger) |
| Redis unreachable (any step) | Skip correlation entirely; create the incident exactly as if no fingerprint and no correlation key existed (FR-008); log the degradation once, not per-request, to avoid the exact log-volume feedback loop feature 040 already guards against |

## Relationship to 068's `alert_fingerprint_links` / `trigger.refired`

This feature adds no new Prisma model and no new timeline event type. It is a second CALLER of
068's existing `bumpRefireCount()` and `previousIncidentId` stamping, activated only on the input
068's own decision table already classifies as "no fingerprint" — the two mechanisms are chained,
never parallel, per research.md R6.
