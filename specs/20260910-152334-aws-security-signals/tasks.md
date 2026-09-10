# Tasks: AWS-native cloud security signals — GuardDuty, Security Hub, WAF

**Input**: Design documents from `/specs/20260910-152334-aws-security-signals/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**Tests**: Included — plan.md/research.md R11 commit to a per-plugin `*-read-only.spec.ts` +
`*.conformance.spec.ts` pair for each of the three new plugins, matching the existing
`cloudwatch-read-only.spec.ts` convention.

**Senior design review**: 4 must-fix (M1-M4), 7 should-fix (S1-S7), 4 nits — all resolved in
spec.md/plan.md/research.md/data-model.md/contracts/quickstart.md before this file was
generated. Tasks below are annotated with which finding they close. M1's two code fixes
(`tenant-credential-resolver.ts`, `widget-data.controller.ts`) and its regression tests, plus
the four independent nits, were already applied directly (real, live-regression-shaped bugs
that needed no new plugin code to fix or verify) and are marked `[x]` below with a note.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: US1 = GuardDuty (#631), US2 = Security Hub (#632), US3 = WAFv2 (#633) — all
  Priority P1 per spec.md, implemented in that order (US1 → US2 → US3) since all three share
  the same two hardcoded registration lists and cannot be registered out of order without one
  story's task temporarily reverting another's.

---

## Phase 1: Setup

- [x] T001 Add `@aws-sdk/client-guardduty`, `@aws-sdk/client-securityhub`,
  `@aws-sdk/client-wafv2` (all `^3.700.0`, matching every other `@aws-sdk/client-*` entry) to
  `libs/signals/package.json`'s `dependencies` (research.md R8).
- [x] T002 Run `pnpm install` to fetch the three new AWS SDK client packages; confirm the
  lockfile updates cleanly with no peer-dependency conflicts.

**Checkpoint**: dependencies available; nothing yet imports them.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Shared infrastructure every user story's plugin depends on — the capability tag,
the corrected `INTEGRATION_TO_SOURCE`/`sourcesForIntegration` split (M1), and the typed IAM
inventory (S5). **No story's factory can register until T009/T010 are in place** (registering a
second `'aws'` source before `INTEGRATION_TO_SOURCE` is rebuilt would silently reproduce the M1
bug).

- [x] T003 [P] Add `'security'` to the `Capability` union in `libs/integrations/src/types.ts`
  (research.md R4): `export type Capability = 'paging' | 'chat' | 'telemetry' | 'cloud' |
  'oncall-read' | 'source-control' | 'security';`
- [x] T004 [P] Add `'security'` to `AwsIntegrationAdapter.capabilities` in
  `libs/integrations/src/aws-adapter.ts`: `readonly capabilities = ['telemetry', 'cloud',
  'security'] as const;` (research.md R4).
- [x] T005 [P] Add `CAP_LABEL['security'] = 'Security'` in
  `apps/web/src/features/integrations/ProviderDetail.tsx` (nit) — DONE.
- [x] T006 [P] Fix `default-factories.ts`'s header comment, which said "ten source factories"
  while shipping twelve, to a count-free description (nit) — DONE.
- [x] T007 [P] Add a comment to `libs/signals/src/plugins/shape-registry.ts` noting
  `guardduty`/`securityhub`/`wafv2` are deliberately absent (every operation is `kind:
  'changes'`, no `toSeries`/`toEntries` applies) (nit) — DONE.
- [x] T008 Create `libs/signals/src/plugins/security-iam-inventory.ts` — a typed, importable
  `Readonly<Array<{ source: string; actions: readonly string[]; resource: string; notes?:
  string }>>` constant covering all six IAM actions across the three new plugins, with
  Resource/condition-key granularity per action (research.md S5, contracts/
  security-capability-and-iam-inventory.md's corrected table). No dependency on anything from
  epic #604/#607 — a pure export future code MAY import, never the reverse.
- [x] T009 Rebuild `INTEGRATION_TO_SOURCE` in
  `apps/core-api/src/signals/tenant-credential-resolver.ts` as an explicit, overridable
  primary-source map (`PRIMARY_SOURCE_OVERRIDES = { aws: 'cloudwatch' }`) that throws at module
  load for any unregistered many-to-one integration, plus a new `sourcesForIntegration
  (integrationId): string[]` one-to-many export (M1, research.md R2b) — DONE.
- [x] T010 Re-derive `apps/core-api/src/widget-data/widget-data.controller.ts`'s authorization
  check from `INTEGRATION_TO_SOURCE[claims.integrationId] !== source` to
  `!sourcesForIntegration(claims.integrationId).includes(source)` (M1) — DONE.
- [x] T011 Add the M1 regression assertions to
  `apps/core-api/src/signals/source-factories.spec.ts`
  (`INTEGRATION_TO_SOURCE.aws === 'cloudwatch'`, `sourcesForIntegration('aws')`) in their
  pre-registration (`['cloudwatch']`-only) form — DONE. **Finalized to the full 4-source form in
  T040 (US3), once all three new factories are registered** — do not forget T040.
- [x] T012 Add the M1 regression test to
  `apps/core-api/src/widget-data/widget-data.controller.spec.ts` (an AWS-minted,
  `cloudwatch`-scoped token still authorizes after the fix) — DONE.
- [x] T012a **Unplanned, found while implementing US1** (research.md R2c): the credential
  cache in `tenant-credential-resolver.ts`'s `resolve()` was ALSO keyed by integration id, not
  source — a second, deeper instance of M1. Surfaced by `tenant-plugin-registry.spec.ts`'s own
  multi-source assertions failing (every guardduty/securityhub/wafv2 entry came back labeled
  `'cloudwatch'`) the moment all four factories were registered. Fixed: the cache key's second
  component is now `source`; added a regression test resolving `cloudwatch` and `guardduty` on
  the same connection and asserting each returns its own correctly-sourced plugin — DONE.

**Checkpoint**: Foundation ready. `INTEGRATION_TO_SOURCE`/`sourcesForIntegration` are
already-registration-order-safe; every user story's factory can now register under `'aws'`
without risk of M1 recurring.

---

## Phase 3: User Story 1 - GuardDuty findings (Priority: P1) 🎯 MVP

**Goal**: An investigator (or the agent) can discover the account's GuardDuty detector and read
its findings through the existing AWS connection, with no new setup step.

**Independent Test**: With an AWS connection configured, `listDetectors` → `listFindings` →
`getFindings` returns GuardDuty's own data verbatim; an org with no AWS connection is refused
the same way any unconfigured source is; a provider error degrades gracefully (spec US1
acceptance scenarios 1-4).

### Tests for User Story 1

- [x] T013 [P] [US1] Write `libs/signals/src/plugins/guardduty/guardduty-read-only.spec.ts` — a
  structural audit (mirroring `cloudwatch-read-only.spec.ts`) asserting `dispatch()` only ever
  constructs `List*`/`Get*` SDK commands, never a mutating one.
- [x] T014 [P] [US1] Write `libs/signals/src/plugins/guardduty/guardduty.conformance.spec.ts` —
  the per-plugin conformance suite (operations advertise valid kinds/params, `invoke()` returns
  `rawResult('guardduty', ...)` verbatim, a stubbed `AccessDeniedException` degrades to
  `partial: true`).

### Implementation for User Story 1

- [x] T015 [US1] Implement `GuardDutyPlugin` in
  `libs/signals/src/plugins/guardduty/guardduty.plugin.ts` — `listDetectors`/`listFindings`/
  `getFindings`, all `kind: 'changes'` (research.md R3/R7), per-region-scoping caveat in each
  operation's description (research.md S3), no `window` (FindingCriteria passed through
  verbatim per contracts/guardduty-signal-plugin.md).
- [x] T016 [US1] Implement `GuardDutySourceFactory` in
  `libs/signals/src/plugins/guardduty/factory.ts` — `sourceId: 'guardduty'`,
  `integrationId: 'aws'`, **`proxyKey: 'aws'`** (shared, NOT `'guardduty'` — M2), `buildFrom`
  copied from `CloudWatchSourceFactory.buildFrom`, **including `memberAccounts()`** (S2, not to
  be omitted). Depends on T015.
- [x] T017 [US1] Export `GuardDutyPlugin`/`GuardDutySourceFactory` from
  `libs/signals/src/plugins/index.ts`.
- [x] T018 [US1] Register `new GuardDutySourceFactory()` in
  `libs/signals/src/registry/default-factories.ts`'s `defaultSourceFactories()` array,
  immediately after `CloudWatchSourceFactory` (research.md R2a).
- [x] T019 [US1] Register `GuardDutySourceFactory` in
  `apps/core-api/src/signals/tenant-signals.module.ts`'s `buildSourceFactoryRegistry()`, in the
  same position (research.md R2a).
- [x] T020 [US1] In `apps/core-api/src/signals/source-factories.spec.ts`: insert `'guardduty'`
  into the ordered array (after `'cloudwatch'`) and update the M1 regression's
  `sourcesForIntegration('aws')` assertion to `['cloudwatch', 'guardduty']` (M3).
- [x] T021 [US1] Add `guardduty: GuardDutyPlugin` to `PLUGINS` and `guardduty: ['changes']` to
  `EXPECTED_KINDS` in `libs/signals/test/kinds.spec.ts` (S4).
- [x] T022 [US1] In `apps/core-api/test/integration/signals.integration-spec.ts`'s `'lists both
  connected plugins with their operations'` test: update the `sources` assertion to include
  `'guardduty'` (M2 — this test previously assumed exactly one AWS-backed source per `aws:`
  config).

