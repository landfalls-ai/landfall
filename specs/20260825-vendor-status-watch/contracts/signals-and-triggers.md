# Contract: Signal Plugin + Trigger Additions

## `VendorStatusSourceFactory` / `VendorStatusSourcePlugin` (`libs/signals/src/plugins/vendor-status/`)

```ts
export class VendorStatusSourceFactory implements SourcePluginFactory<VendorStatusPluginConfig> {
  readonly sourceId = 'vendor-status';
  readonly integrationId = 'vendor-status';
  readonly proxyKey = 'vendor-status';
  readonly credentialSchema = z.object({}).passthrough(); // no credential — public data (research.md R3)

  create(config: VendorStatusPluginConfig): SourcePlugin { return new VendorStatusSourcePlugin(config); }
  buildFrom(_config: Record<string, unknown>, _secrets: Record<string, string>, deps: FactoryDeps): SourcePlugin {
    return this.create({ store: deps.vendorStatusStore }); // read-through to vendor_advisories/vendor_watch_subscriptions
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
R3).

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

## `TriggerSource` vocabulary (`libs/contracts/src/trigger-sources.ts`)

```diff
-export const INTERNAL_TRIGGER_SOURCES = ['manual', 'edge-investigation'] as const;
+export const INTERNAL_TRIGGER_SOURCES = ['manual', 'edge-investigation', 'vendor-status'] as const;
```

`vendor-status` joins as an INTERNAL source, not a `TRIGGER_PROVIDER_ID` — it has no inbound
webhook auth mode and is never a candidate for `TriggerProviderRegistry.detect()` (research.md
R2). The registry/closed-vocabulary test in `libs/contracts/test/trigger-events.spec.ts` is
updated in the same change to expect the widened list.

## `TriggersService.ingestVendorStatus` (`apps/core-api/src/triggers/triggers.service.ts`)

```ts
/**
 * Seed an incident from the vendor-status poller's own match decision (this feature). Called
 * directly by VendorStatusPollJob's per-org processing step — there is no inbound HTTP call to
 * verify, unlike every other ingestX method (research.md R2). Same ingest() core as
 * ingestPagerDuty/ingestGithub: same incident creation, same seed-event pair with provenance,
 * same audit entry, with the externalRef this feature's own decideForExternalRef lookup uses to
 * attach a provider's later updates to the same room (FR-007) instead of opening a second one.
 */
async ingestVendorStatus(
  normalized: NormalizedTrigger,
  org: TriggerOrg,
  externalRef: ExternalTriggerRef, // { system: 'vendor-status', id: '<provider>:<providerAdvisoryId>' }
): Promise<TriggerResult> {
  return this.ingest(normalized, org, 'vendor-status', 'vendor-status', true, externalRef);
}
```

## Severity resolution (`apps/core-api/src/triggers/resolve.ts`)

```diff
 if (trigger.source === 'edge-investigation') { ... }
+if (trigger.source === 'vendor-status') {
+  // Advisory impact -> severity, same shape as the manual/edge-investigation branches this
+  // file already special-cases by source name (research.md R2).
+  return mapVendorImpactToSeverity(trigger.payload.impact); // 'critical'->sev1, 'major'->sev2, 'minor'->sev3, 'none'->sev4
+}
```

## New timeline event: `vendor_status.enriched` (`libs/contracts/src/trigger-events.ts`)

```ts
export const TRIGGER_EVENT_TYPES = {
  // ...existing...
  /**
   * FR-008 v1 heuristic (research.md R2): a vendor advisory matched a dependency whose
   * downstream service already has an OPEN incident (opened within a 60-minute lookback).
   * Appended to that incident instead of opening a competing one. Never changes status or
   * severity — same constraint as trigger.repeated/trigger.recovered.
   */
  VENDOR_STATUS_ENRICHED: 'vendor_status.enriched',
} as const;
```

Payload: `{ advisoryId, provider, externalRef, matchedElementId, occurredAt, message }`. Actor:
system.
