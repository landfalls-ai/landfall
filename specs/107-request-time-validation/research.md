# Research: Re-validate provider URLs at the moment of the outbound request

## R1 — The two in-scope call chains, verified against the current tree

**Datadog telemetry reads** (`libs/signals/src/plugins/datadog/datadog.plugin.ts:56-63`):
`TenantCredentialResolver.build()` (`apps/core-api/src/signals/tenant-credential-resolver.ts:370-380`)
constructs one `DatadogPlugin` per resolved connection, feeding it `apiBase: datadogApiBase(config)`
— a value derived from the stored `nonSecrets` config, never re-checked after the `datadogApiBase()`
call. The plugin builds its `@datadog/datadog-api-client` (`^1.28.0`, `libs/signals/package.json:14`)
`Configuration` **once**, in its constructor, and every subsequent `queryMetrics`/`listLogs` call
reuses that same client. `TenantCredentialResolver.build()`'s result is cached for
`CREDENTIAL_CACHE_TTL_MS` (60s, feature 046) — so today a plugin, and the `apiBase` it was built
with, is reused for up to 60 seconds without any re-check at all, let alone a re-check per read.

**The mock/template adapter's connectivity check** (`libs/integrations/src/mock-adapter.ts:22-26`):
`verify()` reads `config.baseUrl` and calls `ctx.fetchImpl ?? globalThis.fetch` directly. `verify()`
is reached **only** through `IntegrationRegistry.runHealthCheck()` (`libs/integrations/src/registry.ts:41`),
itself called only from `IntegrationsController`'s `configure`/`health-check` routes
(`apps/core-api/src/integrations/integrations.service.ts:240,293`) — confirmed by grep: no other
call site invokes `adapter.verify()` anywhere in the tree. This means the mock adapter's guarded
fetch is entirely inside the `configure`/`health-check` request lifecycle that sibling story #332
(`specs/106-url-ssrf-boundary/`) already wraps with `checkUrlFields()` **before** `runHealthCheck`
is invoked.

**Decision**: this is not redundant with #332. `checkUrlFields` performs one DNS resolution to
validate the submitted/stored URL; `ctx.fetchImpl ?? globalThis.fetch`'s subsequent call performs
its **own, independent** DNS resolution when the actual HTTP request is made a moment later. Two
independent resolutions of the same hostname is precisely the "validate then connect by hostname"
race `safe-fetch.ts`'s own header names as *"not a control, a race"* — #332 closes the boundary
gate, this story closes the race behind it. Confirmed structurally: `checkUrlFields` and the
`ctx.fetchImpl` call are two distinct function calls with no address pinned between them.

## R2 — Both call chains already have a catch-and-degrade layer; this is load-bearing for FR-008/US2

Verified by reading the actual code, not assumed:

- `PluginRegistry.invoke()` (`libs/signals/src/registry/registry.ts:79-101`) wraps every call to
  `plugin.invoke(operation, params, ctx)` in a `try/catch` and turns **any** thrown error into
  `{ partial: true, error: errorMessage(error), raw: undefined, ... }` — its own header states this
  explicitly: *"`invoke()` NEVER throws for a source failure ... It is never a silent empty
  'healthy' result."* This is the Datadog telemetry read path's existing "source unavailable"
  mechanism.
- `IntegrationRegistry.runHealthCheck()` (`libs/integrations/src/registry.ts:41-50`) wraps
  `adapter.verify()` in an equivalent `try/catch`, turning any thrown error into
  `{ ok:false, status:'failed', detail: e.message }` — the mock adapter's existing "connectivity
  check failed" mechanism.

