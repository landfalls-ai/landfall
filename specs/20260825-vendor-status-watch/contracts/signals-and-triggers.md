# Contract: Signal Plugin + Trigger Additions

**Updated 2026-09-10** after the mandatory senior design review (M1-M4, S1, S3, S4 below) — see
plan.md's "Design review resolutions" section for the full rationale of each change from the
original draft.

## `VendorStatusSourceFactory` / `VendorStatusSourcePlugin` (`libs/signals/src/plugins/vendor-status/`)

```ts
// store-port.ts (S1) — lib-side, no Prisma import (this lib never imports core-api).
export interface VendorStatusWatchedProviderRow {
  provider: VendorStatusProvider;
  responseLevel: 'notify' | 'auto-incident';
  enabled: boolean;
}
export interface VendorAdvisoryRow {
  provider: VendorStatusProvider;
  providerAdvisoryId: string;
  title: string;
  impact: string;
  providerStatus: string;
  affectedComponents: Array<{ id: string; name: string; status: string }>;
  url: string;
  publishedAt: string;
  providerUpdatedAt: string;
  resolvedAt: string | null;
}
export interface VendorStatusStorePort {
  listWatchedProviders(tenantId: string): Promise<VendorStatusWatchedProviderRow[]>;
  /** Open advisories (resolvedAt IS NULL) for one provider, or every watched provider when omitted. */
  listOpenAdvisories(tenantId: string, provider?: VendorStatusProvider): Promise<VendorAdvisoryRow[]>;
}
```

```ts
// factory.ts (`libs/signals/src/plugins/factory.ts` gains ONE new optional field, S1):
export interface FactoryDeps {
  // ...existing fields unchanged...
  /** vendor-status (this feature): the first plugin reading Postgres directly rather than a
   * vendor API. Absent means the plugin refuses SourceConfigError('invalid-config', …) the same
   * way any other factory refuses a missing dependency. */
  vendorStatusStore?: VendorStatusStorePort;
}
```

```ts
export class VendorStatusSourceFactory implements SourcePluginFactory<VendorStatusPluginConfig> {
  readonly sourceId = 'vendor-status';
  readonly integrationId = 'vendor-status';
  readonly proxyKey = 'vendor-status';
  readonly credentialSchema = z.object({}).passthrough(); // no credential — public data (research.md R3)

  create(config: VendorStatusPluginConfig): SourcePlugin { return new VendorStatusSourcePlugin(config); }
  buildFrom(_config: Record<string, unknown>, _secrets: Record<string, string>, deps: FactoryDeps): SourcePlugin {
    if (!deps.vendorStatusStore) {
      throw new SourceConfigError('invalid-config', 'vendor-status: no store dependency wired');
    }
    return this.create({ store: deps.vendorStatusStore });
  }
}

export interface VendorStatusSourcePlugin extends SourcePlugin {
  readonly source: 'vendor-status';
  operations(): OperationDescriptor[]; // all three below, kind: 'changes' (research.md R3)
  invoke(operation: string, params: Record<string, unknown>, ctx: TenantContext): Promise<RawResult>;
}
```

Registered unconditionally in `defaultSourceFactories()`
(`libs/signals/src/registry/default-factories.ts`) alongside the existing twelve — harmless when
no tenant has a connection, exactly like `FakeSourceFactory`/`RemoteSourceFactory` (research.md
R3). Core-api's `TenantSignalsModule` registers the same factory explicitly (mirroring every other
source) and wires `VendorStatusReadStoreService` (Prisma-backed, depends only on
`PrismaService`/`withTenant` — no dependency on `TriggersModule`, so no module cycle with the full
`VendorStatusModule`) into `TenantCredentialResolver.deps().vendorStatusStore` (S1).

### Operations (all `kind: 'changes'`, no capability-interface wrapper needed)

| Operation | Params | Returns (`RawResult.raw`) |
|---|---|---|
| `listWatchedProviders` | `{}` | This tenant's `vendor_watch_subscriptions` rows (provider, responseLevel, enabled) |
| `getProviderStatus` | `{ provider: VendorStatusProvider }` | Open `vendor_advisories` rows for that provider, verbatim; `partial: true`/`error` if the tenant has no enabled subscription for it (`not-watched`) |
| `listOpenAdvisories` | `{}` | Open `vendor_advisories` rows across every provider this tenant watches |

