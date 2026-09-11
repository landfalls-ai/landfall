# Contract: Guarding the Datadog SDK's outbound `fetch` (CORRECTED 2026-09-11)

**This file originally specified a custom `DatadogHttpLibrary` class overriding
`Configuration.httpApi` post-construction. That design does not work against the actually-installed
SDK version and is replaced below — see `research.md` R2 for the verification and full rationale.
The filename is kept for git-history continuity; there is no `DatadogHttpLibrary` type in the
corrected design.**

## Purpose

Ensure every outbound call `@datadog/datadog-api-client` makes (`metricsApi.queryMetrics`,
`logsApi.listLogs`, and any operation added later) is re-validated against the address policy at the
moment it is actually dialled — not only when the plugin/client was constructed. See `research.md` R2.

## Verified shape (installed version: `@datadog/datadog-api-client@1.60.0`, resolved from the
declared `^1.28.0` range — read directly from the shipped `.d.ts`/`.js`, not assumed)

- `Configuration.httpApi` is **`readonly`** — set once by `createConfiguration()`'s internal
  constructor call, never reassignable afterwards. The original design's
  `configuration.httpApi = new DatadogHttpLibrary(...)` does not work.
- `createConfiguration()`'s `ConfigurationParameters` interface already accepts a simpler
  `fetch?: any` option ("Custom `fetch` function"), which flows to `configuration.httpApi.fetch =
  conf.fetch` at construction time.
- The default `httpApi` (`IsomorphicFetchHttpLibrary`) uses that value directly:
  `const fetchFunction = this.fetch || (native fetch fallback); yield
  fetchFunction(request.getUrl(), fetchOptions)` — a 2-arg `(url, init) => Promise<Response>` call,
  exactly `guardedFetch`'s own shape once its third `opts` argument is pre-bound.

## Corrected wiring

`DatadogPlugin`'s constructor (`libs/signals/src/plugins/datadog/datadog.plugin.ts`), at
`client.createConfiguration(...)`:

```ts
const configuration = client.createConfiguration({
  // ...existing options...
  fetch: (input: string | URL | Request, init?: RequestInit) =>
    guardedFetch(input, init, { allowInsecureHttp: this.allowInsecureUrls }),
});
```

`DatadogPluginConfig` gains no new required field — `allowInsecureUrls` flows from the same
`AppConfigService.integrations.allowInsecureUrls` resolution story #332 introduces, threaded through
the existing construction call in `apps/core-api/src/signals/tenant-credential-resolver.ts` alongside
`apiBase`/`apiKey`/`appKey`.

## Behavior contract

- Every `metricsApi`/`logsApi` call re-runs address resolution + validation via `guardedFetch` →
  `safeFetch` before connecting (FR-001/FR-002), because `IsomorphicFetchHttpLibrary` calls `this.fetch`
  (the guarded function) on every request, not just at construction.
- A redirect from the Datadog API host is re-validated per hop by `safeFetch`'s existing chain logic
  (FR-004, `research.md` R5) — no redirect-handling code is added anywhere in this feature's Datadog
  wiring.
- A refusal throws `SafeFetchError`, propagating out of `DatadogPlugin.dispatch()` uncaught, so
  `PluginRegistry.invoke()`'s existing catch-and-wrap produces the standard `{ partial: true, error }`
  outcome (FR-008, `research.md` R4) — nothing in this wiring catches or reinterprets that error.
- `DatadogPlugin.dispatch()` and `operations()` are UNCHANGED — this contract is entirely inside
  client construction; no call-site code in the plugin's read methods changes.

## What is deleted from the original design

- The custom `DatadogHttpLibrary` class implementing `HttpLibrary.send()`.
- The `RequestContext` → `guardedFetch` → `ResponseContext` translation layer.
- The documented "fallback if `httpApi` override doesn't exist" branch — moot, since the corrected
  design never depended on `httpApi` being writable in the first place.