**Checkpoint**: GuardDuty findings are independently readable, discoverable, and correctly
authorized. `sourcesForIntegration('aws')` now legitimately returns two sources.

---

## Phase 4: User Story 2 - Security Hub findings (Priority: P1)

**Goal**: An investigator can read Security Hub's aggregated ASFF findings through the same
connected AWS account, independent of GuardDuty.

**Independent Test**: `getFindings` returns Security Hub's own response shape; an account
without Security Hub enabled degrades gracefully (spec US2 acceptance scenarios 1-2).

### Tests for User Story 2

- [x] T023 [P] [US2] Write
  `libs/signals/src/plugins/securityhub/securityhub-read-only.spec.ts` — structural read-only
  audit.
- [x] T024 [P] [US2] Write
  `libs/signals/src/plugins/securityhub/securityhub.conformance.spec.ts` — per-plugin
  conformance suite, including a `Filters`/`SortCriteria` passthrough assertion AND (FR-012)
  a stubbed "Security Hub not subscribed"/`AccessDeniedException` assertion that the result
  degrades to `partial: true` rather than throwing out of `invoke()`.

### Implementation for User Story 2

- [x] T025 [US2] Implement `SecurityHubPlugin` in
  `libs/signals/src/plugins/securityhub/securityhub.plugin.ts` — one operation, `getFindings`,
  `kind: 'changes'`, per-region + cross-region-aggregation caveat in its description
  (research.md S3), no `window` (contracts/securityhub-signal-plugin.md).
