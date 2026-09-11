# Contract: `guardedFetch` (`@landfall/net-policy`)

## Signature

```ts
function guardedFetch(
  input: string | URL | Request,
  init: RequestInit | undefined,
  opts: SafeFetchOptions,
): Promise<Response>
```

## Behavior

1. Normalize `input`/`init` into a URL string, method (`GET`/`POST` only — matching `safeFetch`'s
   existing method support), header map, and optional string body — the exact normalization
   `apps/core-api/src/tenant-idp/oidc-client.factory.ts`'s current private `guardedFetch` already
   performs.
2. Call `safeFetch(url, { ...opts, method, headers, body })`.
3. On success: return `new Response(result.body, { status: result.status, headers: result.headers })`.
4. On `SafeFetchError`: re-throw unchanged (never caught/reinterpreted here — callers rely on it
   propagating to whatever failure-handling path they already have, per `research.md` R4).

## Non-goals

- Does NOT implement streaming request/response bodies — `safeFetch` reads the full response body
  (capped at `opts.maxBytes`) before returning, matching its existing behavior. Neither of this
  feature's two call sites (Datadog SDK client, mock adapter's health check) need a streaming body.
- Does NOT change `safeFetch`'s own defaults (`DEFAULTS.maxRedirects`, `DEFAULTS.timeoutMs`,
  `DEFAULTS.maxBytes`) — callers may override per-call via `opts`, same as `safeFetch` itself.

## Callers (this feature) — updated 2026-09-11, research.md R2/R7

- `DatadogPlugin`'s `client.createConfiguration({ fetch: ... })` (`libs/signals/src/plugins/datadog/`)
  — see `datadog-http-library.md` (corrected: no custom `HttpLibrary` class, just this SDK-provided
  `fetch` option).
- `apps/core-api/src/signals/tenant-credential-resolver.ts`'s `deps().fetchImpl` — reaches Grafana,
  Loki, Prometheus, and the generic MCP-server source plugins via the existing `FactoryDeps.fetchImpl`
  seam those four already read from, with zero change to any of the four plugin/factory files.
- `libs/integrations/src/mock-adapter.ts`'s `verify()`, as the production default when
  `ctx.fetchImpl` is not supplied.

## Existing caller, refactored to delegate (not a new caller — dedup, per `research.md` R1)

- `apps/core-api/src/tenant-idp/oidc-client.factory.ts`'s private `guardedFetch` method becomes a
  thin wrapper: `(input, init) => guardedFetch(input, init, { allowInsecureHttp, maxBytes:
  SIZE_CAPS.jwks, timeoutMs: 5_000 })`. Its own existing behavior (byte-for-byte) is the regression
  gate — the existing `oidc-client.factory` test suite must pass unmodified.

## Test seam

Same as `safeFetch`'s own — `SafeFetchOptions.classifyAddressOverride`/`classifyHostnameOverride`,
for hostile-server integration tests only. `guardedFetch` adds no seam of its own; a unit test that
needs to bypass the guard entirely (e.g. the mock adapter's existing `fetchImpl`-injecting tests)
does so by not calling `guardedFetch` at all — see `research.md` R3.
