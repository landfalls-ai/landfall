# Contract — Request-time URL guard (FR-001–FR-009)

This is not a network-facing API contract (this feature exposes no new endpoint) — it documents
the internal behavior contract both new call sites must satisfy identically, so a future third
`fetch`-based plugin (R5's Coralogix note) can be wired the same way with no new decision.

## Shared behavior, both call sites (Datadog SDK guard, mock-adapter guard)

| # | condition | outcome |
|---|---|---|
| 1 | Target currently resolves to a permitted (non-forbidden) address | request proceeds exactly as it did before this feature |
| 2 | Target currently resolves to a forbidden address (loopback/private/link-local/CGNAT/multicast/reserved), REGARDLESS of what it resolved to at an earlier `configure`/save time | refused before any connection is attempted; no bytes sent |
| 3 | Target's scheme is not `https` and the dev/CI insecure-http exemption (`AppConfigService.integrations.allowInsecureUrls`, from #332) is NOT active | refused, same as #2 |
| 4 | Target's scheme is `http` and the exemption IS active | proceeds to address classification (still subject to row 2) |
| 5 | A redirect response is received | re-validated per hop by `safeFetch` before being followed, or not followed at all (R4) — never followed to an unvalidated address |
| 6 | Refusal (any of the above) | surfaces to the plugin's caller as an ordinary thrown/rejected request failure — NOT a distinct caller-visible error shape. `PluginRegistry.invoke()`'s existing catch-into-`RawResult{partial:true,error}` degradation (unmodified by this feature) is what turns that into "source unavailable" for the Datadog path; `MockIntegrationAdapter.verify()`'s existing `try`/return-`{ok:false}` shape does the same for the mock-adapter path |
| 7 | A test supplies its own transport (`fetchImpl` on `DatadogPlugin`'s constructor or `VerifyContext.fetchImpl`) | the guard is bypassed entirely for that call — the injected fake is used as-is, exactly as today |

## Datadog SDK call site (`libs/signals/src/plugins/datadog/datadog.plugin.ts`)

- `DatadogPlugin`'s constructor builds a `client.IsomorphicFetchHttpLibrary()` (re-exported from
  `@datadog/datadog-api-client`'s public `client` namespace — verified against the pinned
  `1.60.0` type declarations, research.md R2), overrides its `.fetch` property with a guarded-fetch
  adapter mirroring `oidc-client.factory.ts`'s `guardedFetch` shape, and passes it as
  `httpApi` to `client.createConfiguration(...)`.
- The guarded-fetch adapter calls `@landfall/net-policy`'s `safeFetch(url, {method, headers, body,
  allowInsecureHttp, maxBytes, timeoutMs})` and returns a real `Response` built from the result —
  the SDK's own `IsomorphicFetchHttpLibrary.executeRequest` handles the rest (headers, gzip,
  retry) completely unchanged.
- When the constructor's new `fetchImpl` parameter is supplied (tests only), it is set directly as
  `.fetch` on the `IsomorphicFetchHttpLibrary` instance instead — the SDK's own request/response
  handling still runs, but the guard is skipped, matching how existing Datadog-plugin-adjacent
  tests already inject fakes for sibling plugins (`CoralogixPlugin`).
- A `SafeFetchError` thrown inside the guarded-fetch adapter rejects the promise `send()` returns;
  the SDK's `executeRequest` already `catch`es and rethrows any fetch rejection (verified in the
  shipped `isomorphic-fetch.js`), so this requires zero change to the SDK-calling code in
  `queryMetrics`/`listLogs`.

## Mock adapter call site (`libs/integrations/src/mock-adapter.ts`)

- `verify()`'s existing `const f = ctx.fetchImpl ?? globalThis.fetch;` becomes
  `const f = ctx.fetchImpl ?? buildGuardedFetch(ctx.allowInsecureHttp ?? false);`, where
  `VerifyContext` gains one new optional field, `allowInsecureHttp?: boolean` (data-model.md),
  resolved from `AppConfigService.integrations.allowInsecureUrls` by whichever caller constructs
  the context — today's `IntegrationsService.configure()`/`.healthCheck()` (the same resolution
  #332's own T018 already performs), and, in the future, story #325's re-verification sweep.
- `buildGuardedFetch` is a small shared helper living in `libs/integrations` itself (it only needs
  `@landfall/net-policy`, a sibling lib — no NestJS DI required) that adapts `safeFetch` to the
  plain `fetch(url, init) => Promise<Response>` shape `MockIntegrationAdapter.verify()` already
  calls `f(url, {...})` with.
- `verify()` itself does not (and does not need to) catch the guarded fetch's rejection — its
  caller, `IntegrationRegistry.runHealthCheck` (`libs/integrations/src/registry.ts:41-51`),
  already wraps `adapter.verify(...)` in a `try`/`catch` whose own comment states the contract
  this feature relies on verbatim: *"a thrown/failed verify becomes status 'failed' (never
  throws)"*. A `SafeFetchError` (or any other rejection) from the guarded fetch is therefore
  already turned into `{ok: false, status: 'failed', detail: <message>, checkedAt}` — the exact
  `HealthResult` shape a bad credential or a network timeout already produces today. This feature
  adds zero new error-handling code at this layer; it only changes what `verify()`'s `f(...)` call
  is capable of refusing.
