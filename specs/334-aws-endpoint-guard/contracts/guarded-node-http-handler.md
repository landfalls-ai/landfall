# Contract: `guardedNodeHttpHandler` / `awsEndpointGuard` (`@landfall/net-policy`)

**Status: RESOLVED and IMPLEMENTED** (2026-09-11). This contract was corrected during
implementation after the mandatory senior design review found the original draft below broken
in two ways: M9 (a call into `resolveAndValidate` that could never succeed) and M10
(SECURITY-CRITICAL — a TOCTOU DNS-rebinding gap left open as a deferred "open item"). Both are
fixed in the shipped code (`libs/net-policy/src/guarded-node-http-handler.ts`); this file is
rewritten to describe what actually shipped, not the earlier draft.

## Signature (as shipped)

```ts
function guardedNodeHttpHandler(options: GuardedAwsHandlerOptions): {
  handle(request: GuardedAwsRequestLike & Record<string, unknown>, handlerOptions?: Record<string, unknown>): Promise<unknown>;
  updateHttpClientConfig(): void;
  httpHandlerConfigs(): Record<string, never>;
};

function awsEndpointGuard(allowInsecureHttp: boolean): ReturnType<typeof guardedNodeHttpHandler>;
```

`GuardedAwsRequestLike` (`{ protocol: string; hostname: string; port?: number }`) and
`GuardedAwsHandlerOptions` (`Pick<SafeFetchOptions, 'allowInsecureHttp' | 'addressPolicy' |
'classifyAddressOverride' | 'classifyHostnameOverride'>`) are OWN, plain types this module
declares — **not** `HttpHandler`/`NodeHttpHandlerOptions` imported from `@smithy/types`. S5's
finding held: `HttpHandler` is not cleanly exported from `@smithy/types` in the versions this
monorepo has installed (it is an `@internal`-tagged type in `@smithy/core/protocols`), and 4
distinct `@smithy/node-http-handler` versions are resolved simultaneously. The returned object
is duck-typed to satisfy whatever `HttpHandler` shape the calling `@aws-sdk/client-*` package's
own resolved `@smithy/types` expects — AWS SDK v3 accepts a `requestHandler` this way at
runtime, never checked against one specific package's type instance, so this is not a
compromise, it is the correct shape for a cross-version-safe implementation.

`awsEndpointGuard` is the actual construction surface every one of the 10 call sites uses — see
Wiring below.

## Behavior (as shipped)

1. `awsEndpointGuard(allowInsecureHttp)` fixes the `AddressPolicy` tier to `'public-only'` (E1 —
   AWS is not one of the self-hosted-infrastructure providers) and composes the SAME dev/CI
   loopback carve-out every other read-time guard in this epic applies
   (`devExemptAddressPolicy`/`devExemptHostnamePolicy`, only when `allowInsecureHttp` is true —
   i.e. `AppConfigService.nodeEnv !== 'production'`).
