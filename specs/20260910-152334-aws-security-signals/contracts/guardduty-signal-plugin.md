# Contract: GuardDuty Signal Plugin (Read-Only)

Reuses the existing generic signal-read path (`PluginRegistry`/`TenantPluginRegistry.invoke()`
and the investigator agent's `query_metric`/`discover_*` tools, which take `source`/`operation`
as free strings — verified in `libs/diagnosis-agent`) — no new controller, route, or agent tool.
Registered as source id `'guardduty'` (unique per `SourcePluginFactoryRegistry`), reading the
existing `'aws'` stored connection (`libs/integrations/src/aws-adapter.ts`) via
`GuardDutySourceFactory`, whose `proxyKey` is `'aws'` — the same shared value every AWS-backed
factory uses (M2: `proxyKey` indexes `SignalsProxyConfig`'s connection-shape field, not the
source id). `GuardDutySourceFactory.memberAccounts()` fans out over 079's declared member
accounts identically to `CloudWatchSourceFactory` (research.md S2). This contract documents
`GuardDutyPlugin`'s three operations.

**Per-region scoping (research.md S3)**: a GuardDuty detector is per-region, per-account. An
empty `listDetectors`/`listFindings` result can mean "GuardDuty not enabled here" OR "wrong
region for this account's actual detector" — the plugin cannot distinguish the two from inside a
single-region client.

## `operations()`

```ts
[
  {
    operation: 'listDetectors',
    kind: 'changes',
    description: 'GuardDuty ListDetectors — DISCOVER the DetectorId(s) for this account/region; required before listFindings/getFindings.',
    params: {
      MaxResults: 'optional, max detector ids per page',
      NextToken: 'optional pagination token',
    },
  },
  {
    operation: 'listFindings',
    kind: 'changes',
    description: 'GuardDuty ListFindings — DISCOVER finding ids matching optional criteria, for one detector.',
    params: {
      DetectorId: 'required — from listDetectors',
      FindingCriteria: 'optional GuardDuty FindingCriteria filter object, passed through verbatim',
      SortCriteria: 'optional { AttributeName, OrderBy }',
      MaxResults: 'optional, max ids per page',
      NextToken: 'optional pagination token',
    },
  },
  {
    operation: 'getFindings',
    kind: 'changes',
    description: 'GuardDuty GetFindings — full finding detail for a set of finding ids from one detector.',
    params: {
      DetectorId: 'required — from listDetectors',
      FindingIds: 'required, string[] — from listFindings',
      SortCriteria: 'optional { AttributeName, OrderBy }',
    },
  },
]
```

None of the three declare a `window` — `FindingCriteria`'s time filtering (when present) is a
nested AWS filter object (`{ criterion: { 'updatedAt': { GreaterThan, LessThan } } }`), passed
through verbatim in `FindingCriteria` rather than mapped onto the shared `WindowSpec` mechanism
(research.md R6 covers the one operation in this epic, WAFv2's `GetSampledRequests`, where a
flat-to-nested translation was worth doing; GuardDuty's filter shape is far more general than a
single start/end pair and is left to the caller/agent to construct directly, matching how
`getMetricData`'s `MetricDataQueries` and `describeTargetHealth`'s params are already passed
through with no windowing convenience today).

## `invoke(operation, params, ctx) → RawResult`

- Always returns `rawResult('guardduty', operation, params, <GuardDuty's SDK response
  verbatim>)` — no normalization (spec FR-005).
- An AWS SDK error (GuardDuty not enabled in the account/region, `AccessDeniedException` from an
  under-permissioned role, throttling, an unknown/stale `DetectorId`) propagates as a thrown
  `Error`; `PluginRegistry.invoke()` catches this at a higher layer into the platform-wide
  degraded envelope (`{ partial: true, error: <message> }`) — no GuardDuty-specific error
  handling in this plugin (spec FR-012).
- `dispatch()` contains only `List*`/`Get*` SDK commands — structurally read-only, verified by
  `guardduty-read-only.spec.ts` mirroring `cloudwatch-read-only.spec.ts`'s audit pattern.

## Discovery contract (constitution v1.2.0 item 2 / spec FR-016)

- **Reachable automatically once an AWS connection exists.** `GuardDutySourceFactory` reads the
  same `'aws'` stored connection `CloudWatchSourceFactory` already reads
  (`deps.aws.read`/`deps.aws.resolveCredentials`) — the moment an org has a configured AWS
  connection, `guardduty` is resolvable with zero additional per-org setup.
- **Registered exactly like every other bundled source** — added to both
  `libs/signals/src/registry/default-factories.ts`'s `defaultSourceFactories()` and
  `apps/core-api/src/signals/tenant-signals.module.ts`'s `buildSourceFactoryRegistry()`
  (research.md R2a); `apps/core-api/src/signals/source-factories.spec.ts` already asserts the
  two lists agree, so a source added in only one place fails CI rather than silently drifting.
- **Zero agent-side change.** The investigator agent's tool schemas take `source`/`operation` as
  free strings and route generically through the plugin registry; no file under
  `libs/diagnosis-agent/**` changes for this feature.
