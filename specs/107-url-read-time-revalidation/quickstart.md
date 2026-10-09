# Quickstart: Re-validate provider URLs at the moment of the outbound request

Manual smoke test, once implemented, against a local dev stack with `@landfall/net-policy`
(story #332) available.

## 1. Working configuration is unaffected

1. Configure the Datadog integration with a real (or LocalStack-permitted, in dev) `apiBase`.
2. Trigger a live read (e.g. a diagnosis-agent investigation, or directly via the signals read
   surface) that queries Datadog.
3. **Expect**: the read succeeds exactly as before this feature.

## 2. A stored URL that now resolves to a forbidden address is refused at read time

1. Configure the Datadog integration with an `apiBase` hostname you control the DNS for, currently
   resolving to a permitted address — `configure` should succeed (story #332).
2. Change that hostname's DNS record to resolve to a loopback/private address (e.g. `127.0.0.1`).
3. Trigger a live read against Datadog.
4. **Expect**: the read is refused before any connection is attempted to the new address (assert
   via `SafeFetchOptions.onConnect`/an equivalent test hook — never merely "the request errored").
   The investigator/agent sees a standard "source unavailable" outcome, not an unhandled exception.

## 3. The mock adapter's credential never reaches a forbidden host

1. Configure the mock/test integration adapter with `baseUrl` set to a forbidden address (e.g.
   `http://169.254.169.254/`) and a real `apiKey`.
2. Run `POST :id/health-check`.
3. **Expect**: refused before any request — including the `Authorization: Bearer <apiKey>` header —
   leaves the process.

## 4. A redirect cannot be used to reach a forbidden address

1. Stand up a test HTTP server on a permitted address that responds with a redirect to a
   loopback/private address.
2. Point a `fetch`-based provider path at it (e.g. the mock adapter's `baseUrl`, a Grafana/Loki/
   Prometheus `baseUrl` via `TenantCredentialResolver.deps().fetchImpl`, or Datadog's `apiBase` via
   its `createConfiguration({ fetch: ... })` wiring — corrected 2026-09-11, no `DatadogHttpLibrary`
   class; see `contracts/datadog-http-library.md`).
3. **Expect**: the redirect target is refused; no connection is made to it.

## 5. Existing tests keep passing unmodified

1. Run the adapter test suites that inject `VerifyContext.fetchImpl` (mock adapter and any sibling
   adapters using the same seam).
2. **Expect**: all pass unchanged — the guard only applies when `fetchImpl` is NOT supplied.

## 6. `oidc-client.factory.ts` regression (R1 dedup)

1. Run the existing tenant-IdP `oidc-client.factory` test suite (feature 043).
2. **Expect**: passes unmodified after `guardedFetch` is extracted to `@landfall/net-policy` and
   `oidc-client.factory.ts`'s own copy becomes a thin delegating wrapper — zero behavior change.