2. On `handle(request, handlerOptions)`:
   a. **M9 fix**: reconstructs a full URL string from `request.protocol`/`hostname`/`port` — NOT
      the broken `resolveAndValidate(request.hostname, { protocol: ... })` call this contract
      originally specified (`resolveAndValidate` does `new URL(rawUrl)` internally; a bare
      hostname throws `invalid_url` immediately, and `SafeFetchOptions` has no `protocol` field
      at all — the original call refused every single request). The reconstructed URL's path is
      a synthetic `/` — path/query are irrelevant to address/scheme classification, and this
      string is used ONLY for that classification; the real request (real path/query) is what
      the delegated handler actually sends.
   b. Calls `resolveAndValidate` with that URL and `options`. On refusal: throws the
      `SafeFetchError` directly (never AWS's own error shape) — before any connection is made.
   c. **M10 fix (SECURITY-CRITICAL)**: on success, builds a FRESH `node:http`/`node:https` `Agent`
      whose `lookup` option is PINNED to return the exact `{address, family}` `resolveAndValidate`
      just validated (the identical technique `safe-fetch.ts`'s own `connectAndRead` uses), and
      delegates to a FRESH `NodeHttpHandler` constructed with that agent
      (`httpAgent`/`httpsAgent`). This is NOT the deferred "classify then delegate, decide later"
      shape the original contract left open — a naive "classify `request.hostname`, then hand
      the identical hostname to an unpinned, freshly-constructed `NodeHttpHandler`" design lets
      that handler's own internal DNS resolution answer DIFFERENTLY than the one just validated
      (a genuine, exploitable rebinding race — proven directly, not just asserted, in
      `libs/net-policy/test/guarded-node-http-handler.spec.ts`'s M10 counter-proof test). The
      original contract's own mitigation argument — "SigV4 signing narrows what a rebinding
      attacker can achieve" — does NOT hold and is retracted: signature validity is unrelated to
      which IP the socket ultimately reaches, and the epic's own named attack target
      (169.254.169.254, IMDSv1) answers an UNSIGNED GET, so an attacker reaching it via rebinding
      gains exactly as much as if AWS SigV4 didn't exist.
3. `updateHttpClientConfig()`/`httpHandlerConfigs()` are no-ops — every call already builds its
   own correctly-scoped `NodeHttpHandler`, so there is no mutable client config this wrapper
   itself exposes.

## Wiring (S4: the real count is 10 call sites, not 11 or 12)

`plan.md`'s "twelve call sites" and the epic issue's "eleven" both undercounted/overcounted by
conflating construction sites with invocation sites. The real, reviewer-reproduced count is
**10 AWS SDK client CONSTRUCTIONS**: `cloudwatch.plugin.ts` (`CloudWatchClient`,
`CloudWatchLogsClient`, `CloudTrailClient`, `ElasticLoadBalancingV2Client`, `ECSClient` — 5, one
shared `clientConfig`), `wafv2.plugin.ts` (`WAFV2Client` ×2, regional + CloudFront, one shared
`baseConfig`), `guardduty.plugin.ts` (1), `securityhub.plugin.ts` (1), and
`aws-adapter.ts`'s `defaultStsFactory`/`makeDefaultStsFactory` (1 construction, invoked from 3
call sites — `verify()`, `resolveConnectionCredentials()`, and the 079 member-role chain — all
covered by the SAME guarded construction). Every one of the 10 sets `requestHandler:
awsEndpointGuard(allowInsecureEndpoint ?? false)` (the 4 signals plugins) or `requestHandler:
awsEndpointGuard(allowInsecureEndpoint)` (the STS factory) on its client config object.

`allowInsecureEndpoint` reaches each of the 4 signals plugins via a new `AwsPluginConfig` field
(`cloudwatch.plugin.ts`), threaded by each of the 4 AWS-backed factories
(`cloudwatch`/`wafv2`/`guardduty`/`securityhub`) from `FactoryDeps.remoteInsecureAllowed` — the
SAME "outside production only" flag remote-source's own plaintext-endpoint carve-out already
uses, reused rather than adding a second, differently-named flag. `AwsIntegrationAdapter`
(`aws-adapter.ts`'s STS factory consumer) is now provided in `IntegrationsModule` via a
`useFactory` (previously a bare class token) so `makeDefaultStsFactory(config.nodeEnv !==
'production')` can be built with the real `AppConfigService` — a bare `new
AwsIntegrationAdapter()` (every existing unit spec's own construction) keeps the fail-closed
`makeDefaultStsFactory(false)` default.

```ts
// aws-adapter.ts (as shipped)
export function makeDefaultStsFactory(allowInsecureEndpoint: boolean): StsClientFactory {
  return (init) =>
    new STSClient({
      region: init.region,
      ...(init.endpoint ? { endpoint: init.endpoint } : {}),
      ...(init.credentials ? { credentials: init.credentials } : {}),
      requestHandler: awsEndpointGuard(allowInsecureEndpoint),
    });
}
const defaultStsFactory: StsClientFactory = makeDefaultStsFactory(false);
```

The guard is applied UNCONDITIONALLY (not only when `endpoint` is set, as an earlier draft
proposed) — real AWS's own regional endpoints classify as public and pass trivially, and
applying it uniformly means there is exactly one code path to reason about, not two.

## Test seam

Same as `safeFetch`'s own — `GuardedAwsHandlerOptions`' `classifyAddressOverride`/
`classifyHostnameOverride`, for hostile-server-style tests (see
`guarded-node-http-handler.spec.ts`'s `allowOwnListener`). For unit tests that need to bypass the
guard entirely (existing `StsClientFactory`/plugin-construction tests that inject a fake
client), the existing injection points are unaffected — `awsEndpointGuard`'s `requestHandler` is
additive to the config object those factories build, never a new required parameter, and every
conformance suite that fakes the SDK client's `send()` never actually invokes it.

## Regression proof required by the review (delivered)

`libs/net-policy/test/guarded-node-http-handler.spec.ts` proves, against a REAL local `node:http`
server and a REAL `NodeHttpHandler` dispatch (not a mocked classifier alone):
- M9: a well-formed local request succeeds end to end (before the fix, every request was refused).
- The metadata service is refused before any connection is attempted.
- M10: a hostname that resolves to a public address on its FIRST lookup and to
  169.254.169.254-shaped stand-in on any SUBSequent lookup still reaches only the FIRST,
  validated address — proven by asserting exactly one DNS lookup ever occurred, not merely that
  the classifier's answer was "allowed".
- A counter-proof: a bare, unpinned `NodeHttpHandler` (no guard) demonstrably reaches a second,
  different address after a single independent validation call — showing the vulnerability this
  guard closes is real, not hypothetical.
