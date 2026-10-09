# Quickstart: AWS-native cloud security signals — GuardDuty, Security Hub, WAF

Manual verification once implementation lands. No live AWS account with GuardDuty/Security
Hub/WAF enabled is available in this environment, and all three services are LocalStack **Pro**
only (LocalStack Community does not emulate any of them) — so, consistent with how this repo
already treats CloudTrail/ELB/ECS ("Pro-gated on LocalStack"), every step below is verified
against a stubbed AWS SDK client in a unit test, not a live or LocalStack-backed AWS account.
This is an honest, recorded gap (constitution v1.4.0's own local-runnability item is satisfied
by the stub, per research.md R11), not an oversight.

## 0. Nothing new to connect

There is **no new connection step**. An organization that already has an AWS integration
configured (`Settings → Integrations → AWS`, either `authMode: 'keys'` or `'role'`) automatically
gains `guardduty`/`securityhub`/`wafv2` as new readable sources the moment this feature ships —
confirm the Integrations page shows no new "Connect GuardDuty/Security Hub/WAF" card or tile
(spec SC-003).

## 1. GuardDuty findings

1. With a connected AWS account (or a unit test constructing `GuardDutyPlugin` directly with a
   stubbed `GuardDutyClient`), call `invoke('listDetectors', {}, ctx)`.
2. Expected: a `RawResult` whose `raw` is GuardDuty's own `ListDetectorsCommandOutput`
   (`{ DetectorIds: [...] }`), verbatim.
3. Call `invoke('listFindings', { DetectorId: <one from step 2> }, ctx)`, then
   `invoke('getFindings', { DetectorId, FindingIds: <ids from step 3> }, ctx)`.
4. Expected: `getFindings`'s `raw` is GuardDuty's own `Findings[]` array, field-for-field
   unmodified (spec SC-002).
5. Stub the client to reject with an `AccessDeniedException`-shaped error; expect
   `PluginRegistry.invoke()`'s caller to see `{ partial: true, error: <message> }`, never a
   thrown exception surfacing to the investigator UI (spec FR-012, SC-004).

**Automated equivalent**: `libs/signals/src/plugins/guardduty/guardduty-read-only.spec.ts`
(structural read-only audit, mirroring `cloudwatch-read-only.spec.ts`) and
`guardduty.conformance.spec.ts`.

## 2. Security Hub findings

1. Call `invoke('getFindings', {}, ctx)` against a stubbed `SecurityHubClient`.
2. Expected: `raw` is Security Hub's own ASFF `Findings[]` array, verbatim.
3. Repeat with `Filters`/`SortCriteria` params and confirm they are passed through to
   `GetFindingsCommand` unchanged.
4. Stub a "Security Hub is not subscribed" error and confirm the same graceful-degradation path
   as step 5 above.

**Automated equivalent**: `libs/signals/src/plugins/securityhub/securityhub-read-only.spec.ts` +
`securityhub.conformance.spec.ts`.

## 3. WAFv2 discovery + sampled requests

1. Call `invoke('listWebAcls', { Scope: 'REGIONAL' }, ctx)`; expect `raw.WebACLs` verbatim
   (empty array is a valid, non-error result — spec US3 acceptance scenario 3).
2. Call `invoke('listWebAcls', { Scope: 'CLOUDFRONT' }, ctx)` against a plugin constructed with
   `region: 'eu-west-1'`; assert (via the stub's captured client) that the CLOUDFRONT call went
   to the plugin's internal `us-east-1`-pinned client, never the `eu-west-1` one (research.md
   R5 — the one behavior in this feature that is easy to get silently wrong).
3. Call `invoke('getSampledRequests', { WebAclArn, RuleMetricName: 'ALL', Scope: 'REGIONAL',
   StartTime: <30 minutes before "now">, EndTime: <"now">, MaxItems: 100 }, ctx)` — a WINDOW
   WITHIN THE LAST 3 HOURS (research.md R12/M4: AWS silently clamps anything older, so a
   hardcoded historical date in this doc would itself demonstrate the bug rather than the
   feature — an earlier draft of this quickstart used a 9-day-old window for exactly that
   reason and was corrected); assert the constructed `GetSampledRequestsCommand` input carries a
   nested `TimeWindow: { StartTime: Date, EndTime: Date }`, not flat top-level fields
   (research.md R6).
