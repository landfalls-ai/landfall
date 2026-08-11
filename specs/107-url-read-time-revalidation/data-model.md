# Data Model: Re-validate provider URLs at the moment of the outbound request

No new persisted entity, no migration. This feature changes how two existing outbound `fetch`
calls are made; nothing new is written to Postgres or the secrets backend.

## `guardedFetch(input, init, opts)` — new, in `@landfall/net-policy`

Not a stored entity — a pure adaptation function, added to the library story #332 places at
`libs/net-policy`:

```
guardedFetch(
  input: string | URL | Request,
  init: RequestInit | undefined,
  opts: SafeFetchOptions,
): Promise<Response>
```

Adapts `safeFetch`'s `{status, headers, body, chain}` result into a Fetch API `Response`. Throws
`SafeFetchError` unchanged on refusal (never swallowed into a different shape). See
`contracts/guarded-fetch.md`.

## `DatadogHttpLibrary` — new, internal to `libs/signals/src/plugins/datadog`

Not persisted, not exported outside the plugin. Implements `@datadog/datadog-api-client`'s
`HttpLibrary` interface (`send(request: RequestContext): Promise<ResponseContext>`), translating
each SDK-issued request into a `guardedFetch` call and its `Response` back into a `ResponseContext`.
See `contracts/datadog-http-library.md`.

## No change to existing entities

- `DatadogPluginConfig` (`apiBase`/`apiKey`/`appKey`) — unchanged shape; `apiBase` is still where
  the override comes from, it is simply dialled differently now.
- `IntegrationConfigValues` / `VerifyContext` — unchanged shape. `VerifyContext` gains no new
  required field; the dev/CI exemption is threaded as an existing-shaped optional
  `allowInsecureUrls` boolean already introduced by story #332's `AppConfigService.integrations`
  surface, not a new concept invented here.
- `HealthResult` / `RawResult` — unchanged shape. A read-time refusal reaches both through their
  EXISTING failure paths (`{ok:false, status:'failed', detail}` / `{partial:true, error}`) — see
  `research.md` R4. No new outcome variant is added to either.

## Failure propagation (not a new shape, recorded for completeness)

| Call site | Refusal surfaces as | Mechanism (unchanged by this feature) |
|---|---|---|
| `DatadogPlugin` read (`queryMetrics`/`listLogs`) | `RawResult{ partial: true, error: <SafeFetchError.message> }` | `PluginRegistry.invoke()`'s existing catch-and-wrap (`registry.ts:76-101`) |
| Mock adapter `verify()` | `HealthResult{ ok: false, status: 'failed', detail: <SafeFetchError.message> }` | `IntegrationRegistry.runHealthCheck`'s existing catch-and-wrap (`registry.ts:41-53`) |

Both rows are existing mechanisms this feature relies on, not new code — see `research.md` R4.
