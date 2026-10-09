# Feature Specification: Guard the AWS endpoint override at the SDK request-handler seam

**Feature Branch**: `334-aws-endpoint-guard`
**Created**: 2026-09-11
**Status**: Draft
**Input**: GitHub issue #334 (Epic #331) — "The AWS endpoint override reaches the SDK, not `fetch` — guard it at the request-handler seam"

## Clarifications

### Session 2026-09-11

- Q: The epic's own evidence table names three construction paths for AWS's `endpoint` field — the adapter's `verify()`, `resolveCredentials`, and "the CloudWatch plugin." Is "the CloudWatch plugin" actually one client, or more? → A: More — a lot more, verified directly against source rather than the epic's own summary. `CloudWatchPlugin`'s single constructor builds FIVE separate AWS SDK clients from one shared `clientConfig` object: `CloudWatchClient`, `CloudWatchLogsClient`, `CloudTrailClient`, `ElasticLoadBalancingV2Client`, `ECSClient` (`cloudwatch.plugin.ts:161-165`). Three more plugins under the same `aws` integration each build their own, independently: `GuardDutyClient` (`guardduty.plugin.ts`), `SecurityHubClient` (`securityhub.plugin.ts`), and `WAFV2Client` — twice, once per region (`wafv2.plugin.ts:70,73`, a `regional` and a `cloudfront` client sharing the same endpoint override). Total: 11 distinct SDK client constructions across 4 plugin files, plus the STS client the adapter's own `verify()`/`resolveCredentials` build via `stsFactory` — 12 in total, all keyed off the identical `endpoint` config value, and today NONE of the four plugin files share a helper — each opens its own `clientConfig`-shaped object inline. This spec's design must cover all 12 without asking a future 13th (a new AWS-backed plugin, or a new client inside an existing one) to remember to add its own guard.
- Q: Feature 046's own isolation-proof test (`apps/core-api/src/signals/tenant-isolation.spec.ts`) already intercepts something at this exact seam — what, precisely, and does it validate the approach this story needs? → A: Yes, directly, and it is the strongest available precedent. `interceptOutbound()` (`tenant-isolation.spec.ts:36-52`) replaces `client.config.requestHandler` on every constructed client — found generically via `Object.values(plugin).filter(v => 'config' in v)`, not enumerated by client type — with a fake object implementing the SDK's `HttpHandler` interface (`handle`, `updateHttpClientConfig`, `httpHandlerConfigs`), and asserts on the `hostname`/`authorization` the real request would have carried. This is the AWS SDK v3's own documented extension point (`@smithy/node-http-handler`'s `NodeHttpHandler implements HttpHandler<NodeHttpHandlerOptions>`, confirmed against the installed `@smithy/node-http-handler` package's `.d.ts`) — a `requestHandler` config value passed at client construction, functionally identical in role to the Datadog SDK's `fetch` option (story #333) and `openid-client`'s `customFetch` hook (feature 043). This story's guard is a `requestHandler` implementation, not a `fetch` wrapper, because the AWS SDK v3 clients never call `globalThis.fetch` — confirmed, not assumed, by reading `@smithy/node-http-handler`'s source: it dials `node:http`/`node:https` directly.

### Session 2026-09-11 (senior design review resolution)

- **S4 (call-site count)** — corrected to the reviewer-reproduced, verified count: exactly **10**
  AWS SDK client CONSTRUCTIONS (`cloudwatch.plugin.ts` ×5 sharing one `clientConfig`,
  `wafv2.plugin.ts` ×2 sharing one `baseConfig`, `guardduty.plugin.ts` ×1,
  `securityhub.plugin.ts` ×1, `aws-adapter.ts`'s STS factory ×1) — not 11 or 12. The "12" figure
  conflated construction sites with the STS factory's 3 separate INVOCATION call sites
  (`verify()`, `resolveConnectionCredentials()`, the 079 member-role chain) — all 3 share the
  ONE guarded construction, so the real fix surface was always 10 sites, not 12 separate edits.
  `plan.md`/`data-model.md` corrected to match.
- **M9 (the `resolveAndValidate` call as contracted could never succeed)** — fixed:
  `contracts/guarded-node-http-handler.md` is rewritten to describe the shipped design, which
  reconstructs a full URL string from the Smithy request's `protocol`/`hostname`/`port` fields
  before calling `resolveAndValidate` — the original draft passed a bare hostname plus a
  nonexistent `protocol` option, refusing every request.
- **M10 (SECURITY-CRITICAL, resolved — DNS pinning, not deferred)** — the contract's "open item"
  (pin vs. classify-then-connect-by-hostname, left for implementation to decide) is RESOLVED in
  favor of pinning, as the contract's own text already signaled was the intended posture. The
  shipped `guardedNodeHttpHandler` builds a pinned `node:http`/`node:https` `Agent` (the SAME
  `lookup`-override technique `safe-fetch.ts`'s `connectAndRead` uses) per validated request and
  delegates to a real `NodeHttpHandler` constructed with it — closing the rebinding race a
  classify-then-delegate design would reopen. The original contract's SigV4-narrows-the-blast-
  radius mitigation argument is retracted: signature validity is unrelated to which IP the
  socket reaches, and the epic's own named attack target (169.254.169.254 IMDSv1) answers an
  UNSIGNED GET.
- **S5 (`HttpHandler` isn't cleanly exported from `@smithy/types`)** — resolved by NOT importing
  it: the guard's public surface (`GuardedAwsRequestLike`, `GuardedAwsHandlerOptions`) is its own
  plain, duck-typed interface, structurally compatible with whichever of the 4 co-installed
  `@smithy/node-http-handler` versions a given `@aws-sdk/client-*` package resolves to.
- **S6 (`allowInsecureUrls` threading has no path)** — implemented for real: a new
  `AwsPluginConfig.allowInsecureEndpoint` field, threaded by each of the 4 AWS-backed factories
  from `FactoryDeps.remoteInsecureAllowed` (reusing the existing flag rather than adding a
  second one), plus `IntegrationsModule`'s `AwsIntegrationAdapter` provider switched from a bare
  class token to a `useFactory` reading `AppConfigService.nodeEnv`.
- **S7 ("a 13th client inherits the guard with zero new code" depends on a MAY-be-deferred
  helper)** — the shared `awsEndpointGuard(allowInsecureHttp)` helper (`@landfall/net-policy`) IS
  built and IS what all 10 sites call — SC-005's zero-new-code claim holds as shipped, not
  conditionally.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A forbidden AWS endpoint is refused before any SDK client dials it (Priority: P1)

An organization administrator has connected AWS with an `endpoint` override — used legitimately for LocalStack in dev/CI (feature 046) and feature 036's hosted sandbox, but also the one AWS field an admin could otherwise point at an internal host. Once story #332 ships, a forbidden `endpoint` can no longer be *saved*. This story closes the remaining gap: an `endpoint` that already passed story #332's save-time check (or a stored connection from before this story shipped) must also be refused at the moment any of the twelve AWS SDK clients built from it actually tries to connect — the STS client the adapter's `verify()`/`resolveCredentials` build, and the eleven clients the CloudWatch/GuardDuty/SecurityHub/WAFv2 signals plugins build.

**Why this priority**: Named directly in the epic as the residual risk after stories #332/#333 close the `fetch`-based paths — the AWS SDK is architecturally different (no `globalThis.fetch`) and would otherwise be the one provider field left ungoverned by either sibling story.

**Independent Test**: Construct each of the four AWS-backed signals plugins (and the adapter's `verify()`/`resolveCredentials`) with an `endpoint` resolving to a forbidden address, intercept the outbound boundary the way `tenant-isolation.spec.ts` already does (the SDK's own `requestHandler`), and confirm no request reaches a socket — the refusal happens inside the guard, before the real `NodeHttpHandler` is ever invoked.

**Acceptance Scenarios**:

1. **Given** an AWS connection whose `endpoint` resolves to a loopback/private/link-local address, **When** the adapter's `verify()` runs (a real authentication attempt against STS), **Then** the STS call is refused before a socket is opened, with a reason naming the endpoint as the problem — not AWS's own error text.
2. **Given** the same forbidden `endpoint`, **When** an incident investigation reads from CloudWatch (metrics, logs, CloudTrail, load-balancer, or ECS operations — any of the five clients `CloudWatchPlugin` owns), **Then** the read is refused before any of those five clients' underlying sockets open, presenting as the standard "this source is unavailable" outcome, never an unhandled exception.
3. **Given** the same forbidden `endpoint`, **When** an investigation reads from GuardDuty, Security Hub, or WAFv2 (regional or CloudFront-scoped), **Then** each is independently refused — proving the guard is not specific to the CloudWatch plugin's five clients.
4. **Given** an `endpoint` that resolves to a real, permitted address (blank/absent — real AWS — or a legitimate LocalStack/sandbox endpoint under the dev/CI exemption story #332 establishes), **When** any of the above paths runs, **Then** behavior is exactly as it is today — the same AWS calls, the same latency, the same credentials-failure message text on a genuine authentication failure.

---

### User Story 2 - AWS's own authentication failures keep their own actionable message (Priority: P1)

`aws-adapter.ts`'s existing `verify()` deliberately returns AWS's own error text on a real authentication failure (e.g. "The security token included in the request is invalid") because that is what makes the failure actionable to the administrator who owns the connection. This story's refusal must never be confused with that path — a refused endpoint is the administrator's *input* being wrong ("you pointed this at a network Landfall won't dial"), not their *credentials*.

**Why this priority**: Directly named in the epic's own success criteria ("nothing here is fixed by making failures less informative") and mirrors story #332's FR-006 requirement for the same distinction on the `fetch`-based paths — this is the SDK-side half of the identical guarantee.

**Independent Test**: Trigger a genuine AWS authentication failure (bad access key) against a real/permitted endpoint, and separately trigger an endpoint refusal against a forbidden address; confirm the two produce visibly different response shapes/detail text.

**Acceptance Scenarios**:

1. **Given** valid `endpoint`/region but invalid credentials, **When** `verify()` runs, **Then** the response is AWS's own error text, unchanged from today.
2. **Given** a forbidden `endpoint` (valid or invalid credentials, doesn't matter — the request never leaves), **When** `verify()` runs, **Then** the response names the endpoint as refused, distinguishable in shape from case 1, and never reaches AWS at all.

---

### User Story 3 - A future AWS-backed client construction inherits the guard without its own code (Priority: P2)

A future AWS-backed signals plugin (a 13th client, or a whole new plugin under the `aws` integration group) is added. Without a bespoke check in that new file, it is still guarded — because the guard lives at a single, shared point every AWS client construction already goes through or is refactored to go through, not duplicated per plugin.

**Why this priority**: The epic's own framing — "guard it at the request-handler seam feature 046 already proved isolation at" — and the sibling stories' own schema-driven (#332) / mechanism-driven (#333) durability requirement extended to this story's very different SDK. Lower priority than US1/US2 because it protects a future regression, not a live gap.

**Independent Test**: Add a throwaway AWS-backed test client built via the same shared client-config/`requestHandler` helper the real plugins use (never a hand-rolled second guard), with a forbidden endpoint, and confirm it is refused with no change to the guard's own code.

**Acceptance Scenarios**:

1. **Given** a new, test-only AWS SDK client built through the shared guarded-client-config helper, **When** it is pointed at a forbidden endpoint, **Then** it is refused identically to the four production plugins, with zero new validation code.

---

### Edge Cases

- An `endpoint` left blank (the common case — real AWS) is not evaluated against the address policy at all, matching story #332's identical rule for the save-time check; a blank endpoint means the SDK's own default (real AWS regional endpoints), which this guard must never intercept or slow down.
- The dev/CI exemption (LocalStack, feature 036's hosted sandbox) must keep working, using the SAME resolved `allowInsecureUrls`/exemption mechanism story #332 (`research.md` R2/R6) establishes — not a second, AWS-specific exemption flag.
- A signed SigV4 request is not a raw-credential leak the way `mock-adapter.ts`'s bearer token is (story #333, FR-006) — but a signed request to a chosen host is still Landfall's process making an authenticated-looking request to a host of the customer's choosing from inside our network. The guard's job is to stop the connection, not to reason about what the signature would reveal if it reached the host.
- `resolveCredentials`'s `AssumeRoleCommand` call (used both for the connection's own role and, per feature 079, chained into a declared member account's role) goes through the SAME `stsFactory`-constructed client as `verify()`'s `GetCallerIdentityCommand` — a single guard at the STS client's construction covers both, not two separate checks.
- A member-account chained assumption (079) still resolves against the SAME `conn.endpoint` as the management connection — the guard does not need a second, per-member endpoint concept.
- A redirect is not a concept the AWS SDK's HTTP layer exposes the same way `fetch` does; this guard's job ends at "is the resolved destination address permitted before the socket opens," not at following/re-validating a chain of redirects — there is no redirect-following in front of an AWS regional/LocalStack endpoint to defend against.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST validate the resolved destination address of every outbound request an AWS SDK client makes when constructed from an admin-supplied `endpoint` override, before any socket is opened — covering the STS client (`verify()`, `resolveCredentials`'s own-role and chained-member-role assumption) and every client the CloudWatch, GuardDuty, Security Hub, and WAFv2 (both region-scoped clients) signals plugins construct.
- **FR-002**: The system MUST implement this validation at the AWS SDK's own request-handler construction seam (the `requestHandler` config value every client accepts), not by wrapping or duplicating call sites, so a future client built from the same `endpoint` inherits the guard without new validation code.
- **FR-003**: The system MUST reuse the existing, single address-classification/resolution implementation (`@landfall/net-policy`, story #332) rather than a second, AWS-specific implementation of address classification.
- **FR-004**: The system MUST leave `endpoint` validation inert when the field is absent/blank, so the default real-AWS path is unaffected.
- **FR-005**: The system MUST produce a refusal for a forbidden `endpoint` that is visibly distinct from AWS's own credential-failure response, naming the endpoint as the problem.
- **FR-006**: The system MUST preserve AWS's own error text unchanged on a genuine authentication failure against a permitted endpoint.
- **FR-007**: The system MUST support the same dev/CI exemption story #332 establishes (LocalStack, feature 036's hosted sandbox) without a second, independently-maintained exemption mechanism.
- **FR-008**: The system MUST present a refusal at investigation-read time (the CloudWatch/GuardDuty/SecurityHub/WAFv2 paths) through the same "source unavailable" outcome shape every other signals-plugin failure already uses, never as an unhandled exception.
- **FR-009**: The system MUST NOT change the behavior, latency order of magnitude, or response shape of a client built from a permitted `endpoint` (including blank/absent).
- **FR-010**: The system MUST cover the member-account credential-chaining path (feature 079) with the same guard as the connection's own STS calls, not a separate check.

### Key Entities

- **AWS client construction site**: any of the twelve current call sites (STS ×1 factory reused across `verify()`/`resolveCredentials`; CloudWatch/CloudWatchLogs/CloudTrail/ElasticLoadBalancingV2/ECS ×5 in `CloudWatchPlugin`; GuardDuty ×1; SecurityHub ×1; WAFV2 ×2) that build an SDK client from the same `endpoint` config value. This feature adds no new entity; it adds a validation obligation to the value already flowing into every one of them.
- **Endpoint-policy refusal**: the SDK-side analog of story #332/#333's `url_refused`/read-time refusal — distinct in shape from an AWS authentication failure, never leaking the resolved address to the caller (audit-log-only, mirroring the established precedent).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: All twelve current AWS SDK client construction sites are covered by one shared guard mechanism, verified by a test in the shape `tenant-isolation.spec.ts` already uses (intercepting the SDK's own request-handler boundary, generically over every constructed client — not enumerated one by one).
- **SC-002**: A forbidden `endpoint` is refused before a socket opens, in 100% of trials, across `verify()`, `resolveCredentials` (both the connection's own role and a chained member role), and all eleven signals-plugin clients.
- **SC-003**: A genuine AWS authentication failure against a permitted endpoint is unchanged in message/shape from today.
- **SC-004**: LocalStack-backed dev/CI flows and feature 036's hosted sandbox endpoint continue to pass unmodified.
- **SC-005**: A future AWS-backed client built through the same shared construction helper is covered with zero new validation code, demonstrated by a test-only client fixture.

## Assumptions

- This feature depends on `@landfall/net-policy` (story #332) existing as the single implementation of address classification; it introduces one new SDK-facing adapter (a guarded `requestHandler`) around that existing policy, not a second classifier.
- The `fetch`-based guard stories (#332/#333) and this story are independent in mechanism (guarded fetch vs. guarded SDK request handler) but share the same underlying policy and the same dev/CI exemption resolution, per the epic's own scope split.
- "Pin the resolved, validated address for the actual connection" (mirroring `safeFetch`'s resolve-once-then-connect-by-address design, closing the same DNS-rebinding race story #333 closes for `fetch`-based paths) is the intended posture for this guard too, since a check-then-connect-by-hostname implemented naively at the request-handler layer would reintroduce the identical TOCTOU gap 043's own `safe-fetch.ts` header warns about. The exact mechanics of pinning within the AWS SDK's `HttpRequest`/`NodeHttpHandler` shape are a planning-phase decision (see `research.md`), not fixed here.
- The twelve-call-site count is accurate as of 2026-09-11; like story #332's schema-driven design, the actual implementation should not require this count to be re-verified by hand for durability — FR-002's "guard at construction, not at each call site" is what makes a future 13th client safe without a new count.
