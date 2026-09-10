# Contract: WAFv2 Signal Plugin (Read-Only)

Reuses the existing generic signal-read path — no new controller, route, or agent tool.
Registered as source id `'wafv2'` (unique — `SourcePluginFactoryRegistry` throws on a duplicate
`sourceId`), reading the existing `'aws'` stored connection via `WafV2SourceFactory`, whose
`proxyKey` is `'aws'` — **the same shared value `CloudWatchSourceFactory`/`GuardDutySourceFactory`
/`SecurityHubSourceFactory` all use, NOT `'wafv2'`** (corrected per senior review M2: `proxyKey`
indexes `SignalsProxyConfig`'s one field per stored-connection shape, not per source — a
per-source `proxyKey` would mean this plugin could never be constructed). This contract
documents `WafV2Plugin`'s two operations.

**Per-region scoping (research.md S3)**: `REGIONAL`-scope Web ACLs are scoped to the
connection's configured region; only `CLOUDFRONT`-scope calls are global (always `us-east-1`,
below). An empty `listWebAcls` result in `REGIONAL` scope can mean "no Web ACLs" OR "wrong
region for this account's actual resources" — the plugin has no way to distinguish the two.

## `operations()`

```ts
[
  {
    operation: 'listWebAcls',
    kind: 'changes',
    description: 'WAFv2 ListWebACLs — DISCOVER Web ACLs in a scope (REGIONAL or CLOUDFRONT).',
    params: {
      Scope: '"REGIONAL" | "CLOUDFRONT" (required — CLOUDFRONT is always served from us-east-1, research.md R5)',
      Limit: 'optional, max ACLs per page',
      NextMarker: 'optional pagination token',
    },
  },
  {
    operation: 'getSampledRequests',
    kind: 'changes',
    canonical: undefined,
    window: { start: 'StartTime', end: 'EndTime', format: 'date' },
    description: 'WAFv2 GetSampledRequests — sampled/blocked requests for one Web ACL + rule over a time window. AWS serves ONLY THE LAST 3 HOURS: a StartTime older than 3 hours ago is silently CLAMPED (not rejected) to 3 hours ago — the result is flagged partial:true with the actual window served when this happens (research.md R12/M4).',
    params: {
      WebAclArn: 'required — from listWebAcls',
      RuleMetricName: 'required — the rule (or "ALL"/the ACL default metric name) to sample',
      Scope: '"REGIONAL" | "CLOUDFRONT" (required, selects which internal client is used)',
      StartTime: 'window start (RFC3339 or epoch) — translated into the nested TimeWindow.StartTime AWS actually requires (research.md R6). MUST be within the last 3 hours or AWS clamps it (research.md R12/M4) — a dashboard/agent window wider than 3h will not be honored as requested.',
      EndTime: 'window end, same translation',
      MaxItems: 'required by AWS — max sampled requests to return (max 500)',
    },
  },
]
```

## Scope-aware client selection (research.md R5)

`WafV2Plugin` holds **two** `WAFv2Client` instances: one built from the connection's own
`region`, one pinned to `us-east-1`. Every call's `Scope` param selects which client `dispatch()`
uses — `'CLOUDFRONT'` always uses the `us-east-1` client regardless of the connection's
configured region (a real AWS API constraint: CloudFront-scoped WAF resources exist only in that
region's API surface), `'REGIONAL'` always uses the region-native client. An unrecognized
`Scope` value throws `Error('wafv2: Scope must be "REGIONAL" or "CLOUDFRONT"')` before either
client is touched.

## `invoke(operation, params, ctx) → RawResult`

- Always returns `rawResult('wafv2', operation, params, <WAFv2's SDK response verbatim>)` — no
  normalization (spec FR-005). The `TimeWindow` translation (R6) is a request-shape convenience
  only; the returned `GetSampledRequestsCommandOutput` is AWS's own, untouched — the RAW payload
  is never reshaped, even when clamped (below).
- **3-hour clamp detection (FR-018, research.md R12/M4)**: before sending a `getSampledRequests`
  call, `dispatch()` compares the requested `StartTime` to `Date.now() - 3 hours` (AWS's own
  documented request-side bound — the SDK's `TimeWindow` type doc: "If you specify a start time
  that's earlier than three hours ago, WAF sets it to three hours ago"; the response's own
  `TimeWindow` field is NOT used for this — its doc comment ties a differing response window to
  a different clamp, the 5,000-matching-requests case). When the requested `StartTime` is older,
  the (unmodified) request is still sent, but the result comes back `partial: true` with an
  `error` stating AWS likely did not honor the full requested window — the `raw` payload itself
  is unchanged. This is metadata ABOUT the response, not a reshaping of it.
- An AWS SDK error (no Web ACL for the given ARN, `AccessDeniedException`, no sampled data in the
  window, throttling) propagates as a thrown `Error`, caught by `PluginRegistry.invoke()` into
  the platform-wide degraded envelope (spec FR-012).
- An empty scope (e.g. `listWebAcls` in a scope with zero ACLs) returns AWS's own empty
  `WebACLs: []` — not an error (spec edge case, US3 acceptance scenario 3); per-region scoping
  (above) means this can also mean "wrong region," not just "no ACLs."
- `dispatch()` contains only `List*`/`Get*` SDK commands — structurally read-only, verified by
  `wafv2-read-only.spec.ts`.

## Discovery contract (constitution v1.2.0 item 2 / spec FR-016)

- **Reachable automatically once an AWS connection exists** — `WafV2SourceFactory` reads the
  same `'aws'` stored connection every other AWS-backed plugin reads.
- **Registered exactly like every other bundled source**, in both
  `libs/signals/src/registry/default-factories.ts` and
  `apps/core-api/src/signals/tenant-signals.module.ts` (research.md R2a).
- **Zero agent-side change** — same generic `source`/`operation` routing as every other plugin.
