# Contract: Vendor Status Watch HTTP API

New controller `apps/core-api/src/vendor-status/vendor-status.controller.ts`, mounted under
`/o/:slug/vendor-status`, same guard chain as the Architecture Map's own controller
(`SessionAuthGuard, PoliciesGuard`, `apps/core-api/src/architecture-map/
architecture-map.controller.ts:1-20` — read directly as the precedent for this feature's read AND
write routes, since both are org-config-shaped, `:slug`-scoped surfaces):

```ts
@Controller('o/:slug/vendor-status')
@UseGuards(SessionAuthGuard, PoliciesGuard)
export class VendorStatusController { ... }
```

- Every mutating route: `@RequirePermission('admin', { objectType: 'organization', param: 'slug' })`
  (FR-002/FR-010 — "an admin configuring the feature").
- Every read route: `@RequirePermission('member', { objectType: 'organization', param: 'slug' })`.
- Every route additionally requires the `vendor-status-watch` flag
  (`FlagsService.isEnabled`, research.md R5) — mutating routes refuse `402` with
  `{ error: 'plan_upgrade_required', feature: 'vendor-status-watch' }` (mirrors
  `EntitlementsGuard`'s existing refusal shape without reusing its `:slug`-bound
  `EntitlementKey` union, research.md R5); read routes for the **provider catalog** (below) stay
  open regardless of the flag — US5 scenario 1 requires the capability to be "visible and
  explained... rather than hidden" even without the entitlement.
- Every route audited automatically by the global `AuditInterceptor` — no per-route audit call,
  same as Architecture Map's controller.

## `GET /o/:slug/vendor-status/providers`

No entitlement gate (US5 scenario 1). Returns the code-level `VENDOR_STATUS_PROVIDERS` catalog
plus, for a caller with the entitlement, this org's current subscription state:

```ts
{
  providers: Array<{
    provider: VendorStatusProvider;
    displayName: string;
    entitled: boolean;             // this org's FlagsService result, so the UI can show "upgrade to enable"
    subscription: null | {
      responseLevel: 'notify' | 'auto-incident';
      severityThreshold: string | null;
      enabled: boolean;
    };
    // S5 (senior design review): a blind watch MUST NOT appear healthy — surfaced, never hidden.
    // Sourced verbatim from vendor_provider_health (data-model.md §2/§8), present regardless of
    // whether this org is entitled or subscribed (it is a fact about Landfall's own watch, not a
    // customer resource).
    health: {
      lastSuccessAt: string | null;
      blindSince: string | null;       // set once consecutiveFailures crosses 3 (~15 min, SC-007)
      consecutiveFailures: number;
    };
  }>;
}
```

## `PUT /o/:slug/vendor-status/providers/:provider`

Admin + entitlement gated. Body:

```ts
{ responseLevel: 'notify' | 'auto-incident'; severityThreshold?: string; enabled?: boolean }
```

Upserts one `vendor_watch_subscriptions` row (unique on `(tenant_id, provider)`,
data-model.md §3). `responseLevel` is REQUIRED on create (FR-011's "notify, not auto-open" default
is enforced by the web form defaulting to `'notify'`, not by a silently-applied server default,
per the acceptance scenario's own wording — "absent configuration" means no row exists at all, not
an implicit choice inside one). On the FIRST row for this tenant, also provisions the
`integration_configs` connection (research.md R3, data-model.md §3 side effect) inside the same
transaction. Audited as `vendor_status.watch.subscribed` / `.updated`.

## `DELETE /o/:slug/vendor-status/providers/:provider`

Admin + entitlement gated. Sets `enabled = false` (does not delete the row — audit trail parity
with `source_installs`). Audited as `vendor_status.watch.unsubscribed`. Does not retract the
`integration_configs` connection (data-model.md §3).

## `GET /o/:slug/vendor-status/matches?outcome=notified`

Member + entitlement gated. Lists `vendor_status_matches` rows for this tenant (default filter:
`outcome = 'notified'`, i.e. the FR-012 "one action to declare" inbox), each carrying the advisory
summary, the matched element's title/confidence, and the match reasoning (FR-009/SC-003):

```ts
{
  matches: Array<{
    id: string;
    provider: VendorStatusProvider;
    advisoryTitle: string;
    advisoryUrl: string;
    impact: string;
    matchedElementTitle: string;
    elementConfidence: 'established' | 'unconfirmed';
    matchReasoning: string;
    outcome: 'notified' | 'incident-opened' | 'incident-attached' | 'incident-enriched' | 'ignored-recovery-no-open-match';
    incidentId: string | null;
    createdAt: string;
  }>;
}
```

## `POST /o/:slug/vendor-status/matches/:id/declare`

Admin OR member (declaring an incident is already a normal member action elsewhere in the
product — this is not a more privileged action than that) + entitlement gated. Only valid when
`outcome = 'notified'`. Calls `TriggersService.ingestVendorStatus(...)` (research.md R2) with the
same `NormalizedTrigger` the poller would have built automatically for an `auto-incident`
subscription, records `notified_declared_by_user_id`, updates `outcome` to `'incident-opened'` (or
`'incident-attached'` if `decideForExternalRef` finds an existing open room — R2), and returns the
same `TriggerResult` shape every other trigger surface returns. Audited as
`vendor_status.match.declared`.

## Not exposed over HTTP

- The poller's own ingest path (`TriggersService.ingestVendorStatus`) is called in-process by
  `VendorStatusPollJob` — there is no inbound webhook route for this feature (research.md R2); it
  is the one integration Definition-of-Done item 3 satisfies WITHOUT a `POST /triggers/:id` route,
  because the "signal" originates inside Landfall's own poller, not from an external caller. The
  docs site's "Triggering Integrations" subsection for this feature documents that the trigger is
  automatic once a watch is configured with `response_level: 'auto-incident'`, rather than
  documenting a webhook payload to paste into a third party — a first for this docs area, called
  out explicitly rather than silently deviating from the pattern.
- The vendor-status signal plugin's three operations (`listWatchedProviders`, `getProviderStatus`,
  `listOpenAdvisories`) are reached exclusively through the existing `get_signal_catalog`/
  `query_signals` MCP surface (`libs/mcp-gateway`), never a dedicated REST route — this is the
  point of FR-018 (no provider-specific agent tooling).
