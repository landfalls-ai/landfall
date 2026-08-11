# Data Model: Re-validate provider URLs at the moment of the outbound request

No new persisted entity, no migration, no new Prisma model. This feature changes how an
already-stored value is *dialled*, never how it is stored.

## `DatadogPlugin` — one new constructor parameter, no new persisted field

```ts
export interface DatadogPluginConfig {
  apiBase: string;
  apiKey: string;
  appKey: string;
}

export class DatadogPlugin implements SourcePlugin {
  constructor(
    config: DatadogPluginConfig,
    fetchImpl?: typeof fetch,        // NEW — test-injection seam, mirrors CoralogixPlugin (R2)
    allowInsecureHttp?: boolean,     // NEW — resolved by the caller from
                                      // AppConfigService.integrations.allowInsecureUrls (#332)
  ) { /* ... */ }
}
```

`DatadogPluginConfig` itself is unchanged — `apiBase`/`apiKey`/`appKey` are exactly the values
`tenant-credential-resolver.ts` already resolves per-tenant (feature 046). The new constructor
parameters are wiring, not data: `fetchImpl` lets a test bypass the guard with a fake transport
(R2); `allowInsecureHttp` is a per-request-construction flag, never a value read from tenant config
or a request body, matching #332's FR-018-equivalent "never a value a customer's request can set".

## `guardedDatadogHttpLibrary(...)` — a new, unpersisted internal adapter

Not an entity — a small pure/async adapter function (or class instance) living inside
`libs/signals/src/plugins/datadog/`, implementing the SDK's own `HttpLibrary` interface
(`client.IsomorphicFetchHttpLibrary`, `.fetch` overridden — R2) by delegating to
`@landfall/net-policy`'s `safeFetch`. Constructed once per `DatadogPlugin` instance (i.e. once per
resolved tenant credential set, matching the existing per-tenant plugin-construction lifecycle —
`TenantCredentialResolver`'s 60-second in-process cache, feature 046, unmodified by this story).

## `MockIntegrationAdapter.verify()` — one new, optional `VerifyContext` field

```ts
export interface VerifyContext {
  tenantId: string;
  fetchImpl?: typeof fetch;
  nowMs?: number;
  allowInsecureHttp?: boolean;   // NEW — mirrors checkUrlFields' opts.allowInsecureHttp (#332)
}
```

**Why a context field rather than resolving it only where `IntegrationsService` happens to call
in today**: `MockIntegrationAdapter.verify()` (and `IntegrationRegistry.runHealthCheck`, which
calls it) is a plain, DI-free function in `libs/integrations` — it has no way to reach
`AppConfigService` itself, and importantly its caller is not always
`IntegrationsService.configure()`/`.healthCheck()` (the two paths #332 already gates): story #325
(scheduled re-verification sweep, not yet implemented) is a second, independent caller of
`verify()` that runs long after any `configure()`/`healthCheck()` boundary check ran — exactly the
"validated once, dialled later" gap this whole story exists to close. Carrying the resolved flag
on `VerifyContext` means whichever caller constructs the context (today's controller path, and any
future sweep) is responsible for resolving it once from `AppConfigService`, and `verify()` itself
stays a pure consumer, unchanged in every other respect. Default (`undefined`/omitted) is treated
as `false` — the same fail-closed default `checkUrlFields` already uses.

What changes inside `verify()` is what it falls back to when `ctx.fetchImpl` is absent: today
`globalThis.fetch` (unguarded); after this story, a guarded fetch built from
`@landfall/net-policy`'s `safeFetch(url, {..., allowInsecureHttp: ctx.allowInsecureHttp ?? false})`.
A caller that supplies `ctx.fetchImpl` directly (every existing test) still bypasses the guard
entirely, unchanged (FR-008).

## No change to existing entities

- `IntegrationConfigValues` — unchanged.
- `StoredIntegration` / `integration_configs` (feature 041) — unchanged; this story never writes.
- `HealthResult` — unchanged shape; a request-time refusal from the mock adapter still returns
  the existing `{ok: false, status: 'failed', detail: string}` shape (FR-007), never a new variant.
- `RawResult` (`libs/signals/src/model/raw.ts`) — unchanged shape; a Datadog request-time refusal
  surfaces as a rejected promise from `DatadogPlugin`'s operation call, handled by whatever the
  existing plugin-invocation failure path already does with any other Datadog API error (FR-007 —
  no new caller-visible error class).
