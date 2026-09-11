# Contract: `'security'` Capability Tag + IAM Action Inventory (Cross-Cutting)

Shared by all three plugins (spec FR-008/FR-009); documented once here rather than duplicated
per-plugin contract.

## Capability tag

`libs/integrations/src/types.ts`:

```ts
export type Capability = 'paging' | 'chat' | 'telemetry' | 'cloud' | 'oncall-read' | 'source-control' | 'security';
```

`libs/integrations/src/aws-adapter.ts`:

```ts
readonly capabilities = ['telemetry', 'cloud', 'security'] as const;
```

No other adapter gains `'security'` — it is specific to the AWS connection's new read scope.
Verified safe against every consumer (research.md R4): `IntegrationDescriptor.capabilities` is
listable/filterable by `.describe(capability)` (`libs/integrations/src/registry.ts`), consumed
today only via `.includes('telemetry'|'chat'|'oncall-read')` checks that are unaffected, and one
`Record<string, IntegrationGroupKey>` (`apps/web/.../integrationGroups.ts`) with a documented
defensive fallback for an unrecognized value — never a compile-time exhaustive switch.

## IAM action inventory (for epic #604 / story #607, not built or called by this feature)

**Corrected during the mandatory senior design review (S5)**: the table below now names
`Resource`/condition-key granularity per action (not bare action-name strings), and the same
inventory is additionally exported as a typed, importable constant —
`libs/signals/src/plugins/security-iam-inventory.ts` — so epic #604/story #607 can consume it
programmatically rather than re-parsing this markdown file or the plugins' code comments. That
file has no runtime dependency on anything from #604/#607; the relationship is purely "a future
consumer may import from here," never the reverse (research.md R9's boundary is unchanged).

| Source | IAM actions | Resource | Notes |
|---|---|---|---|
| `guardduty` | `guardduty:ListDetectors`, `guardduty:ListFindings`, `guardduty:GetFindings` | `*` — none of the three actions support resource-level (per-detector ARN) restriction per the AWS IAM action reference; list/get calls are account-scoped | `ListDetectors` added beyond story #631's named two — required to obtain a `DetectorId` at all (research.md R7). |
| `securityhub` | `securityhub:GetFindings` | `*` — Security Hub's `GetFindings` is account/region-scoped, not resource-restrictable | Matches story #632 exactly. |
| `wafv2` | `wafv2:ListWebACLs`, `wafv2:GetSampledRequests` | `*` for `ListWebACLs` (account/scope-level); `arn:aws:wafv2:<region>:<account>:<scope-path>/webacl/*` is possible for `GetSampledRequests` if #607 wants to restrict to specific Web ACLs, since that action does accept a resource ARN | Matches story #633 exactly. |

Each action set is documented as a **distinct, separate opt-in scope** — not folded into the AWS
connection's existing default/core scope (`cloudwatch:ListMetrics`/`GetMetricData`/
`GetMetricStatistics`, `logs:DescribeLogGroups`/`DescribeLogStreams`/`FilterLogEvents`) —
matching how the connection's already-optional ELB/ECS/CloudTrail actions are marked in
`cloudwatch.plugin.ts`'s own code comments today. This feature adds the equivalent comment to
each new plugin file, plus the typed export above; it does not add a new field, endpoint, or
generated policy document — no such mechanism exists yet to add one to (research.md R9).

## What this contract deliberately does NOT do

- Does not call, import, or depend on anything from epic #604 / story #607 (confirmed not to
  exist in code).
- Does not change `AwsOnboardingInfoService` (trust-policy principal derivation only; unrelated
  concern).
- Does not add a `security` connection type, a new configuration screen, or any new credential —
  the tag describes read *scope*, not a separate connection (spec FR-004/FR-010).
