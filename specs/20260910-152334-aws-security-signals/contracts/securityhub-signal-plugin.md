# Contract: Security Hub Signal Plugin (Read-Only)

Reuses the existing generic signal-read path — no new controller, route, or agent tool.
Registered as source id `'securityhub'` (unique per `SourcePluginFactoryRegistry`), reading the
existing `'aws'` stored connection via `SecurityHubSourceFactory`, whose `proxyKey` is `'aws'` —
the same shared value every AWS-backed factory uses (M2: `proxyKey` indexes
`SignalsProxyConfig`'s connection-shape field, not the source id).
`SecurityHubSourceFactory.memberAccounts()` fans out over 079's declared member accounts
identically to `CloudWatchSourceFactory` (research.md S2). This contract documents
`SecurityHubPlugin`'s one operation.

**Per-region scoping (research.md S3)**: Security Hub findings are per-region unless the
connected account is a Security Hub **aggregation** administrator (cross-region aggregation is a
first-class Security Hub feature) — an empty result can mean "no findings" OR "wrong
region/not an aggregation admin," which the plugin cannot distinguish; cross-region aggregation
(configured in AWS, not by this feature) is the customer-side mitigation.

## `operations()`

```ts
[
  {
    operation: 'getFindings',
    kind: 'changes',
    description: 'Security Hub GetFindings — ASFF-format findings, optionally filtered/sorted.',
    params: {
      Filters: 'optional Security Hub AwsSecurityFindingFilters object, passed through verbatim',
      SortCriteria: 'optional [{ Field, SortOrder }]',
      MaxResults: 'optional, max findings per page (Security Hub caps at 100)',
      NextToken: 'optional pagination token',
    },
  },
]
```

Unlike GuardDuty, no discovery operation is needed: `GetFindings` is directly callable once
Security Hub is enabled for the account/region — there is no per-account identifier analogous to
GuardDuty's `DetectorId` to resolve first. No `window` is declared: `Filters.UpdatedAt`/
`.CreatedAt` (when the caller supplies them) are `DateFilter[]` — a list of `{ Start, End }` or
relative-date objects — not a single start/end pair, so (mirroring GuardDuty's `FindingCriteria`,
contracts/guardduty-signal-plugin.md) time filtering is left to the caller/agent to construct
directly in `Filters` rather than mapped onto `WindowSpec`.

## `invoke(operation, params, ctx) → RawResult`

- Always returns `rawResult('securityhub', 'getFindings', params, <Security Hub's SDK response
  verbatim>)` — no normalization (spec FR-005).
- An AWS SDK error (Security Hub not enabled for the account/region, `AccessDeniedException`,
  throttling) propagates as a thrown `Error`, caught by `PluginRegistry.invoke()` into the
  platform-wide degraded envelope (spec FR-012) — no Security-Hub-specific error handling here.
- `dispatch()` contains only the `GetFindingsCommand` — structurally read-only, verified by
  `securityhub-read-only.spec.ts`.

## Discovery contract (constitution v1.2.0 item 2 / spec FR-016)

- **Reachable automatically once an AWS connection exists** — `SecurityHubSourceFactory` reads
  the same `'aws'` stored connection every other AWS-backed plugin reads; no separate connection
  step.
- **Registered exactly like every other bundled source**, in both
  `libs/signals/src/registry/default-factories.ts` and
  `apps/core-api/src/signals/tenant-signals.module.ts` (research.md R2a).
- **Zero agent-side change** — same generic `source`/`operation` routing as every other plugin.