- [x] T026 [US2] Implement `SecurityHubSourceFactory` in
  `libs/signals/src/plugins/securityhub/factory.ts` — `sourceId: 'securityhub'`,
  `integrationId: 'aws'`, **`proxyKey: 'aws'`** (M2), `buildFrom` + `memberAccounts()` (S2)
  copied from `CloudWatchSourceFactory`.
- [x] T027 [US2] Export `SecurityHubPlugin`/`SecurityHubSourceFactory` from
  `libs/signals/src/plugins/index.ts`.
- [x] T028 [US2] Register `new SecurityHubSourceFactory()` in
  `libs/signals/src/registry/default-factories.ts`, after `GuardDutySourceFactory`.
- [x] T029 [US2] Register `SecurityHubSourceFactory` in
  `apps/core-api/src/signals/tenant-signals.module.ts`, same position.
- [x] T030 [US2] In `source-factories.spec.ts`: insert `'securityhub'` into the ordered array
  (after `'guardduty'`) and update `sourcesForIntegration('aws')` to `['cloudwatch',
  'guardduty', 'securityhub']`.
- [x] T031 [US2] Add `securityhub: SecurityHubPlugin` / `['changes']` to `kinds.spec.ts`.
- [x] T032 [US2] Update `signals.integration-spec.ts`'s `sources` assertion to include
  `'securityhub'`.

**Checkpoint**: GuardDuty AND Security Hub both independently functional.

---

## Phase 5: User Story 3 - WAF blocked/sampled request visibility (Priority: P1)

**Goal**: An investigator can discover Web ACLs and read sampled/blocked request data for one,
independent of GuardDuty/Security Hub, with the CloudFront/`us-east-1` constraint and the
3-hour lookback bound both handled correctly.

**Independent Test**: `listWebAcls` (both scopes) and `getSampledRequests` return AWS's own
shapes; a CLOUDFRONT-scope call is routed to the internal `us-east-1` client regardless of the
connection's region; a `StartTime` older than 3 hours comes back `partial: true` with the clamp
explained, never silently mispresented (spec US3 acceptance scenarios 1-3, FR-018).

### Tests for User Story 3

- [x] T033 [P] [US3] Write `libs/signals/src/plugins/wafv2/wafv2-read-only.spec.ts` — structural
  read-only audit.
