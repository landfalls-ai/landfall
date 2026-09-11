# Contract: Heartbeat Sweep — Silence Detection, Recovery, Coverage

**Re-verified 2026-09-11.** See research.md for the reuse claims this contract depends on.

## Internal: sweep (no external endpoint)

`HeartbeatSweepJob` — a `ScheduledJob` (research.md R4), `name: 'heartbeat-sweep'`, `cron: '*/5 *
* * *'`, `ownedBy: 'sweeps' as const`. Registered via `@ScheduledJobProvider()`; runs only in a
process where `BACKGROUND_ROLES` includes `sweeps` (today, `background-worker`) — enforced by
`ScheduledJobRegistry`, not by this feature's own code. Every fire is wrapped in a real
`DistributedLock` (`@landfall/kv`'s `DISTRIBUTED_LOCK`) by the registry, so two owning processes
never run this job concurrently.

`run()`:
1. `landfall_list_heartbeat_tenant_ids()` (research.md R5) — cross-tenant, SECURITY DEFINER,
   tolerant of a `db push` schema where the function doesn't exist (returns early, logs at debug
   level, mirrors `VendorStatusPollJob.processTenants()`).
2. For each tenant id, `withTenant(prisma, tenantId, tx => tx.heartbeat.findMany())` — re-enters
   RLS, one tenant at a time, isolated in its own try/catch (a single tenant's failure does not
   abort the pass for every other tenant).
3. For each heartbeat, `isHeartbeatSilent(...)` (research.md R1a). If silent: build the
   `NormalizedTrigger` (data-model.md) with the stable "silent-since" `deliveryId` (research.md R2)
   and call `this.triggers.ingestHeartbeatSilence(normalized, { id: tenantId, slug }, false)`. If
   not silent: no call at all (research.md R3 — there is nothing for the sweep to do for a
   currently-healthy heartbeat; recovery is exclusively the ping path's job).
4. On full success, write a `lastSweepAt` stamp to `KV_STORE` (research.md R6). A pass that throws
   partway through does NOT update the stamp (FR-010) — mirrors
   `SelfMonReconcileService.sweep()`'s exact try/catch shape.

## Internal: `TriggersService.ingestHeartbeatSilence`

```ts
async ingestHeartbeatSilence(
  normalized: NormalizedTrigger,
  org: TriggerOrg,
  humanInitiated: boolean,
): Promise<TriggerResult> {
  return this.ingestIdentityBearing(normalized, org, 'internal', undefined, !humanInitiated);
}
```

A one-line wrapper, byte-for-byte the same shape as the existing `ingestVendorStatus` (research.md
R1) — added to `apps/core-api/src/triggers/triggers.service.ts` by THIS feature. `humanInitiated`
is always `false` for both callers today (the sweep, and the automated ping path) — the parameter
exists only so a future human-initiated heartbeat action (not in this spec's scope) could pass
`true` and thereby be exempt from maintenance-window suppression the same way a human's "Declare
incident" click already is for vendor-status (`suppressible = !humanInitiated`).

**Callers**:
- `HeartbeatSweepJob.run()` — `kind: 'trigger'`, for a silent heartbeat.
- Sibling story #224's `HeartbeatsService.recordPing()` — `kind: 'recovery'`, called
  **unconditionally** after every successful ping (research.md R3: the pipeline's own decision
  logic already no-ops when there is no open episode, so `recordPing()` needs no pre-check).

## `GET /o/:slug/heartbeat-sweep/coverage`

**S1 (senior design review, route collision)**: the original draft's path,
`GET /o/:slug/heartbeats/coverage`, collides with sibling story #224's
`GET /o/:slug/heartbeats/:name` — different controllers/modules, Express/Nest route matching
depends on import order, so `'coverage'` could be swallowed as a `:name` value. Moved to its own
top-level segment, `heartbeat-sweep`, matching the `self-monitoring` sibling-segment precedent
(research.md R6).

Session + policy guarded exactly like `GET /o/:slug/self-monitoring/coverage`
(`SessionAuthGuard`, `PoliciesGuard`, `@RequirePermission('member', ...)`) — any authenticated
member of the tenant.

**Response** (data-model.md):
```jsonc
{
  "lastSweepAt": "2026-09-11T12:05:00.000Z",
  "sweepStale": false,
  "sweepIntervalMs": 300000,
  "openSilenceIncidents": 1
}
```

M1: a `heartbeat` arm is added to `apps/core-api/src/triggers/resolve.ts` so this feature's
`incident.triggered`/`severity.proposed` events carry real heartbeat-shaped provenance (entity
`{kind:'heartbeat', id:<heartbeatId>}`, `severityBasis` naming `heartbeat`) rather than falling
through to the legacy `cloudwatch` default — research.md R8.

`lastSweepAt`/`sweepStale` are read from the shared `KV_STORE` stamp (research.md R6) — NOT from
`GET /health/jobs`, which is process-local and cannot answer for a process that never runs this
job itself. `openSilenceIncidents` is a tenant-scoped SQL read under the caller's own RLS session
(no SECURITY DEFINER needed for this one, unlike the sweep's own cross-tenant enumeration).

## Shared invariant test

A test asserting the full lifecycle in order, run against the real `TriggersService` (not a mock —
this feature adds no new dedup logic of its own to test in isolation, so the value is in proving
the *composition* holds): (1) heartbeat silent past interval+grace → sweep → exactly one incident
carrying `externalRef: {system:'heartbeat', id: <heartbeatId>}`, AND (M1 regression, senior design
review) that incident's `severity.proposed` payload carries real heartbeat provenance — entity
`{kind:'heartbeat', id:<heartbeatId>}`, `severityBasis` containing `'heartbeat'` — and NEVER the
substring `cloudwatch` anywhere in `severityBasis`; (2) sweep runs again while still silent (same
anchor) → still exactly one incident, zero new timeline entries (a true replay no-op); (3) a ping
lands → `trigger.recovered` appended, incident status unchanged; (4) heartbeat goes silent again in
the same still-open incident (never closed) → still no second incident, a `trigger.repeated` entry
appended instead (new anchor, same open episode — data-model.md's corrected description); (5) a
human closes the incident, heartbeat goes silent again later (new anchor) → a genuinely new, second
incident opens, because `decideForExternalRef` finds no OPEN incident for this `externalRef.id`
once the prior one is closed/resolved — not because the deliveryId itself changed (that changes on
every recovery regardless of whether the old incident stays open); (6) cross-tenant: two different
tenants' simultaneously-silent heartbeats produce two incidents, each visible only in its own
tenant; (7) `GET /o/:slug/heartbeat-sweep/coverage` reports `sweepStale: false` after a real sweep
pass and `sweepStale: true` when the KV stamp is missing or stale; (8) a request to
`GET /o/:slug/heartbeats/coverage` (the OLD, now-wrong path under sibling story #224's controller)
is NOT confused with this endpoint — it 404s as an unknown heartbeat name, proving the route
collision S1 fixed cannot recur silently.
