# Contract: `DatadogHttpLibrary` (internal to `libs/signals/src/plugins/datadog`)

## Purpose

Overrides `@datadog/datadog-api-client`'s `Configuration.httpApi` so every outbound call the SDK
makes (`metricsApi.queryMetrics`, `logsApi.listLogs`, and any operation added later) is re-validated
against the address policy at the moment it is actually dialled — not only when the plugin/client
was constructed. See `research.md` R2 for the placement decision and its verification caveat.

## Shape (subject to confirming the installed `@datadog/datadog-api-client@^1.28.0`'s exact
`HttpLibrary` interface as the implementation's first task — see `research.md` R2)

```ts
class DatadogHttpLibrary implements HttpLibrary {
  constructor(private readonly opts: { allowInsecureHttp: boolean }) {}

  async send(request: RequestContext): Promise<ResponseContext> {
    const response = await guardedFetch(
      request.getUrl(),
      { method: request.getHttpMethod(), headers: request.getHeaders(), body: request.getBody() },
      { allowInsecureHttp: this.opts.allowInsecureHttp },
    );
    // translate `Response` back into the SDK's own ResponseContext shape
    return new ResponseContext(response.status, /* headers */ ..., /* body */ ...);
  }
}
```

## Wiring

`DatadogPlugin`'s constructor (`libs/signals/src/plugins/datadog/datadog.plugin.ts`), after
`client.createConfiguration(...)`:

```ts
const configuration = client.createConfiguration({ ...existing... });
configuration.httpApi = new DatadogHttpLibrary({ allowInsecureHttp: config.allowInsecureUrls ?? false });
```

`DatadogPluginConfig` gains no new required field — `allowInsecureUrls` flows from the same
`AppConfigService.integrations.allowInsecureUrls` resolution story #332 introduces, threaded
through the existing construction call in `apps/core-api/src/signals/tenant-credential-resolver.ts`
alongside `apiBase`/`apiKey`/`appKey`.

## Behavior contract

- Every `metricsApi`/`logsApi` call re-runs address resolution + validation via `guardedFetch` →
  `safeFetch` before connecting (FR-001/FR-002).
- A redirect from the Datadog API host is re-validated per hop by `safeFetch`'s existing chain
  logic (FR-004, `research.md` R5) — no redirect-handling code lives in `DatadogHttpLibrary` itself.
- A refusal throws `SafeFetchError`, propagating out of `DatadogPlugin.dispatch()` uncaught, so
  `PluginRegistry.invoke()`'s existing catch-and-wrap produces the standard
  `{ partial: true, error }` outcome (FR-008, `research.md` R4) — `DatadogHttpLibrary` does not
  catch or reinterpret this error itself.
- `DatadogPlugin.dispatch()` and `operations()` are UNCHANGED — this contract is entirely inside
  client construction; no call-site code in the plugin's read methods changes.

## Fallback (only if R2's `httpApi` override does not exist in the pinned SDK version)

A pre-flight `resolveAndValidate(config.apiBase, opts)` call inside `DatadogPlugin`'s constructor,
throwing before any client is built if the configured `apiBase` fails classification. Documented in
`research.md` R2 as NOT satisfying FR-002 (does not re-check at each individual read) or FR-004 (no
per-redirect-hop coverage) — if this fallback is used, the implementer MUST record the gap in this
file and flag a follow-up story, per this pipeline's "record what you didn't build" discipline.