Every operation is a plain read against Postgres via `ctx.tenantId` (no external call at
invoke-time — the poller, not the agent's query, is what talks to the vendor) — so an agent
querying this during an unrelated investigation costs nothing beyond a tenant-scoped SELECT
(FR-018's "reachable... during any investigation" is cheap by construction).

**S3**: the `vendor-status-watch` `FlagsService` entitlement gate is checked in
`TenantCredentialResolver.resolve()` — NOT here, and NOT in `listFor`/`buildFrom` (see
data-model.md §6 for why those two cannot correctly gate this). A disabled flag makes `resolve()`
return a new `RefusedSource` status, `'not-entitled'` (widening that union alongside
`not-configured`/`ambiguous`/`unknown-connection`/`unknown-source`/`invalid-config`/
`unknown-account`/`not-installed`), so an agent invoking `vendor-status` directly (bypassing the
catalog listing) is refused too, distinguishably from every other refusal reason.

## `TriggerSource` vocabulary (`libs/contracts/src/trigger-sources.ts`)

```diff
-export const INTERNAL_TRIGGER_SOURCES = ['manual', 'edge-investigation'] as const;
+export const INTERNAL_TRIGGER_SOURCES = ['manual', 'edge-investigation', 'vendor-status'] as const;
```

`vendor-status` joins as an INTERNAL source, not a `TRIGGER_PROVIDER_ID` — it has no inbound
webhook auth mode and is never a candidate for `TriggerProviderRegistry.detect()` (research.md
R2). The registry/closed-vocabulary test in `libs/contracts/test/trigger-events.spec.ts` is
updated in the same change to expect the widened list.

## `IngestPath` / `IncidentTriggeredPayloadSchema.ingest` — new member `'internal'`, not `'vendor-status'` (M4)

```diff
 export type IngestPath =
   | 'token' | 'session' | 'sns' | 'pagerduty' | 'opsgenie' | 'github' | 'alertmanager' | 'buzz'
-  | 'grafana';
+  | 'grafana'
+  // This feature (M4, senior design review): which CREDENTIAL PATH admitted the trigger, not
+  // which source it came from (that is `normalized.source`, already 'vendor-status'). A
+  // background poller inside Landfall has no credential path at all — unlike `manual`/
+  // `edge-investigation`, which both stamp 'session' because a human's own session admitted
+  // them. 'internal' is reusable by any future poller-originated internal source without
+  // inventing a new member each time.
+  | 'internal';
```

```diff
-ingest: z.enum(['token', 'session', 'sns', 'pagerduty', 'opsgenie', 'github', 'alertmanager', 'buzz', 'grafana']),
+ingest: z.enum(['token', 'session', 'sns', 'pagerduty', 'opsgenie', 'github', 'alertmanager', 'buzz', 'grafana', 'internal']),
```

## `ExternalTriggerRef` for this feature (M3 — ALL of `system`/`id`/`deliveryId` are required)

```ts
{
  system: 'vendor-status',
  id: `${provider}:${providerAdvisoryId}`,                                  // ATTACH identity
  deliveryId: `${provider}:${providerAdvisoryId}:${providerUpdatedAtIso}`,  // REPLAY identity (M3)
}
```

`deliveryId` folds in the advisory's own `provider_updated_at`: an unchanged re-poll produces the
identical delivery id, so `decideForExternalRef`'s replay check is a true no-op; a genuine vendor
update (new `provider_updated_at`) is a NEW delivery id, correctly recorded as a repeat/recovery
rather than silently swallowed. `NormalizedTrigger.deliveryIdSource = 'provider'` (M3) — this is a
provider-supplied fact (the vendor's own timestamp), not content this code derived, so the replay
check actually runs (`deliveryIdSource === 'provider'` gates it, `triggers.service.ts:445`).

## `TriggersService.ingestVendorStatus` (`apps/core-api/src/triggers/triggers.service.ts`) — M2

The original draft called `ingest()` directly, which unconditionally opens a new incident with no
dedup lookup — `decideForExternalRef`'s open/attach/repeat/recovery decision lives ONLY inside the
private `ingestIdentityBearing`, which `ingest()` never calls. Fixed to route through the same core
every other identity-bearing source uses:

```ts
/**
 * Seed an incident from the vendor-status poller's own match decision (this feature, M2 fix).
 * `normalized.externalRef`/`deliveryIdSource`/`kind` are set by the poller before calling this
 * (M3) — the SAME `ingestIdentityBearing` decision every other identity-bearing source
 * (ingestAutomated/ingestBuzz/ingestGrafana) already funnels through: a still-open advisory's
 * re-poll attaches or replays instead of reopening, and a `kind: 'recovery'` delivery (the
 * vendor's own "resolved" update) appends `trigger.recovered` on the open room without touching
 * incident status — no new decision logic, none needed.
 *
 * `ingestIdentityBearing` is a private method of THIS class; `ingestVendorStatus` is a new method
 * on the SAME class, so calling it needs no visibility change — TypeScript privacy is class-scoped.
 */
async ingestVendorStatus(
  normalized: NormalizedTrigger,
  org: TriggerOrg,
): Promise<TriggerResult> {
  return this.ingestIdentityBearing(normalized, org, 'internal');
}
```

The poller builds `normalized` with:
- `source: 'vendor-status'`
- `externalRef`: per the M3 section above
- `deliveryIdSource: 'provider'`
- `kind: 'trigger'` for an open/still-open advisory match, `'recovery'` for a `resolved` status
  update on an advisory that already produced a match
- `severityHints.priority`: the advisory's own `impact` verbatim (`'critical'|'major'|'minor'|'none'`)
- `entityHints: [architectureElementId]`: the matched element's id, read directly by `resolve.ts`'s
  vendor-status branch (N1 — no generic hint-parsing helper, since the entity is already known from
  the match)
- `title`: names the dependency and states "external" (FR-013), e.g. `"External dependency
  disruption: Cloudflare CDN (cloudflare)"`

## Severity + entity resolution (`apps/core-api/src/triggers/resolve.ts`) — N1 fix

```diff
 if (trigger.source === 'edge-investigation') { ... }
+if (trigger.source === 'vendor-status') {
+  // vendor-status is a background poller, not a webhook TriggerProvider (no `auth`), so — like
+  // manual/edge-investigation above it — it is a third if-arm here, not a registry entry.
+  // Reads severityHints (set by the poller from the advisory's own impact), NEVER a nonexistent
+  // `trigger.payload.impact` (N1 — NormalizedTrigger has no `payload` field, only `rawPayload`).
+  const impact = trigger.severityHints.priority; // 'critical'|'major'|'minor'|'none'
+  const bySeverity: Record<string, string> = { critical: 'sev1', major: 'sev2', minor: 'sev3', none: 'sev4' };
+  const proposedSeverity = bySeverity[impact ?? ''] ?? 'sev3';
+  // The entity is already known from the match (architecture_element_id) — read directly off
+  // entityHints[0], never resolveEntityFromHints (that helper is for ARN/distribution-id
+  // inference, which does not apply here).
+  return {
+    entity: { kind: 'external_dependency', id: trigger.entityHints[0] },
+    proposedSeverity,
+    severityBasis: `vendor-status impact=${impact ?? 'unknown'}`,
+  };
+}
```

## `vendor_status.enriched` timeline event — DEFERRED TO V2 (S4)

The original FR-008 heuristic (cross-entity enrichment via a 60-minute downstream-service lookback)
is underspecified in ways that block a v1 implementation: `Incident` has no `entity` column (it is
buried in `incident.triggered.payload.entity`, needing a JSONB timeline query), "matches" between
an `EventEntityRef.id` and an element's `title`/`elementKey` has no defined algorithm
(exact/normalized/token/substring?), there is no tie-break for multiple qualifying incidents, and no
stated anchor timestamp for the window. Per the review's own suggested resolution: **v1 always
opens/attaches by `externalRef` only** (the M2/R2 mechanism above); FR-008 and this event type move
to v2, tracked on issue #2029. This is also the conservative default SC-002 already prefers (two
incidents over one wrongly-merged one) — deferring costs nothing v1 needed.
