# Tasks: Guard the AWS endpoint override at the SDK request-handler seam

**Status: IMPLEMENTED** (2026-09-11), in the same PR as siblings #332/#333/#335. This is this
story's FIRST `tasks.md` (none existed pre-review) — written directly against the
review-corrected design (M9/M10/S4-S7 fixes), not a pre-review draft.

**Input**: `specs/334-aws-endpoint-guard/{spec.md,plan.md,research.md,data-model.md,contracts/}`

## Phase 1 — The guard itself (`@landfall/net-policy`)

- [X] T001 **(S5 fix)** `libs/net-policy/src/guarded-node-http-handler.ts`: own, plain,
  duck-typed `GuardedAwsRequestLike`/`GuardedAwsHandlerOptions` types — NOT imported from
  `@smithy/types`/`@smithy/core/protocols` (that `HttpHandler` type is `@internal`-tagged and 4
  distinct `@smithy/node-http-handler` versions are resolved simultaneously across
  `@aws-sdk/client-*` packages; importing it would be fragile across them).
- [X] T002 **(M9 fix)** `endpointUrlFor(request)` reconstructs a full, `resolveAndValidate`-
  acceptable URL string from the Smithy request's separate `protocol`/`hostname`/`port` fields —
  the original contract's `resolveAndValidate(request.hostname, {protocol: ...})` call could
  never succeed (`resolveAndValidate` does `new URL(rawUrl)` internally; a bare hostname throws
  `invalid_url`, and `SafeFetchOptions` has no `protocol` field at all).
- [X] T003 **(M10 fix, SECURITY-CRITICAL, resolved in favor of pinning — not deferred)**
  `guardedNodeHttpHandler(options).handle(request, handlerOptions)`: resolves+validates ONCE via
  `resolveAndValidate`, then builds a FRESH, per-call `node:http`/`node:https` `Agent` whose
  `lookup` is PINNED to the exact validated `{address, family}` (the identical technique
  `safe-fetch.ts`'s `connectAndRead` uses), and delegates to a FRESH `NodeHttpHandler`
  constructed with that agent. Closes the classify-then-connect-by-hostname TOCTOU a naive
  design would reopen — the original contract's SigV4-narrows-the-blast-radius mitigation
  argument does not hold (signature validity is unrelated to which IP the socket reaches; the
  epic's own named attack target, 169.254.169.254 IMDSv1, answers an UNSIGNED GET) and is
  retracted.
- [X] T004 `awsEndpointGuard(allowInsecureHttp)`: the ONE guard configuration every AWS SDK v3
  client construction shares — fixed `'public-only'` `AddressPolicy` tier (E1: AWS is not
  self-hosted infrastructure), composed with the dev/CI loopback carve-out
  (`devExemptAddressPolicy`/`devExemptHostnamePolicy`) when not in production.

**Tests**: `libs/net-policy/test/guarded-node-http-handler.spec.ts` — 5 tests against a REAL
local `node:http` server and a REAL `NodeHttpHandler` dispatch: M9's URL reconstruction proven by
a request that actually succeeds; metadata refused pre-connection; **M10's pin proven by
counting DNS lookups** (exactly one, even when a stubbed resolver would answer a
metadata-shaped address on any subsequent lookup) — not merely "the classifier said no"; a
counter-proof that a bare, unpinned `NodeHttpHandler` DOES reach a second, different address,
demonstrating the closed vulnerability is real.

## Phase 2 — Wiring into all 10 call sites (S4: the real, reviewer-verified count)

- [X] T005 `AwsPluginConfig.allowInsecureEndpoint?: boolean` (`cloudwatch.plugin.ts`, shared by
  `wafv2`/`guardduty`/`securityhub` via their existing `AwsPluginConfig` re-export)
- [X] T006 `requestHandler: awsEndpointGuard(config.allowInsecureEndpoint ?? false)` added to:
  `cloudwatch.plugin.ts`'s shared `clientConfig` (covers `CloudWatchClient`,
  `CloudWatchLogsClient`, `CloudTrailClient`, `ElasticLoadBalancingV2Client`, `ECSClient` — 5),
  `wafv2.plugin.ts`'s shared `baseConfig` (covers the `regional` + `cloudfront` `WAFV2Client`s —
  2), `guardduty.plugin.ts` (1), `securityhub.plugin.ts` (1) = **9**
- [X] T007 Each of the 4 AWS-backed factories (`cloudwatch`/`wafv2`/`guardduty`/`securityhub`)
  threads `allowInsecureEndpoint: deps.remoteInsecureAllowed ?? false` into the config object
  passed to `create()` — reusing `FactoryDeps.remoteInsecureAllowed` (remote-source's existing
  flag) rather than adding a second, differently-named one.
- [X] T008 **(S6 fix)** `libs/integrations/src/aws-adapter.ts`: `makeDefaultStsFactory
  (allowInsecureEndpoint)` builds `STSClient` with `requestHandler: awsEndpointGuard(...)` — the
  10th site, covering all 3 real invocation call sites (`verify()`,
  `resolveConnectionCredentials()`, the 079 member-role chain) through one guarded construction.
  `defaultStsFactory = makeDefaultStsFactory(false)` keeps the fail-closed default for every
  existing `new AwsIntegrationAdapter()` test construction.
- [X] T009 **(S6 fix, cont.)** `apps/core-api/src/integrations/integrations.module.ts`:
  `AwsIntegrationAdapter` provider switched from a bare class token to a `useFactory` reading
  `AppConfigService.nodeEnv`, so the real deployment's production/non-production posture reaches
  `makeDefaultStsFactory` (there was no path for this before this story).

## Checkpoint / Success Criteria

- **S4**: exactly 10 AWS SDK client constructions guarded, verified by direct code reading, not
  the epic issue's "11" or plan's earlier "12" (a construction/invocation-count conflation).
- **S7**: `awsEndpointGuard` IS the shared, zero-new-code-per-site helper SC-005 requires — built,
  not deferred.
- Full regression: `libs/integrations`/`libs/signals` unit suites green (200 + 314 tests,
  including all AWS conformance/read-only suites, which fake the SDK client's `send()` and never
  actually invoke the guard's real network path — confirming the guard is additive, not a
  behavior change to any existing mocked test); `npx tsc` clean across both libs and `apps/core-api`.
