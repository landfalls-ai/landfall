# Research: Guard fetch-based provider reads at request time

## R1 — Sequencing against story #332's `libs/net-policy` extraction

**Decision**: Import the guarded fetch from wherever it currently lives at implementation time —
`@landfall/net-policy` if story #332's extraction (`specs/106-url-ssrf-boundary/`, task T004) has
already merged to `dev`, otherwise `@landfall/tenant-idp`'s existing `safe-fetch`/`ip-policy` exports
directly, with a follow-up one-line import-path change once #332 lands. Either way, the underlying
`resolveAndValidate`/`safeFetch` implementation is byte-identical — the two stories differ only in
which package name the import statement uses.

**Rationale**: The two stories are independently valuable (the epic explicitly separates them so
neither is silently dropped) and this story's own acceptance criteria do not depend on the library's
package name. Blocking this story's planning on #332 merging first would violate the "spec/plan
independently, sequence implementation" posture this pipeline already uses elsewhere (e.g. spec 107
existing at all, ahead of 106 merging).

**Alternatives considered**: Wait for #332 to merge before starting this story's implementation —
rejected as an unnecessary serialization; the two stories touch disjoint files (106: `libs/integrations/
src/validate.ts` + `integrations.service.ts`'s `configure`/`health-check`; 107: `libs/signals`'s
Datadog plugin + `verify()`'s default-fetch wiring), so parallel implementation is safe and only the
final import path needs reconciling.

## R2 — Injecting the guard into `@datadog/datadog-api-client`

**Decision**: `@datadog/datadog-api-client`'s generated `Configuration` accepts an injectable HTTP
transport (`ConfigurationOptions.httpApi`, implementing the library's `HttpLibrary` interface —
`send(request: RequestContext): Observable<ResponseContext>`, the same seam the SDK's own default
`IsomorphicFetchHttpLibrary` implements). A new `SafeFetchHttpLibrary` implements that interface by
adapting a `RequestContext` (method, URL, headers, body) into a `safeFetch` call and adapting the
result back into a `ResponseContext` — the same shape of adaptation `oidc-client.factory.ts`'s
`guardedFetch` already performs for `openid-client`'s `customFetch` hook, just against a different
target interface.

**Rationale**: This is a construction-time seam, not a per-call wrapper — once `DatadogPlugin`'s
constructor passes `httpApi: new SafeFetchHttpLibrary()` into `client.createConfiguration(...)`,
every request either API instance (`MetricsApi`, `LogsApi`) makes goes through it, so there is one
place to get this right rather than one per operation.

**Alternatives considered**: Wrapping `globalThis.fetch` globally (monkey-patching) for the process —
rejected: it would guard every HTTP call in the process indiscriminately (including unrelated
libraries), is exactly the kind of implicit, hard-to-audit control feature 043's own header warns
against, and would not compose with per-tenant/per-request behavior. Passing a guarded `fetch` via
some `fetchImpl`-shaped option on the Datadog client — rejected: the SDK does not expose a bare-fetch
override, only the `HttpLibrary` interface; adapting to what the SDK actually offers avoids fighting
its API.

## R3 — Wiring the default `fetchImpl` for `verify()`

**Decision**: The real (non-test) call site(s) in `apps/core-api/src/integrations/integrations.service.ts`
that construct `VerifyContext` for a live `configure`/`health-check` invocation supply a guarded-fetch
-backed function as `fetchImpl` whenever they are not already overriding it. `MockIntegrationAdapter`'s
`verify()` already does `ctx.fetchImpl ?? globalThis.fetch` — with the guarded default now supplied by
the caller, the `?? globalThis.fetch` branch is only ever reached if some future call site forgets to
set it, which is caught by SC-003's adapter-test regression rather than left as a silent gap.

**Rationale**: This keeps `VerifyContext.fetchImpl`'s existing contract exactly as-is (adapters still
just read `ctx.fetchImpl`) while moving "what is the production default" to one place the service
already owns, rather than teaching every adapter to import the guard itself — matching FR-002's
requirement that the guard apply to any adapter's unguarded `verify()`, present or future, without a
per-adapter code change.

**Alternatives considered**: Have every adapter import and call the guarded fetch directly instead of
relying on `ctx.fetchImpl` — rejected: this is exactly the "future adapter forgot to guard itself"
failure mode FR-002 is written to prevent; centralizing the default at the one place `VerifyContext`
is constructed is schema-driven in the same spirit story #332's `findUrlFields` is.

## R4 — Testing the rebind race and the redirect/DNS-double behavior

**Decision**: Reuse the fake-resolver injection point `safe-fetch.ts`'s own existing test suite already
uses (an injectable DNS lookup function) to make a single stored hostname resolve to a permitted
address on call 1 and a forbidden address on call 2, proving SC-002 without needing real DNS or a
live network. Redirect re-validation (FR-005) is asserted by exercising the shared guarded fetch's
existing redirect-handling test cases against a Datadog-shaped request, not by re-implementing
redirect logic in `SafeFetchHttpLibrary` — the adapter's job is only to shape requests/responses, the
policy logic (including its redirect behavior) stays entirely inside the one shared implementation.

**Rationale**: Matches FR-008 — exactly one implementation of the address-classification/guarded-fetch
policy, including its redirect behavior, must exist. A second, adapter-local redirect implementation
would violate that even if it happened to behave identically today.

**Alternatives considered**: Standing up a real local HTTP server with a redirect response for the
test — rejected as unnecessary given the shared guard's own suite already covers redirect-hop
re-validation; duplicating that coverage here would test the adapter, not re-test the policy.
