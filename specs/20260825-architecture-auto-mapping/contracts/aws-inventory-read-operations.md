# Contract: new read-only AWS inventory operations on `CloudWatchPlugin`

Governs FR-001, FR-002, FR-003, FR-004. Corrects the spec's Assumption that no new provider
work is needed (research R1) — this contract is the narrow, additive fix: four new
`OperationDescriptor` entries on the **same, already-shipped**
`libs/signals/src/plugins/cloudwatch/cloudwatch.plugin.ts` file (same class, same
`SourcePlugin` contract, same `operations()`/`dispatch()` switch the existing five operations
use), not a new adapter, a new plugin, or a new credential path. FR-003 ("reuse the platform's
existing provider read mechanism") is satisfied at the level of the *mechanism*
(`SourcePlugin`/`TenantPluginRegistry`/`SignalsService.invoke`, research R4) — this contract is
honest that the *operation set* on one plugin still has to grow, because no enumeration
operation for these resource types exists today (research R1).

> **Revision 2026-09-10 (post senior design review)**: two fixes from the review.
> - **M1**: `kind: 'inventory'` (below) was an invented value outside `SourceKind`'s closed
>   vocabulary (`libs/signals/src/model/raw.ts`: `'metrics' | 'logs' | 'changes' | 'chat'`, no
>   fifth value). Every new operation now declares `kind: 'changes'` — the same bucket
>   CloudTrail's `lookupEvents` already uses for infra-state reads on this exact plugin file.
>   Widening `SourceKind` itself is out of scope: that vocabulary is owned by feature
>   `20260906-204144-data-source-sdk`, not this one.
> - **S7**: the "Local runnability" section below previously claimed these operations would be
>   exercised against real LocalStack ECS/ELB emulation. Research R19 found that's false — ECS/
>   ELBv2 data-plane operations are Pro-gated and unemulated on LocalStack Community (confirmed
>   independently in `libs/simulation/README.md`, `libs/simulation/src/ctf/flags.ts`, and
>   `apps/core-api/test/integration/cloudfront-5xx.integration-spec.ts`), and the two *existing*
>   operations this feature extends are, in practice, only ever tested against a fully stubbed
>   SDK client today. The section below is corrected accordingly.

All three are **read-only, discovery-first** operations — they answer "what exists" so that the
already-shipped `describeTargetHealth`/`describeServices` (which need an ARN/service name
already in hand) become usable for mapping at all.

## New operations

| operation | AWS API | `kind` | params | Used for |
|---|---|---|---|---|
| `listEcsClusters` | ECS `ListClusters` | `'changes'` (revised 2026-09-10, M1 — reuses the existing closed-vocabulary value CloudTrail's `lookupEvents` already declares on this plugin, not a new `'inventory'` value) | `{}` | Enumerate clusters as a starting point for `listEcsServices` |
| `listEcsServices` | ECS `ListServices` | `'changes'` | `{ cluster: string }` | One Architecture Element per running ECS service (FR-004) |
| `listLoadBalancers` | ELBv2 `DescribeLoadBalancers` | `'changes'` | `{}` | Discover load balancers, feeding `listTargetGroups` |
| `listTargetGroups` | ELBv2 `DescribeTargetGroups` | `'changes'` | `{ loadBalancerArn?: string }` | Discover target groups, feeding the existing `describeTargetHealth`, and inferring a relationship (target group → the service/instances it routes to) |

`'changes'` is an imperfect semantic fit (these are inventory/discovery reads, not change
events) but it is the closest bucket the closed `SourceKind` vocabulary (`'metrics' | 'logs' |
'changes' | 'chat'`) actually offers for an infra-state read that isn't a metric or a log
stream — adding a fifth value is out of this feature's scope (owned by
`20260906-204144-data-source-sdk`). Every call still takes an explicit `connectionId` (and
`accountId` for an AWS member account) on `TenantContext`, per `mapping-pass-lifecycle.md` and
research R17 — never a bare, connection-less invoke.

Lambda (`ListFunctions`) is deliberately **not** added in v1: the spec's Clarifications
(2026-09-10) scope v1 to services/dependencies observable through the resource types already
named — ECS and ELB — because that is the set with a clear "this is a running service" or "this
is a routing edge" reading. A Lambda inventory read is real follow-on work (Assumptions:
"Additional providers are follow-on work and should each be a mapper"), tracked as a gap here
rather than silently expanded into this feature's scope.

