# Data Model: Vendor Status Watch

**Feature**: `specs/20260825-vendor-status-watch/spec.md` | **Date**: 2026-09-10 | Migration:
`0061_vendor_status_watch` (renumbered from `0060` during the 2026-09-10 rebase onto
`origin/dev` — PR #2203/epic #639 landed `0060_incident_category` first; next-available is
now `0061`).

## 0. Code-level registry (not a table)

`VENDOR_STATUS_PROVIDERS` (new file, `libs/contracts/src/vendor-status-providers.ts`), a closed
vocabulary mirroring `TRIGGER_PROVIDER_IDS`'s shape (research.md R2, R4):

```ts
export const VENDOR_STATUS_PROVIDERS = ['cloudflare', 'datadog', 'github', 'stripe'] as const;
export type VendorStatusProvider = (typeof VENDOR_STATUS_PROVIDERS)[number];

export const VENDOR_STATUS_PROVIDER_CONFIG: Record<VendorStatusProvider, {
  displayName: string;
  statuspageBaseUrl: string; // e.g. https://www.cloudflarestatus.com
  aliases: string[]; // matched against ArchitectureElement.title/elementKey/summary (R8)
}> = { /* four entries */ };
```

A registry test (mirroring `libs/contracts/test/trigger-events.spec.ts`'s closed-vocabulary
assertion) checks every `VENDOR_STATUS_PROVIDERS` entry has a `VENDOR_STATUS_PROVIDER_CONFIG`
entry and vice versa. Adding a fifth Statuspage.io-hosted vendor is a one-entry addition here plus
a fixture file (Definition-of-Done item 5); it never touches the tables below.

## 1. `vendor_advisories` (new table — global, NOT tenant-scoped, no RLS)

The provider-level cache of published disruptions. One row per `(provider,
provider_advisory_id)`, shared across every tenant watching that provider — the data is public and
identical for all of them (Watched Provider + Vendor Advisory key entities).

| Column | Type | Notes |
|---|---|---|
| `id` | uuid pk, `uuid_generate_v7()` | |
| `provider` | text | one of `VENDOR_STATUS_PROVIDERS`, no FK (code-level vocabulary) |
| `provider_advisory_id` | text | the vendor's own incident id (Statuspage.io `incidents[].id`) |
| `title` | text | |
| `impact` | text | vendor's own scale verbatim (`critical`\|`major`\|`minor`\|`none`) |
| `provider_status` | text | vendor's own status verbatim (`investigating`\|`identified`\| `monitoring`\|`resolved`) |
| `affected_components` | jsonb | `[{id, name, status}]`, verbatim from `components[]` |
| `url` | text | the advisory's `shortlink` |
| `published_at` | timestamptz | provider's `created_at` |
| `provider_updated_at` | timestamptz | provider's own `updated_at`, used to detect a new update on re-poll |
| `resolved_at` | timestamptz? | provider's `resolved_at`, null while open |
| `raw_payload` | jsonb | the full incident object, verbatim (constitution v2.2.0: raw on the wire) |
| `fetched_at` | timestamptz | when Landfall's own poll read this |
| `created_at` / `updated_at` | timestamptz | |

- Unique `(provider, provider_advisory_id)`.
- Index `(provider, resolved_at)` — the poller's "still open" scan.
- Index `(provider, provider_updated_at)` — detecting whether a re-poll changed anything before
  doing any per-tenant matching work.
- **No RLS**: this table carries no tenant data — every column is the vendor's own public
  advisory content, identical regardless of who reads it (the same class of non-tenant reference
  data as the `VENDOR_STATUS_PROVIDERS` code registry, just persisted because it needs polling
  history and re-poll diffing). `landfall_app` gets a plain `GRANT SELECT, INSERT, UPDATE` with no
  policy.

## 1a. `landfall_list_vendor_status_watch_tenant_ids()` (SECURITY DEFINER function, not a table)

**M1 (senior design review, 2026-09-10)**: `background-worker` connects as `landfall_app` with RLS
FORCED and no `app.tenant_id` set — a bare `SELECT DISTINCT tenant_id FROM
vendor_watch_subscriptions` from `VendorStatusPollJob` would return zero rows for every tenant,
always, exactly the failure mode `landfall_list_stalled_architecture_source_tenant_ids`
(`0059_architecture_map/migration.sql:251`) exists to prevent for the architecture-ingest recovery
sweep. This feature adds the identical shape:

