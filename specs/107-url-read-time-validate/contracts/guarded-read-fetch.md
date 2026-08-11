# Contract: Guarded read-time fetch

Two independent contracts, covering the two call sites named in scope.

## 1. `SafeFetchHttpLibrary` (Datadog SDK adapter)

**Behavior table**

| Input (request target) | Outcome |
|---|---|
| Resolves to a permitted, public address | Request proceeds; response returned unchanged (status/headers/body) to the SDK's caller — `queryMetrics`/`listLogs` behave exactly as before this feature. |
| Resolves to a forbidden address (loopback / RFC 1918 / link-local / CGNAT / multicast / other reserved range) at the moment of THIS request | Refused before any connection is opened — regardless of whether the same `apiBase` passed `configure`-time validation earlier. |
| Resolves to a mix of permitted and forbidden addresses | Refused outright (existing "partial pass is a refusal" rule; unchanged from the shared policy). |
| Hostname stops resolving (DNS failure) | Refused, same as an explicitly forbidden address — never treated as "pass because unknown". |
| Redirect response received | New location re-validated against the same policy before being followed, or not followed — never followed unchecked. |
| Response exceeds the shared guard's existing size cap | Refused per the existing cap (unchanged behavior, not new to this feature). |

**Refusal propagation**: A refusal throws the shared guard's existing `SafeFetchError`. This is not
caught inside `SafeFetchHttpLibrary` or `DatadogPlugin` — it propagates up to the caller (diagnosis
agent / live-metrics proxy), which already has an existing branch for "this source failed to
respond" (unchanged by this feature — FR-007's requirement is that this refusal reach that SAME
branch, not a new one).

## 2. Default `fetchImpl` resolution for `verify()`

**Behavior table**

| `VerifyContext.fetchImpl` supplied by caller? | Result used inside `verify()` |
|---|---|
| Yes (a test injects its own) | The injected value — unchanged, highest priority. |
| No (real/production invocation) | The guarded-fetch-backed default this feature wires in at the `VerifyContext`-construction call site. |

**Adapter-visible contract**: `IntegrationAdapter.verify(config, ctx)` continues to read
`ctx.fetchImpl ?? globalThis.fetch` (or equivalent) exactly as `MockIntegrationAdapter` does today —
no adapter-side code change is required for this contract to take effect, and no adapter can
accidentally end up unguarded in production as long as it reads `ctx.fetchImpl` per the existing
convention (this is what makes FR-002 apply to future adapters with zero new code in each one).

## Non-goals (explicitly not covered by this contract)

- AWS/CloudWatch's SDK-based request path — story #334's contract, not this one.
- The `configure`/`health-check` boundary check itself — story #332's contract
  (`specs/106-url-ssrf-boundary/contracts/url-policy-refusal.md`); this contract only covers what
  happens at the moment of an actual provider *read*, after a value has already been accepted.
