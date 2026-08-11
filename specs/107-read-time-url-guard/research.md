# Phase 0 Research: Read-Time URL Guard for Fetch-Based Provider Paths

## R1 — Where the shared guarded-fetch adapter lives (dependency on sibling story #332)

**Question**: Sibling story #332 (`specs/106-url-ssrf-boundary/`, branch `106-url-ssrf-boundary`, epic #331's own save-time story) records extracting `libs/tenant-idp/src/safe-fetch.ts` + `ip-policy.ts` verbatim into a new pure `libs/net-policy`, with `libs/tenant-idp` re-exporting the same names. As of this research, `106-url-ssrf-boundary` has NOT merged to `dev` and `libs/net-policy` does not exist in this tree yet.

**Decision**: This story imports `safeFetch`/`resolveAndValidate` from `@landfall/tenant-idp` (today's real, existing, verified-present home) rather than blocking on #332's extraction landing first. If `libs/net-policy` already exists at implementation time (because #332 merged first), the import source is `@landfall/net-policy` instead — same function names, same behavior, a one-line import-path change with no logic change either way. This is recorded as a task-level decision point (tasks.md), not a hard block, mirroring the pattern sibling stories #292/#293/#094 already used for their own dependencies on #332/#308.

**Rationale**: The two stories touch disjoint files (#332 touches `integrations.controller.ts`/`integrations.service.ts`'s save-time validation; #333 touches `datadog.plugin.ts`/`mock-adapter.ts`'s read-time network layer) and share no code path, so there is no correctness reason to serialize them. Blocking on #332 merging first would only be about import-source tidiness, which is exactly what epic #331's own success criterion ("exactly one implementation of the address policy exists in the tree when this closes") already requires be reconciled by the time the EPIC closes, not by the time THIS story closes.

**Alternatives considered**: (a) Wait for #332 to merge before starting — rejected, needlessly serializes two independently-buildable stories with the pipeline's own parallel-worker model. (b) Vendor a second copy of `safeFetch` — rejected outright, directly contradicts epic #331's Constitution check and "exactly one implementation" success criterion.

## R2 — Generalizing `oidc-client.factory.ts`'s `guardedFetch` into a reusable adapter

**Question**: `apps/core-api/src/tenant-idp/oidc-client.factory.ts:159-186` already has a private `guardedFetch` method that adapts `safeFetch`'s custom `{status, headers, body, chain}` result shape into a standard `fetch(input, init) => Promise<Response>` signature, for injection into `openid-client`'s `customFetch` hook. Both of this story's integration points need the exact same adaptation shape (input normalization from `string | URL | Request`, header normalization, method restricted to what the caller needs, and wrapping the result back into a real `Response`).

**Decision**: Extract a small, standalone, exported `createGuardedFetch(options?: SafeFetchOptions): typeof fetch` factory (or equivalent named function) alongside `safeFetch` itself — logically it belongs beside the primitive it wraps, so it lives in the same module chosen by R1 (`libs/tenant-idp` today, `libs/net-policy` once #332's extraction lands). `oidc-client.factory.ts`'s own private `guardedFetch` method MAY be re-pointed at this shared function in the same change (pure dedup, zero behavior change, existing OIDC test suite is the regression gate) but is NOT required for this story's acceptance criteria — the important thing is that a THIRD hand-written copy of the same adaptation logic is not created for Datadog and mock-adapter.

**Rationale**: Verified by reading `oidc-client.factory.ts:159-186` directly — the adaptation logic (Headers-instance vs. array vs. plain-object normalization, method coercion, wrapping into `new Response(...)`) is real, non-trivial code, not a one-liner. Writing it a second and third time is exactly the drift risk Principle I (buy/adopt over build) exists to prevent, one level down from "don't reimplement the address policy" to "don't reimplement the adapter around it."

**Alternatives considered**: Leave each of Datadog/mock-adapter to hand-roll their own adaptation — rejected; three near-identical, subtly-divergent implementations of the same non-trivial marshaling logic is a maintenance and correctness liability the codebase does not otherwise have (every existing provider adapter's `ctx.fetchImpl ?? globalThis.fetch` fallback is a plain `fetch`-shaped function precisely because nothing generic-but-guarded existed before now).

## R3 — Wiring point for the Datadog plugin

**Question**: `DatadogPlugin` (`libs/signals/src/plugins/datadog/datadog.plugin.ts:56-64`) constructs `@datadog/datadog-api-client`'s SDK client via `client.createConfiguration({ authMethods, baseServer: new client.ServerConfiguration(config.apiBase, {}) })`. Does the SDK's configuration accept a custom `fetch` implementation, and if so, in what shape?

**Decision**: Verified against the published `@datadog/datadog-api-client@1.60.0` (the version this repo pins, per `pnpm-lock.yaml`) type declarations: `ConfigurationParameters` accepts a top-level `fetch` field (a custom fetch function) independently of `httpApi`/`baseServer`, and defaults to `IsomorphicFetchHttpLibrary` when neither is supplied. `DatadogPluginConfig` gains one new, optional field:

```ts
export interface DatadogPluginConfig {
  apiBase: string;
  apiKey: string;
  appKey: string;
  /** Test seam, mirrors every other adapter's ctx.fetchImpl. Defaults to a
   *  guarded fetch in production — never globalThis.fetch directly. */
  fetch?: typeof fetch;
}
```

The constructor passes `fetch: config.fetch ?? createGuardedFetch()` into `client.createConfiguration(...)`. `apps/core-api/src/signals/tenant-credential-resolver.ts:369-378` (the one production call site that builds a `DatadogPluginConfig`) needs NO change — it never sets `fetch` today and does not need to; the plugin's own default is the guard.

**Rationale**: This is the least invasive wiring point — the SDK already asks for exactly the seam this story needs, so no request/response interception outside the SDK's own supported extension point is required, and the plugin's constructor (not the credential resolver) is where a default belongs, matching how `VerifyContext.fetchImpl` defaults are resolved locally inside each adapter's own `verify()` rather than upstream.

**Alternatives considered**: (a) Monkey-patch `globalThis.fetch` for the duration of a Datadog call — rejected outright; global mutable state is exactly the kind of implicit, easy-to-bypass-later control epic #331 exists to replace with an explicit one, and it would be unsafe under concurrent requests on a single Node process (Principle III statelessness). (b) Wrap the constructed API client's methods post-hoc to intercept outbound calls — rejected; more code than accepting the SDK's own documented `fetch` parameter, and not proven to intercept every internal call path the SDK might take.

## R4 — Wiring point for the mock/template provider

**Question**: `MockIntegrationAdapter.verify()` (`libs/integrations/src/mock-adapter.ts:20-27`) already has the exact seam this story needs: `const f = ctx.fetchImpl ?? globalThis.fetch;`. Does simply changing the fallback close the gap, and does this "verify()" call genuinely count as a "read" for this story's purposes given verify() is nominally a save-time/health-check operation?

**Decision**: Yes to both. The fallback becomes `ctx.fetchImpl ?? createGuardedFetch()`. This qualifies as in-scope "read-time" behavior (not merely a save-time duplicate of #332's own check) because `verify()` is invoked from more than one call site with a STORED, previously-validated config: `IntegrationsService.healthCheck()` re-runs `verify()` against a saved connection's already-persisted config on every manual "re-check" click, and sibling story #325's scheduled re-verification sweep (`specs/100-credential-reverify-sweep/`, not yet merged) will call the identical path on a recurring cadence — precisely the "validated in March, dialled in August" scenario spec.md's User Story 1 describes. Every one of those calls goes through `ctx.fetchImpl ?? globalThis.fetch` today with zero re-validation.

**Rationale**: The issue's own "Design constraints" section explicitly lists `libs/integrations/src/mock-adapter.ts:25` as in scope, and the mock/template adapter is registered unconditionally into the live production `IntegrationRegistry` (`integrations.service.ts:114`) — confirmed by reading the registration call directly, not assumed — so it is reachable exactly like a real provider, including by the reverify sweep once #325 lands.

**Alternatives considered**: Treat `verify()` as save-time-only and out of scope for this story — rejected; it would leave the exact re-verification-sweep call path (#325) unguarded, defeating the point of "at the moment of the read, not only at save time."

## R5 — "Unavailable source" surfacing already exists — zero new plumbing needed

**Question**: Spec.md User Story 2 (FR-008/FR-009) requires a read-time refusal to present as an ordinary unavailable-source outcome to the investigation, never a raw/unhandled error. What does this actually require building?

**Decision**: Nothing new at the diagnosis-agent or investigation layer. Verified by reading the full call chain: `PluginRegistry.invoke()` (`libs/signals/src/registry/registry.ts:78-101`) already wraps every plugin call in `try { … } catch (error) { return { …, partial: true, error: errorMessage(error) } }` — this is the SAME mechanism that already degrades any CloudWatch/Datadog transport failure today, documented in the file's own header as "Graceful degradation (FR-010)". `IntegrationRegistry.runHealthCheck()` (`libs/integrations/src/registry.ts:39-50`) does the equivalent for `verify()`: any thrown error becomes `{ ok: false, status: 'failed', detail: e.message }`, never a rethrow. `apps/core-api/src/diagnosis/live-data.ts`'s `query`/`discover` ports (the layer the diagnosis agent actually calls) pass `PluginRegistry.invoke()`'s return value straight through with no unwrapping — so a `partial: true` refusal envelope already reaches the agent as data, not an exception.

This means the ONLY new code needed for FR-008/FR-009 is: (1) the guard itself must THROW (never resolve with a masked/empty success) when it refuses an address, so these existing catch-alls actually fire; and (2) the thrown error's `message` must be worded distinctly from a genuine provider error, so an operator reading `detail`/`error` in a health-check result or a `RawResult` envelope can tell "the address was refused" apart from "the provider rejected the credential" — satisfied for free by `SafeFetchError`'s existing typed `reason` (`libs/tenant-idp/src/safe-fetch.ts:32-44`), whose `message` is already written to be operator-legible without leaking to an unprivileged caller (per that file's own existing discipline, reused unchanged).

**Rationale**: This is a direct instance of Principle I (reuse over build) at the application-error-handling layer, verified by reading the real code at every hop rather than assumed from the class names.

**Alternatives considered**: Add a new explicit `unavailable-source` outcome type threaded through `live-data.ts` (as sibling story #328 did for the DIFFERENT "known-unhealthy source" pre-check case) — rejected as unnecessary here; #328's case is a PRE-flight check before a plugin is even reached (no live network attempt to react to), whereas this story's refusal happens INSIDE a call that was always going to go through the existing catch-all, so reusing it is strictly correct and smaller.

## R6 — Redirect handling and address pinning are already implemented, not new work

**Question**: Spec.md FR-005/FR-006/FR-007 (redirect re-validation, connect-to-validated-address, Host/SNI preservation) — how much of this needs new code?

**Decision**: Zero new logic. `resolveAndValidate`/`safeFetch` (`libs/tenant-idp/src/safe-fetch.ts:118-200`+) already implement all three: every resolved address is validated before connecting, the connection is made to the validated address with `Host`/SNI preserved (the file's own header explains this is the DNS-rebinding control), and `maxRedirects` re-validates or refuses each hop. This story's job is exclusively getting the two in-scope call sites to ROUTE THROUGH this existing, already-tested mechanism — no new redirect or address-pinning logic is written.

**Rationale**: Re-confirms R1–R4's framing: this is a wiring story, not a new-security-primitive story. The primitive was fully built and tested by feature 043.

## R7 — Datadog SDK's response-consumption contract (verifying `fetch` compatibility)

**Question**: Does the Datadog SDK's `HttpLibrary.fetch` option genuinely accept a standard `fetch`-shaped function, or does it expect a narrower/wider contract that would make `createGuardedFetch()`'s output incompatible?

**Decision**: Verified against the published type declarations for `@datadog/datadog-api-client@1.60.0`: the SDK's default `IsomorphicFetchHttpLibrary` itself wraps a standard `fetch`, and `ConfigurationParameters.fetch` is documented as "a custom fetch function" at the same level as `httpApi`. A function matching `(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>` — exactly `createGuardedFetch()`'s output type, and exactly what `oidc-client.factory.ts`'s existing `guardedFetch` already produces for `openid-client` — satisfies this contract. No adapter shim beyond what R2 already builds is required.

**Rationale**: Confirmed from the SDK's own shipped type declarations rather than assumed from the package name; this was the one open technical risk in the plan (an SDK that only accepted its own bespoke `HttpLibrary` interface with no `fetch`-shaped escape hatch would have forced a materially larger adapter). It does not.
