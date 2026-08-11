# Data Model: Guard fetch-based provider reads at request time

No new persisted entities or migrations. This feature adds two behavioral shapes, both in-memory /
per-request — nothing durable is introduced.

## `SafeFetchHttpLibrary` (new, `libs/signals/src/plugins/datadog/safe-fetch-http-library.ts`)

Adapts `@datadog/datadog-api-client`'s `HttpLibrary` interface to the shared guarded fetch.

| Member | Shape | Notes |
|---|---|---|
| `send(request: RequestContext): Promise<ResponseContext>` | SDK-required method | Extracts method/URL/headers/body from `RequestContext`, calls the shared `safeFetch`/`resolveAndValidate`, adapts the result (status, headers, body) into a `ResponseContext`. |
| refusal handling | throws `SafeFetchError` (existing type) | Not caught here — propagates to the plugin's calling code, which the diagnosis/live-metrics layer already treats as a provider-read failure (FR-007; the existing "unavailable source" path takes over, unchanged by this feature). |

No new fields, no new state. One instance is constructed once per `DatadogPlugin` (construction-time
seam, per R2), not per request.

## Default-`fetchImpl` resolution (new, `libs/integrations/src/default-fetch.ts` + a small change in
`apps/core-api/src/integrations/integrations.service.ts`)

Not a stored entity — a resolution order applied wherever `VerifyContext` is built for a real
(non-test) `verify()` call:

1. An explicitly-injected `fetchImpl` (tests only) — unchanged, highest priority (FR-003).
2. The guarded-fetch-backed default this feature adds — used for every real invocation from this
   point on (FR-002).
3. `globalThis.fetch` — no longer reached in production once (2) is wired; remains the adapter's own
   documented fallback for defense-in-depth, per `MockIntegrationAdapter`'s existing `?? globalThis.fetch`.

`VerifyContext`'s own shape (`tenantId`, `fetchImpl?`, `nowMs?`) is unchanged — no new field is added
to it. This story changes what the *caller* passes as `fetchImpl` in the production path, not the
interface adapters read from.

## Existing entities referenced, unmodified

- `IntegrationAdapter.verify(config, ctx)` — unchanged signature.
- `VerifyContext` (`libs/integrations/src/types.ts`) — unchanged shape.
- The shared guarded-fetch policy (`safeFetch`/`resolveAndValidate`/`SafeFetchError`, `@landfall/net-policy`
  once story #332 lands, `@landfall/tenant-idp` until then — see research.md R1) — consumed, not modified.