- [x] T034 [P] [US3] Write `libs/signals/src/plugins/wafv2/wafv2.conformance.spec.ts` — per-plugin
  conformance suite, PLUS (M4/research.md R12): (a) a CLOUDFRONT-scope call against a plugin
  configured with a non-`us-east-1` region asserts the stub's `us-east-1`-pinned client received
  the call, not the region-native one (research.md R5); (b) a `TimeWindow` nested-shape
  translation assertion (research.md R6); (c) a clamp-detection assertion: call with a
  `StartTime` more than 3 hours before "now" and assert the result comes back `partial: true`
  with an explanatory `error`, the request still being sent unmodified and `raw.SampledRequests`
  staying untouched (research.md R12 — detection is a pre-call comparison against `Date.now() -
  3h`, NOT the response's own `TimeWindow` field, whose doc comment ties it to a different,
  5,000-request-population clamp); and (d) (FR-012) a stubbed `AccessDeniedException`/no-Web-ACL-
  found error assertion that the result degrades to `partial: true` rather than throwing out of
  `invoke()`.

### Implementation for User Story 3

- [x] T035 [US3] Implement `WafV2Plugin` in `libs/signals/src/plugins/wafv2/wafv2.plugin.ts` —
  `listWebAcls`/`getSampledRequests`, two internally-held `WAFv2Client` instances (region-native
  + `us-east-1`-pinned, research.md R5), the flat-to-nested `TimeWindow` param translation
  (research.md R6), and — per M4/research.md R12 — pre-call clamp detection: before sending,
  compare the requested `StartTime` to `Date.now() - 3 hours` (AWS's own documented
  `GetSampledRequests` bound); when older, still send the request unmodified but return the
  result with `partial: true` and an `error` explaining AWS likely did not honor the full
  requested window, leaving `raw` unmodified. Per-region-scoping caveat for `REGIONAL` scope in
  the operation
  description (S3); the 3-hour bound stated in `StartTime`'s param hint (FR-018).
- [x] T036 [US3] Implement `WafV2SourceFactory` in `libs/signals/src/plugins/wafv2/factory.ts` —
  `sourceId: 'wafv2'`, `integrationId: 'aws'`, **`proxyKey: 'aws'`** (M2), `buildFrom` +
  `memberAccounts()` (S2) copied from `CloudWatchSourceFactory`.
- [x] T037 [US3] Export `WafV2Plugin`/`WafV2SourceFactory` from
  `libs/signals/src/plugins/index.ts`.
- [x] T038 [US3] Register `new WafV2SourceFactory()` in
  `libs/signals/src/registry/default-factories.ts`, after `SecurityHubSourceFactory` — the final
  15-factory list.
- [x] T039 [US3] Register `WafV2SourceFactory` in
  `apps/core-api/src/signals/tenant-signals.module.ts`, same final position.
