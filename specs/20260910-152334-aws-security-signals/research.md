# Research: AWS-native cloud security signals — GuardDuty, Security Hub, WAF

Every decision below was checked against the live source in this worktree
(`627-aws-security-signals`, based on `origin/dev` @ `42404481`), not against prose in
`CLAUDE.md`/`EDGE_AGENT_INTEGRATION.md` alone, per the repo's own verification rule.

## R1: File layout — one plugin per service, matching the existing convention

**Decision**: Three new directories, each mirroring `libs/signals/src/plugins/cloudwatch/`
exactly:

```text
libs/signals/src/plugins/guardduty/{guardduty.plugin.ts, factory.ts, guardduty-read-only.spec.ts, guardduty.conformance.spec.ts}
libs/signals/src/plugins/securityhub/{securityhub.plugin.ts, factory.ts, securityhub-read-only.spec.ts, securityhub.conformance.spec.ts}
libs/signals/src/plugins/wafv2/{wafv2.plugin.ts, factory.ts, wafv2-read-only.spec.ts, wafv2.conformance.spec.ts}
```

**Rationale**: Verified `libs/signals/src/plugins/index.ts` and every subdirectory under
`plugins/` — every existing source (`cloudwatch`, `datadog`, `coralogix`, `github`, `sentry`,
`prometheus`, `loki`, `grafana`, `buzz`, `fake`, `remote`, `mcp`) is one directory holding one
plugin class and one factory, even single-purpose sources like `sentry`/`loki`/`prometheus`
that could, in principle, have been folded into a nearby plugin. Splitting GuardDuty/Security
Hub/WAFv2 into three files also matches the epic's own decomposition into three independently
gradeable sub-issues (#631/#632/#633), each with a distinct AWS finding shape and a distinct
IAM action set.

**Alternatives considered**: One combined `aws-security.plugin.ts` housing all three AWS SDK
clients. Rejected — the only existing precedent for one plugin owning several AWS SDK clients
is `CloudWatchPlugin` itself, and it does so because those clients back **one canonical
capability** each (`metrics`/`logs`) that the plugin's `MetricsCapability`/`LogsCapability`
objects unify; GuardDuty/Security Hub/WAFv2 share no canonical capability with each other or
with CloudWatch (see R3), so combining them would just be three unrelated SDK clients sharing a
file for no architectural reason, diverging from the one-file-per-source convention for no
benefit and complicating the epic's per-story review/rollout.

## R2: Factory design — three factories, one shared credential path

**Decision**: `GuardDutySourceFactory`, `SecurityHubSourceFactory`, `WafV2SourceFactory`, each
implementing `SourcePluginFactory<AwsPluginConfig>` with `integrationId: 'aws'` (the stored
connection they read), a distinct `sourceId` (`'guardduty'`, `'securityhub'`, `'wafv2'` — this
IS unique per source; `SourcePluginFactoryRegistry.register` throws on a duplicate `sourceId`,
`factory-registry.ts`), and a **shared** `proxyKey: 'aws'` — the SAME value
`CloudWatchSourceFactory` uses, not a distinct one. Each `buildFrom` is
`CloudWatchSourceFactory.buildFrom` (`libs/signals/src/plugins/cloudwatch/factory.ts`) copied
verbatim (including its `memberAccounts()` method — see R2c below), differing only in which
plugin class `create()` constructs.

**CORRECTED during the mandatory senior design review (M2)**: the plan's first draft set
`proxyKey: 'guardduty'`/`'securityhub'`/`'wafv2'` — a real bug that would have shipped a plugin
nothing could ever construct. `proxyKey` is NOT a synonym for `sourceId`: it is a key into
`SignalsProxyConfig` (`libs/signals/src/proxy/proxy.ts:57-85`), a typed interface with one
field **per stored connection/credential shape**, not per source — `aws`, `datadog`, `grafana`,
etc. `createPluginRegistry`'s loop (`proxy.ts:100-105`) does
`byKey[factory.proxyKey]` to find the config block a factory should build from; since all four
AWS-backed sources read the one `aws` connection, all four factories share `proxyKey: 'aws'`,
exactly like `CloudWatchSourceFactory` (`cloudwatch/factory.ts:29`) already does. A
factory-unique `proxyKey` would look up a config key (`byKey['guardduty']`) that
`SignalsProxyConfig` has no field for and `createPluginRegistry`'s caller (config-keyed callers
outside `TenantCredentialResolver`, e.g. `signals.integration-spec.ts`'s direct
`createPluginRegistry({aws: ...})` calls) never populates — the plugin would simply never
construct, silently, with no error. Verified by re-reading `proxy.ts` end to end: `byKey` is
cast from `SignalsProxyConfig` itself, so a `proxyKey` with no matching interface field is a
structural dead end, not a runtime error that would have been caught quickly.

**Rationale**: `libs/signals/src/plugins/factory.ts`'s own `SourcePluginFactory<C>` interface is
already designed for exactly this: `integrationId` (which stored connection) is independent of
`sourceId` (which plugin) and of `proxyKey` (which shared config block, keyed by connection
shape, not by plugin). Verified `CloudWatchSourceFactory` — its `buildFrom` reads
the AWS connection via `deps.aws.read`, resolves credentials (including the 079 member-account
chain) via `deps.aws.resolveCredentials`, and constructs `AwsPluginConfig` — none of that logic
is CloudWatch-specific; it is "how to turn a stored AWS connection into AWS SDK client
credentials," which is identical for all four AWS-backed plugins. Duplicating the ~30-line
`buildFrom` body three times (rather than factoring out a shared helper) matches the existing
codebase's own precedent of not sharing factory bodies across plugins even where the logic is
nearly identical (no shared `buildFrom` helper exists today across the 10 existing factories);
introducing one now is out of scope for a plan explicitly bounded to three new plugins.

