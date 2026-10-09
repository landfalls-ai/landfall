# Data Model: Guard the AWS endpoint override at the SDK request-handler seam

No new persisted entity, no migration. This feature changes how 10 existing AWS SDK clients are (S4-corrected count, see spec.md Clarifications)
constructed; nothing new is written to Postgres or the secrets backend.

## `guardedNodeHttpHandler(opts)` — new, in `@landfall/net-policy`

Not a stored entity — an `HttpHandler`-shaped wrapper, added alongside `guardedFetch` (story #333):

```
guardedNodeHttpHandler(opts: { allowInsecureHttp: boolean }): HttpHandler<NodeHttpHandlerOptions>
```

Implements `handle(request, options)`: resolves+validates `request.hostname` via the existing
`resolveAndValidate`; on refusal, throws before constructing/using a real `NodeHttpHandler`; on success,
delegates to a real `NodeHttpHandler` instance (see `research.md` R2 for the open question on whether
the resolved address is pinned into the delegated request or only classified before delegating
unchanged).

## No change to existing entities

- `AwsConnectionConfig`, `AwsStaticCredentials`, `AwsPluginConfig` — unchanged shape. `endpoint` is
  still where the override comes from; it is simply dialled through a guarded `requestHandler` now.
- `StsClientFactory` — unchanged signature (`(init) => Pick<STSClient, 'send'>`); `defaultStsFactory`'s
  IMPLEMENTATION gains `requestHandler: guardedNodeHttpHandler(opts)` in the `STSClient` config it
  builds, but callers (including every test injecting a fake `StsClientFactory`) are unaffected.
- `HealthResult` / `RawResult` — unchanged shape; a refusal reaches both through their EXISTING failure
  paths (`research.md` R5), mirroring story #333's identical finding for the `fetch`-based paths.

## Refusal shape (not persisted, mirrors story #332/#333's established shape)

| field | type | meaning |
|---|---|---|
| message | `string` | names the endpoint as refused — visibly distinct from AWS's own error text (never `The security token...`-shaped) |
| (internal) resolved address | never surfaced | audit-log-only, mirroring `ip-policy.ts`'s established "reported to the audit log, never to the caller" rule |

## Call-site inventory this feature touches (research.md R1) — not a new entity, recorded for completeness

| Client construction | File | Guard added via |
|---|---|---|
| `STSClient` (verify + resolveCredentials, incl. 079's chained member role) | `aws-adapter.ts` | `defaultStsFactory` |
| `CloudWatchClient`, `CloudWatchLogsClient`, `CloudTrailClient`, `ElasticLoadBalancingV2Client`, `ECSClient` | `cloudwatch.plugin.ts` | shared `clientConfig` object |
| `GuardDutyClient` | `guardduty.plugin.ts` | own client-config object |
| `SecurityHubClient` | `securityhub.plugin.ts` | own client-config object |
| `WAFV2Client` ×2 (regional, cloudfront) | `wafv2.plugin.ts` | own client-config object(s) |
