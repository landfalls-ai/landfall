# Implementation Plan: AWS-native cloud security signals — GuardDuty, Security Hub, WAF

**Branch**: `627-aws-security-signals` | **Date**: 2026-09-10 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/20260910-152334-aws-security-signals/spec.md`,
grounded in GitHub epic [#627](https://github.com/landfalls-ai/landfall/issues/627) and its
sub-issues [#631](https://github.com/landfalls-ai/landfall/issues/631)/
[#632](https://github.com/landfalls-ai/landfall/issues/632)/
[#633](https://github.com/landfalls-ai/landfall/issues/633).

## Summary

Add three read-only `SourcePlugin`s — `guardduty`, `securityhub`, `wafv2` — to the existing
signals catalog, each reusing the organization's already-connected AWS account
(`libs/integrations/src/aws-adapter.ts`) with no new credential, consent flow, or configuration
screen. Every operation returns the provider's raw response verbatim (GuardDuty
`ListDetectors`/`ListFindings`/`GetFindings`, Security Hub `GetFindings`, WAFv2
`ListWebACLs`/`GetSampledRequests`), following `libs/signals/src/plugins/cloudwatch/
cloudwatch.plugin.ts`'s exact file/factory/registration pattern. A new, shared `'security'`
capability tag is added to the AWS adapter; each plugin's IAM action set is documented (code
comments + this plan's contracts) as a distinct opt-in scope for the least-privilege
permission-policy generator epic #604/story #607 is building in parallel — this feature does not
implement, call, or block on that generator. No new persistence, no migration, no LocalStack
container test (all three services are LocalStack Pro-only; tests stub the AWS SDK client,
matching the existing "Pro-gated" convention for ELB/ECS/CloudTrail).

## Technical Context

**Language/Version**: TypeScript (monorepo-wide `tsconfig` target), Node.js (Nx-managed)
**Primary Dependencies**: `@aws-sdk/client-guardduty`, `@aws-sdk/client-securityhub`,
`@aws-sdk/client-wafv2` (new — none present anywhere in the monorepo today, verified by grep;
pinned `^3.700.0` matching every existing `@aws-sdk/client-*` entry in
`libs/signals/package.json`); `@landfall/signals`' existing `SourcePlugin`/`SourcePluginFactory`/
`RawResult` contracts (`libs/signals/src/plugins/plugin.ts`, `factory.ts`,
`libs/signals/src/model/raw.ts`); `@landfall/integrations`' existing `AwsIntegrationAdapter`
(`libs/integrations/src/aws-adapter.ts`) — no new library.
**Storage**: N/A — no new persisted state (data-model.md).
**Testing**: Jest, per-plugin unit specs stubbing the SDK client's `send` (matching
`cloudwatch-read-only.spec.ts`'s `auditingPlugin` pattern) + per-plugin conformance specs
(matching `cloudwatch.conformance.spec.ts`); no Testcontainers/LocalStack integration suite
(research.md R11).
**Target Platform**: Server (NestJS `core-api`, via the shared `libs/signals` library) — no
frontend change beyond the existing Integrations page rendering the new `'security'` capability
tag through its existing, unmodified rendering path.
**Project Type**: Library addition inside an existing NestJS monorepo (`libs/signals`), consumed
by `apps/core-api`.
**Performance Goals**: N/A beyond "as fast as the AWS API responds" — no new caching, batching,
or rate-limiting logic (matches every existing plugin; AWS SDK's own retry/backoff applies
unchanged).
**Constraints**: Read-only, structurally (no mutating AWS SDK command anywhere in `dispatch()`,
enforced by each plugin's own `*-read-only.spec.ts`); raw passthrough only, no normalization
(constitution "Raw telemetry on the wire" clause, v2.2.0); zero changes to the dashboard engine,
signals proxy, or any other plugin's code (spec FR-006); zero new entitlement/paywall gate (spec
FR-010).
**Scale/Scope**: Three new plugin directories, two shared registration-list edits, one shared
type-union edit, one adapter-capabilities edit, three docs-site content updates. No architectural
change to the signals system itself.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Evidence |
|---|---|---|
| I. Buy/adopt over build | PASS | Adopts AWS's own SDK v3 clients (`@aws-sdk/client-guardduty`/`-securityhub`/`-wafv2`) for the entire read surface; builds nothing infra-shaped. No new OSS/provider evaluation needed — this is additive read scope on an already-adopted provider (AWS), not a new category of infrastructure. |
| II. Security & tenant isolation | PASS | Every read goes through the existing `TenantContext`-scoped `PluginRegistry.invoke()`/`TenantCredentialResolver` path (`apps/core-api/src/signals/tenant-credential-resolver.ts`) — identical tenant-scoping and connection-ambiguity handling (`connectionId`/`accountId`) as every other AWS-backed plugin; no new route, no new authz surface. Credentials are resolved per-tenant via the existing `AwsIntegrationAdapter.resolveCredentials` (STS AssumeRole for role-mode, short-lived) — never a process-wide/env credential (research.md R2). |
| III. Stateless & N-up safe | PASS | Plugins hold no state beyond per-request AWS SDK clients built from injected credentials (identical shape to `CloudWatchPlugin`); no background job, no lock, no queue — reads are synchronous request/response, triggered on demand by an already-existing caller. |
| IV. Event-sourced truth & provenance | PASS | Every read returns the existing `RawResult` provenance envelope (`source`, `operation`, `params`, `fetchedAt`) unchanged — no new event type, no incident-timeline write (this feature adds no incident-triggering path; see Integration DoD item 3 below). |
| V. Suggest only, one approval | PASS (N/A) | No remediation surface, no execution, no comms-gate interaction — pure read. |
| VI. Monorepo & NestJS | PASS | All new code lands under `libs/signals/src/plugins/{guardduty,securityhub,wafv2}/` and the two existing core-api registration lists — no new service, no code outside the monorepo. |
| VII. Spec-driven, test-backed | PASS | This plan + `research.md`/`data-model.md`/`contracts/*`/`quickstart.md` precede implementation; per-plugin unit + conformance specs planned (research.md R11); contracts in `contracts/` document each plugin's operation surface as the authoritative interface. |

**Integration Definition of Done** — this feature extends an existing externally-facing
integration (AWS) with new read scope; all five items evaluated against the *existing* AWS
integration plus this feature's additions, not as a from-scratch new provider.

| Requirement | Status | Evidence |
|---|---|---|
| 1. Docs-site setup guide + annotated screenshots | PLANNED | `apps/docs/src/pages/integrations/Aws.tsx` (existing page, existing screenshots of the one connection flow that doesn't change) gains a new content section documenting the three new read scopes as part of the same connection — spec FR-015. No new screenshots needed: no new UI flow exists to screenshot (spec SC-003). |
| 2. Dynamic agent access via the signal catalog | PASS | All three plugins are `SourcePlugin`s registered into the existing `SourcePluginFactoryRegistry` (research.md R2, R2a) — the investigator agent's `query_metric`/`discover_*` tools already route generically by `source`/`operation` string with no per-provider special-casing (verified against `libs/diagnosis-agent`, same as every prior plugin feature). Spec FR-016. |
| 3. Can open an incident from its own signal | **DEFERRED (narrower gap than first drafted — corrected per senior review S1)** | AWS is NOT a from-scratch gap here: `libs/contracts/src/trigger-sources.ts` ("closes story #320") and a live, registered `cloudwatch.provider.ts` `TriggerProvider` (`triggers/registry.ts`) mean AWS already has a shipped, push-based (SNS) incident-triggering path today. What's genuinely deferred is narrower: GuardDuty/Security Hub/WAF findings are PULLED by this feature's plugins, not PUSHED to Landfall by anything today — a GuardDuty/Security-Hub/WAF `TriggerProvider` needs a new push path (EventBridge→SNS→the existing ingest surface) a customer must additionally provision, which is genuinely additive infrastructure-facing scope, not a code-only gap these three read plugins happen to also close. Recorded as a candidate 4th story (GuardDuty-findings triggering) rather than silently deferred under the now-closed #320. See Complexity Tracking below, research.md S1, and spec.md Assumptions. |
| 4. Shared "Integrations Architecture" page updated | PLANNED | `apps/docs/src/pages/architecture/Integrations.tsx` gains a short update describing GuardDuty/Security Hub/WAF as additional read scopes of the existing AWS connector entry, not a new architecture description — spec FR-017. |
| 5. Locally runnable with no real credentials | PASS | Every operation on all three plugins is tested against a stubbed AWS SDK client (research.md R11) — the same, already-accepted local-runnability mechanism this connector's own CloudTrail/ELB/ECS "Pro-gated on LocalStack" operations use today, since GuardDuty/Security Hub/WAFv2 are LocalStack Pro-only services with no Community emulation to run against instead. |

**Post-design re-check (after Phase 1)**: Unchanged. Phase 1 design (data-model.md, contracts/,
quickstart.md) surfaced two refinements captured in research.md — R2a (both hardcoded
registration lists, not one) and R7 (GuardDuty needs `ListDetectors`, beyond the two operations
#631 named) — neither changes a Constitution Check row; both are recorded as spec.md
FR-001/FR-009 amendments and research.md decisions rather than gate failures.

**Mandatory senior design review** (constitution v1.3.0): RUN — 4 must-fix, 7 should-fix, 4
nits, all resolved below and in research.md before `/speckit.tasks`. Two must-fixes (M1, M2)
were real live regressions the plan's first draft would have shipped into already-deployed code
paths, not documentation gaps:

- **M1 (CRITICAL)** — `INTEGRATION_TO_SOURCE` (`apps/core-api/src/signals/
  tenant-credential-resolver.ts`), built via naive `Object.fromEntries` reversal, would have
  silently flipped from `'cloudwatch'` to whichever of the three new factories registered last
  the moment `'aws'` became a many-to-one integration — breaking a live authorization check
  (`widget-data.controller.ts`) and two workflow call sites for every existing deployed AWS
  widget/workflow. Fixed (research.md R2b): `INTEGRATION_TO_SOURCE` is now built as an explicit,
  overridable "primary source per integration" (pinned `aws → cloudwatch`, matching pre-feature
  behavior exactly) that THROWS at load time for any future many-to-one integration with no
  override registered, plus a new `sourcesForIntegration(integrationId): string[]` one-to-many
  accessor. `widget-data.controller.ts`'s authorization check is re-derived to use the new
  accessor (`sourcesForIntegration(...).includes(source)`) — the correct security-boundary fix:
  an AWS-minted capability token legitimately covers all four AWS-backed sources (the token's
  `resources` claim, checked separately, is what actually narrows to specific operations).
- **M2** — `proxyKey` is a key into `SignalsProxyConfig` (one field per stored-connection shape),
  not a synonym for `sourceId`. The plan's first draft set a distinct `proxyKey` per new factory
  (`'guardduty'`, `'securityhub'`, `'wafv2'`), which would have meant none of the three plugins
  could ever be constructed (`byKey[factory.proxyKey]` would never find a config block). Fixed
  (research.md R2): all three share `proxyKey: 'aws'`, matching `CloudWatchSourceFactory`.

M3 (a third hardcoded registration list this plan's first draft claimed was unchanged), M4 (the
WAFv2 3-hour lookback clamp), and S1-S7/nits are each resolved in research.md and reflected in
the Project Structure / Complexity Tracking below.

**A second instance of M1, found during implementation, not review** (research.md R2c):
`TenantCredentialResolver`'s credential CACHE was also keyed by integration id rather than
source, one layer below `INTEGRATION_TO_SOURCE` — invisible until all four AWS-backed factories
were actually registered and a real multi-source test exercised it, at which point every
guardduty/securityhub/wafv2 resolution silently returned a cached CloudWatch plugin instead of
its own. Fixed alongside M1 (same root cause: an integration serving more than one source), with
its own regression test. Recorded here because it is exactly the class of bug the M1 finding
warned about, manifesting somewhere the design review's own inspection did not reach.

## Project Structure

### Documentation (this feature)

```text
specs/20260910-152334-aws-security-signals/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output
├── quickstart.md         # Phase 1 output
├── contracts/             # Phase 1 output
│   ├── guardduty-signal-plugin.md
│   ├── securityhub-signal-plugin.md
│   ├── wafv2-signal-plugin.md
│   └── security-capability-and-iam-inventory.md
└── tasks.md              # Phase 2 output (/speckit-tasks — NOT created by this command)
```

### Source Code (repository root)

```text
libs/signals/
├── package.json                                  # + @aws-sdk/client-{guardduty,securityhub,wafv2}
└── src/
    ├── plugins/
    │   ├── index.ts                               # + 3 plugin exports, + 3 factory exports (barrel; also registers each plugin's WINDOWS table)
    │   ├── cloudwatch/                             # UNCHANGED — reference pattern only
    │   ├── guardduty/                              # NEW
    │   │   ├── guardduty.plugin.ts                 # SourcePlugin: listDetectors/listFindings/getFindings, kind 'changes', per-region caveat in descriptions (S3)
    │   │   ├── factory.ts                          # GuardDutySourceFactory (integrationId: 'aws', sourceId: 'guardduty', proxyKey: 'aws' — CORRECTED, M2); memberAccounts() implemented (S2)
    │   │   ├── guardduty-read-only.spec.ts          # structural read-only audit (mirrors cloudwatch-read-only.spec.ts)
    │   │   └── guardduty.conformance.spec.ts        # per-plugin conformance suite
    │   ├── securityhub/                            # NEW — same file shape, one operation
    │   │   ├── securityhub.plugin.ts                # per-region + cross-region-aggregation caveat in descriptions (S3)
    │   │   ├── factory.ts                          # proxyKey: 'aws' (M2); memberAccounts() implemented (S2)
    │   │   ├── securityhub-read-only.spec.ts
    │   │   └── securityhub.conformance.spec.ts
    │   ├── wafv2/                                  # NEW — same file shape, two operations + dual-region client
    │   │   ├── wafv2.plugin.ts                     # + 3-hour GetSampledRequests clamp detection in dispatch() (M4, research.md R12)
    │   │   ├── factory.ts                          # proxyKey: 'aws' (M2); memberAccounts() implemented (S2)
    │   │   ├── wafv2-read-only.spec.ts
    │   │   └── wafv2.conformance.spec.ts
    │   └── security-iam-inventory.ts               # NEW (S5) — typed, importable IAM action inventory for epic #604/#607
    └── registry/
        └── default-factories.ts                    # + 3 factories in defaultSourceFactories() (research.md R2a); header comment "ten"→accurate count (nit)

libs/signals/test/
└── kinds.spec.ts                                   # + 3 plugins in PLUGINS/EXPECTED_KINDS, all ['changes'] (S4)

apps/core-api/src/
├── signals/
│   ├── tenant-signals.module.ts                    # + 3 .register(...) calls in buildSourceFactoryRegistry() (research.md R2a)
│   ├── tenant-credential-resolver.ts               # MODIFIED (M1, research.md R2b) — INTEGRATION_TO_SOURCE rebuilt as an explicit, overridable primary-source map (throws on an unregistered many-to-one integration); + new sourcesForIntegration() export
│   └── source-factories.spec.ts                    # MODIFIED, not unchanged (M3) — 3 ids appended to the hardcoded array + M1 regression assertions (INTEGRATION_TO_SOURCE.aws, sourcesForIntegration)
├── widget-data/
│   └── widget-data.controller.ts                   # MODIFIED (M1) — integration/source check re-derived to sourcesForIntegration(...).includes(source)
├── marketplace/
│   └── marketplace.service.ts                      # OPEN DECISION for tasks.md — see below
└── test/integration/
    └── signals.integration-spec.ts                 # MODIFIED (M2) — 'lists both connected plugins' assertion updated for 4 AWS-backed sources instead of 1

libs/integrations/src/
├── types.ts                                        # Capability union + 'security'
└── aws-adapter.ts                                  # capabilities: [...,'security']

apps/web/src/features/integrations/
└── ProviderDetail.tsx                              # + CAP_LABEL['security'] = 'Security' (nit)

apps/docs/src/pages/
├── integrations/Aws.tsx                            # + new-read-scopes content section (spec FR-015)
└── architecture/Integrations.tsx                   # + short update describing the 3 new read scopes (spec FR-017)
```

**Structure Decision**: Pure library addition inside the existing `libs/signals` plugin
directory, following the one-directory-per-source convention every existing plugin uses
(research.md R1), plus the two small, already-instrumented registration-list edits in
`apps/core-api` (research.md R2a) — no new NestJS module, controller, or route. **Updated per
the senior design review's M1 finding**: this is no longer the ONLY core-api change. Once
`'aws'` legitimately serves four sources, `tenant-credential-resolver.ts`'s
`INTEGRATION_TO_SOURCE` construction and `widget-data.controller.ts`'s authorization check both
needed re-deriving (research.md R2b) — a real, load-bearing core-api change this plan's first
draft did not anticipate, not an expansion of scope chosen for convenience. No new module,
controller, or route is added either way; the touched files are existing ones, edited for
correctness.

**Open decision for `/speckit-tasks`** (flagged, not resolved here — deliberately left as a task
rather than a plan-time decision, since it is additive and reversible either way): whether
`apps/core-api/src/marketplace/marketplace.service.ts`'s `PLUGIN_BY_INTEGRATION`/
`kindsForIntegration('aws')` should be extended to merge `operations()` from all four AWS-backed
plugin classes (`CloudWatchPlugin` + the three new ones), so the marketplace listing's reported
`kinds`/operation count for the `'aws'` integration row stays complete. Today only
`CloudWatchPlugin` is listed there; leaving it as-is means the marketplace's per-integration
`kinds` column for AWS won't visibly grow (though it already reports `'changes'` via
`lookupEvents`, so the *kind* itself doesn't change either way — only the completeness of the
underlying operation count some future UI might surface). Not a functional blocker for spec.md's
acceptance criteria (which are about read access, not marketplace-listing completeness), so it is
deferred to `tasks.md` as a small, explicit task rather than adding scope to this plan.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| Integration DoD item 3 (incident-triggering) not delivered by this feature, for GuardDuty/Security Hub/WAF specifically | These three services' findings are polled/pulled by this feature's plugins; nothing pushes them to Landfall today, unlike CloudWatch (which already has a live, shipped `TriggerProvider` — corrected per senior review S1, the plan's first draft understated this by citing AWS-wide as the gap). Wiring a new push path (EventBridge→SNS→the existing ingest surface) for GuardDuty findings in the same PR as three new read plugins would materially grow this feature's scope and blur three independently-gradeable stories (#631/#632/#633, none of which name triggering in their acceptance criteria) into a fourth, unscoped one that also requires the customer to provision new AWS infrastructure | Building it anyway "for completeness" was rejected because it is additive, customer-provisioned infrastructure work orthogonal to "add a read plugin" — recorded as a candidate 4th story (a GuardDuty-findings `TriggerProvider` mirroring `cloudwatch.provider.ts`) rather than silently deferred under the now-closed story #320 (research.md S1). Security Hub/WAFv2 have no analogous "CRITICAL, page now" signal shape, so triggering from those two is left undecided rather than scoped. |
| `INTEGRATION_TO_SOURCE`'s naive last-write-wins reversal is replaced with an explicit, overridable primary-source map that throws on an unregistered many-to-one integration, rather than widening every consumer to a `sourcesForIntegration(...)`-style multi-source check | Two of the three consumers (`workflow-step-runner.service.ts`, `workflow-config.service.ts`) are genuinely single-plugin-selection questions today — the workflow step-config UI offers one integration picker with no per-AWS-source sub-picker — so "which one source does this integration mean, by default" is still the right question for them to ask, not a question this feature should force them to stop asking | Migrating all three consumers to `sourcesForIntegration(...).includes(...)`-shaped checks was rejected: it is the correct fix for `widget-data.controller.ts` (an authorization question — is this token's integration allowed to reach this source at all), but would be a behavior change with no product ask for the two workflow call sites (letting a workflow step address GuardDuty/SecurityHub/WAFv2 individually is a real, separate feature nothing in epic #627 requests) — see research.md R2b. |