```sql
CREATE OR REPLACE FUNCTION "landfall_list_vendor_status_watch_tenant_ids"()
  RETURNS TABLE(tenant_id uuid)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public
AS $$
  SELECT DISTINCT tenant_id FROM vendor_watch_subscriptions WHERE enabled = true;
$$;

GRANT EXECUTE ON FUNCTION "landfall_list_vendor_status_watch_tenant_ids"() TO "landfall_app";
```

Runs as owner (bypasses FORCE RLS) so `background-worker` can enumerate which tenants have an
enabled watch before re-entering RLS via `withTenant` per tenant for the actual match/ingest work.
Exposes only `tenant_id`, never row data. Integration tests apply schema via `prisma db push`,
which never runs migration SQL — `VendorStatusPollJob` mirrors
`ArchitectureIngestRecoverySweep.sweep()`'s own tolerance: the raw query is wrapped in try/catch,
logged at debug on failure, and the cycle no-ops rather than throwing.

## 2. `vendor_provider_health` (new table — global, NOT tenant-scoped, no RLS)

FR-003/SC-007's "gone blind" tracking. One row per provider.

| Column | Type | Notes |
|---|---|---|
| `provider` | text pk | one of `VENDOR_STATUS_PROVIDERS` |
| `last_success_at` | timestamptz? | |
| `last_attempt_at` | timestamptz | |
| `consecutive_failures` | int, default 0 | reset to 0 on a successful poll |
| `last_error` | text? | |
| `blind_since` | timestamptz? | set when `consecutive_failures` first crosses 3; cleared on recovery |

`VendorStatusPollJob` (research.md R6) upserts this row every cycle for every provider it
attempted, whether or not any tenant currently watches it (so "detect blindness" doesn't depend on
subscription state — FR-003 is about the watch itself, not a customer's exposure to it).

## 3. `vendor_watch_subscriptions` (new table — tenant-scoped, RLS)

The Watch Subscription key entity: one organization's decision to watch a provider (FR-002) and
its configured response (FR-010).

| Column | Type | Notes |
|---|---|---|
| `id` | uuid pk | |
| `tenant_id` | uuid, FK `organizations(id) ON DELETE CASCADE` | RLS key (S6: matches `0059_architecture_map`'s convention for a tenant table with no independent reason to block an org's deletion) |
| `provider` | text | one of `VENDOR_STATUS_PROVIDERS` |
| `response_level` | text | `'notify'` \| `'auto-incident'` (FR-011 default is `'notify'` — enforced at the API layer, not a DB default, so a row is never silently written without an explicit choice) |
| `severity_threshold` | text? | one of the advisory `impact` values; meaningful only when `response_level = 'auto-incident'` (FR-010) |
| `enabled` | boolean, default `true` | disable without deleting (audit trail parity with `source_installs`) |
| `changed_by` | text | user sub |
| `changed_at` | timestamptz | |
| `created_at` / `updated_at` | timestamptz | |

- Unique `(tenant_id, provider)`.
- RLS: identical `tenant_isolation` policy to every other tenant table (copied from `0056`/`0057`
  verbatim — `ENABLE ROW LEVEL SECURITY`, `FORCE ROW LEVEL SECURITY`, `USING`/`WITH CHECK` on
  `tenant_id = current_setting('app.tenant_id', true)::uuid`).
- Audit: `vendor_status.watch.subscribed` / `.updated` / `.unsubscribed`, metadata
  `{provider, responseLevel, severityThreshold, before, after}` — same shape as
  `marketplace.source.installed`.
- **Side effect on first row for a tenant** (research.md R3): creating a tenant's first
  `vendor_watch_subscriptions` row also creates (idempotently) one `integration_configs` row for
  `(tenant_id, 'vendor-status')` with `configured: true` and empty `non_secrets: {}`/no secret keys
  (S2 — `configured: true` is the field `tenant-credential-resolver.ts:275-289`'s whole catalog
  path keys on; a `configured: false` row would make the source resolve `not-configured` despite
  the subscription existing), so the `vendor-status` source plugin becomes resolvable for that
  tenant and appears in `get_signal_catalog`. This requires `VendorStatusIntegrationAdapter`
  (S2, plan.md) to be registered in `IntegrationsService`'s adapter registry — otherwise
  `SourceInstallService`'s marketplace catalog has no entry for `vendor-status` at all and
  `assertSource` would 404 an install/uninstall call against it (the source stays
  default-installed per research.md R3, so this only matters for the catalog listing, not for
  gating). Deleting a tenant's last subscription does NOT retract that connection (mirrors
  `source_installs`' "uninstall refused while a configured connection exists" caution in reverse —
  leaving read access to already-cached advisory data available is harmless and avoids a churny
  reconnect/disconnect cycle for an org toggling one provider at a time).

