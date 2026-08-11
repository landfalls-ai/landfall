# Research: Re-validate provider URLs at the moment of the outbound request

## R1 — Where the shared guard lives (dependency on #332)

**Decision**: Consume `@landfall/net-policy`'s `resolveAndValidate`/`safeFetch`/`SafeFetchError`
(the library #332 extracts from `libs/tenant-idp/src/{ip-policy,safe-fetch}.ts`) exactly as-is.
This story adds no address-classification logic of its own.

**Rationale**: #332's own success criterion (SC-005) requires exactly one implementation of the
address-classification policy to exist in the tree. Writing a second check here — even a thin
one — would violate that property the moment both stories are merged. `@landfall/net-policy`
already has everything this story needs: a DNS-resolution-aware validator (`resolveAndValidate`)
and a guarded fetch (`safeFetch`) that returns a validated-address `Response`-shaped result while
preserving the original `Host`/TLS server name.

**Status at the time of this writing**: `specs/106-url-ssrf-boundary/` (branch
`106-url-ssrf-boundary`) is complete (spec/plan/tasks/task-issues all done) but **not yet merged
to `dev`**. `libs/net-policy` does not exist in this checkout yet — `ip-policy.ts`/`safe-fetch.ts`
still live in `libs/tenant-idp`. This is handled the same way sibling stories in this epic/pipeline
already handle an unmerged prerequisite (e.g. #215 depending on #214's `writeApiToken`, "not yet
merged to `dev`"): tasks that need the extracted library are marked `[BLOCKED: #332]` in
`tasks.md`; the functions this story imports (`resolveAndValidate`, `safeFetch`, `SafeFetchError`)
have the exact same signature whether they are imported from `@landfall/tenant-idp` (today) or
`@landfall/net-policy` (after #332 merges), so the blocked tasks' actual code does not change
shape based on which one lands first — only the import path does.

**Alternatives considered**: Importing directly from `libs/tenant-idp` and switching the import
later — rejected because it produces a throwaway migration step and briefly creates the exact
"identity library imported by a telemetry library" inversion #332's own spec.md flags as the
reason it extracts `net-policy` in the first place.

## R2 — Guarding the Datadog SDK client (`libs/signals/src/plugins/datadog/datadog.plugin.ts`)

**Decision**: Construct the Datadog SDK's `Configuration` with a custom `httpApi: HttpLibrary`
that wraps `@landfall/net-policy`'s `safeFetch`, following the exact pattern already proven at
`apps/core-api/src/tenant-idp/oidc-client.factory.ts`'s `guardedFetch` (adapt the guarded
primitive to whatever fetch-like shape the calling client expects).

**Findings, verified by inspecting `@datadog/datadog-api-client@1.60.0`'s actual shipped
type declarations** (the version pinned in `pnpm-lock.yaml`; `libs/signals/package.json` ranges on
`^1.28.0`) — not assumed from documentation:

- `client.createConfiguration({ httpApi, authMethods, baseServer })` accepts an `httpApi` of type
  `HttpLibrary` (`{ send(request: RequestContext): Promise<ResponseContext> }`). This — not a
  bare `fetch` override — is the SDK's real extension point; a `ConfigurationParameters.fetch`
  field exists in the type declaration but is **not actually wired to anything** in the shipped
  `createConfiguration` implementation (verified by reading `configuration.js`) — passing it
  would silently do nothing, so it is explicitly NOT used here.
- The SDK's own default (`IsomorphicFetchHttpLibrary`) — reached when `httpApi` is omitted — is
  itself re-exported from the package's public `client` namespace (`export * from` in the
  library's `index.d.ts`, the same `client` import `datadog.plugin.ts` already uses) and exposes
  a **public, settable `fetch` property** that `executeRequest` prefers over its own default
  (`this.fetch || (isNode ? cross-fetch : native fetch)`). This is the lowest-risk integration
  point: construct `new client.IsomorphicFetchHttpLibrary()`, set `.fetch` to a guarded-fetch
  adapter function, and pass it as `httpApi` — reusing the SDK's own request/response handling
  (headers, compression, retry) entirely unmodified, changing only which low-level fetch it calls.
- The guarded-fetch adapter itself mirrors `oidc-client.factory.ts:guardedFetch` almost exactly:
  accept `(input, init)` in the WHATWG `fetch` shape the SDK calls with, call
  `@landfall/net-policy`'s `safeFetch(url, {method, headers, body, allowInsecureHttp, ...})`, and
  return a real `Response` (`new Response(result.body, {status, headers})`) so the SDK's own
  response-parsing code needs no change. A thrown `SafeFetchError` propagates as a rejected
  promise from `send()`, which the SDK's `executeRequest` already treats as a normal fetch failure
  (its existing `catch` block logs and rethrows) — this is what FR-007 relies on: the refusal
  reaches `DatadogPlugin`'s caller as an ordinary failed-request exception, not a new error type
  the caller has to special-case.

**Test-injection seam (FR-008)**: today's tests construct `DatadogPlugin` with only
`DatadogPluginConfig` — no injection point exists yet for a fake HTTP transport. This story adds
one constructor parameter, `fetchImpl?: typeof fetch` (defaulting to the guarded fetch built
internally when omitted), mirroring the exact shape `CoralogixPlugin` already uses
(`constructor(config, fetchImpl: typeof fetch = fetch)`, `libs/signals/src/plugins/coralogix/coralogix.plugin.ts:55`)
— the one sibling plugin in this same file tree that already solved "inject a fake transport for
tests" for a `fetch`-based plugin. When a test supplies `fetchImpl`, it is used directly (bypassing
`safeFetch` entirely, exactly as `CoralogixPlugin`'s tests already do) so existing/new unit tests
stay simple fakes; production code (no `fetchImpl` argument) always goes through the guarded path.

**Alternatives considered**: Wrapping at a higher level (intercepting `queryMetrics`/`listLogs`
results) — rejected, since the SDK issues the actual outbound connection deep inside its own
generated client code; nothing above the `HttpLibrary` boundary can observe or refuse the request
before it is made. Vendoring a request-level circuit breaker outside the SDK — rejected as
duplicate plumbing when the SDK already exposes exactly the seam needed.

## R3 — Guarding the mock adapter (`libs/integrations/src/mock-adapter.ts`)

**Decision**: When `ctx.fetchImpl` is not supplied by a caller (i.e. not a test), default to a
guarded fetch built from `@landfall/net-policy`'s `safeFetch` instead of `globalThis.fetch`. Add
one new optional field, `VerifyContext.allowInsecureHttp?: boolean`, resolved by whichever caller
constructs the context from `AppConfigService.integrations.allowInsecureUrls` (#332) — see
data-model.md for the exact shape and why this needs to be a context field rather than something
resolved only inside today's `IntegrationsService.configure()`/`.healthCheck()` call path.

**Rationale**: `MockIntegrationAdapter.verify()` already has exactly the injection seam this needs
— `VerifyContext.fetchImpl` (`libs/integrations/src/types.ts:38`) — used today only by tests. The
one-line change is what `f` resolves to when a test does not supply one:
`ctx.fetchImpl ?? buildGuardedFetch(ctx.allowInsecureHttp)` instead of
`ctx.fetchImpl ?? globalThis.fetch`.

**Why this is not fully covered by #332's `configure()`/`healthCheck()` boundary check alone**:
#332 re-validates immediately before `runHealthCheck` runs inside the SAME request — there is no
time gap for DNS to change between the two. The actual "validated once, dialled later" gap for
`verify()` specifically comes from a caller other than that immediate boundary: GitHub story #325
("a scheduled, single-flight re-verification sweep so credential rot is found before an incident
finds it" — open, not yet planned as of this writing) is exactly such a caller, invoking
`verify()` on a stored config long after any `configure()`/`healthCheck()` boundary check ran, with
no `checkUrlFields` re-run in between. This story does not implement that sweep (out of scope,
#325's own story) — it makes `verify()` itself safe regardless of which caller reaches it, present
or future, which is the more durable fix and the reason the guard belongs inside the adapter's own
fallback rather than only in today's one known caller.

**Scope confirmation**: `MockIntegrationAdapter` is a template/test adapter (per its own file
header) — no real customer telemetry flows through it — but it is a live, callable `fetch` today
(FR-002/User Story 2), and is the concrete fixture #332's own User Story 3 uses to prove its
schema-driven guard is durable. Leaving it unguarded here would mean this story's own SC-001
("every `fetch`-based provider read path") is false by construction.

## R4 — Redirect handling (spec Assumption, FR-006)

**Decision**: Defer entirely to whatever `@landfall/net-policy`'s `safeFetch` already does with
redirects — this story adds no redirect-handling logic of its own, consistent with R1's "exactly
one implementation" constraint.

**Finding**: `safeFetch`'s existing behavior (inherited unchanged from `libs/tenant-idp`) already
satisfies FR-006 as written ("re-validate per hop, or do not follow") — it is the same guarantee
`oidc-client.factory.ts`'s `guardedFetch` already relies on for OIDC discovery/JWKS fetches
against a customer-supplied issuer, a materially similar SSRF-adjacent surface. This story's tasks
include a regression test asserting that guarantee holds for the two new call sites (Datadog,
mock adapter), not a re-implementation of it.

## R5 — What is deliberately NOT in this story's scope

- **AWS/CloudWatch** (`libs/signals/src/plugins/cloudwatch/cloudwatch.plugin.ts`) — goes through
  the AWS SDK's own request-handler middleware chain, not `fetch`. Explicitly story #334
  (spec Assumptions, FR-010).
- **`libs/signals/src/plugins/coralogix/coralogix.plugin.ts`** — a third `fetch`-based read
  plugin discovered during research that has the *same* validated-then-stale risk shape as
  Datadog (a stored `apiBase`, a raw `this.fetchImpl(...)` call) but is **not named in the
  originating issue's explicit two-path scope** ("Two paths in scope, both `fetch`-shaped:
  `datadog.plugin.ts`... `mock-adapter.ts`..."). Recorded here as an honest gap rather than
  silently pulled into this story's scope or silently dropped — worth a narrow follow-up story
  once #332/#333 land, since `CoralogixPlugin` already has the exact `fetchImpl` constructor seam
  (R2) a guard would slot into with minimal change.
- **`libs/integrations/src/{datadog,coralogix,slack,pagerduty,...}-adapter.ts`** (the
  `configure`/`health-check` wizard adapters, distinct from the signals-read plugins above) — these
  are the paths #332 already covers at the `IntegrationsService.configure()`/`.healthCheck()`
  boundary; nothing here changes them.
