# Quickstart: Read-Time URL Guard for Fetch-Based Provider Paths

Manual verification steps for this feature, once implemented. All steps assume a local dev environment (`pnpm dev:up`, `pnpm nx serve core-api`).

## 1. Confirm an allowed Datadog address still works (no regression)

1. Configure a Datadog connection for a test organization with `apiBase` pointing at a reachable, allowed address (e.g. the default `https://api.datadoghq.com`, or a local stub server bound to a routable, non-private test address).
2. Trigger a live read (an investigation query, or the health-check endpoint).
3. **Expect**: the read succeeds exactly as before this feature — same response, same latency order of magnitude. This is SC-005.

## 2. Confirm a disallowed address is refused at read time, not merely at save time

1. Configure a Datadog connection with an `apiBase` that resolves, at the moment of configure, to an allowed address (so it passes sibling story #332's save-time check).
2. Without re-saving the connection, change what that hostname resolves to (in a test environment: point a test DNS zone or `/etc/hosts`-equivalent at a private/loopback address; in an automated test: use `classifyAddressOverride`/`classifyHostnameOverride`-style injection at the plugin's own `fetch` seam, or a stub `dns.lookup`).
3. Trigger a live read from that same connection.
4. **Expect**: the read is refused — no connection is made to the newly-resolved address (confirm via a network-level check, e.g. a listener on that address sees no connection). This is SC-002.
5. **Expect**: the investigation/health-check surface reports this source as unavailable (a `partial: true`/`error` `RawResult`, or a `status: 'failed'`/`detail` `HealthResult`) — not an unhandled exception, not a raw stack trace. This is SC-003.

## 3. Confirm the mock/template provider's health-check read is guarded too

1. Configure the `mock` provider with a `baseUrl` that later resolves to a disallowed address (same technique as step 2).
2. Trigger `POST /o/:slug/integrations/mock/health-check` (or the equivalent re-verify action) without supplying `config` (so it re-verifies the STORED value).
3. **Expect**: `status: 'failed'` with a `detail` that names an address refusal, distinguishable from "health check HTTP 4xx/5xx" (the provider's own genuine error text, unchanged — FR-011).

## 4. Confirm existing adapter tests still pass unmodified

```bash
pnpm nx test signals
pnpm nx test integrations
```

**Expect**: every existing test that injects `fetchImpl`/a stub `fetch` (Datadog plugin tests, mock-adapter tests, every other adapter's `verify()` tests) passes with zero code changes to the test files themselves. This is SC-004 — a diff on any existing `*.spec.ts` file under these two libraries should be empty except for tests genuinely added by this feature.

## 5. Confirm redirects are handled safely

1. Configure a Datadog (or mock) connection whose address serves an HTTP redirect to a disallowed address.
2. Trigger a read.
3. **Expect**: the redirect is either not followed, or is refused when re-validated at that hop — the final disallowed address is never connected to.

## 6. Confirm the AWS/CloudWatch path is untouched

```bash
pnpm nx test integrations -- --testPathPattern=aws-adapter
pnpm nx test signals -- --testPathPattern=cloudwatch
```

**Expect**: zero changes, zero new behavior — this story does not touch the AWS path (sibling story #334's scope).
