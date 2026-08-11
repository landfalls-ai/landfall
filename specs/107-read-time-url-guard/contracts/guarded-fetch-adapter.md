# Contract: Guarded-Fetch Adapter

This is an internal library contract (no HTTP/wire contract changes — this feature adds no endpoint and changes no request/response shape any external client observes). It documents the function boundary the two in-scope provider paths adopt.

## `createGuardedFetch(options?: SafeFetchOptions): typeof fetch`

**Location**: `libs/tenant-idp/src/safe-fetch.ts` (or `libs/net-policy`, per research.md R1 — whichever holds `safeFetch`/`ip-policy` at implementation time).

**Behavior**:

- Returns a function with the standard web `fetch` signature: `(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>`.
- On each call, resolves the target hostname to its address(es) **fresh** — no caching of a prior resolution or a prior verdict across calls (research.md R1/R6: the entire point is that a validation from an earlier call must not be trusted for a later one).
- Every resolved address is validated against the existing address-classification policy (`libs/tenant-idp/src/ip-policy.ts`, unchanged). A partial pass (some addresses allowed, some not) is a full refusal, per that module's existing "a mixed result is refused outright" rule.
- On an allowed address: connects to the specific validated address (not a second hostname re-resolution), preserving `Host` and TLS SNI, and returns a real `Response` wrapping the upstream body/status/headers.
- On a redirect response (3xx with `Location`): re-validates the redirect target through the same policy before following it, up to `options.maxRedirects` (existing default from `safe-fetch.ts`'s `DEFAULTS`); exceeding the cap or a validation failure on any hop refuses the whole request.
- On refusal (address, scheme, DNS failure, too-many-redirects, etc.): **throws** `SafeFetchError` (existing type, unchanged) with a `reason` field distinguishing the refusal class. Never resolves with an empty/masked "success."
- Does **not** catch its own errors — callers are responsible for handling the throw. Both of this story's callers rely on an already-existing catch-all one layer up (`PluginRegistry.invoke()`, `IntegrationRegistry.runHealthCheck()`) rather than adding a new one.

**Non-goals for this contract**: this adapter does not change `safeFetch`'s own signature, options, or SSRF policy — it is purely a shape adapter from `safeFetch`'s `{status, headers, body, chain}` result onto a standard `Response`, so a `fetch`-shaped seam (an SDK's custom-fetch option, an adapter's `ctx.fetchImpl` default) can consume it without knowing `safeFetch` exists.

## Consumer 1: `DatadogPlugin`

**Location**: `libs/signals/src/plugins/datadog/datadog.plugin.ts`

- `DatadogPluginConfig` gains an optional `fetch?: typeof fetch` field (data-model.md).
- The constructor passes `fetch: config.fetch ?? createGuardedFetch()` into `client.createConfiguration({...})`.
- **Test seam preserved**: existing/future tests construct `DatadogPlugin` with `{ apiBase, apiKey, appKey, fetch: someStub }` to bypass the guard entirely, exactly as they inject fixtures today for every other collaborator.
- **Production default**: the credential resolver (`tenant-credential-resolver.ts`) never sets `fetch` — the plugin's own default applies unconditionally in production.

## Consumer 2: `MockIntegrationAdapter`

**Location**: `libs/integrations/src/mock-adapter.ts`

- `verify()`'s existing line `const f = ctx.fetchImpl ?? globalThis.fetch;` becomes `const f = ctx.fetchImpl ?? createGuardedFetch();`.
- **Test seam preserved**: `VerifyContext.fetchImpl` is unchanged in shape and every existing test that supplies it continues to bypass the guard exactly as before (spec.md FR-010/SC-004).
- **Production default**: any call to `verify()` that does not explicitly supply `ctx.fetchImpl` (the `IntegrationsService.healthCheck()`/`configure()` production call sites) now guards every request.

## Explicitly out of contract scope

- The AWS/CloudWatch path (`libs/integrations/src/aws-adapter.ts`, `libs/signals/src/plugins/cloudwatch/cloudwatch.plugin.ts`) — does not go through `fetch` at all (AWS SDK request handler), covered by sibling story #334.
- Every other provider adapter's `ctx.fetchImpl ?? globalThis.fetch` fallback (Slack, PagerDuty, Opsgenie, Teams, Telegram, Azure, GCP, Coralogix) — these call fixed, hardcoded provider hosts, never an organization-supplied `type: 'url'` field, so they carry no SSRF surface and are unchanged by this story.
- `apps/core-api/src/tenant-idp/oidc-client.factory.ts`'s own `guardedFetch` — MAY be refactored to call the new shared adapter (dedup), but no behavior change is required or in scope for this story's acceptance criteria.
