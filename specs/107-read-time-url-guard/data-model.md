# Phase 1 Data Model: Read-Time URL Guard for Fetch-Based Provider Paths

This feature adds **no new persisted entity, no migration, and no new timeline event type**. It changes behavior at two existing in-memory construction points. The "entities" below are type-level shapes, not database tables.

## `DatadogPluginConfig` (existing, additive field)

Location: `libs/signals/src/plugins/datadog/datadog.plugin.ts`

| Field | Type | Change | Notes |
|---|---|---|---|
| `apiBase` | `string` | unchanged | The organization-supplied (or default) Datadog API base address. Already validated at save time by sibling story #332. |
| `apiKey` | `string` | unchanged | Datadog API key. |
| `appKey` | `string` | unchanged | Datadog app key. |
| `fetch` | `typeof fetch \| undefined` | **NEW, optional** | Test seam, mirrors every other adapter's `ctx.fetchImpl`. When absent (the production default), the plugin constructs a guarded fetch itself — callers never need to supply it explicitly for the guard to apply. |

No consumer of `DatadogPluginConfig` outside the plugin's own constructor needs to change — `SignalsProxyConfig.datadog` (`libs/signals/src/proxy/proxy.ts`) and `tenant-credential-resolver.ts`'s one production construction site (`apps/core-api/src/signals/tenant-credential-resolver.ts:369-378`) are unaffected because the new field is optional and defaults correctly with no caller change.

## `VerifyContext` (existing, unchanged shape; changed default resolution)

Location: `libs/integrations/src/types.ts`

No field is added. The one behavior change is entirely inside `MockIntegrationAdapter.verify()`: the local fallback expression `ctx.fetchImpl ?? globalThis.fetch` becomes `ctx.fetchImpl ?? createGuardedFetch()`. Every other adapter that reads `ctx.fetchImpl ?? globalThis.fetch` (`azure-adapter.ts`, `coralogix-adapter.ts`, `datadog-adapter.ts`, `gcp-adapter.ts`, `opsgenie-adapter.ts`, `pagerduty-adapter.ts`, `slack-adapter.ts`, `teams-adapter.ts`, `telegram-adapter.ts`) is explicitly **unchanged by this story** — those adapters call fixed, hardcoded provider API hosts (Slack's API, PagerDuty's API, etc.), never an organization-supplied address, so they are not part of the SSRF surface epic #331 names and are out of scope here (only `type: 'url'` config-driven fields are in scope, per the epic's own evidence table).

## `FetchRefusalReason` (existing, reused verbatim)

Location: `libs/tenant-idp/src/safe-fetch.ts` (or `libs/net-policy` per research.md R1)

No new value is added to this enum. The two in-scope call sites simply become new callers of the existing `SafeFetchError` type, whose `reason` field (`scheme_not_https | invalid_url | hostname_refused | address_refused | dns_failure | too_many_redirects | redirect_without_location | response_too_large | unexpected_content_type | timeout | transport_error | http_error`) already distinguishes an address-policy refusal (`hostname_refused`/`address_refused`) from every other transport failure.

## New shape: the guarded-fetch adapter factory

Location: alongside `safeFetch` (research.md R1/R2) — a new exported function, not a new persisted type:

```ts
/**
 * Adapts safeFetch into a standard fetch(input, init) => Promise<Response>
 * function, so it can be dropped into any seam that already expects `fetch`
 * (an SDK's custom-fetch option, an adapter's ctx.fetchImpl default). Throws
 * SafeFetchError on refusal — callers rely on their existing catch-all
 * (PluginRegistry.invoke / IntegrationRegistry.runHealthCheck) to turn that
 * into a non-crashing outcome; this factory does not catch anything itself.
 */
export function createGuardedFetch(options?: SafeFetchOptions): typeof fetch;
```

No state is held between calls — each invocation is a fresh `resolveAndValidate` + connect, consistent with Principle III (statelessness) and with the "re-check every time, not once at save" requirement this whole story exists to satisfy.

## Outcome shapes touched (existing, unchanged structurally)

- **`RawResult`** (`libs/signals/src/model/raw.ts`) — `partial`/`error` fields already exist and are unchanged in shape; a read-time refusal populates `error` with `SafeFetchError`'s message, exactly like any other transport failure already does.
- **`HealthResult`** (`libs/integrations/src/types.ts`) — `status: 'failed'` + `detail` already exist and are unchanged in shape; a read-time refusal populates `detail` the same way any other thrown `verify()` error already does.

No new enum value, no new discriminated-union member, is introduced anywhere in this feature — it is entirely a routing change (which network function gets called) plus reuse of existing error taxonomies.