**Consequence for design**: because `SafeFetchError` (`libs/tenant-idp/src/safe-fetch.ts:45-53`,
to be reached via `@landfall/net-policy` once #332 lands) is a plain `Error` subclass, a guard that
simply **throws** on a policy failure is automatically converted into each call site's own,
already-existing graceful-degradation shape — no new error-handling code is needed at either call
site to satisfy FR-008/FR-009. This is the single biggest scope reducer this research turned up:
the two `fetch`-shaped calls this feature guards were **already** wrapped in resilient plumbing;
the feature is inserting a check that fails safely into infrastructure proven to already fail
safely, not building the failing-safely part itself.

## R3 — What "connect to the exact address just validated" (FR-003) requires

`resolveAndValidate` alone (`safe-fetch.ts:130-200`) only classifies; it does not connect. The
actual DNS-rebinding close comes from `safeFetch()`'s `connectAndRead()` (`safe-fetch.ts:270-340`),
which pins the connection to the already-resolved address via a `lookup` override passed to
`node:http`/`node:https`'s `Agent`+`request()` — explicitly **not** `globalThis.fetch` (undici),
because undici silently ignores a Node `Agent` (`safe-fetch.ts:276-283`'s own documented reason).

**Decision**: the mock adapter's read (a simple GET, following the existing `ctx.fetchImpl`
contract) adopts `safeFetch()` directly via a thin adapter function that satisfies the
`typeof fetch` shape `VerifyContext.fetchImpl` already declares — converting `SafeFetchResult`
(`{status, headers, body, chain}`) into a minimal `Response`-shaped return value (only what
`mock-adapter.ts:25`'s `r.ok`/`r.status` usage needs). This function becomes the **new default**
for `ctx.fetchImpl` (`ctx.fetchImpl ?? guardedFetch`, replacing today's
`ctx.fetchImpl ?? globalThis.fetch`) — a test that supplies its own `ctx.fetchImpl` (US3) continues
to bypass the guard exactly as it bypasses `globalThis.fetch` today, because the seam itself is
unchanged; only the *default* changes.

## R4 — The Datadog client's transport is not `fetch`-shaped; the injection point needs implementation-time confirmation

`@datadog/datadog-api-client` (an OpenAPI-Generator-produced TypeScript client) does not read
`globalThis.fetch` or accept a `VerifyContext`-style seam — `DatadogPlugin`'s constructor builds a
`client.Configuration` from `apiBase`/`apiKey`/`appKey` alone (`datadog.plugin.ts:56-63`) and every
subsequent SDK call reuses it. OpenAPI-Generator TypeScript clients of this shape conventionally
expose an overridable `configuration.httpApi: HttpLibrary` (`{ send(request): Promise<response> }`)
as their actual network layer — this is the injection point research recommends, mirroring the
`customFetch` pattern `oidc-client.factory.ts:178` already uses for `openid-client`, but this
package's exact interface was **not verified against the installed dependency** (this planning
session has no `node_modules` available to inspect `^1.28.0`'s actual generated types).

**Recorded as a genuine, flagged unknown, not a confident guess** (mirroring feature 049's R3
precedent for the same kind of gap): implementation MUST confirm the client's real `httpApi`/
`HttpLibrary` shape against the installed package before building on it.

- **If `configuration.httpApi` is overridable** (expected): implement a small `HttpLibrary` that
  performs `resolveAndValidate` + a pinned connection (the same primitives `safeFetch` already
  composes) per request, and set it once at `DatadogPlugin` construction. This achieves genuine
  per-read re-validation with connection pinning, matching the mock adapter's design exactly.
- **If it is not overridable** (fallback, only if R4's assumption is wrong): `DatadogPlugin`
  performs `resolveAndValidate(config.apiBase)` itself, once per `invoke()` call, immediately
  before delegating to the SDK client — refusing (throwing `SafeFetchError`, caught by
  `PluginRegistry.invoke()` per R2) before any SDK call is made when the check fails. This
  satisfies FR-001/FR-002/FR-007 (re-validate every read, refuse on failure) but is weaker on
  FR-003's DNS-rebinding closure, since the SDK's own subsequent connection is a second,
  independent resolution of the same, already-validated hostname — the exact race this feature
  exists to close, reopened one layer down. This fallback is recorded so implementation is not
  blocked if R4's assumption doesn't hold, with the gap named rather than silently accepted.

## R5 — Redirect re-validation (FR-006) is inherited, not built

`safeFetch()` already re-validates every redirect hop from scratch (`safe-fetch.ts:220-266`,
`resolveAndValidate` is called again inside the hop loop). Adopting `safeFetch` for the mock
adapter's read gets this for free. The Datadog telemetry API does not itself redirect in normal
operation (a JSON REST API, not a redirect-issuing service) — FR-006 is scoped to whichever
mechanism ends up carrying the actual connection (R4), and is trivially satisfied if that
mechanism is `safeFetch`-composed.

## R6 — Scope boundary with sibling story #334 (AWS/CloudWatch), reconfirmed against the actual code

`libs/signals/src/plugins/cloudwatch/cloudwatch.plugin.ts` and `libs/integrations/src/aws-adapter.ts`
both construct AWS SDK clients (`STSClient`, CloudWatch client) — the AWS SDK's request pipeline is
its own `requestHandler` abstraction, unrelated to `fetch` or to `@datadog/datadog-api-client`'s
transport. Confirmed there is no shared code between the AWS path and either path this story
covers — the two stories can land in either order with zero merge conflict and zero shared
implementation.

## Decisions summary

| # | Decision | Rationale |
|---|---|---|
| D1 | Guard by throwing, not by returning a refusal value | Both call chains already convert a thrown error into their existing graceful-degradation shape (R2) — zero new error-handling code needed at either call site |
| D2 | Mock adapter: `guardedFetch` (a `safeFetch`-backed `typeof fetch` adapter) becomes the new default for `ctx.fetchImpl` | Preserves the existing test-substitution seam exactly (US3); connects via `safeFetch`'s pinned-address transport (R3), closing the DNS-rebinding race fully |
| D3 | Datadog plugin: guard at the SDK client's `httpApi`/`HttpLibrary` transport seam if available, else a per-`invoke()` pre-flight `resolveAndValidate` | R4 — genuine unknown pending implementation-time confirmation against the pinned `^1.28.0` dependency; both options are recorded so neither blocks implementation |
| D4 | No new cache, no new TTL | Re-validation happens on every read by construction (D2/D3 run per call), not on a timer — matches FR-001's literal requirement more precisely than reusing the 60s credential cache would |
| D5 | AWS/CloudWatch path stays out of scope | Confirmed structurally (R6) — zero shared code with either in-scope path; sibling story #334's separate, already-scoped territory |
