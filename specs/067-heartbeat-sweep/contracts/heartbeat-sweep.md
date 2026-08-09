# Contract: Heartbeat Sweep — Silence Detection, Recovery, Coverage

## Internal: sweep (no external endpoint)

`HeartbeatSweepService.sweep()` — `@Cron(CronExpression.EVERY_5_MINUTES)` (research.md R6). Not
directly callable over HTTP; runs in-process on every core-api replica. Iterates every heartbeat
across all tenants (a cross-tenant read performed by the system actor, mirroring how feature 040's
reconcile sweep and feature 051's expiry sweep already read across tenants under a system-actor
posture — no tenant session is involved).

For each heartbeat, applies the decision table in data-model.md. On a partial failure mid-pass
(FR-010), `lastSweepAt` is NOT updated — matches `SelfMonReconcileService.sweep()`'s exact
try/catch shape (`selfmon-reconcile.service.ts:126-149`).

## Internal: reactive recovery hook

`HeartbeatSweepService.onPing(tenantId: string, heartbeatId: string): Promise<void>` — called by
sibling story #224's `HeartbeatsService.recordPing()` immediately after the `last_seen_at` update
succeeds (research.md R3). Looks up the open episode (data-model.md) for `heartbeatId`; if one
exists, appends `heartbeat.silence.recovered`. No-op if there is no open episode (FR-006).

**Integration point** (blocked on #224 landing): `HeartbeatsModule` imports `HeartbeatSweepModule`
and `HeartbeatsService.recordPing()` calls `this.sweep.onPing(tenantId, heartbeat.id)` as its last
step, after its own transaction commits — a failure in `onPing` (e.g., a transient append
conflict) MUST NOT fail the ping response itself (a ping's primary job, recording `last_seen_at`,
already succeeded); it is logged and left for the sweep's R6 safety net to catch on the next pass.

## `GET /o/:slug/heartbeats/coverage`

Session + policy guarded exactly like feature 040's `GET /o/:slug/self-monitoring/coverage`
(`SessionAuthGuard`, `PoliciesGuard`, `@RequirePermission('member', ...)`) — any authenticated
member of the tenant, not admin-only (reading sweep health is not a configuration action).

**Response**:

```jsonc
{
  "lastSweepAt": "2026-08-09T12:05:00.000Z", // or null if never run on this replica since restart
  "sweepStale": false,                        // true if lastSweepAt is null or older than 2x the interval
  "sweepIntervalMs": 300000,
  "openSilenceIncidents": 1                   // count of this tenant's heartbeats currently in an open episode
}
```

Mirrors feature 040's honesty posture: `sweepStale: true` (or `lastSweepAt: null`) is the DEFAULT
reading absent a confirmed recent run — never presented as healthy by omission (FR-009, SC-005).

## Shared invariant test (mirrors story #224's own "Shared invariant" contract note)

A test asserting the full lifecycle in order: (1) heartbeat silent past interval+grace → sweep →
exactly one incident with `heartbeat.silence.marked`; (2) sweep runs again while still silent →
still exactly one incident, no new marker; (3) a ping lands → `heartbeat.silence.recovered`
appended, incident status unchanged; (4) heartbeat goes silent again in the same still-open
incident (never closed) → no second incident; (5) a human closes the incident, heartbeat goes
silent again later → a genuinely new, second incident is opened; (6) cross-tenant: two different
tenants' simultaneously-silent heartbeats produce two incidents, each visible only in its own
tenant.
