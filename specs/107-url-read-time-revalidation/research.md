# Research: Re-validate provider URLs at the moment of the outbound request

## R1 — A single, shared Fetch-API-compatible wrapper around `safeFetch`

**Decision**: Add one new, small exported function to `@landfall/net-policy` (the library story #332 is extracting to `libs/net-policy`): `guardedFetch(input: string | URL | Request, init: RequestInit | undefined, opts: SafeFetchOptions): Promise<Response>`. It adapts `safeFetch`'s `{status, headers, body, chain}` result into a real Fetch API `Response` object — `new Response(result.body, { status: result.status, headers: result.headers })` — and re-throws `SafeFetchError` unchanged on refusal. This is the exact shape `apps/core-api/src/tenant-idp/oidc-client.factory.ts:161-179`'s private `guardedFetch` already implements for `openid-client`'s `customFetch` hook; the only change is lifting it out of that one call site into the shared library so both this feature's two call sites AND `oidc-client.factory.ts` call the same function instead of there being two copies of the identical adaptation logic.

**Rationale**: The story's own design constraint is explicit — "Adopt `safeFetch` as the client's network layer rather than a check placed beside it — the pattern at `apps/core-api/src/tenant-idp/oidc-client.factory.ts:178`." That pattern already exists; copying it a second (and third) time for the Datadog/mock-adapter call sites would leave three near-identical adaptations in the tree, which cuts against the epic's own "exactly one implementation" success criterion just one layer up the stack from `resolveAndValidate`/`safeFetch` themselves. `oidc-client.factory.ts`'s existing `guardedFetch` becomes a thin call to the shared one (`(input, init) => guardedFetch(input, init, { allowInsecureHttp, maxBytes: SIZE_CAPS.jwks, timeoutMs: 5_000 })`), preserving its exact existing behavior — the regression gate is the untouched, already-passing 043 `oidc-client.factory` test suite (SC-004-equivalent for this refactor: zero behavior change).

**Alternatives considered**:
- *Duplicate a `guardedFetch` adapter locally in `libs/integrations` and again in `libs/signals`.* Rejected: three copies of the same ~15-line adaptation is exactly the kind of drift the epic's "exactly one implementation" criterion is meant to prevent — a future fix to the adaptation (e.g. a streaming-body change) would need to be found and applied three times.
- *Leave `oidc-client.factory.ts`'s copy alone and only add a new one for this feature.* Rejected as unnecessary duplication once a shared, general-purpose version exists; the refactor is small, mechanical, and covered by an already-existing, unmodified-assertions test suite, so the risk of touching it is low relative to the cost of a second copy living on indefinitely.

## R2 — Injecting the guarded network layer into the Datadog SDK client

**Decision (CORRECTED 2026-09-11 — verified against the actually-installed SDK, not the declared semver range)**:
`libs/signals/package.json` declares `"@datadog/datadog-api-client": "^1.28.0"`, but the resolved/installed
version is `1.60.0` (`node_modules/.pnpm/@datadog+datadog-api-client@1.60.0`, matching `datadog.plugin.ts`'s
own comment "the pinned client, 1.60.0"). Reading that version's shipped `configuration.d.ts`/`configuration.js`
directly (not assumed): `Configuration.httpApi` **is `readonly`** — set only via the constructor
`createConfiguration()` invokes, never assignable after construction. The originally-planned
`configuration.httpApi = new DatadogHttpLibrary(...)` post-construction assignment in the prior draft of this
research would not compile/would not take effect as designed.

However, `createConfiguration()`'s `ConfigurationParameters` interface has a simpler, already-present option:
`fetch?: any` ("Custom `fetch` function"). Reading `IsomorphicFetchHttpLibrary.executeRequest()` (the default
`httpApi` `createConfiguration()` builds when no override is given) directly: `const fetchFunction = this.fetch
|| (...) || cross_fetch_1.fetch; ... yield fetchFunction(request.getUrl(), fetchOptions)` — i.e. the SDK already
has a first-class "supply your own fetch" extension point that needs no custom `HttpLibrary` class, no
`RequestContext`/`ResponseContext` translation, and no readonly-property workaround at all.

**Corrected decision**: `DatadogPlugin`'s constructor passes `fetch: (input, init) => guardedFetch(input, init,
{ allowInsecureHttp: this.allowInsecureUrls })` directly in the options object given to
`client.createConfiguration({...})` — the exact same call-shape `guardedFetch` (R1) and `oidc-client.factory.ts`'s
`customFetch` wiring already use elsewhere in the codebase. This is simpler than the original design, not just
different: no new class, no interface implementation, no translation layer, and no fallback branch needed. See
`contracts/datadog-http-library.md`, rewritten to reflect this (and effectively renamed in spirit — the file
name is kept for git-history continuity, but there is no longer a bespoke `DatadogHttpLibrary` type).

**Rationale**: The story's design constraint requires the fetch-shaped Datadog path to route through the guarded fetch "at request time" — i.e. on every actual outbound call the SDK makes, not just once at client construction. Passing a custom `fetch` achieves that identically to the originally-planned `httpApi` override (the SDK's own default `httpApi` implementation is what calls `this.fetch` on every request) — every `metricsApi.queryMetrics`/`logsApi.listLogs` call the plugin already makes goes through the guarded fetch, with zero change to `DatadogPlugin.dispatch()` itself. A pre-flight `resolveAndValidate(apiBase)` check run once at construction time (the alternative both drafts of this research reject) would validate the URL exactly once, at the moment the plugin object is built — reintroducing the identical save-time-vs-read-time gap story #332 already closed for the save path, just moved one step later, and would not re-validate per redirect hop (FR-004).

**Alternatives considered**:
- *The originally-planned custom `HttpLibrary` class overriding `configuration.httpApi` post-construction.* Rejected on verification: `httpApi` is `readonly`, so this does not work as drafted against the actually-installed 1.60.0. (This is not merely "the fallback was needed" — the *primary* design in the prior draft was unbuildable; the corrected primary design uses the SDK's own simpler, already-provided extension point instead of a fallback.)
- *A pre-flight `resolveAndValidate` check on `apiBase` at plugin-construction time only.* Rejected as before — it only reintroduces story #332's save-time check one call later, and does not close FR-002 (revalidate at each actual read) or FR-004 (per-redirect-hop).
- *Fork/monkey-patch the SDK's internal fetch call.* Rejected: reaching into a third-party package's internals rather than its documented, typed extension point (`ConfigurationParameters.fetch`) is exactly the kind of fragile coupling Principle I (buy/adopt over build) warns against creating.

## R7 — CORRECTION (2026-09-11): the generalized `FactoryDeps.fetchImpl` seam covers four more plugins for free

**Found while re-verifying R2/scope against current `dev`** (see spec.md Clarifications, 2026-09-11). Four
signals plugins that did not exist when this spec/research were written (2026-08-11) make the identical class of
read-time `fetch`-on-a-stored-URL call, and all four already accept their network layer through one shared,
already-existing seam rather than each inventing its own:

- `libs/signals/src/plugins/factory.ts` defines `FactoryDeps.fetchImpl?: typeof fetch`.
- `grafana/factory.ts`, `loki/factory.ts`, `prometheus/factory.ts`, and `mcp/factory.ts` each do
  `deps.fetchImpl ? new XPlugin(pluginConfig, deps.fetchImpl) : new XPlugin(pluginConfig)` — i.e. every one of
  them ALREADY defers to an injected `fetchImpl` when the caller supplies one.
- The one production caller, `TenantCredentialResolver.deps()` (`apps/core-api/src/signals/tenant-credential-resolver.ts`,
  ~line 299), builds the `FactoryDeps` object passed to every factory's `buildFrom()` and currently sets NO
  `fetchImpl` at all — so today, in production, all four plugins fall back to raw `globalThis.fetch`, the same
  unguarded state as Datadog and the mock adapter before this feature.

**Decision**: `TenantCredentialResolver.deps()` gains one new field: `fetchImpl: (input, init) =>
guardedFetch(input, init, { allowInsecureHttp: this.allowInsecureUrls })` — computed once per `deps()` call, no
different in cost or shape from the `relayUrl`/`remoteInsecureAllowed` fields already resolved there today. This
single change threads the guarded fetch into Grafana, Loki, Prometheus, and the generic MCP-server source
simultaneously, with zero change to any of those four plugin/factory files — the mechanism-driven parallel to
story #332's schema-driven `findUrlFields`: a future plugin that follows the same `FactoryDeps.fetchImpl`
convention (the established pattern for every plugin added since the seam existed) is covered without a further
change here.

**Scope note on Datadog and the generic remote-source adapter**: `DatadogSourceFactory.create()` ignores `_deps`
entirely today (an unused parameter) — Datadog is handled separately per R2, at the SDK `fetch` option, not
through this seam, because the SDK client needs its own construction-time wiring regardless of `FactoryDeps`.
The generic remote-source adapter (`remote-source-adapter.ts`, `libs/integrations`) already receives
`fetchImpl: ctx.fetchImpl` from `IntegrationsService`'s `probeRemoteSource(...)` call
(`integrations.service.ts:256`) — a THIRD, already-existing injection point (`VerifyContext.fetchImpl`, the same
seam R3 covers for the mock adapter) that this feature also guards via R3's fix, so remote-source needs no
additional change beyond what R3 already does for `VerifyContext.fetchImpl`'s production default.

**Scope note on Buzz**: the Buzz signals plugin (`libs/signals/src/plugins/buzz/buzz.plugin.ts`) does not call
`fetch` directly — it reads through an injected `BuzzRelayReader` (`@landfall/buzz-bridge`'s `RelayClient`),
constructed elsewhere from the connection's `relayUrl`. That relay-client construction path is a genuinely
different wiring shape from the `FactoryDeps.fetchImpl`/`VerifyContext.fetchImpl` seams this feature guards, and
is not verified in enough depth here to fold into this story's implementation with confidence. Recorded as an
explicit known gap for a follow-up, not silently assumed covered: **Buzz's read-time relay-client construction
is OUT OF SCOPE for this story** and should be raised back to the epic thread rather than either quietly
expanded into or quietly dropped from this spec.

## R5 — Confirming scope boundaries against the sibling stories

## R3 — Wiring the mock adapter's direct `fetch` through the guard, without breaking `fetchImpl` injection

**Decision**: In `libs/integrations/src/mock-adapter.ts:25`, change `const f = ctx.fetchImpl ?? globalThis.fetch;` to `const f = ctx.fetchImpl ?? ((input, init) => guardedFetch(input, init, { allowInsecureHttp: ctx.allowInsecureUrls ?? false }));` — i.e. the injected-for-tests seam (`ctx.fetchImpl`) is checked FIRST and, when present, used completely unchanged (bypassing the guard entirely, exactly as today), and only the production default (previously the raw, unguarded `globalThis.fetch`) is replaced with the guarded wrapper from R1.

**Rationale**: FR-007/SC-004 require every existing adapter test that injects `fetchImpl` to keep working unmodified — those tests intentionally stand up a fake/local fetch and must not be re-routed through DNS-resolution-based address classification, which would refuse their own test doubles. Checking `ctx.fetchImpl` first and only falling back to the guarded client preserves that seam exactly as `VerifyContext`'s own existing precedence already implies ("this is what tests use instead of the real network"). The credential (`Authorization: Bearer ...`) is passed as an `init.headers` value exactly as today; `guardedFetch`'s adapter carries `init.headers` through to `safeFetch`'s `headers` option unchanged, so the header composition is unaffected — the guard sits in front of the network call, never rewrites what's sent once a call is permitted.

**Alternatives considered**:
- *Always route through the guard, even when `fetchImpl` is supplied, but have the guard accept an override classifier for tests.* Rejected: this is `safeFetch`'s own documented `classifyAddressOverride`/`classifyHostnameOverride` test seam (`libs/tenant-idp/src/safe-fetch.ts:85-93`), built for a different purpose (a hostile-test-server integration test, where the request genuinely goes over the network to a controlled listener) — the mock adapter's unit tests instead substitute a fake `fetch` function that never touches the network at all, a fundamentally different test shape that the existing `fetchImpl` seam already serves correctly.

## R4 — How a read-time refusal reaches the investigator (US4/FR-008)

**Decision**: No new error-handling code. `libs/signals/src/plugins/plugin.ts`'s `SourcePlugin.invoke()` contract already documents "Throws on an unknown operation or a provider/transport failure — the registry catches those into a `partial` envelope (graceful degradation)," and `PluginRegistry.invoke()` (`libs/signals/src/registry/registry.ts:76-101`) already wraps ANY thrown error — including a thrown `SafeFetchError` — into `{ partial: true, error: errorMessage(error) }`. Similarly, `IntegrationRegistry.runHealthCheck` (`libs/integrations/src/registry.ts:41-53`) already converts a thrown error from `adapter.verify()` into `{ ok: false, status: 'failed', detail: (e as Error).message }`. As long as the guarded Datadog HTTP layer and the guarded mock-adapter call THROW on refusal (which `guardedFetch`/`safeFetch` already do, by design) rather than being caught and reinterpreted anywhere in between, both existing consumers already produce the "source unavailable" shape FR-008 requires, with zero new code.

**Rationale**: This is the single biggest scope-reduction finding of this research phase — verified by reading both call chains directly rather than assumed. Building a new refusal-to-unavailable translation layer would duplicate machinery that already exists, is already tested, and is already the uniform shape every other transport/provider failure produces (a refused address is, correctly, just one more reason a source read can fail).

**Consequence for FR-011 (no leaked address/transport detail)**: `SafeFetchError`'s `.message` for the `address_refused` case is already `` `${url.hostname} resolves to a forbidden address` `` (`safe-fetch.ts`) — the hostname (which the administrator themselves supplied) is present, but the resolved IP address, DNS response detail, and any stack trace are not, matching FR-011 and story #332's own established "resolved address is audit-log-only" precedent. No message-text change is needed; this is confirmed, not assumed, by reading `SafeFetchError`'s construction sites.

## R5 — Redirect re-validation (FR-004)

**Decision**: No new code. `safeFetch` (`libs/tenant-idp/src/safe-fetch.ts:203-266`) already re-runs `resolveAndValidate` from scratch on every redirect hop, up to `DEFAULTS.maxRedirects` (3), and refuses with `too_many_redirects` beyond that. Because R1/R2/R3 all route their outbound calls through `safeFetch` (directly or via the `guardedFetch`/`httpApi` adapters), per-hop redirect re-validation is inherited automatically — there is no redirect-following code anywhere in `DatadogPlugin`, the mock adapter, or the new adapters this feature adds.

**Rationale**: Confirms US3/FR-004 is satisfied by construction once R1-R3 are implemented, rather than needing separate redirect-handling logic — the existing, already-adversarially-tested `safeFetch` battery (`safe-fetch.spec.ts`, moved to `libs/net-policy` by story #332) is the regression gate for this behavior; this feature adds no new redirect-handling tests beyond exercising the two new call sites through it.

## R6 — Dependency on story #332 / `libs/net-policy`

**Decision**: This feature depends on `@landfall/net-policy` existing with `resolveAndValidate`, `safeFetch`, `SafeFetchError`, `IpRefusalReason`, `FetchRefusalReason` exported (story #332 / `specs/106-url-ssrf-boundary/`, branch `106-url-ssrf-boundary` at the time this spec was written — not yet merged to `dev`). This feature's implementation plan assumes that library exists by the time this feature is implemented; if it has not yet merged, implementation depends on that branch directly rather than duplicating `ip-policy.ts`/`safe-fetch.ts` a second time, per the epic's "exactly one implementation" success criterion. The dev/CI exemption flag this feature's Datadog-plugin construction site needs (`AppConfigService.integrations.allowInsecureUrls`, story #332 R2) is likewise reused, not reinvented.

**Rationale**: Re-deriving the address policy or the exemption flag here would be exactly the "second, independently-maintained implementation" both this feature's FR-010 and the epic's SC-005 rule out.
