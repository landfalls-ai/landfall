# Data Model: Re-validate provider URLs at the moment of the outbound request

**Updated 2026-09-11** — see `research.md` R2/R7 and spec.md Clarifications: the in-scope call-site
count grew from two to six, and the Datadog mechanism below was corrected (no `DatadogHttpLibrary`
class; the SDK's own `fetch` config option is used instead).

No new persisted entity, no migration. This feature changes how six existing outbound `fetch`
calls are made (two named originally, four more — Grafana, Loki, Prometheus, the generic MCP-server
source — found on re-verification, all covered via one new field on `TenantCredentialResolver.deps()`
rather than four separate changes); nothing new is written to Postgres or the secrets backend.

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

## Datadog SDK wiring — CORRECTED, no new type (`libs/signals/src/plugins/datadog/datadog.plugin.ts`)

Not a new entity. `client.createConfiguration({ ..., fetch: (input, init) => guardedFetch(input, init,
{allowInsecureHttp}) })` — the SDK's own `ConfigurationParameters.fetch` option, verified against the
installed `1.60.0` package (`Configuration.httpApi` is `readonly`, so the originally-planned
`DatadogHttpLibrary` class overriding it post-construction would not work). See
`contracts/datadog-http-library.md` and `research.md` R2.

## `TenantCredentialResolver.deps().fetchImpl` — new field, not a new type (research.md R7)

Not persisted. `apps/core-api/src/signals/tenant-credential-resolver.ts`'s `deps(): FactoryDeps`
gains one new field: `fetchImpl: (input, init) => guardedFetch(input, init, {allowInsecureHttp})`,
computed once per call the same way `relayUrl`/`remoteInsecureAllowed` are today. `FactoryDeps` itself
(`libs/signals/src/plugins/factory.ts`) is unchanged — `fetchImpl?: typeof fetch` already exists on
it; this feature is the first production caller to populate it with a guarded value. Because
`grafana/factory.ts`, `loki/factory.ts`, `prometheus/factory.ts`, and `mcp/factory.ts` already read
`deps.fetchImpl` when present, this one field change reaches all four plugins with no change to any
of those four files.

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
| Grafana/Loki/Prometheus/MCP-server read | `RawResult{ partial: true, error: <SafeFetchError.message> }` | same `PluginRegistry.invoke()` catch-and-wrap — these four plugins already throw on transport failure today; a `SafeFetchError` is just a new cause, not a new code path (research.md R7) |
| Mock adapter `verify()` | `HealthResult{ ok: false, status: 'failed', detail: <SafeFetchError.message> }` | `IntegrationRegistry.runHealthCheck`'s existing catch-and-wrap (`registry.ts:41-53`) |

Both rows are existing mechanisms this feature relies on, not new code — see `research.md` R4.
