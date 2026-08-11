# Quickstart: Re-validate provider URLs at the moment of the outbound request

Manual/scripted verification once implementation lands. All steps assume #332
(`specs/106-url-ssrf-boundary/`) has already merged, so `@landfall/net-policy` exists.

## §1 — Baseline: an existing, valid Datadog connection keeps working

1. Configure a Datadog connection for a test organization with `apiBase` pointed at a real (or
   LocalStack/mock-in-dev) Datadog host that resolves to a public/permitted address.
2. Trigger a read (e.g. via the diagnosis agent's `queryMetrics`/`listLogs`, or directly through
   `PluginRegistry.invoke('datadog', 'queryMetrics', ...)` in a test harness).
3. Confirm the read succeeds exactly as it did before this feature — same response shape, same
   latency order of magnitude.

## §2 — A validated-then-stale Datadog `apiBase` is refused at read time

1. Configure a Datadog connection whose `apiBase` hostname currently resolves to a public address
   (passes #332's save-time check).
2. Without changing the stored value, make that hostname resolve to a forbidden address (e.g. a
   test DNS stub, or swap `/etc/hosts`-equivalent resolution in the test harness) — this is the
   "DNS changed after save" scenario FR-001/SC-002 name explicitly.
3. Trigger a read against that connection.
4. Confirm: no outbound connection reaches the forbidden address (assert on the underlying
   transport mock/spy); the read fails; the failure surfaces through `PluginRegistry.invoke()`'s
   existing `{partial: true, error}` degradation — not an unhandled exception, not a raw
   `SafeFetchError` visible to whatever consumed the read.

## §3 — The mock adapter's health-check probe is guarded the same way

1. Configure the mock adapter (or a throwaway `IntegrationRegistry` in a test) with a `baseUrl`
   that resolves to a forbidden address.
2. Call `verify()` (directly, or via `IntegrationRegistry.runHealthCheck`).
3. Confirm: no outbound request is made; the result is
   `{ok: false, status: 'failed', detail: <policy reason>, checkedAt}` — the ordinary
   `HealthResult` failure shape, not a thrown/unhandled error at the controller layer.

## §4 — Redirects are not a bypass

1. Point a Datadog-plugin read (or the mock adapter's probe) at an address that is itself
   permitted but returns an HTTP redirect to a forbidden address.
2. Confirm the redirect target is never connected to — either re-validated and refused, or the
   redirect is not followed at all (whichever `safeFetch` already does, per research.md R4).

## §5 — Test-injection seam still works

1. Run the existing Datadog-plugin and mock-adapter unit test suites (before touching anything
   test-specific) and confirm every test that supplies its own `fetchImpl`/injected transport
   still passes unmodified — this is FR-008/SC-004's regression proof.

## §6 — AWS/CloudWatch is untouched

1. Confirm (by inspection/grep, not by running a live AWS call) that
   `libs/signals/src/plugins/cloudwatch/cloudwatch.plugin.ts` has zero references to
   `@landfall/net-policy`/`safeFetch` after this feature ships — its own request path is out of
   scope here (FR-010, story #334).