- [x] T040 [US3] In `source-factories.spec.ts`: insert `'wafv2'` into the ordered array (final
  15-source list: `['cloudwatch', 'guardduty', 'securityhub', 'wafv2', 'datadog', 'coralogix',
  'github', 'sentry', 'prometheus', 'loki', 'grafana', 'buzz', MCP_SOURCE, 'remote', 'fake']`)
  and **finalize** the M1 regression's `sourcesForIntegration('aws')` assertion to
  `['cloudwatch', 'guardduty', 'securityhub', 'wafv2']` (closing out T011's note). Also add an
  assertion that each new source's `integrationId` is `'aws'` (M3).
- [x] T041 [US3] Add `wafv2: WafV2Plugin` / `['changes']` to `kinds.spec.ts` — the final state,
  all three new plugins present.
- [x] T042 [US3] **Finalize** `signals.integration-spec.ts`'s `'lists both connected plugins with
  their operations'` test: `sources` now sorts to `['cloudwatch', 'datadog', 'guardduty',
  'securityhub', 'wafv2']` (M2 — closing out T022/T032's incremental updates).

**Checkpoint**: All three stories independently functional. `INTEGRATION_TO_SOURCE.aws` is
`'cloudwatch'` and `sourcesForIntegration('aws')` returns all four sources — the exact
post-registration state the M1 regression tests exist to prove never regresses.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [x] T043 [P] Resolve the plan.md open decision: extend
  `apps/core-api/src/marketplace/marketplace.service.ts`'s `PLUGIN_BY_INTEGRATION`/
  `kindsForIntegration('aws')` to merge `operations()` across all four AWS-backed plugin classes
  (`CloudWatchPlugin` + the three new ones), so the marketplace listing's `kinds`/operation count
  for the `'aws'` row stays complete.
- [x] T044 [P] Add a regression test (research.md S6) asserting
  `TenantCredentialResolver.configuredConnections()` returns 4 rows (same `connectionId`,
  `cloudwatch`/`guardduty`/`securityhub`/`wafv2`) for one AWS connection, once all three new
  factories are registered — in a spec near
  `apps/core-api/src/signals/tenant-credential-resolver.spec.ts` (or the nearest existing
  AWS-source spec).
- [x] T045 [P] Update `apps/docs/src/pages/integrations/Aws.tsx` with a content section
  documenting the three new read scopes (GuardDuty, Security Hub, WAF) as part of the existing
  AWS connection — no new screenshots (no new UI flow), per FR-015/SC-003.
- [x] T046 [P] Update `apps/docs/src/pages/architecture/Integrations.tsx` describing the three
  new signal types as additional read scopes of the existing AWS connector (FR-017).
- [x] T047 Run `pnpm nx run docs:build` and confirm `/integrations/aws` and
  `/architecture/integrations` render the updates (quickstart step 7).
- [x] T048 Record the candidate 4th story from research.md S1 (a GuardDuty-findings
  `TriggerProvider`, EventBridge→SNS, mirroring `cloudwatch.provider.ts`) as a new GitHub issue
  under epic #627 — do NOT implement it in this PR; scope is bounded to #631/#632/#633. Filed as
  [#2204](https://github.com/landfalls-ai/landfall/issues/2204).
- [x] T049 Run `quickstart.md` steps 0-8 end to end (stubbed-client based, per research.md R11)
  and record results/deviations. Steps 1-6/4b exercised directly by the real unit/conformance
  test suites written for each story (all passing); step 7 (docs) verified via a real
  `pnpm nx run docs:build`, confirming GuardDuty/Security Hub/WAF content rendered on both
  `/integrations/aws` and `/architecture/integrations`; step 8 (IAM inventory readability)
  verified by re-reading `contracts/security-capability-and-iam-inventory.md` and
  `libs/signals/src/plugins/security-iam-inventory.ts` together. No deviations found.
- [x] T050 Reproduce CI exactly: `pnpm install` (fresh), then
  `pnpm nx affected -t lint typecheck test --base=origin/dev --head=HEAD`; fix any failures
  before opening the PR. Green — see PR description / final report for the exact run.

---

## Dependencies & Execution Order

- **Setup (Phase 1)** → **Foundational (Phase 2)**: T003-T012 must all land before any factory
  registers a second `'aws'` source (T009/T010's fix is what makes that safe at all).
- **US1 (Phase 3)** → **US2 (Phase 4)** → **US3 (Phase 5)**: sequential, not parallel across
  stories — each story's registration tasks (T018-T022, T028-T032, T038-T042) edit the SAME
  four shared files (`default-factories.ts`, `tenant-signals.module.ts`,
  `source-factories.spec.ts`, `kinds.spec.ts` — plus `signals.integration-spec.ts`), so a later
  story's registration task depends on the earlier story's already having landed there. Each
  story's plugin/factory/tests (T015-T017, T025-T027, T035-T037) ARE independent of the other
  two stories' plugin code and could be written in parallel by different people, merged in any
  order — only the five shared-file edits must serialize.
- **Polish (Phase 6)**: depends on all three stories (T043/T044 read all four AWS-backed
  plugins' `operations()`; T050 must run after every other task).

### Parallel Opportunities

- T001/T002 (Setup) — sequential (install depends on the manifest edit).
- T003, T004, T005, T006, T007 (Foundational, different files) — parallel.
- T008 (IAM inventory) — parallel with T003-T007; depends on nothing story-specific.
- Within each story: the two test files (`*-read-only.spec.ts` + `*.conformance.spec.ts`) are
  `[P]` (different files); T045/T046 (docs) are `[P]` with each other and with T043/T044.

---

## Implementation Strategy

### MVP First (User Story 1 only)

1. Complete Phase 1 (Setup) + Phase 2 (Foundational — including the M1 fix, already done).
2. Complete Phase 3 (GuardDuty).
3. **STOP and VALIDATE**: run `guardduty-read-only.spec.ts`/`guardduty.conformance.spec.ts`,
   confirm `source-factories.spec.ts`/`kinds.spec.ts`/`signals.integration-spec.ts` stay green,
   confirm the M1 regression test in `widget-data.controller.spec.ts` still passes.
4. This IS a shippable, independently valuable increment (spec US1's own "Independent Test").

### Incremental Delivery

Setup + Foundational → US1 (GuardDuty) → US2 (Security Hub) → US3 (WAFv2) → Polish. Given this
epic's own three sub-issues (#631/#632/#633) and shared registration-list mechanics, this
feature is delivered as one PR covering all three stories rather than three separate PRs — but
each story's checkpoint above is independently verifiable within that one PR's history.