**Verification obligation added by the review (M2)**: two existing test call sites construct a
registry via `createPluginRegistry({aws: awsConfig})` and, before this feature, got exactly one
plugin back (`cloudwatch`). Once all four AWS-backed factories share `proxyKey: 'aws'`, the same
call correctly constructs **four** plugins:
- `apps/core-api/test/integration/signals-readonly.integration-spec.ts:44`'s `buildRegistry()` —
  its assertions already iterate `registry.list()` generically (no hardcoded length/source-list
  assertion), so this file needs no edit, only re-running to confirm it stays green with 4
  AWS-backed entries instead of 1.
- `apps/core-api/test/integration/signals.integration-spec.ts:531-534`'s `'lists both connected
  plugins with their operations'` test DOES hardcode
  `expect(sources).toEqual(['cloudwatch', 'datadog'])` — this MUST be updated to
  `['cloudwatch', 'datadog', 'guardduty', 'securityhub', 'wafv2']` (sorted) as an explicit task,
  or it fails the moment the three new factories are registered. Recorded as a tasks.md item so
  it isn't discovered only by a failing CI run.

**Alternatives considered**: A shared `awsBuildFrom` helper in `factory.ts` used by all four AWS
factories. Rejected for this feature — genuinely nicer, but it means editing
`CloudWatchSourceFactory` (an existing, unrelated plugin) as a side effect of this feature,
which the epic's "zero changes to any other plugin's code" framing (FR-006) argues against. Left
as a documented future cleanup, not a blocker.

## R2b: `INTEGRATION_TO_SOURCE` cannot stay a naive reverse map once one integration serves four sources (M1, CRITICAL)

**The bug the plan's first draft would have shipped**: `INTEGRATION_TO_SOURCE`
(`apps/core-api/src/signals/tenant-credential-resolver.ts:78-84`) is built via
`Object.fromEntries(Object.entries(SOURCE_TO_INTEGRATION).map(([source, integration]) =>
[integration, source]))`. `SOURCE_TO_INTEGRATION` is, and was always meant to be, many-to-one
safe (multiple sources CAN share an integration id — that's exactly what this feature does to
`'aws'`), but `Object.fromEntries` reversing it is last-write-wins: whichever of
`cloudwatch`/`guardduty`/`securityhub`/`wafv2` is iterated LAST (registration order in
`defaultSourceFactories()`) silently becomes the value of `INTEGRATION_TO_SOURCE.aws`, and the
other three vanish from that map with no error, no warning, no test failure until a consumer's
behavior visibly breaks.

**Three live, deployed call sites read `INTEGRATION_TO_SOURCE` as "the one source for this
integration"** and would misbehave the moment `INTEGRATION_TO_SOURCE.aws` stopped being
`'cloudwatch'`:
1. `apps/core-api/src/widget-data/widget-data.controller.ts:72` — an AUTHORIZATION check:
   `if (INTEGRATION_TO_SOURCE[claims.integrationId] !== source) return 403`. Every deployed
   dashboard widget fetching CloudWatch data via an AWS-minted capability token would start
   getting 403'd the moment this flipped away from `'cloudwatch'` — a live regression in
   already-shipped, deployed behavior, not new-feature-only risk.
2. `apps/core-api/src/workflows/workflow-step-runner.service.ts:160` — a configured AWS query
   workflow step (`INTEGRATION_TO_SOURCE[step.integrationId] ?? step.integrationId`) would
   invoke a different plugin than the one the organization configured, at runtime, silently.
3. `apps/core-api/src/workflows/workflow-config.service.ts:51,76` — the settings UI's
   operation-picker (`operationsFor`) and step validation (`validate`) would list/validate
   against a different plugin's operations than the one actually configured.

**Decision**: split the concept into two, both exported from `tenant-credential-resolver.ts`:

- `INTEGRATION_TO_SOURCE` keeps its existing name and existing callers' expectations, but is now
  documented and built as "the integration's PRIMARY source" — the one source that identifies
  what a legacy, single-source-per-integration call site should mean by "the" source for this
  integration. It is no longer a naive object-reversal: it groups `SOURCE_TO_INTEGRATION`'s
  entries by integration id, and for any integration with more than one source, resolves the
  primary via an explicit, hand-maintained `PRIMARY_SOURCE_OVERRIDES` map (today: `{ aws:
  'cloudwatch' }` — preserving the exact pre-feature behavior for every existing consumer, by
  construction, not by accident of registration order). An integration with exactly one source
  needs no override entry — that source is trivially primary. **If a future integration ever
  serves more than one source with no override registered, building `INTEGRATION_TO_SOURCE`
  THROWS at module load** (a boot-time error, the same fail-loud posture
  `SourcePluginFactoryRegistry.register`'s duplicate-`sourceId` check already uses) rather than
  silently picking whichever source happened to register last. This makes the M1 class of bug
  structurally impossible to reintroduce without it being immediately, loudly obvious.
- A NEW export, `sourcesForIntegration(integrationId: string): string[]`, returns EVERY source
  an integration serves (for `'aws'`, all four, in registration order). This is what a call site
  that needs "is this source one this integration legitimately covers" — an authorization
  question, not a single-plugin-selection question — must use instead.

**Call-site fixes**:
- `widget-data.controller.ts:72`'s check becomes
  `if (!sourcesForIntegration(claims.integrationId).includes(source)) return 403`. This is the
  actual security-boundary re-derivation the review asked for, not a papered-over symptom: an
  AWS-minted capability token legitimately scopes a viewer to *any* source backed by that same
  AWS connection (cloudwatch, guardduty, securityhub, wafv2) — the security property the token
  encodes is "this viewer may read from the AWS connection named by `connectionId`", never "this
  viewer may read from `cloudwatch` specifically" (the token's `resources` claim, checked
  separately by `withinScope` two lines above, is what actually narrows to specific
  `source:operation` pairs — this check's job is only to catch a token whose `integrationId`
  doesn't match the `source` it's being used against at all, e.g. a Datadog-minted token replayed
  against an AWS source). Widening from "AWS token authorizes cloudwatch" to "AWS token
  authorizes any of the AWS connection's 4 sources" is the CORRECT fix, not a broadening of a
  boundary that should stay narrow — `resources` is still the actual per-operation gate.
