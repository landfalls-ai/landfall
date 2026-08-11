# Data Model: Withhold a Known-Failing Telemetry Source From the Investigator

No database schema change (no migration, no new column) — `StoredIntegration.lastHealthStatus`
already exists (`libs/integrations/src/config-store.ts:28`, feature 019d). This file documents
the one internal type this feature widens and the precedence rule that governs it.

## Widened type: `RefusedSource.status`

`apps/core-api/src/signals/tenant-credential-resolver.ts`:

```ts
// BEFORE
export interface RefusedSource {
  status:
    | 'not-configured'
    | 'ambiguous'
    | 'unknown-connection'
    | 'unknown-source'
    | 'invalid-config'
    | 'unknown-account';
  source: string;
  reason: string;
}

// AFTER — one new member, added at the end so any exhaustive switch that
// doesn't already have a default arm fails to compile until updated (the
// desired outcome — every existing consumer must consciously decide how to
// handle the new case, not silently fall through).
export interface RefusedSource {
  status:
    | 'not-configured'
    | 'ambiguous'
    | 'unknown-connection'
    | 'unknown-source'
    | 'invalid-config'
    | 'unknown-account'
    | 'unhealthy';
  source: string;
  reason: string;
}
```

`SourceResolution = ResolvedSource | RefusedSource` is unchanged in shape — this is purely a
widened discriminant.

## Precedence rule (pure, inside `TenantCredentialResolver.build()`)

Given a connection has already resolved to exactly one `connectionId` (via the unchanged
`resolveConnection`) and its full stored entry has been read (`store.get()`):

1. If `entry.lastHealthStatus === 'failed'` → refuse:
   `{ status: 'unhealthy', source, reason: 'unhealthy: connection "{connectionId}"'s last health check failed — credentials may have been revoked, rotated, or expired' }`.
   This check runs **before** `buildRegistry()` — no AWS STS / Datadog / Coralogix API client is
   constructed or called for a connection already known to be broken (a side-effect efficiency
   gain, not just a correctness fix).
2. Otherwise (status is `'connected'`, or absent/`undefined` — never checked) → proceed to
   `buildRegistry()` exactly as today. Staleness (how long ago `lastHealthCheckAt` was) is never
   consulted here — only the pass/fail outcome itself.

This exactly mirrors sibling story #327's `data-model.md` precedence table for the UI badge
(`failed` demotes regardless of freshness; `stale`/`never` do not) — the same underlying fact
(`lastHealthStatus`) now gates two independent consumers (a UI badge, and this feature's
capability admission) via the same simple rule, read from the same field, computed nowhere else.

## `configuredSources()`'s equivalent check

Same rule, applied where `configuredSources()` already has an `'ok'` `ConnectionResolution` and
the full `stored` list in scope (`tenant-credential-resolver.ts:190-204`): after
`resolveConnection` returns `{status: 'ok', connectionId}`, look up that `connectionId`'s row in
the already-fetched `stored` array and only push the source onto the result if that row's
`lastHealthStatus !== 'failed'`.

## `live-data.ts`'s gate (User Story 3)

No new type here — `buildLiveDataPorts`'s `query()`/`discover()` gain a lookup that returns the
richer `SourceResolution` (via a new thin passthrough, `SignalsService.resolveSource()` →
`TenantPluginRegistry` → `TenantCredentialResolver.resolve()`) instead of today's boolean
`offers()`. The branching is:

```ts
if (resolution.status === 'ok') { /* proceed exactly as today */ }
else if (resolution.status === 'unhealthy') {
  return { error: resolution.reason }; // the new, distinguishable message
}
else {
  return { error: `not-configured: this organization has no "${source}" connection` }; // UNCHANGED, byte-identical
}
```

Every existing pinned literal-string test (`not-configured`/`ambiguous`/`invalid-config`/
`unknown-connection` all currently collapse to the same generic string) keeps passing unmodified
— only the new `unhealthy` branch produces different text, because it did not exist before this
feature.
