# Phase 1 Data Model: Heartbeat Sweep — Silence Opens an Incident, Recovery Appends

**Re-verified 2026-09-11** — see research.md for the full re-verification log, including the two
places this differs substantially from the 2026-08-09 draft (R1: generic trigger pipeline instead
of a bespoke marker; R4: `ScheduledJob` instead of a bespoke `@Cron`).

## No new Prisma model / no new table

Unchanged from the original draft's conclusion, reached by a different route: a silence episode is
represented entirely by an ordinary `Incident` plus the **existing** `incident.triggered` /
`trigger.repeated` / `trigger.recovered` timeline vocabulary (research.md R1) — not two new
`heartbeat.silence.*` event types as the original draft planned. This feature reads (but does not
modify the shape of) the `Heartbeat` table sibling story #224 introduces (`tenant_id`, `name`,
`expected_interval_seconds`, `grace_seconds`, `last_seen_at`, migration `0064_heartbeats`).

**One new SQL function** (research.md R5), added by this feature's own migration
`0065_heartbeat_sweep_tenant_discovery`:

```sql
CREATE OR REPLACE FUNCTION "landfall_list_heartbeat_tenant_ids"()
  RETURNS TABLE(tenant_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT DISTINCT tenant_id FROM heartbeats;
$$;
GRANT EXECUTE ON FUNCTION "landfall_list_heartbeat_tenant_ids"() TO "landfall_app";
```

No table is created or altered by this migration.

## No new timeline event types

Unlike the original draft (which planned `heartbeat.silence.marked` / `heartbeat.silence.recovered`),
this feature adds **zero** new event types. The existing, generic vocabulary
(`libs/contracts/src/trigger-events.ts`'s `TRIGGER_EVENT_TYPES`) already covers every fact this
feature needs to record:

| Fact | Existing event type | Appended by |
|---|---|---|
| A heartbeat is first detected silent | `incident.triggered` (+ `severity.proposed`) | `TriggersService.ingest()`, via `ingestHeartbeatSilence` (research.md R1/R3) |
| A sweep pass finds the same heartbeat still silent, same episode | *(nothing — true no-op, research.md R2)* | — |
| A sweep pass finds the same heartbeat still silent, but with a NEW anchor because the episode flapped (recovered via a ping, then went silent again, all while the incident from the first silence is still open — R2's `deliveryId` is stable only across ticks that share the same `lastSeenAt`/`registeredAt` anchor; a genuine recovery-then-new-silence changes the anchor by design) | `trigger.repeated` | `TriggersService.ingest()` |
| A ping arrives for a heartbeat with an open silence episode | `trigger.recovered` | `TriggersService.ingest()`, via `ingestHeartbeatSilence(..., 'recovery')` |
| A ping arrives for a heartbeat with NO open episode | *(nothing — no-op, FR-006, research.md R1/R3)* | — |

`payload.externalRef` on every `incident.triggered`/`trigger.repeated`/`trigger.recovered` entry
this feature produces: `{ system: 'heartbeat', id: <heartbeatId>, deliveryId: <see research.md R2/R3> }`.

## `NormalizedTrigger` shape this feature builds

A new pure builder, `libs/heartbeat-sweep/src/trigger-builder.ts` (mirrors
`apps/core-api/src/triggers/vendor-status-trigger-builder.ts`'s shape):

| Field | Value |
|---|---|
| `source` | `'heartbeat'` (new `INTERNAL_TRIGGER_SOURCES` member, research.md R7) |
| `title` | `"Heartbeat silent: <heartbeat name>"` (FR-002: identifies which heartbeat) |
| `occurredAt` | ISO of the silence deadline (sweep) or the ping's own timestamp (recovery) |
| `entityHints` | `[<heartbeat name>]` — no architecture-mapped element to resolve against; the entity resolver's existing free-text fallback path handles this the same way `manual`/`edge-investigation` sources do |
| `severityHints` | a fixed default (no per-heartbeat severity configuration in scope — spec.md names no severity requirement) |
| `rawSummary` | `"<heartbeat name> has not been pinged in <duration>, past its configured Ns interval + Ns grace"` (FR-002) |
| `rawPayload` | `{}` (S8, senior design review: `NormalizedTrigger.rawPayload` is a REQUIRED field on the real type, `libs/triggers/src/provider.ts` — the original draft's builder table omitted it entirely, which would not compile. Set to `{}` for the synthetic heartbeat-silence/recovery trigger, matching `vendor-status-trigger-builder.ts`'s own identical `rawPayload: {}` for the same reason: there is no inbound webhook body to preserve — the "raw" fact IS the computed silence/ping, not a third-party payload.) |
| `externalRef` | `{ system: 'heartbeat', id: heartbeatId, deliveryId: <research.md R2/R3> }` |
| `deliveryIdSource` | `'provider'` (so the replay check in `decideForExternalRef` runs) |
| `kind` | `'trigger'` (sweep call) or `'recovery'` (ping call) |

## Sweep decision table (now delegated almost entirely to `TriggersService`)

| Heartbeat state (computed by `isHeartbeatSilent`, research.md R1a) | Call made | Outcome (decided by `TriggersService.ingestHeartbeatSilence`, research.md R1) |
|---|---|---|
| Silent, no prior sweep call this episode | `ingestHeartbeatSilence(kind: 'trigger', deliveryId: silence-since anchor)` | Opens new incident (FR-002) |
| Silent, same episode as a prior sweep call (same anchor) | `ingestHeartbeatSilence(kind: 'trigger', same deliveryId)` | True no-op — replay (FR-003) |
| Not silent | *(no call at all)* | — |
| Ping arrives, open episode exists | `ingestHeartbeatSilence(kind: 'recovery', deliveryId: recovered-at anchor)` | Appends `trigger.recovered`, status untouched (FR-004/FR-005) |
| Ping arrives, no open episode | `ingestHeartbeatSilence(kind: 'recovery', ...)` | No-op (FR-006) — decided by the pipeline itself, no pre-check needed |

## Coverage reporting (US3)

Extends the existing per-tenant read surface, following `GET /o/:slug/self-monitoring/coverage`'s
shape (research.md R6):

S1 correction (senior design review, route collision with sibling story #224's
`GET /o/:slug/heartbeats/:name`): this endpoint moved to its own top-level path segment,
`/o/:slug/heartbeat-sweep/coverage` (research.md R6), mirroring `self-monitoring`'s own
sibling-segment precedent rather than nesting under the wildcard-taking `heartbeats` resource path.

```jsonc
// GET /o/:slug/heartbeat-sweep/coverage
{
  "lastSweepAt": "2026-09-11T12:05:00.000Z", // KV_STORE-backed; null if never observed by this read path
  "sweepStale": false,                        // true if lastSweepAt is null or older than 2x the sweep interval
  "sweepIntervalMs": 300000,
  "openSilenceIncidents": 1                   // this tenant's heartbeats currently in an open episode
}
```

`sweepStale: true` (or `lastSweepAt: null`) is the default reading absent a confirmed recent run —
never presented as healthy by omission (FR-009, SC-005).