## IAM permissions this adds (documented for the docs-site transparency page, FR-008's spirit
extended to what a connection needs)

`ecs:ListClusters`, `ecs:ListServices` (in addition to the already-required `ecs:DescribeServices`
implied by the existing `describeServices` operation), `elasticloadbalancing:DescribeLoadBalancers`,
`elasticloadbalancing:DescribeTargetGroups` (in addition to the already-required
`elasticloadbalancing:DescribeTargetHealth`). All four are read-only AWS-managed-policy-eligible
actions; none grants any write capability (FR-002).

## Local runnability (constitution Definition-of-Done item 5) — corrected 2026-09-10, S7

**An earlier draft of this contract claimed the existing `describeTargetHealth`/
`describeServices` operations are "exercised against the LocalStack sandbox in dev." Research
R19 found this false**: both operations' own `description` strings already say "Pro-gated on
LocalStack," and this repo has independently confirmed, in three separate places
(`libs/simulation/README.md`, `libs/simulation/src/ctf/flags.ts`'s `isUnsupportedService()`
matcher, `apps/core-api/test/integration/cloudfront-5xx.integration-spec.ts`), that ECS/ELBv2
**data-plane operations are not emulated on LocalStack's free/Community edition** — only Pro.
The shared Testcontainers LocalStack fixture (`libs/testing/src/localstack.ts`) does list
`ecs`/`elasticloadbalancingv2` in its `SERVICES` env var (the endpoints exist and respond), but
real calls against them return "Pro feature"/"not yet implemented" errors, not real emulated
data — and no ECS/ELB data-seeding code (`CreateLoadBalancerCommand`,
`RegisterTargetsCommand`, `CreateTargetGroupCommand`) exists anywhere in this repo to seed such
data even if it were emulated. The *only* thing actually tested against
`describeTargetHealth`/`describeServices` today is a fully **stubbed SDK client**
(`cloudwatch.conformance.spec.ts`'s `stubbedPlugin()` helper — hand-scripted responses, no
network, no container).

**Corrected plan**: the four new operations get the identical test treatment as the two
existing Pro-gated ones — stubbed-SDK-client conformance tests, extending
`cloudwatch.conformance.spec.ts` with `ListClustersCommand`/`ListServicesCommand`/
`DescribeLoadBalancersCommand`/`DescribeTargetGroupsCommand` stub responses. This is not a new
gap this feature introduces; it's the pre-existing shape of this plugin's whole ECS/ELB surface.
Definition-of-Done item 5 ("locally runnable with no real credentials") is still satisfied — a
stub needs no credentials at all — just not via literal LocalStack emulation for these resource
types.

## Independent Test — corrected 2026-09-10, S7

Feed `AwsInferenceService` a **stubbed `CloudWatchPlugin`** (the same `stubbedPlugin()` pattern
`cloudwatch.conformance.spec.ts` already uses) scripted with two ECS clusters (one with two
services, one empty) and one load balancer with one target group pointing at one of those
services — not a literal LocalStack account. Confirm the pass's `Observation` rows show
`listEcsClusters` → `listEcsServices` (per cluster) → `listLoadBalancers` → `listTargetGroups`
→ `describeTargetHealth`, and that the resulting derived elements match the scripted topology
at the ≥90% precision **target** (SC-002 — a target validated by this fixture, not asserted in
advance from the 0.9 write-gate threshold's reuse, research R9's correction/S4).
