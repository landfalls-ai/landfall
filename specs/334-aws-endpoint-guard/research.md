# Research: Guard the AWS endpoint override at the SDK request-handler seam

## R1 — The full call-site inventory (verified, not restated from the epic's own summary)

**Decision**: Treat all twelve current AWS SDK client constructions as one class of problem solved by
one shared mechanism, not twelve individual patches:

| # | Client | File | Notes |
|---|---|---|---|
| 1 | `STSClient` | `aws-adapter.ts` (`defaultStsFactory`) | shared by `verify()`'s `GetCallerIdentityCommand` and `resolveCredentials`'s `AssumeRoleCommand` (own role + 079's chained member role) |
| 2-6 | `CloudWatchClient`, `CloudWatchLogsClient`, `CloudTrailClient`, `ElasticLoadBalancingV2Client`, `ECSClient` | `cloudwatch.plugin.ts:161-165` | all five built from one shared `clientConfig` object in `CloudWatchPlugin`'s constructor |
| 7 | `GuardDutyClient` | `guardduty.plugin.ts` | own inline client-config object |
| 8 | `SecurityHubClient` | `securityhub.plugin.ts` | own inline client-config object |
| 9-10 | `WAFV2Client` ×2 | `wafv2.plugin.ts:70,73` | `regional` and `cloudfront`-scoped, same endpoint override, different `region` |

Verified directly (not assumed from the epic's "verify, resolveCredentials, plugin build" three-item
list, which undercounts by naming "the CloudWatch plugin" as one thing when it is five clients, and by
not mentioning GuardDuty/SecurityHub/WAFv2 at all — those three plugins are newer, from
627-aws-security-signals). **No shared helper exists today** — each of the four plugin files opens its
own `clientConfig`-shaped object inline; nothing currently deduplicates this even though all four read
the identical `config.endpoint`/`config.region`/`config.credentials` shape.

## R2 — Where the guard lives: the SDK's own `requestHandler` extension point

**Decision**: Every AWS SDK v3 client (`STSClient`, `CloudWatchClient`, …) accepts a `requestHandler`
config option implementing `@smithy/types`' `HttpHandler` interface — `handle(request: HttpRequest,
options: HttpHandlerOptions): Promise<{response: HttpResponse}>`. Confirmed directly against the
installed `@smithy/node-http-handler` package: `NodeHttpHandler implements HttpHandler<...>` with
exactly that `handle()` shape, and `HttpRequest extends HttpMessage, URI` carries `hostname`,
`protocol`, `port`, and `headers` (including `Host`) as plain, readable/settable fields — no
SDK-internal state needs reaching into. This is the exact seam feature 046's own isolation-proof test
already exercises: `tenant-isolation.spec.ts`'s `interceptOutbound()` replaces `client.config.requestHandler`
generically on every client the plugin constructed (found via `Object.values(plugin).filter(v => 'config'
in v)`, not enumerated by client type) and asserts on `request.hostname`/`request.headers.authorization`.

A new `guardedNodeHttpHandler(opts: { allowInsecureHttp: boolean })` (added to `@landfall/net-policy`,
alongside `guardedFetch` from story #333) wraps a real `NodeHttpHandler` instance: on `handle(request,
options)`, it resolves+validates `request.hostname` via the existing `resolveAndValidate`, and either
throws (mirroring `SafeFetchError`, refusing before any socket opens) or delegates to the real handler.

**Rationale**: This is functionally the same "inject as the library's own network layer" pattern as
story #333's `guardedFetch` (Datadog SDK) and feature 043's `customFetch` (OIDC) — applied at the one
seam the AWS SDK actually exposes, since it never calls `globalThis.fetch` (confirmed: `@smithy/node-http-handler`
dials `node:http`/`node:https` directly). A single `guardedNodeHttpHandler` factory, passed into the
`clientConfig` object every one of the twelve construction sites already builds, requires touching each
site once (to add `requestHandler: guardedNodeHttpHandler(opts)` to its config object) but ZERO new
per-client validation logic — matching FR-002.

**Open item, flagged for the implementation's first task rather than assumed here**: whether
`resolveAndValidate`'s resolved-address-pinning (the same TOCTOU-closing behavior `safeFetch` gives
`fetch`-based paths) can be expressed by mutating `request.hostname` to the resolved IP while preserving
`request.headers.host`/`request.protocol` for correct Host-header and TLS SNI behavior, or whether
`NodeHttpHandler`'s `handle()` needs a narrower touch (e.g. only classifying `request.hostname` without
rewriting it, accepting a smaller residual TOCTOU window than `safeFetch`'s fetch-based guard closes).
Both are stated as options in `contracts/guarded-node-http-handler.md`; the implementation must confirm
which is viable against the installed `@smithy/node-http-handler` version and record the choice there,
the same discipline story #333's R2 used when its own initial design needed correcting against the
installed SDK.

**Alternatives considered**:
- *Wrap each of the twelve call sites' actual command-send calls individually (a pre-flight
  `resolveAndValidate(endpoint)` before each `.send()`).* Rejected: reintroduces the identical
  enumerated-list fragility FR-002 exists to avoid — a thirteenth call site added later would need its
  own copy-pasted check, exactly the class of gap this epic exists to close.
- *A shared `awsClientConfig(endpoint, region, credentials)` helper that ALSO happens to set
  `requestHandler`, replacing each plugin's own inline `clientConfig` object.* Adopted as a secondary,
  complementary refactor alongside R2, not instead of it — see R3.
- *Monkey-patch `NodeHttpHandler.prototype.handle`.* Rejected: reaching into a third-party package's
  prototype rather than its documented, typed constructor option (`requestHandler`) is exactly the
  fragile-coupling anti-pattern Principle I warns against, and is also strictly harder to test/scope
  (it would affect every `NodeHttpHandler` instance process-wide, including any unrelated one).

## R3 — Deduplicating the four plugins' inline `clientConfig` construction (complementary, not required for FR-002)

**Decision**: While guarding each of the twelve sites only requires adding `requestHandler:
guardedNodeHttpHandler(opts)` to whatever config object each site already builds, the four plugin files'
existing duplication (each opens its own near-identical `{ endpoint, region, credentials }`-shaped
object) is a pre-existing readability cost this story's touch of all four files makes it cheap to also
fix: extract one small, shared `awsSdkClientConfig(config: {endpoint?, region, credentials?}, opts):
object` helper (a natural home: alongside the existing AWS-shared code, or a small new file in
`libs/signals/src/plugins/`) that every one of the four plugins calls instead of building its own object.

**Rationale**: Not required to satisfy any FR, but avoids leaving four independently-drifting copies of
"how do I build an AWS client config with a guard attached" once this story has already opened all four
files to add the guard — a smaller, in-the-spirit-of-Principle-VI cleanup opportunistically bundled with
mandatory work, not scope creep on its own. If the implementer judges this adds risk disproportionate to
its benefit, it MAY be deferred — FR-002/SC-001 are satisfied by R2 alone.

**Alternatives considered**:
- *Leave the four plugins' inline construction untouched, add `requestHandler` to each independently.*
  Acceptable minimal-diff alternative; the story's acceptance criteria do not require R3, only R2.

## R4 — Reusing story #332's dev/CI exemption, not a new one

**Decision**: `guardedNodeHttpHandler`'s `allowInsecureHttp` option is resolved from the SAME
`AppConfigService.integrations.allowInsecureUrls` (story #332 R2) already gating `checkUrlFields` and
story #333's `guardedFetch` — passed through from wherever each plugin/adapter already receives its
config (the adapter already receives `VerifyContext`; the plugins already receive `FactoryDeps` via
their factories). No new environment variable, no new config surface.

**Rationale**: Per FR-007 and the epic's own SC ("exactly one implementation... when this closes") —
extended here to mean exactly one *exemption* mechanism too, not just one classifier. LocalStack in
dev/CI and feature 036's hosted sandbox both resolve to non-public addresses (loopback/private), the
same shape story #332's R6 correction already had to handle for the `fetch`-based paths — this guard
needs the identical widened-but-floored exemption (`devExemptAddressPolicy`/`devExemptHostnamePolicy`,
`libs/net-policy/src/dev-exemption.ts`), reused rather than re-derived.

## R5 — Failure propagation (US2, FR-008) — verified, not assumed

**Decision**: No new error-handling code, mirroring story #333's R4 finding. A thrown refusal from
`guardedNodeHttpHandler.handle()` propagates out of the SDK client's `.send()` call exactly like any
other transport failure the AWS SDK itself can throw (a DNS failure, a connection refused) — which
`aws-adapter.ts`'s `verify()` already catches generically (`catch (e) { return {ok:false, status:'failed',
detail: (e as Error).message} }`) and which `PluginRegistry.invoke()` already catches into
`{partial:true, error}` for every signals-plugin read (the same mechanism story #333 R4 verified for the
`fetch`-based paths). The only new requirement (FR-005/US2) is that the refusal's `.message` names the
endpoint as refused rather than reading like an AWS error — achieved by the guard's own thrown error
type/message, not by new catch logic at either consumer.

## R6 — Confirming scope boundaries against sibling stories

Verified directly, not assumed:
- Story #332's `checkUrlFields` already refuses a forbidden `endpoint` at `configure`/`health-check`
  time, before this story's guard would ever see it saved — this story's guard is what remains
  necessary for (a) connections saved before story #332 shipped, and (b) the TOCTOU gap between a
  save-time check and a later read, the identical rationale story #333 gives for `fetch`-based paths.
- Story #333 explicitly excludes the AWS SDK path (FR-012) — confirmed no overlap: nothing in this
  story's `requestHandler` guard touches `globalThis.fetch`, and nothing in story #333's `guardedFetch`
  touches an AWS SDK client.
- Story #335 (mock adapter registry decision) is unrelated — the mock adapter has no AWS dependency.