## 4. `vendor_status_matches` (new table — tenant-scoped, RLS)

The Match key entity: the recorded decision that an advisory intersects a mapped dependency,
including the reasoning (FR-009), and what happened as a result.

| Column | Type | Notes |
|---|---|---|
| `id` | uuid pk | |
| `tenant_id` | uuid, FK `organizations(id) ON DELETE CASCADE` | RLS key (S6) |
| `advisory_id` | uuid, FK `vendor_advisories(id) ON DELETE RESTRICT` | global table, no cascade convention to match — RESTRICT is the conservative default |
| `architecture_element_id` | uuid, FK `architecture_elements(id) ON DELETE CASCADE` | the matched `external_dependency` element (S6: matches `0059_architecture_map`'s own `ON DELETE CASCADE` for every FK onto `architecture_elements`) |
| `element_confidence` | text | `MemoryConfidence` value copied from the element at match time (FR-006 — a later human correction to the element shouldn't rewrite history here) |
| `match_reasoning` | text | e.g. `"advisory component 'CDN/Cache' matched alias 'cdn' against element.title 'Cloudflare CDN'"` (FR-009) |
| `response_level` | text | copied from the subscription at match time |
| `outcome` | text | `'notified'` \| `'incident-opened'` \| `'incident-attached'` \| `'incident-enriched'` \| `'ignored-recovery-no-open-match'` (S4: `'incident-enriched'` is v2, deferred with FR-008 — v1's `'incident-attached'` only ever means the ordinary `externalRef` open-or-attach decision, R2/M2, never an entity-overlap heuristic) |
| `incident_id` | uuid? | set when outcome opens/attaches/enriches an incident |
| `notified_declared_by_user_id` | uuid? | set once a `'notified'` match's "Declare incident" action is taken |
| `created_at` / `updated_at` | timestamptz | |

- Unique `(tenant_id, advisory_id, architecture_element_id)` — a re-poll of the same advisory
  against the same element updates this row (e.g. `'notified'` → `'incident-opened'` once a human
  declares it) rather than duplicating it, which is also how a provider's own updates to an
  already-matched advisory get reflected without re-running the whole matcher's explanation.
- Index `(tenant_id, outcome)` — the "notified, not yet declared" in-app list query (FR-012, R7).
- RLS: same `tenant_isolation` shape as `vendor_watch_subscriptions`.
- Audit: `vendor_status.match.recorded`, `vendor_status.match.declared` (when a human clicks
  "Declare incident" on a `notified` row).

## 5. Trigger contract additions (`libs/contracts`, no schema change — additive to existing types)

- `INTERNAL_TRIGGER_SOURCES` widened to `['manual', 'edge-investigation', 'vendor-status']`
  (`libs/contracts/src/trigger-sources.ts`); `TRIGGER_SOURCES` and the derived `TriggerSource`
  type follow automatically. The registry/closed-vocabulary test's expected list grows by one.
- `IncidentTriggeredPayloadSchema.ingest` (M4, `libs/contracts/src/trigger-events.ts`) widened to
  add **`'internal'`**, not `'vendor-status'` — see plan.md's M4 resolution for why: `ingest`
  documents which CREDENTIAL PATH admitted the trigger, and a background poller has none (unlike
  `manual`/`edge-investigation`, which both stamp `'session'`). `'internal'` is reusable by any
  future poller-originated internal source; `source: 'vendor-status'` still carries WHERE the
  trigger came from. `IngestPath` (`triggers.service.ts`) gains the same member.
- `ExternalTriggerRef` (existing shape, `libs/contracts/src/trigger-events.ts`, ALL of `system`,
  `id`, `deliveryId` required — M3, only `url` is optional): `system: 'vendor-status'`, `id:
  '<provider>:<providerAdvisoryId>'` (the ATTACH identity — parallels the `datadog:alert:<id>` /
  `cloudwatch:<AlarmArn>` shapes already documented for the alert-dedup feature, research.md R2),
  `deliveryId: '<provider>:<providerAdvisoryId>:<providerUpdatedAtIso>'` (the REPLAY identity — M3:
  folds in the vendor's own `updated_at`, so an unchanged re-poll is a true no-op and a genuine
  vendor update is a new delivery, correctly recorded as a repeat/recovery rather than silently
  swallowed). `NormalizedTrigger.deliveryIdSource = 'provider'` (M3) — this IS a provider-supplied
  identity (folded from `provider_updated_at`, not derived from arbitrary payload content), so the
  replay check actually runs.
- `vendor_status.enriched` (research.md R2's FR-008 heuristic) is **deferred to v2** (S4) — FR-008
  itself is marked `(v2, deferred)` in `spec.md`. v1 never attempts cross-entity enrichment; every
  match either attaches by identical `externalRef` (the ordinary M2/R2 mechanism) or opens fresh —
  the conservative default SC-002 already prefers. No new timeline event type ships with v1.
- `IncidentTriggeredPayload` (existing shape) carries the same fields every other source already
  supplies (`externalRef`, `source: 'vendor-status'`, `rawSummary`); no new payload fields needed
  beyond what R2's `NormalizedTrigger` construction fills in from the matched advisory + element
  (title names the dependency and states "external", per FR-013; `entityHints` encodes the matched
  `architecture_element_id` for `resolve.ts`'s vendor-status branch to read directly — N1: entity
  resolution for this source does NOT go through the generic ARN/distribution-id
  `resolveEntityFromHints` helper, since the entity is already known from the match, not inferred
  from hints).

## 6. Signal plugin shape (`libs/signals`, no schema change)

`VendorStatusSourcePlugin implements SourcePlugin` (kind: `'changes'`, research.md R3), operations:

- `listWatchedProviders()` — reads the caller's own `vendor_watch_subscriptions`.
- `getProviderStatus({ provider })` — the current open advisories for one provider from
  `vendor_advisories` (refuses `not-watched` if the tenant has no enabled subscription for it —
  FR-018 still reads "reachable... during any investigation," scoped to what the org has actually
  chosen to watch, consistent with FR-002's opt-in framing).
- `listOpenAdvisories()` — across all of the tenant's watched providers.

All three return the `vendor_advisories`/`vendor_watch_subscriptions` rows verbatim inside the
standard `RawResult` provenance envelope (constitution v2.2.0) — no normalized cross-provider
shape, consistent with every other plugin.

**S1**: this is the first `SourcePlugin` reading Postgres directly instead of calling a vendor API,
so it needs a new port rather than an invented `FactoryDeps` field: `VendorStatusStorePort`
(`libs/signals/src/plugins/vendor-status/store-port.ts`, lib-side, no Prisma import —
`listWatchedProviders(tenantId)`, `listOpenAdvisories(tenantId, provider?)`), plumbed through a new
optional `FactoryDeps.vendorStatusStore` field. Core-api's `VendorStatusReadStoreService`
(`apps/core-api/src/vendor-status/`, depends only on `PrismaService`/`withTenant`) implements it and
is wired into `TenantCredentialResolver.deps()`.

**S3**: the `vendor-status-watch` `FlagsService` gate (research.md R5) is checked inside
`TenantCredentialResolver.resolve()`, alongside the existing `not-installed` check (same ordering:
checked before the credential build even starts, same as the `not-installed` check that already
sits there) — NOT in `listFor`/`configuredSources` (catalog-listing
only, does not gate `invoke()`/tool dispatch) and NOT in `buildFrom` (no tenant id in its
signature, so it cannot gate). An agent naming `vendor-status` directly is refused the same way an
uninstalled source is refused, not merely omitted from the catalog.

## 7. Matcher scope (research.md R8, S6)

The matcher's candidate set is `listExternalDependencies(tenantId)` (a new
`ArchitectureMapService` method, plan.md, filtering `listActiveElements(tenantId)` to
`elementType = 'external_dependency' AND status = 'active'`) — a soft-deleted (`status='deleted'`)
or conflicted (`status='conflicted'`) element is never matched. `listActiveElements` already
excludes `'deleted'`/`'conflicted'` at the write-port level for its OWN callers, but this feature's
filter states the requirement explicitly rather than relying on that as an unstated side effect.

## 8. Health surfaced to the customer (S5)

`GET /o/:slug/vendor-status/providers` (contracts/http-api.md) includes, per provider, `health:
{lastSuccessAt, blindSince, consecutiveFailures}` sourced verbatim from `vendor_provider_health` —
FR-003's "MUST NOT appear healthy" is satisfied by SHOWING the dead-watch state in the response and
the web panel, not by omitting the field. The internal self-mon alerting path (research.md R6) for
the failure itself is unchanged and additional.

## Entity relationship summary

```text
organizations 1──* vendor_watch_subscriptions (tenant-scoped)
vendor_advisories (global) *──* architecture_elements (tenant-scoped)   [via vendor_status_matches]
vendor_status_matches: tenant_id, advisory_id → vendor_advisories, architecture_element_id → architecture_elements
vendor_status_matches.incident_id → incidents (existing table, no FK added — incidents already
  tolerate a soft reference via externalRef the way every other trigger source does)
```
