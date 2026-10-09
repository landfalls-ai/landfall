# Data Model: AWS-native cloud security signals — GuardDuty, Security Hub, WAF

This feature introduces **no new persisted state** — no Prisma migration, no new column, no new
tenant-scoped table (spec.md FR-014). All three sources are pure read-through: every read is an
on-demand call to a live AWS API using the organization's already-stored AWS connection, wrapped
in the existing, already-persisted-nowhere `RawResult` provenance envelope
(`libs/signals/src/model/raw.ts`). This mirrors the two most recent comparable read-only signal
plugin features (`specs/20260821-160438-loki/data-model.md`, `specs/20260819-121117-sentry-
integration/data-model.md`), both of which open the same way.

The only "entities" here are transient, in-memory shapes and AWS's own native concepts, described
below because they are what the three new plugins query against.

## GuardDuty finding (AWS's own concept)

Not a Landfall entity — GuardDuty's native finding object, returned verbatim (spec.md FR-005).
Scoped by a per-region, per-account `DetectorId` (research.md R7), which itself is not stored by
Landfall and is re-discovered on demand via `listDetectors`.

| Concept | AWS shape | Notes |
|---|---|---|
| Detector | `DetectorId` (string) | Discovered via `ListDetectors`; a connected account normally has zero (GuardDuty not enabled) or one detector per region. |
| Finding id | string, opaque | Returned by `ListFindings`, consumed by `GetFindings`. |
| Finding | GuardDuty's own `Finding` object (severity, type, resource, service detail, …) | Returned by `GetFindings` verbatim, wrapped in `RawResult.raw`. |

## Security Hub finding (AWS's own concept)

Not a Landfall entity — the AWS Security Finding Format (ASFF) object Security Hub's
`GetFindings` returns, verbatim. No per-account discovery identifier is needed (unlike
GuardDuty): `GetFindings` is callable directly once Security Hub is enabled for the
account/region.

| Concept | AWS shape | Notes |
|---|---|---|
| Finding | Security Hub's ASFF `AwsSecurityFinding` object | Returned by `GetFindings` verbatim, wrapped in `RawResult.raw`. Optionally filtered/sorted via the caller-supplied `Filters`/`SortCriteria` params, passed through untouched. |

## WAFv2 Web ACL + sampled request (AWS's own concepts)

Not Landfall entities — `ListWebACLs`/`GetSampledRequests`' own native shapes, returned verbatim.

| Concept | AWS shape | Notes |
|---|---|---|
| Web ACL summary | `WebACLSummary` (Name, Id, ARN, …) | Returned by `ListWebACLs`, scoped by `Scope: 'REGIONAL' \| 'CLOUDFRONT'` (research.md R5). |
| Sampled request | `SampledHTTPRequest` (request detail, action taken, rule matched, weight, timestamp) | Returned by `GetSampledRequests` for one Web ACL ARN + rule metric name + time window. |
| Time window (request, nested) | `TimeWindow` ({ StartTime, EndTime }) on `GetSampledRequestsCommandInput` | AWS's own request shape (research.md R6); its own SDK type doc documents the 3-hour lookback clamp explicitly ("if you specify a start time that's earlier than three hours ago, WAF sets it to three hours ago") — the clamp-detection logic (research.md R12/M4, spec FR-018) compares the REQUESTED `StartTime` against `Date.now() - 3h` before sending, not against the response's own `TimeWindow` (that field's doc comment ties a differing value to a separate, unrelated clamp — more than 5,000 matching requests in the window). Not itself a new persisted concept. |

## `AwsPluginConfig` (transient, shared with `CloudWatchPlugin`)

All three new plugins are constructed with the **same, already-existing** config shape
(`libs/signals/src/plugins/cloudwatch/cloudwatch.plugin.ts`'s `AwsPluginConfig`) — no new config
type is introduced:

| Field | Type | Notes |
|---|---|---|
| `region` | string | The connection's own region — used directly for GuardDuty/Security Hub clients and for the WAFv2 `REGIONAL`-scope client. |
| `endpoint` | string, optional | LocalStack/sandbox override; omitted for real AWS. |
| `accessKeyId` / `secretAccessKey` / `sessionToken` | string | Short-lived (role mode) or static (keys mode) credentials, resolved the same way `CloudWatchSourceFactory` already resolves them (research.md R2). |

`WafV2Plugin` additionally builds a second, internally-held `WAFv2Client` pinned to `us-east-1`
for `Scope: 'CLOUDFRONT'` calls (research.md R5) — not a new field on `AwsPluginConfig`, just an
internal construction detail, exactly like `CloudWatchPlugin` already holds five separate SDK
client instances (`cloudWatch`, `logsClient`, `cloudTrail`, `elbv2`, `ecs`) from one config.

## Capability tag (extends an existing, non-persisted enum)

`'security'` is added to the closed `Capability` union (`libs/integrations/src/types.ts`) and to
`AwsIntegrationAdapter.capabilities` — a code-level enum value, not a database value; no
migration, no seed data (research.md R4).

## IAM action inventory (documentation artifact + one typed export, not a persisted entity)

Recorded here, in each plugin's own code comments (research.md R9), and — per senior review S5 —
as a typed, importable constant (`libs/signals/src/plugins/security-iam-inventory.ts`) for a
future permission-policy generator (epic #604/story #607) to consume programmatically; not a
data model this feature persists or exposes through any API of its own:

| Plugin | IAM actions | Resource | Scope tier |
|---|---|---|---|
| GuardDuty | `guardduty:ListDetectors`, `guardduty:ListFindings`, `guardduty:GetFindings` | `*` (account-scoped, no resource-level restriction) | Opt-in, separate from the AWS connection's core CloudWatch scope |
| Security Hub | `securityhub:GetFindings` | `*` (account/region-scoped) | Opt-in, separate from the AWS connection's core CloudWatch scope |
| WAFv2 | `wafv2:ListWebACLs`, `wafv2:GetSampledRequests` | `*` for `ListWebACLs`; a Web-ACL-scoped ARN is possible for `GetSampledRequests` | Opt-in, separate from the AWS connection's core CloudWatch scope |

## `memberAccounts()` fan-out (research.md S2)

All three new factories implement `memberAccounts(config, deps)` identically to
`CloudWatchSourceFactory` — no new shape, the same `Array<{ accountId: string; label?: string }>
| undefined` `AwsPluginConfig`-adjacent return already documented above under "079" in
`ResolvedSource.memberAccounts`. Recorded here only to make explicit that this is NOT
CloudWatch-only: an AWS-Organizations-connected management account sees GuardDuty/Security
Hub/WAFv2 fanned out per declared member account exactly like CloudWatch already is.
