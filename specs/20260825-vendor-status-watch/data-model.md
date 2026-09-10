# Data Model: Vendor Status Watch

**Feature**: `specs/20260825-vendor-status-watch/spec.md` | **Date**: 2026-09-10 | Migration:
`0060_vendor_status_watch` (next after `0059_architecture_map`, verified against
`libs/persistence/prisma/migrations/` on this worktree's HEAD).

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
  advisory content, identical regardless of who reads it (same class of non-tenant reference data
  as the `organizations` table's own root status, or the `VENDOR_STATUS_PROVIDERS` code registry,
  just persisted because it needs polling history and re-poll diffing). `landfall_app` gets a
  plain `GRANT SELECT, INSERT, UPDATE` with no policy.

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
| `tenant_id` | uuid, FK `organizations(id) ON DELETE RESTRICT` | RLS key |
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
  `(tenant_id, 'vendor-status')` with empty `non_secrets`/no secret, so the `vendor-status` source
  plugin becomes resolvable for that tenant and appears in `get_signal_catalog`. Deleting a
  tenant's last subscription does NOT retract that connection (mirrors `source_installs`'
  "uninstall refused while a configured connection exists" caution in reverse — leaving read
  access to already-cached advisory data available is harmless and avoids a churny
  reconnect/disconnect cycle for an org toggling one provider at a time).

## 4. `vendor_status_matches` (new table — tenant-scoped, RLS)

The Match key entity: the recorded decision that an advisory intersects a mapped dependency,
including the reasoning (FR-009), and what happened as a result.

| Column | Type | Notes |
|---|---|---|
| `id` | uuid pk | |
| `tenant_id` | uuid, FK `organizations(id) ON DELETE RESTRICT` | RLS key |
| `advisory_id` | uuid, FK `vendor_advisories(id) ON DELETE RESTRICT` | |
| `architecture_element_id` | uuid, FK `architecture_elements(id) ON DELETE RESTRICT` | the matched `external_dependency` element |
| `element_confidence` | text | `MemoryConfidence` value copied from the element at match time (FR-006 — a later human correction to the element shouldn't rewrite history here) |
| `match_reasoning` | text | e.g. `"advisory component 'CDN/Cache' matched alias 'cdn' against element.title 'Cloudflare CDN'"` (FR-009) |
| `response_level` | text | copied from the subscription at match time |
| `outcome` | text | `'notified'` \| `'incident-opened'` \| `'incident-attached'` \| `'incident-enriched'` \| `'ignored-recovery-no-open-match'` |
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
- `ExternalTriggerRef` (existing shape, `libs/contracts/src/trigger-events.ts`) gains a new
  `system` value: `'vendor-status'`, `id: '<provider>:<providerAdvisoryId>'` (parallels the
  `datadog:alert:<id>` / `cloudwatch:<AlarmArn>` shapes already documented for the alert-dedup
  feature, research.md R2).
- A new timeline event type, `TRIGGER_EVENT_TYPES.VENDOR_STATUS_ENRICHED =
  'vendor_status.enriched'` (research.md R2's FR-008 heuristic), payload
  `{ advisoryId, provider, externalRef, matchedElementId, occurredAt, message }`. Actor: the
  system. Never changes status or severity — same constraints as `trigger.repeated`.
- `IncidentTriggeredPayload` (existing shape) carries the same fields every other source already
  supplies (`externalRef`, `source: 'vendor-status'`, `rawSummary`); no new payload fields needed
  beyond what R2's `NormalizedTrigger` construction fills in from the matched advisory + element
  (title names the dependency and states "external", per FR-013).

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

## Entity relationship summary

```text
organizations 1──* vendor_watch_subscriptions (tenant-scoped)
vendor_advisories (global) *──* architecture_elements (tenant-scoped)   [via vendor_status_matches]
vendor_status_matches: tenant_id, advisory_id → vendor_advisories, architecture_element_id → architecture_elements
vendor_status_matches.incident_id → incidents (existing table, no FK added — incidents already
  tolerate a soft reference via externalRef the way every other trigger source does)
```
