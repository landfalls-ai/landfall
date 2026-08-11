# Contract — Read-time address-policy guard (FR-001..FR-012)

No new HTTP endpoint, no new request/response shape — this feature changes the internal transport
two existing read paths use. This document is the "contract" in the sense sibling story #332's
`url-policy-refusal.md` is: the behavioral guarantee, not a wire format.

## Guarantee

For each in-scope provider read (`DatadogPlugin.invoke()`, `MockIntegrationAdapter.verify()`'s
connectivity probe), **every actual outbound network connection** is preceded by an address-policy
check against the SAME address the connection is then made to — never a check followed by an
independent, second resolution of the same hostname.

## Behavior table

| # | condition | outcome |
|---|---|---|
| 1 | target URL's hostname/literal fails pre-resolution classification | refused — `SafeFetchError('hostname_refused' \| 'address_refused' \| 'scheme_not_https' \| 'invalid_url', ...)` thrown before any connection attempt |
| 2 | target URL resolves and EVERY resolved address passes | the read proceeds, connecting to the address just validated (pinned — no second resolution) |
| 3 | target URL resolves and ANY resolved address fails (mixed pass/fail) | refused outright — `SafeFetchError('address_refused', ...)`, never filtered to the passing subset |
| 4 | DNS resolution itself fails | refused — `SafeFetchError('dns_failure', ...)` |
| 5 | a redirect is encountered during the read (mock adapter path; N/A for Datadog's non-redirecting API) | the redirect target is re-validated per hop under the same rules, or not followed |
| 6 | the guard throws | the throw is caught by infrastructure that already exists at each call site (data-model.md table) and converted into that call site's ordinary "source unavailable" outcome — never an unhandled exception, never surfaced to the investigation as a raw transport error |

## Where this guard is NOT the mechanism (explicitly, by design)

- The `configure`/`health-check` **request-submission** boundary — that is sibling story #332's
  `checkUrlFields`, already a separate check at a separate moment. This guard exists precisely
  because that check and the actual later connection are not the same DNS resolution.
- The AWS/CloudWatch read path (`aws-adapter.ts`, `cloudwatch.plugin.ts`) — the AWS SDK's own
  request-handler seam, sibling story #334's separate scope (research.md R6).
- Any provider whose config carries no `url`-typed, administrator-supplied field — nothing to
  re-validate.

## Regression gate

- Existing Datadog plugin tests and mock-adapter tests that inject their own substitute response
  (via `ctx.fetchImpl` or an equivalent test seam) continue to pass unmodified — the guard is the
  new *default*, not a change to the seam itself (research.md R3, D2).
- A permitted-address read's behavior is unchanged: same success shape, same data, no added
  latency beyond one DNS resolution already implied by the connection itself.