- `workflow-step-runner.service.ts:160` and `workflow-config.service.ts:51,76` are LEFT
  UNCHANGED (still read `INTEGRATION_TO_SOURCE`, now correctly pinned to `'cloudwatch'` for
  `'aws'`) — deliberately, not an oversight. Both are translating a single, UI-configured
  `integrationId` (the workflow step-config UI offers one integration picker, sourced from
  `IntegrationsService.listProviders`, with no per-AWS-source sub-picker) into the one plugin to
  invoke/validate against. Pinning `cloudwatch` as `'aws'`'s primary preserves the exact
  pre-feature behavior for every existing configured workflow step (zero regression) and keeps
  this feature bounded to its own scope (read plugins) rather than also building an AWS-source
  picker for the workflow-step settings UI, which nothing in epic #627 asks for. Letting a
  workflow step target GuardDuty/SecurityHub/WAFv2 directly is a reasonable future enhancement,
  recorded here rather than built now.

**Regression test (mandatory, this is the M1 fix's own proof)**: `source-factories.spec.ts`
(M3, below) gains `expect(INTEGRATION_TO_SOURCE.aws).toBe('cloudwatch')` and
`expect(sourcesForIntegration('aws').sort()).toEqual(['cloudwatch', 'guardduty', 'securityhub',
'wafv2'])`, run AFTER all three new factories are registered — the exact scenario the review
demanded coverage for. A second test constructs a `WidgetTokenService`-minted token scoped to
`integrationId: 'aws'`/`source: 'cloudwatch'` and asserts `widget-data.controller.ts`'s fetch
path still authorizes it once all four AWS sources are registered (an AWS widget-data fetch
authorizing correctly against `'cloudwatch'` post-registration — the literal scenario the senior
review's M1 finding warned would break).

## R2a: Registration has exactly two hardcoded call sites, both required

**Decision**: register all three new factories in **both** places, matching every one of the
twelve existing sources exactly:

1. `libs/signals/src/registry/default-factories.ts`'s `defaultSourceFactories()` array (the
   lib's own canonical list, consumed by `createDefaultSourceFactoryRegistry()` and, through it,
   `libs/signals/src/proxy/proxy.ts`'s default `SignalsProxy`).
2. `apps/core-api/src/signals/tenant-signals.module.ts`'s `buildSourceFactoryRegistry()`
   `.register(...)` chain (core-api's own explicit list, used by `TenantCredentialResolver`).

**Rationale**: verified `default-factories.ts`'s own header comment: *"`createPluginRegistry`
iterates this; core-api's `TenantSignalsModule` registers the same ten explicitly and a spec
there asserts the two agree, so a source added in one place cannot be missing from the other."*
This is a real, existing conformance check (not this feature's invention) that will fail the
build if only one list is updated — exactly the class of "hardcoded wiring point" a senior
design review exists to catch (constitution v1.3.0's own rationale). Both lists get the same
three additions (`GuardDutySourceFactory`, `SecurityHubSourceFactory`, `WafV2SourceFactory`).
(The header comment itself says "ten" while the file already ships twelve factories today,
pre-dating this feature — corrected to fifteen while this file is being edited anyway, a nit
recorded below.)

**CORRECTED during the mandatory senior design review (M3)**: the plan's first draft claimed
`apps/core-api/src/signals/source-factories.spec.ts` is "UNCHANGED — already asserts the two
lists agree." That is only true of ONE of its assertions (`expect(SOURCE_TO_INTEGRATION).toEqual
(createDefaultSourceFactoryRegistry().sourceToIntegration())`, a genuine structural check that
needs no edit). The same file's first test hardcodes a literal, ORDERED 12-source array:

```ts
expect(module).toEqual([
  'cloudwatch', 'datadog', 'coralogix', 'github', 'sentry', 'prometheus',
  'loki', 'grafana', 'buzz', MCP_SOURCE, 'remote', 'fake',
]);
```

This is a THIRD hardcoded registration point (alongside `default-factories.ts` and
`tenant-signals.module.ts`), not a free consistency check — this feature's three new sources
must be appended to it explicitly, as its own task, or this spec fails the moment the two real
registration lists are updated (the exact opposite of the plan's original claim that it would
stay green untouched). Registration order in both real lists places the three new factories
after `CloudWatchSourceFactory` (grouping all four AWS-backed factories together) and before
`DatadogSourceFactory`, so the corrected array is:

```ts
['cloudwatch', 'guardduty', 'securityhub', 'wafv2', 'datadog', 'coralogix', 'github',
 'sentry', 'prometheus', 'loki', 'grafana', 'buzz', MCP_SOURCE, 'remote', 'fake']
```

This file also gains the two M1 regression assertions from R2b
(`INTEGRATION_TO_SOURCE.aws === 'cloudwatch'`, `sourcesForIntegration('aws')` covering all four)
and an assertion that each new source's `integrationId` is `'aws'` — all as one explicit
tasks.md item, not folded silently into "register the factories."

## R2c: A second, deeper instance of M1 — the credential cache was ALSO keyed by integration, not source

**Discovered during implementation, not by inspection** — `apps/core-api/src/signals/
tenant-plugin-registry.spec.ts`'s existing multi-source assertions failed with every
guardduty/securityhub/wafv2 entry reporting `source: 'cloudwatch'` the moment all four factories
were registered, which is what surfaced this.

**The bug**: `TenantCredentialResolver.resolve()`'s cache key was
`` `${tenantId}|${integrationId}|${connectionId}|${accountId}` `` — keyed by INTEGRATION id, not
source. This was invisible before this feature because every integration served exactly one
source (the key was, in effect, already unique per source, just spelled with the wrong
variable). The moment `'aws'` served four sources on one connection,
`resolve(tenantId, 'cloudwatch', 'default')` and `resolve(tenantId, 'guardduty', 'default')`
computed the IDENTICAL key (`t|aws|default|`), and the second call silently returned the FIRST
call's cached `ResolvedSource` — a `guardduty` read would have gotten back a working
`CloudWatchPlugin`, credentialed correctly but for the wrong provider surface, with no error and
no indication anything was wrong. This is the exact "wrong source silently served" shape M1
fixed at the `INTEGRATION_TO_SOURCE` lookup layer, reproduced one layer deeper — the credential
cache — by the identical root cause (an integration now serving more than one source).

**Fix**: the cache key's second component is now `source`, not `integrationId`
(`tenant-credential-resolver.ts`'s `key()`). `configuredSources`/`configuredConnections`'s own
cache entries (keyed by the sentinels `'*sources*'`/`'*connections*'`) were never affected —
they cache the whole computed array per tenant, not a per-source credential.

**Regression test**: `tenant-plugin-registry.spec.ts` gained an explicit test resolving both
`cloudwatch` and `guardduty` for the same connection and asserting each returns its OWN
correctly-sourced plugin, not a shared cached one. Every existing multi-AWS-source assertion in
that file (`listFor`, member-account fan-out) also now passes, having been the thing that
surfaced this bug in the first place.

## R3: `SourceKind` classification — reuse `'changes'`, do not widen the vocabulary

**Decision**: every operation on all three new plugins declares `kind: 'changes'` in its
`OperationDescriptor`. No new `SourceKind` value is added.

**Rationale**: `SourceKind` (`libs/signals/src/model/raw.ts`) is a **closed, four-value**
vocabulary (`'metrics' | 'logs' | 'changes' | 'chat'`) that is duplicated in FOUR places that
must stay in sync — corrected during the senior design review (S7); the plan's first draft
named only three: `libs/signals/src/model/raw.ts`'s own union + `SOURCE_KINDS` array,
`libs/contracts/src/dto/marketplace.ts`'s `SourceKindSchema` (zod),
`apps/web/src/features/marketplace/marketplaceGroups.ts`'s `KIND_LABELS: Record<SourceKind,
string>` + `KIND_ORDER` array, and a fourth: `libs/signals/src/protocol/schema.ts`'s own
`SourceKindSchema` (the wire-protocol schema for the Source Protocol, independently duplicated
from the contracts-package one, with its own "mirrored from `model/raw.ts` so the wire form
cannot drift" comment). Widening the union would require touching all four, and — per
this same working session's own prior finding while reviewing epic #604's parallel plan —
careless vocabulary widening has previously broken marketplace grouping/labeling code that
assumes the closed set. This feature does not widen the union (every new operation reuses
`'changes'`), so none of the four needs a code change — only this decision record needed
correcting to name the real, complete set of sync points for whoever touches `SourceKind` next. GuardDuty/Security Hub findings and WAF sampled-request records are all
**discrete, named events/records**, not a metric time series, not a continuous log-line stream,
and not chat — exactly the shape `'changes'` already exists for: `CloudWatchPlugin`'s own
`lookupEvents` (CloudTrail management events) uses `kind: 'changes'` today for the identical
reason, and the four `20260825-architecture-auto-mapping` discovery operations
(`listEcsClusters`, `listEcsServices`, `listLoadBalancers`, `listTargetGroups`) also use
`'changes'` for discrete inventory/discovery reads that are neither metrics nor logs. No
canonical capability object (`MetricsCapability`/`LogsCapability`, `libs/signals/src/plugins/
kinds.ts`) applies to any of the six new operations either — matching `CloudTrail`'s
`lookupEvents`, which also implements neither.

**Alternatives considered**: A new `'findings'` kind. Rejected per the above — the existing
`'changes'` bucket already covers this shape with a direct, already-shipped precedent
(CloudTrail), so a new value would duplicate an existing bucket rather than fill a real gap, for
the cost of three additional file edits and a compile-time `Record<SourceKind,...>` update in
the web marketplace grouping.

## R4: Capability tag — one new `'security'` value, shared by all three

**Decision**: add `'security'` to the `Capability` union (`libs/integrations/src/types.ts`) and
to `AwsIntegrationAdapter.capabilities` (`libs/integrations/src/aws-adapter.ts`), changing it
from `['telemetry', 'cloud']` to `['telemetry', 'cloud', 'security']`. One shared tag for all
three stories (per #632's explicit design constraint: "do not introduce a second,
differently-named tag for the same concept").

**Rationale — verified every consumer of `Capability`/`.capabilities` in the repo**:
- `apps/web/src/features/integrations/integrationGroups.ts`'s `CAPABILITY_TO_GROUP` is
  `Record<string, IntegrationGroupKey>` (not `Record<Capability, ...>`) with an explicit,
  documented defensive fallback: an unrecognized capability adds the provider to
  `'context-source'` rather than crashing or being dropped (the function's own comment: "A
  capability not present here is a defensive no-op ... rather than a crash"). Adding
  `'security'` is safe by construction — the AWS card still appears under "Context sources" via
  its existing `'telemetry'`/`'cloud'` tags either way; `'security'` needs no new group mapping
  to avoid breaking anything (though `plan.md`'s tasks may add one for a clearer label — a UI
  nicety, not a correctness requirement).
- `apps/core-api/src/marketplace/marketplace.service.ts`'s `SOURCE_CAPABILITY = 'telemetry'`
  filter and `apps/core-api/src/integrations/integrations.service.ts`'s
  `capabilities.includes('telemetry')`/`.includes('chat')` checks are unaffected — AWS keeps its
  `'telemetry'` tag, so marketplace listing and install-gating behavior for AWS does not change.
- `libs/integrations/src/connection-inference.ts` (FR-042's per-widget connection inference)
  never reads `.capabilities` at all — it reads `nonSecrets` fields (`accountId`, `endpoint`,
  `region`) directly. Confirmed by reading the full file: no capability-shaped branch exists to
  break.
- No `Record<Capability, ...>` exhaustive switch exists anywhere in the codebase today (searched
  every `Capability`/`.capabilities` reference under `libs/` and `apps/`) — the union is
  consumed only via `.includes(...)` checks and the one defensive-fallback `Record<string,...>`
  above, so widening it cannot break a compile-time exhaustiveness check that doesn't exist.

**Alternatives considered**: three separate capability tags (`'guardduty-findings'`,
`'securityhub-findings'`, `'wafv2-findings'`). Rejected per #632's explicit instruction and
because no consumer needs finer granularity than "this AWS connection can also answer security
findings questions" — the plugin registry itself (not the capability tag) is what
distinguishes which specific reads are available.

## R5: WAFv2 scope handling — CloudFront findings require a `us-east-1` client

**Decision**: `WafV2Plugin` constructs **two** `WAFv2Client` instances at construction time: one
using the connection's own `region` (for `Scope: 'REGIONAL'` calls) and one hardcoded to
`us-east-1` (for `Scope: 'CLOUDFRONT'` calls), selecting between them per-call based on the
caller-supplied `Scope` param.

**Rationale**: this is a real, well-documented AWS API constraint, not a design choice — the
WAFv2 API for CloudFront-scoped resources is only ever served from the `us-east-1` endpoint,
regardless of where the customer's other resources live. `AwsPluginConfig` already carries only
`region`/`endpoint`/credentials with no `scope`-aware branching; the plugin builds its second,
region-pinned client from the same injected credentials, overriding only `region`. When
`endpoint` (the LocalStack override) is set, both clients use it unchanged — the CloudFront/
`us-east-1` split is a real-AWS-only concern.

**Alternatives considered**: a single client, and refuse/error on `Scope: 'CLOUDFRONT'`.
Rejected — CloudFront-scoped Web ACLs are a first-class, common WAF use case (exactly the
epic's own "traffic spike correlated with an outage" incident scenario is often a CloudFront
distribution under attack), and refusing it outright would silently exclude the highest-value
half of WAFv2's real usage.

## R6: Windowing — `GetSampledRequests`'s nested `TimeWindow` needs param translation, not a new mechanism

**Decision**: the `getSampledRequests` operation accepts flat `StartTime`/`EndTime` params (like
every other windowed operation in the catalog) and registers a `WindowSpec` (`{ start:
'StartTime', end: 'EndTime', format: 'date' }`) in `WafV2Plugin.WINDOWS`. The plugin's
`dispatch()` method — not the caller — wraps them into the nested `TimeWindow: { StartTime,
EndTime }` shape `GetSampledRequestsCommand` actually requires, alongside the SDK's own
`Date`-typed timestamp coercion.

**Rationale**: `applyWindow` (`libs/signals/src/model/window.ts`) writes window bounds to
**top-level** param keys named by `WindowSpec.start`/`.end` — it has no concept of a nested
path, and none of the eleven existing `WindowSpec` entries across every plugin need one. Rather
than extend `WindowSpec`/`applyWindow` (a shared, credential-free mechanism every other plugin
also depends on) to support a nested path for this one operation, the translation happens exactly
where equivalent translations already happen today: `CloudWatchPlugin.dispatch()` already
converts flat `StartTime`/`EndTime` params into `Date` objects via its own `toDate()` helper
immediately before constructing `GetMetricStatisticsCommand`/`GetMetricDataCommand`/
`LookupEventsCommand` — i.e., **param-shape translation between the flat windowing convenience
and the concrete SDK command input is already this codebase's established pattern**, not a new
one. This keeps `applyWindow`/`WindowSpec` untouched (zero risk to the ten other plugins that
depend on it) and keeps the RAW-passthrough principle intact where it actually matters — the
*response* is still AWS's verbatim `GetSampledRequestsCommandOutput`, never reshaped.

**Alternatives considered**: extending `WindowSpec` with an optional nested-path syntax (e.g.
`start: 'TimeWindow.StartTime'`) and teaching `applyWindow` to write nested paths. Rejected as
unjustified generalization of a shared, well-tested mechanism for a single call site; revisit
only if a second nested-window operation appears in a future source.

## R7: GuardDuty needs a `ListDetectors` discovery op the originating story didn't name

**Decision**: `GuardDutyPlugin` advertises three operations, not the two #631 names:
`listDetectors` (discovery, `kind: 'changes'`), `listFindings` (discovery, `kind: 'changes'`,
returns finding **ids** only), `getFindings` (`kind: 'changes'`, returns full finding detail for
a set of ids).

**Rationale**: verified against the real GuardDuty API shape — both `ListFindings` and
`GetFindings` are **scoped to a `DetectorId`**, which is a per-region, per-account identifier
the caller has no way to already know (it is not derivable from the AWS connection's own config,
and connections do not store it). `ListDetectors` is the only AWS operation that yields it. This
is not scope creep so much as making the two named operations actually callable at all; it also
mirrors the exact discover-before-read separation #633 explicitly asks for on WAFv2
(`ListWebACLs` before `GetSampledRequests`) and the one CloudWatch already uses (`listMetrics`/
`describeLogGroups` before `getMetricStatistics`/`filterLogEvents`). `spec.md` FR-001/FR-009 were
updated to name `guardduty:ListDetectors` explicitly alongside `ListFindings`/`GetFindings` in
the same opt-in IAM scope, so the permission-policy generator inventory (R9) stays accurate.

## R8: New AWS SDK dependencies

**Decision**: add to `libs/signals/package.json`'s `dependencies`, pinned the same way every
other `@aws-sdk/client-*` entry already is in that file:

```json
"@aws-sdk/client-guardduty": "^3.700.0",
"@aws-sdk/client-securityhub": "^3.700.0",
"@aws-sdk/client-wafv2": "^3.700.0"
```

**Rationale**: verified `libs/signals/package.json` today carries `@aws-sdk/client-cloudfront`,
`-cloudtrail`, `-cloudwatch`, `-cloudwatch-logs`, `-ecs`, `-elastic-load-balancing-v2`, all
pinned `^3.700.0` — a consistent floor across the whole AWS SDK v3 client family already in use.
None of `@aws-sdk/client-guardduty`, `@aws-sdk/client-securityhub`, `@aws-sdk/client-wafv2` are
present anywhere in the monorepo today (checked every `package.json` for
`@aws-sdk/client-guardduty|securityhub|wafv2` — zero matches); all three are official, actively
published AWS SDK v3 packages exposing exactly the commands this feature needs
(`ListDetectorsCommand`/`ListFindingsCommand`/`GetFindingsCommand`,
`GetFindingsCommand` (Security Hub's own, distinctly-named class from the same-named GuardDuty
command — the two packages export separately namespaced commands so no import collision is
possible), `ListWebACLsCommand`/`GetSampledRequestsCommand`).

## R9: Permission-policy generator — cross-cutting note, not a dependency

**Decision**: this feature documents its IAM action inventory (R7's GuardDuty three actions,
Security Hub's one, WAFv2's two) as inline code comments on each plugin — matching
`cloudwatch.plugin.ts`'s own existing comment style marking `describeTargetHealth`,
`describeServices`, and `lookupEvents` as "Pro-gated on LocalStack" / an optional tier — plus
this `research.md` and `quickstart.md`. It builds, calls, or blocks on **nothing** belonging to
epic #604/story #607.

**Rationale**: confirmed by direct inspection that no permission-policy-generation code exists
in the repository today. The one related service, `AwsOnboardingInfoService`
(`apps/core-api/src/integrations/aws-onboarding-info.service.ts`, feature 081), derives only the
**trust-policy principal** (`arn:aws:iam::<account>:role/<name>`, the identity that gets to
*assume* the role) via `STSClient.GetCallerIdentityCommand` — it has no notion of a *permission*
policy document (the set of actions the assumed role may perform), which is what #607 is
scoped to build. There is therefore no existing "opt-in block" mechanism in code for this
feature to plug into; #607, whenever implemented, is expected to read the IAM action sets this
feature documents (the same way a human reviewing the PR would) rather than call into anything
this feature exports at runtime. This matches the operator's own framing of #604 as "being
planned in parallel by another agent right now" — coordinating by not colliding, not by
building a stub of the other feature's deliverable.

## R10: Data model — none

**Decision**: no new persisted entity, table, or migration. `data-model.md` documents this
explicitly, mirroring how `specs/20260821-160438-loki/data-model.md` and
`specs/20260819-121117-sentry-integration/data-model.md` (the two most recent, comparable
read-only signal-plugin features) both open with the same "no new persisted state" framing
before documenting the transient, in-memory shapes a plugin is constructed with.

## R11: Testing convention — stubbed SDK client, no LocalStack container

**Decision**: per plugin, a `*-read-only.spec.ts` (structural, SC-007-style audit: every
advertised operation constructs a `List*`/`Get*`-shaped SDK command, never a mutating one) and a
`*.conformance.spec.ts` (the existing per-plugin conformance harness pattern), both stubbing the
SDK client's `send` method exactly like `cloudwatch-read-only.spec.ts`'s `auditingPlugin`
helper — no real network call, no LocalStack container.

**Rationale**: verified `cloudwatch-read-only.spec.ts` — its own header comment and
`cloudwatch.plugin.ts`'s "Pro-gated on LocalStack" comments on `describeTargetHealth`/
`describeServices`/`lookupEvents` confirm this is the established, already-shipped pattern for
AWS operations LocalStack Community does not support: a structural, stub-backed test is
considered sufficient local coverage, not a gap. GuardDuty, Security Hub, and WAFv2 are, in
practice, LocalStack **Pro**-only services (LocalStack Community does not emulate any of the
three), so this feature's three new plugins are, in their entirety, in the same "Pro-gated"
bucket the existing ELB/ECS/CloudTrail operations already occupy — satisfying constitution
v1.4.0's "locally runnable without real credentials" Definition-of-Done item via the same,
already-accepted mechanism (a stubbed SDK client a developer can run fully offline), not a new
one.

**Alternatives considered**: a real LocalStack Pro container in CI. Rejected — LocalStack Pro
requires a paid license this repository does not carry for any existing AWS operation, and
introducing one now for three new operations would be inconsistent with (and a much larger
scope increase than) how the identical constraint was already resolved for CloudTrail/ELB/ECS.

## R12: WAFv2 `GetSampledRequests`'s 3-hour lookback bound must be surfaced, not silently passed through (M4)

**The problem**: AWS's own API reference for `GetSampledRequests` states it plainly — a
`StartTime` earlier than three hours ago is not rejected; it is silently CLAMPED to three hours
ago. A caller (or an agent acting on a dashboard's own configured window, which is routinely
6-24h) asking about a spike from 6+ hours ago gets a 200 response with sampled data from a
completely different period than the one asked about — no error, no `partial: true`, nothing
distinguishing it from an honest answer. This is worse than the plugin's normal
graceful-degradation path (an AWS error caught into `{partial: true, error}`) specifically
because the response LOOKS complete and successful.

**Decision**: two changes, both required:
1. **Document the bound where the agent reads it** — the `getSampledRequests` operation
   descriptor's `StartTime`/`EndTime` param hints explicitly state the 3-hour lookback ceiling
   (`contracts/wafv2-signal-plugin.md`, this plan, and the plugin's own code comment), so an
   agent constructing a call has the same information a human reading AWS's docs would.
2. **Detect and mark the clamp, in `dispatch()`** — verified against the AWS SDK's own type
   docs (`GetSampledRequestsRequest.TimeWindow`'s doc comment, `@aws-sdk/client-wafv2`): "You can
   specify any time range in the previous three hours. If you specify a start time that's
   earlier than three hours ago, WAF sets it to three hours ago" — this is AWS's documented
   REQUEST-side behavior, checkable BEFORE the call completes, deterministically, without
   depending on undocumented response semantics. (`GetSampledRequestsResponse.TimeWindow`'s own
   doc comment ties a differing response window to a DIFFERENT clamp — more than 5,000 matching
   requests in the window — not the 3-hour one, so it is not a reliable signal for THIS clamp on
   its own.) `WafV2Plugin.dispatch()` therefore computes the clamp itself: immediately before
   sending, it compares the requested `StartTime` to `Date.now() - 3 hours`; when the request is
   older, it still sends the (unmodified) request — AWS's own clamp still applies if the plugin's
   check and AWS's differ by clock skew — but returns the result with `partial: true` and an
   `error` stating the requested window versus the ~3-hour window AWS actually likely served
   (e.g. `"requested StartTime is more than 3 hours old; AWS's own GetSampledRequests API clamps
   to the last 3 hours and does not honor an older start"`). The RAW `SampledRequests[]` payload
   itself is still returned unmodified either way (constitution "raw telemetry on the wire" —
   this is metadata ABOUT the response, not a reshaping of it), so nothing is hidden, but nothing
   is silently mispresented as answering the real question either.

**Rationale**: this is the one behavior across all three new plugins where "return AWS's raw
response verbatim" (FR-005) and "never surface a silently wrong answer" (spec's own SC-004
posture, generalized) are in tension, because AWS's raw response for a clamped window is
indistinguishable, field-for-field, from an honest answer to the actual requested window unless
the caller separately checks `TimeWindow`. `dispatch()` already does param-shape translation for
this exact operation (R6) — extending it with one comparison and one flag is the same layer
doing one more job, not a new mechanism.

**Alternatives considered**: silently pass the clamped data through as-is (the plan's original,
uncorrected posture). Rejected — the review's own framing applies directly: "this is worse than a
normal degradation because the generic windowing machinery + agent will happily hand it a 24h
dashboard range" and an investigator would reasonably trust a 200 response with no error field.
Erroring outright on any `StartTime` older than 3 hours (refuse to even try) was also considered
and rejected — a caller/agent asking a stale-window question in good faith still gets *some*
useful data (whatever happened in the last 3 hours), which is strictly more useful than a hard
refusal, provided the response is honestly labeled as covering less than what was asked.

**Quickstart correction**: the plan's first-draft quickstart example used a `StartTime` of
`2026-09-01T00:00:00Z` against this feature's own 2026-09-10 authoring date — 9 days old, an
unreachable window that would be silently clamped by the very behavior this decision documents.
Corrected to a relative, always-valid window ("now minus 30 minutes" rather than a hardcoded
date) plus an explicit new quickstart step demonstrating the clamp-detection path with a stubbed
9-hour-old `StartTime` and an assertion that the result comes back `partial: true` with the
clamp explained.

## S1 (re-derived): AWS incident-triggering is no longer a clean pre-existing gap to cite

**The plan's original citation was stale.** The plan and spec.md's Assumptions both cited the
constitution's v1.2.0 Sync Impact Report ("AWS lacks any incident-triggering path... tracked as
story #320") as the reason Integration DoD item 3 is deferred. Re-checked against the live
source: `libs/contracts/src/trigger-sources.ts:2`'s own header now reads "closes story #320",
`TRIGGER_PROVIDER_IDS` includes `'cloudwatch'`, and a real, registered `TriggerProvider`
(`apps/core-api/src/triggers/providers/cloudwatch.provider.ts`, wired into
`apps/core-api/src/triggers/registry.ts:22`'s `TRIGGER_PROVIDERS` list) already accepts a
CloudWatch alarm's SNS payload on the shared `POST /triggers` ingest-token surface and opens
incidents from it, with dedup/recovery semantics (feature `20260904-090804`). **AWS DOES have a
live, shipped incident-triggering path today** — the gap this feature is actually deferring is
narrower and different from what the plan claimed: GuardDuty/Security Hub/WAF specifically have
no `TriggerProvider` of their own, not "AWS" as a category.

**Decision**: defer GuardDuty/Security Hub/WAF incident-triggering from this feature's scope
anyway, but on an honest, current-facts basis — not by citing a now-stale gap. The real
distinction: `cloudwatch.provider.ts` accepts a payload AWS **pushes** (an SNS notification
CloudWatch itself sends the moment an alarm changes state) on a surface this repo already
terminates. GuardDuty/Security Hub findings and WAFv2 sampled-request data are **pulled** by
this feature's three new plugins — nothing pushes a GuardDuty finding or a Security Hub finding
to Landfall today. Building a GuardDuty `TriggerProvider` for a CRITICAL finding would need a
real, new push path (AWS EventBridge rule → SNS topic → the existing ingest-token surface,
mirroring `cloudwatch.provider.ts`'s own shape closely) that a customer must additionally
provision in their AWS account — a genuinely separate, additive piece of infrastructure-facing
work, not a code-only gap this feature's three read-only plugins happen to also close. Recorded
as a candidate 4th story for epic #627 (a GuardDuty-findings `TriggerProvider`, EventBridge→SNS,
closely mirroring `cloudwatch.provider.ts`) rather than silently deferred with a stale citation.
Security Hub and WAFv2 have no natural "CRITICAL, must page now" signal analogous to a GuardDuty
finding severity threshold (Security Hub aggregates GuardDuty's own findings among others, and a
sampled WAF request is not itself alarm-worthy), so triggering from those two is left
undecided/not recommended rather than scoped as a story.

**plan.md/spec.md correction**: the Constitution Check's Integration DoD row 3 and spec.md's
Assumptions section are both updated to state this accurately — AWS already has live
incident-triggering (via CloudWatch), and this feature's specific, narrower gap
(GuardDuty/Security Hub/WAF have no push-triggering path yet) is deliberately deferred as a
candidate follow-on story, not conflated with the already-closed #320.

## S2: `memberAccounts()` fan-out — all three new factories implement it, matching CloudWatch

**Decision**: `GuardDutySourceFactory`, `SecurityHubSourceFactory`, and `WafV2SourceFactory` each
implement `memberAccounts(config, deps)` identically to `CloudWatchSourceFactory.memberAccounts`
(`cloudwatch/factory.ts:73-76` — read the connection's declared `memberAccounts` via
`deps.aws.read`, return them unchanged). This was an open gap in the plan's first draft (flagged
S2): `buildFrom` was specified as "copied verbatim" but `memberAccounts()` was not explicitly
called out, and omitting it would have been the wrong default specifically for security
findings.

**Rationale**: feature 079's per-member-account fan-out exists so an AWS-Organizations-connected
management account's capability listing surfaces each declared member account as a separately
queryable target — an org with 12 member accounts today sees 12 CloudWatch targets. Security
findings (GuardDuty/Security Hub/WAF) are, if anything, MORE valuable fanned out per member
account than metrics are: a management-account-only GuardDuty read would miss findings scoped to
member accounts entirely (GuardDuty findings are per-account), silently under-reporting exactly
the class of signal this feature exists to surface. Omitting the fan-out for the three new
plugins while keeping it for CloudWatch would be backwards — the read that most needs
per-account visibility would have the least.

## S3: Per-region scoping must be documented per plugin, not left implicit

**Decision**: each contract (`contracts/guardduty-signal-plugin.md`,
`contracts/securityhub-signal-plugin.md`, `contracts/wafv2-signal-plugin.md`) and each
operation's param-hint description explicitly states that the underlying AWS resource is
per-region: GuardDuty detectors, Security Hub findings, and WAFv2 REGIONAL Web ACLs are all
scoped to the connection's configured region (or, for WAFv2 CLOUDFRONT scope, to the
`us-east-1` global surface — R5). An empty result (`DetectorIds: []`, an empty `Findings`
array, an empty `WebACLs` array) is therefore ambiguous by construction: it can mean "nothing to
find" or "wrong region for this account's actual resources," and the plugin has no way to
distinguish the two from inside a single-region client.

**Rationale**: this is a real, easy-to-hit investigator confusion (an account with GuardDuty
enabled in `us-east-1` queried by a connection configured for `eu-west-1` returns a clean empty
result that looks identical to "GuardDuty isn't catching anything"), not a hypothetical edge
case — worth a documentation line an agent can read and factor into its own reasoning ("this
came back empty; is the connection's region right for where this account's resources live?")
rather than silently treating empty as a clean bill of health. Security Hub's own cross-region
aggregation feature (a Security Hub administrator account can aggregate findings from multiple
regions into one) is noted as the customer-side mitigation available today, without this feature
building anything to configure or detect it.

## S4: `kinds.spec.ts` is a fourth per-plugin list the plan's first draft missed

**Decision**: `libs/signals/test/kinds.spec.ts`'s `PLUGINS` map and `EXPECTED_KINDS` map both
gain three entries — `guardduty: GuardDutyPlugin`, `securityhub: SecurityHubPlugin`, `wafv2:
WafV2Plugin`, each with `EXPECTED_KINDS[...] = ['changes']` — as an explicit tasks.md item.

**Rationale**: this spec independently audits "every descriptor of every bundled plugin has a
valid kind" and "each plugin advertises exactly the kinds the data model assigns it" by
importing plugin classes directly (not via the factory registry), so it is a FOURTH hardcoded
per-plugin registration point (alongside `default-factories.ts`, `tenant-signals.module.ts`, and
`source-factories.spec.ts`) that silently stays green if a new plugin is added everywhere else
but here — it would just never check the new plugin's kinds, rather than fail. Recorded here so
it is added on purpose rather than discovered as a coverage gap later.

## S5: IAM inventory needs Resource/condition-key granularity and a typed, importable export

**Decision**: `contracts/security-capability-and-iam-inventory.md`'s IAM action table is expanded
per-action with `Resource` and applicable condition-key guidance (e.g. GuardDuty/Security
Hub/WAFv2 actions are typically `Resource: "*"` for read-only list/get calls against
account-level services, since none of the six actions in this feature's scope support
resource-level ARN restriction per the AWS IAM action reference — documented explicitly per
action rather than left as a bare action-name string, so epic #604/story #607 does not have to
re-derive that from the AWS docs itself). The same inventory is ALSO exported as a typed
constant from `libs/signals` — `libs/signals/src/plugins/security-iam-inventory.ts`, a plain
`Readonly<Array<{ source: string; actions: readonly string[]; resource: string; notes?: string
}>>` with no runtime dependency on anything from epic #604/#607 (this feature still builds,
calls, and blocks on nothing belonging to that effort — R9's boundary is unchanged) — so that
whenever #607 lands, it can `import` a real, typed inventory rather than re-parsing this markdown
file or the plugins' code comments.

**Rationale**: the review's own framing — "epic #604/story #607 needs to actually consume this
programmatically" — is correct: a markdown table is fine as human documentation but is not
"consumable" in the sense #607 will need (a generated IAM policy document). Exporting a small,
dependency-free typed constant costs one new file and no new coupling (nothing in `libs/signals`
imports FROM #604/#607; the relationship is the reverse, and entirely optional/future), while
meaningfully upgrading what's actually usable today.

## S6: `configuredSources`/`configuredConnections` fan-out to 4 AWS rows — verified, not assumed

**Decision**: confirmed by reading every consumer of `TenantCredentialResolver.configuredSources`
/`.configuredConnections` (`apps/core-api/src/signals/tenant-plugin-registry.ts` and its own
spec files) that both feed the agent's dynamic capability discovery — never a frontend
component that assumes "one row per connected provider." `apps/web` has no direct consumer of
either method. The plan's "no frontend change" claim (Technical Context) is therefore accurate,
but was previously an assumption rather than a verified one; a regression test is added
(tasks.md) asserting `configuredConnections('org-with-one-aws-connection')` returns 4 rows
(`cloudwatch`/`guardduty`/`securityhub`/`wafv2`, same `connectionId`) once all three factories
are registered — proving the fan-out is real and intentional, not an accidental side effect a
future refactor could silently collapse back to 1.

**Rationale**: an AWS-Organizations-connected org with N member accounts already gets N×1
CloudWatch rows from the existing 079 fan-out; this feature makes a single-connection org (no
member accounts) go from 1 AWS row to 4 for the first time, which is a new-in-kind (not new-in-
mechanism) change worth its own explicit test rather than only exercising through the
already-covered multi-account path.