4. Expected: `raw` is WAFv2's own `SampledRequests[]` array, verbatim.
5. **Clamp detection (FR-018, research.md R12/M4)**: call `invoke('getSampledRequests', {
   ..., StartTime: <9 hours before "now"> }, ctx)`. Expected: the request is still sent to the
   stubbed client unmodified (never refused), but the result comes back `partial: true` with an
   `error` explaining that AWS's `GetSampledRequests` API only honors the last 3 hours — this is
   a PRE-CALL comparison against `Date.now() - 3h` (AWS's own documented request-side bound), not
   a check against the response's `TimeWindow` field (which reflects a different,
   5,000-request-population clamp per its own doc comment). `raw.SampledRequests` is still
   returned unmodified, never dropped or reshaped.

**Automated equivalent**: `libs/signals/src/plugins/wafv2/wafv2-read-only.spec.ts` +
`wafv2.conformance.spec.ts`.

## 4. Registration agrees in both places

1. Run `apps/core-api/src/signals/source-factories.spec.ts`.
2. Expected: green **after updating its hardcoded 12-source array to the corrected 15-source
   one** (research.md R2a/M3 — this file is NOT unchanged, contrary to the plan's first draft)
   with `GuardDutySourceFactory`/`SecurityHubSourceFactory`/`WafV2SourceFactory` added to
   **both** `libs/signals/src/registry/default-factories.ts` and
   `apps/core-api/src/signals/tenant-signals.module.ts` (research.md R2a) — a mismatch between
   the two lists fails this spec, not a manual check.
3. Confirm all three new factories construct successfully from `createPluginRegistry({ aws:
   awsConfig })` — i.e. their `proxyKey` really is `'aws'` (research.md R2/M2), not a per-source
   value nothing would ever populate. `createPluginRegistry({ aws: awsConfig }).list()` should
   report all 4 AWS-backed sources, not just `cloudwatch`.

## 4b. M1 regression: an AWS widget fetch still authorizes correctly against `cloudwatch`

1. In `source-factories.spec.ts`, assert `INTEGRATION_TO_SOURCE.aws === 'cloudwatch'` and
   `sourcesForIntegration('aws')` (new export) covers all four AWS-backed sources, run AFTER all
   three new factories are registered — the literal scenario the senior design review's M1
   finding warned would silently break.
2. Mint a `WidgetTokenService` token scoped to `integrationId: 'aws'`, `connectionId`, and
   `resources: ['cloudwatch:getMetricStatistics']`; call `WidgetDataController.fetch` with
   `source: 'cloudwatch'`. Expected: still authorizes (200-shaped success), not the 403
   `out-of-scope` the naive last-write-wins bug would have produced once a different AWS source
   registered after CloudWatch.

## 5. Read as the investigator agent (dynamic discovery, constitution item 2)

1. With a connected AWS integration, open (or join) an incident's war room.
2. Ask the agent something that would plausibly need GuardDuty/Security Hub/WAF data (e.g. "has
   GuardDuty flagged anything on this account?" or "was WAF blocking traffic to this
   distribution around the time this started?").
3. Expected: the agent's capability catalog lists `guardduty`/`securityhub`/`wafv2` the same way
   `cloudwatch`/`datadog` are discovered today — no source-specific prompt or tool was added to
   make this work (spec FR-016).
4. Confirm an org with **no** AWS connection never lists any of the three (spec FR-011).

## 6. Capability tag

1. `GET` the integrations listing for an org with a connected AWS account.
2. Expected: the AWS provider's `capabilities` array now includes `'security'` alongside
   `'telemetry'`/`'cloud'`; the AWS tile still renders under "Context sources" on the
   Integrations page (unaffected by the new tag — research.md R4).

## 7. Docs site

1. `pnpm nx run docs:build` (vite build → SSR build → prerender → sitemap).
2. Confirm `/integrations/aws` now documents the three new read scopes (GuardDuty, Security Hub,
   WAF) as part of the same AWS connection — not as separate connect flows — and that
   `/architecture/integrations` describes them as additional read scopes of the existing AWS
   connector rather than a forked description (spec FR-015/FR-017).

## 8. IAM inventory is ready for #604/#607

1. Open `contracts/security-capability-and-iam-inventory.md` and each plugin file's own header
   comment.
2. Confirm the six IAM actions (`guardduty:ListDetectors`/`ListFindings`/`GetFindings`,
   `securityhub:GetFindings`, `wafv2:ListWebACLs`/`GetSampledRequests`) are documented as one
   distinct opt-in scope per source, separate from the AWS connection's default CloudWatch scope
   — readable by a human (or a future #607 implementation) without opening the plugin source
   itself (spec SC-005).
