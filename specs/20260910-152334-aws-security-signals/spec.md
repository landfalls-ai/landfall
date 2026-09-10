# Feature Specification: AWS-native cloud security signals — GuardDuty, Security Hub, WAF

**Feature Branch**: `627-aws-security-signals`
**Created**: 2026-09-10
**Status**: Draft
**Input**: GitHub epic [#627](https://github.com/landfalls-ai/landfall/issues/627) "[Epic] AWS-native
cloud security signals — GuardDuty, Security Hub, WAF" and its three sub-issues:
[#631](https://github.com/landfalls-ai/landfall/issues/631) (GuardDuty findings read plugin),
[#632](https://github.com/landfalls-ai/landfall/issues/632) (Security Hub findings read plugin),
[#633](https://github.com/landfalls-ai/landfall/issues/633) (WAFv2 blocked/sampled request read
plugin).

## Clarifications

### Session 2026-09-10

Run non-interactively (operator directive for this feature): both open mechanism-level
questions below have a reasonable default fully determined by existing, unambiguous repo
convention, so they are resolved here by inspection of the live source rather than by asking —
no genuine design fork was found that would warrant `needs-human`.

- Q: One plugin file per AWS security service (guardduty/securityhub/wafv2), or one combined
  `aws-security` plugin? → A: **One file per service**, each its own registry entry
  (`source: 'guardduty' | 'securityhub' | 'wafv2'`). Every existing plugin in
  `libs/signals/src/plugins/` — including single-purpose ones like `sentry`, `prometheus`, and
  `loki` — is one file per logical source, one class per barrel export
  (`libs/signals/src/plugins/index.ts`), and one `SourcePluginFactory` per plugin
  (`libs/signals/src/plugins/*/factory.ts`). The three sub-issues (#631/#632/#633) are already
  scoped as three independently-testable stories with distinct IAM action sets and distinct
  AWS finding shapes; a combined plugin would blur that boundary and diverge from the
  established pattern for no benefit — the precedent that would justify combining (multiple
  AWS SDK clients inside one plugin) already exists in `CloudWatchPlugin` itself for services
  that share one *canonical capability* (metrics/logs), which none of these three do. Each new
  plugin's `integrationId` is `'aws'` (same stored connection as CloudWatch) with its own
  distinct `sourceId`/`proxyKey` — mirroring exactly how `CloudWatchSourceFactory` already
  reads the shared `aws` connection today, so three plugins reading one connection is not a new
  mechanism.
- Q: Does this feature need to document new IAM permissions against the existing AWS onboarding
  flow (`AwsOnboardingInfoService`, feature 081), given epic #604 / story #607 (a least-privilege
  permission-policy generator) is being planned in parallel? → A: **Cross-cutting coordination
  note, not duplicated work.** Confirmed by inspecting the live source: no
  `PermissionPolicy`/IAM-policy-generation service exists anywhere in the repository today —
  `AwsOnboardingInfoService` (`apps/core-api/src/integrations/aws-onboarding-info.service.ts`)
  only derives the trust-policy *principal* (who may assume the role), never a *permission*
  policy document. This feature therefore has nothing existing to plug an opt-in block into.
  FR-009 sets the obligation at the right altitude: document each plugin's IAM actions as an
  explicit, separate scope (in code comments, the same way `cloudwatch.plugin.ts` already
  marks ELB/ECS/CloudTrail as optional/Pro-gated, plus this feature's own `research.md`/
  `quickstart.md`), so that whenever #604/#607 lands it can consume a ready inventory — without
  this feature building, guessing at, or blocking on that generator's UI or data shape.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - GuardDuty findings in the investigation (Priority: P1)

An investigator working an incident with a possible security dimension wants to see whether
AWS's own threat-detection service (GuardDuty) has flagged anything relevant to the account
already connected to their organization, without leaving the war room or configuring a second
credential.

**Why this priority**: GuardDuty is AWS's headline threat-detection signal and the sub-issue
epic ranks it first; it is also the story that introduces the shared `'security'` capability
tag the other two stories depend on, so it unblocks #632 and #633.

**Independent Test**: With an AWS connection already configured for an organization, an
investigation (or a direct signals-catalog call) can list and read GuardDuty findings for that
account and get back GuardDuty's own finding data, with no additional setup step.

**Acceptance Scenarios**:

1. **Given** an organization with a connected AWS account (either auth mode), **When** the
   investigator (or the agent on their behalf) requests GuardDuty findings, **Then** the system
   returns the findings AWS GuardDuty reports for that account, in GuardDuty's own response
   shape.
2. **Given** the same connected account, **When** the investigator asks to discover before
   reading, **Then** the system can enumerate findings by id/criteria before fetching full
   finding detail — mirroring how the CloudWatch plugin already separates "discover what
   exists" from "read the thing."
3. **Given** an organization with no AWS connection configured, **When** GuardDuty findings are
   requested, **Then** the request is refused the same way any other unconfigured-source read
   is refused today — no new error shape.
4. **Given** GuardDuty is not enabled/available in the connected account or region, **When** a
   read is attempted, **Then** the system surfaces AWS's own error as a partial/degraded result
   rather than crashing or silently returning nothing (matching existing plugin graceful
   degradation).

---

### User Story 2 - Security Hub findings in the investigation (Priority: P1)

An investigator wants the same aggregated-findings view a security team already relies on
(AWS Security Hub, which itself aggregates GuardDuty and other AWS security services) inside
the incident they're working, using the same connected AWS account.

**Why this priority**: Security Hub is the aggregation layer many security teams already treat
as their single pane of glass; it depends only on the shared `'security'` capability tag
introduced by User Story 1, not on GuardDuty's plugin code itself.

**Independent Test**: With the same connected AWS account, a Security Hub findings read
returns Security Hub's own `GetFindings` response shape, independent of whether GuardDuty
findings were also requested.

**Acceptance Scenarios**:

1. **Given** an organization with a connected AWS account, **When** Security Hub findings are
   requested, **Then** the system returns Security Hub's raw findings response.
2. **Given** a connected account where Security Hub is not enabled, **When** a read is
   attempted, **Then** the system surfaces AWS's own error as a partial/degraded result.

---

### User Story 3 - WAF blocked/sampled request visibility (Priority: P1)

An investigator working an incident that might involve a web-layer attack (e.g. a traffic
spike correlated with an outage) wants to tell whether AWS WAF was already seeing and
blocking the relevant traffic, using the same connected AWS account.

**Why this priority**: WAF visibility answers a distinct incident question (edge/web-layer
traffic, not account-level threat findings) and is independently valuable, but is naturally
last because sampled-request discovery (Web ACLs) has no analog in the other two stories.

**Independent Test**: With the same connected AWS account, the investigator can first discover
which Web ACLs exist, then pull sampled/blocked request data for one, independent of GuardDuty
or Security Hub.

**Acceptance Scenarios**:

1. **Given** an organization with a connected AWS account, **When** the investigator asks what
   Web ACLs exist, **Then** the system returns AWS's own `ListWebACLs` response so the
   investigator (or agent) can choose one to inspect.
2. **Given** a chosen Web ACL, **When** sampled/blocked request data is requested for a time
   window, **Then** the system returns AWS's own `GetSampledRequests` response for that Web ACL
   and window.
3. **Given** a connected account with no WAF resources in the requested scope (e.g. WAF is
   regional-only and CloudFront-scoped Web ACLs are requested from a non-`us-east-1` client, or
   simply no ACLs exist), **When** discovery is attempted, **Then** the system returns an empty
   result rather than an error, and a read against an unknown/mismatched-scope Web ACL surfaces
   AWS's own error as a partial/degraded result.

---

### Edge Cases

- An organization has more than one AWS connection: the same ambiguity rule the CloudWatch
  plugin already uses (an explicit connection id wins; none given and more than one candidate
  exists is refused as ambiguous, never guessed) applies identically to all three new sources —
  no new resolution behavior is introduced.
- An AWS connection's IAM role/keys were never granted the new services' actions
  (`guardduty:*`, `securityhub:*`, `wafv2:*`): the connection's own AWS **authentication**
  check (`AwsIntegrationAdapter.verify()`, which deliberately checks authentication only, never
  authorization) still succeeds, and the failure surfaces only when a read is actually
  attempted — an AWS `AccessDenied`-shaped error returned as a partial/degraded result, exactly
  like today's `describeTargetHealth`/`describeServices`/`lookupEvents` "Pro-gated" operations
  behave against an under-permissioned connection.
- WAFv2 is regional except for CloudFront scope, which must be queried against `us-east-1`
  regardless of the connection's configured region: this is a real AWS API constraint the
  plugin must handle explicitly (a `Scope` param selecting REGIONAL vs CLOUDFRONT, with
  CLOUDFRONT forcing the `us-east-1` endpoint), not something the caller should have to know.
- GuardDuty/Security Hub findings can be large and paginated: both `ListFindings`+`GetFindings`
  (GuardDuty) and `GetFindings` (Security Hub) support pagination tokens; the plugin passes
  provider-shaped params through verbatim (including a caller-supplied pagination token) rather
  than implementing its own pagination loop, consistent with the "raw over normalized, no
  plugin-side business logic" principle every existing plugin already follows.
- None of the three new sources should appear as configurable/connectable in their own right —
  they ride the single existing AWS connection UI; a customer never sees "connect GuardDuty" as
  a separate step.
- **Corrected during the mandatory senior design review (M1)**: with three new sources sharing
  the `'aws'` integration id (alongside CloudWatch), a widget-data capability token minted for
  the AWS connection MUST continue to authorize reads against any of the four AWS-backed
  sources it legitimately covers (`cloudwatch`/`guardduty`/`securityhub`/`wafv2`) — never
  regress to authorizing only whichever AWS-backed source happens to be registered last. The
  per-operation allow-list (the token's `resources` claim) is unaffected and remains the actual
  fine-grained gate; this is specifically about the coarser "does this token's integration even
  serve this source" check not silently narrowing to one arbitrary source.
- **Corrected during the mandatory senior design review (M4)**: `GetSampledRequests` (the WAFv2
  operation) is subject to a real AWS API constraint — a requested `StartTime` earlier than
  three hours ago is silently CLAMPED to three hours ago by AWS itself, not rejected. A result
  built from a clamped window must never be presented as if it answered the originally requested,
  older window.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST provide a read-only source plugin for GuardDuty that discovers the
  account's detector, lists, and retrieves findings (AWS `ListDetectors` + `ListFindings` +
  `GetFindings`) for the AWS account reachable through an organization's existing AWS
  connection. `ListDetectors` is a necessary discovery step beyond the two operations the
  originating story names: GuardDuty's `ListFindings`/`GetFindings` both require a `DetectorId`
  the caller cannot otherwise obtain, mirroring the same discover-then-read separation this
  feature's WAFv2 plugin already uses (`ListWebACLs` before `GetSampledRequests`).
- **FR-002**: The system MUST provide a read-only source plugin for Security Hub that retrieves
  findings (AWS `GetFindings`) for the same connected AWS account.
- **FR-003**: The system MUST provide a read-only source plugin for WAFv2 that discovers Web
  ACLs (`ListWebACLs`) and retrieves sampled/blocked request data for one (`GetSampledRequests`)
  for the same connected AWS account.
- **FR-004**: All three plugins MUST reuse the existing AWS connection and credential
  resolution (`libs/integrations/src/aws-adapter.ts`, both `authMode: 'keys'` and `'role'`) —
  no new credential type, no new consent/connection flow, no new configuration screen.
- **FR-005**: Every operation on all three plugins MUST return the provider's raw response
  verbatim, wrapped only in the existing provenance envelope — no cross-provider normalization,
  matching every existing plugin in the catalog.
- **FR-006**: All three plugins MUST register into the existing plugin registry/factory
  mechanism with zero changes to the core dashboard engine, the signals proxy, or any other
  plugin's code.
- **FR-007**: CloudTrail read access MUST NOT be duplicated by this feature — it remains served
  exclusively by the existing CloudWatch plugin's `lookupEvents` operation.
- **FR-008**: The AWS integration adapter's capability set MUST gain exactly one new,
  shared capability tag denoting cloud-security-findings access, used identically by all three
  plugins — not one tag per plugin.
- **FR-009**: Each plugin's underlying IAM actions (GuardDuty: `guardduty:ListDetectors`,
  `guardduty:ListFindings`, `guardduty:GetFindings`; Security Hub: `securityhub:GetFindings`;
  WAFv2: `wafv2:GetSampledRequests`, `wafv2:ListWebACLs`) MUST be documented, per plugin, as a
  distinct, explicit opt-in scope — separate from the AWS connection's default/core
  permission scope — with Resource/condition-key granularity (not bare action-name strings, per
  senior review S5) and exported as a typed, importable constant from `libs/signals` (not
  markdown/comments alone), in a form a least-privilege permission-policy generator can consume,
  matching how the existing ELB/ECS/CloudTrail actions are already marked as an optional tier
  in the CloudWatch plugin's own code comments. This feature documents and exposes that
  inventory; it does not implement the policy-generator UI itself (tracked separately under
  epic #604 / story #607).
- **FR-010**: None of the three new sources MUST require any new entitlement, plan gate, or
  paywall check — available on every plan, consistent with Datadog/CloudWatch/Coralogix today.
- **FR-011**: A read against any of the three new sources for an organization with no AWS
  connection configured MUST be refused the same way an unconfigured-source read is refused
  today — no new refusal shape introduced.
- **FR-012**: A provider-side failure on any of the three new sources (the service not
  enabled in the account/region, insufficient IAM permissions, throttling, etc.) MUST surface
  as a partial/degraded result carrying the provider's own error detail, never a silent empty
  result and never an unhandled crash.
- **FR-013**: The WAFv2 plugin MUST support both `REGIONAL` and `CLOUDFRONT` scope, correctly
  routing `CLOUDFRONT`-scoped calls to the `us-east-1` API endpoint regardless of the
  connection's configured region, per AWS's own API constraint.
- **FR-014**: None of the three new sources MUST introduce persisted state, a migration, or any
  data retention beyond the existing per-read provenance envelope — reads are on-demand and
  pass-through, matching the "pure read-through" pattern of every other plugin in the catalog.
- **FR-015**: The public docs site's existing AWS integration setup guide MUST be updated to
  document the three new read scopes (GuardDuty findings, Security Hub findings, WAF
  sampled/blocked requests) available once an AWS account is connected — not a new, separate
  setup guide, since no new connection step is introduced.
- **FR-016**: All three new sources MUST reach the investigator agent through the platform's
  existing dynamic signal/plugin discovery mechanism, with zero agent-side, per-provider
  special-casing required to gain the capability.
- **FR-017**: The docs site's single "Integrations Architecture" page MUST be updated to
  describe the three new signal types as additional read scopes of the existing AWS connector,
  rather than forking a parallel architecture description.
- **FR-018** (added per senior review M4): The WAFv2 plugin MUST detect when AWS has clamped a
  `GetSampledRequests` call's requested `StartTime` to its own 3-hour lookback ceiling (by
  comparing the requested window to the response's own `TimeWindow` field) and mark such a
  result `partial: true` with an explanation of the actual window served — never silently
  passing clamped data through as if it answered the originally requested window. The 3-hour
  bound MUST also be stated in the operation's own param-hint description, where the
  investigator agent reads it.
- **FR-019** (added per senior review M1): Once more than one source shares an integration id
  (as `'aws'` does after this feature), the system MUST continue to resolve "the" source for any
  existing single-source-assuming consumer to the SAME source it resolved before this feature
  shipped (`'aws'` → `'cloudwatch'`), deterministically — never by an incidental property such as
  factory registration order — and MUST provide a separate accessor for any consumer that
  legitimately needs every source an integration serves (e.g. the widget-data authorization
  check, which must authorize a token against any of the sources its integration covers, not
  only the primary one).

### Key Entities

This feature involves no new persisted entities. It extends existing, non-persisted catalog
concepts:

- **Source plugin (GuardDuty / Security Hub / WAFv2)**: a new registry entry per service,
  implementing the existing `SourcePlugin` contract; carries no state of its own beyond the
  per-request AWS SDK client built from injected credentials.
- **Capability tag**: one new value in the existing, closed capability vocabulary an
  integration adapter advertises, shared by all three plugins.
- **IAM action inventory**: a documented (not executed) list of AWS IAM actions per plugin,
  consumed by a separate, parallel effort (epic #604 / story #607) that generates the
  actual least-privilege policy document.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An investigator with an already-connected AWS account can retrieve GuardDuty
  findings, Security Hub findings, and WAF sampled/blocked request data for an incident with
  zero additional connection or credential setup steps.
- **SC-002**: 100% of the fields in every GuardDuty/Security Hub/WAFv2 read response reach the
  investigator/agent unmodified from what AWS returned (no field renaming, dropping, or
  reshaping).
- **SC-003**: Connecting AWS once continues to be the only setup step required for all
  telemetry, cloud, and now cloud-security signals — no organization is asked to "connect"
  GuardDuty, Security Hub, or WAF separately.
- **SC-004**: A provider-side failure (service disabled, insufficient permissions) on any of
  the three new sources never blocks or breaks an investigation already in progress — the
  investigation continues in a visibly degraded state for that one signal, exactly like an
  existing under-permissioned CloudWatch read does today.
- **SC-005**: The permission-policy generator effort (epic #604 / story #607), whenever it
  lands, can enumerate this feature's three new IAM action sets from documentation alone,
  without needing to read or reverse-engineer the plugin source code.
- **SC-006** (added per senior review M1/M4): A dashboard widget backed by the AWS connection's
  `cloudwatch` source continues to authorize and render correctly after all three new AWS-backed
  sources are registered (a regression test proves this, not just a manual check), and a
  `GetSampledRequests` call for a window older than 3 hours never returns as if it had answered
  the original request — it comes back `partial: true` with the clamp explained.

## Assumptions

- The organization already has (or will separately configure) an AWS connection via the
  existing `libs/integrations/src/aws-adapter.ts` flow; this feature adds no new connection UI.
- GuardDuty and Security Hub are account/region-scoped AWS services that may or may not be
  enabled in a given connected account — an unenabled service is an expected, gracefully
  degraded condition, not a bug.
- The least-privilege permission-policy generator described in epic #604 / story #607 does not
  exist in code yet (confirmed: no `PermissionPolicy`/IAM-policy-generation service exists in
  the repository today) and is being planned in parallel by a separate effort. This feature's
  obligation is limited to documenting its own IAM action inventory in a form that effort can
  consume later; it does not build, block on, or duplicate that generator.
- No LocalStack parity is assumed for GuardDuty/Security Hub/WAFv2 in this feature's automated
  tests (existing "Pro-gated on LocalStack" operations in the CloudWatch plugin are tested
  against a stubbed SDK client, never a real LocalStack container, and this feature follows the
  same convention).
- Pagination is passed through verbatim (caller-supplied tokens in, provider-supplied tokens
  in the raw response out) rather than implemented as plugin-side looping, matching every
  existing plugin's "no business logic in the plugin" principle.
- "WAF" in the epic and sub-issue titles means AWS WAFv2 (the current API); the deprecated
  classic WAF API is out of scope.
- Incident-triggering from a GuardDuty/Security Hub/WAF finding is explicitly out of scope for
  this feature — **corrected during the mandatory senior design review (S1)**: this is NOT the
  same gap as the constitution's story #320, which is now CLOSED
  (`libs/contracts/src/trigger-sources.ts`'s own header: "closes story #320") — AWS already has
  a live, shipped, push-based incident-triggering path today via
  `apps/core-api/src/triggers/providers/cloudwatch.provider.ts`, registered in
  `triggers/registry.ts`. The actual, narrower gap this feature defers: nothing pushes a
  GuardDuty/Security-Hub/WAF finding to Landfall today (this feature's plugins PULL them
  on-demand), whereas CloudWatch alarms are PUSHED via SNS to a surface already wired up. Adding
  a GuardDuty-findings `TriggerProvider` would need a new push path (an AWS EventBridge rule →
  SNS topic → the existing ingest-token surface, mirroring `cloudwatch.provider.ts`'s own shape)
  that a customer must additionally provision in their AWS account — genuinely additive,
  infrastructure-facing scope, not a code-only gap these three read plugins happen to also
  close. Recorded as a candidate 4th story for epic #627 (GuardDuty-findings triggering) rather
  than silently deferred under a citation that no longer describes the current state of the
  code. Security Hub and WAFv2 have no finding/event shape as naturally alarm-worthy as a
  GuardDuty CRITICAL finding, so triggering from those two is left undecided, not scoped.
- All three factories fan out over 079's declared member accounts identically to
  `CloudWatchSourceFactory` (research.md S2) — an AWS-Organizations-connected management account
  sees GuardDuty/Security Hub/WAFv2 as separately queryable per declared member account, the
  same way it already does for CloudWatch, since security findings are, if anything, more
  valuable fanned out per-account than metrics are (GuardDuty findings are themselves
  per-account).
- GuardDuty detectors, Security Hub findings, and WAFv2 REGIONAL Web ACLs are all scoped to the
  connection's configured region (WAFv2 CLOUDFRONT scope excepted — always `us-east-1`,
  FR-013); an empty result from any of the three is therefore ambiguous between "nothing to
  find" and "wrong region for this account's actual resources" and is documented as such in each
  plugin's operation descriptions (research.md S3), so an agent reasoning over an empty result
  can factor that in rather than treating it as a clean bill of health.
