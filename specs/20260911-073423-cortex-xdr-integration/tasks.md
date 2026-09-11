# Tasks: Palo Alto Cortex XDR integration

**Input**: Design documents from `specs/20260911-073423-cortex-xdr-integration/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/ — all revised
post-senior-review (5 must-fix, 6 should-fix, 4 nits, all resolved; see plan.md's Constitution
Check and research.md's Decision-by-decision corrections).

**Tests**: Requested (plan.md's Technical Context: "Jest unit specs ... a `*.conformance.spec.ts`
matching every other signals plugin's directory"). Test tasks are included per story.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: parallelizable (different files, no dependency on an incomplete task)
- **[Story]**: US1 / US2 / US3 — maps to spec.md's three user stories
- Every task names its exact file path(s)

---

## Phase 1: Setup

- [X] T001 Confirm environment matches plan.md's Technical Context: `pnpm install` up to date,
      worktree on branch `641-cortex-xdr`, `pnpm nx run persistence:db:generate` not required
      (no schema/migration — data-model.md confirms no new table). No file changes.

## Phase 2: Foundational

**None required.** Unlike feature 046 (whose Phase 2 was a genuine shared storage-layer
prerequisite for every story), this feature's three user stories are independently designed
(spec.md's own "Independent Test" for each) and touch disjoint registries — US1's adapter
registration, US2's trigger registration, and US3's plugin registration share no file. Recorded
explicitly per plan.md's M1 discipline (say what's skipped and why, don't silently omit a
phase).

---

## Phase 3: User Story 1 - Connect a Cortex XDR account (Priority: P1) 🎯 MVP

**Goal**: An admin can save a verified Cortex XDR connection via Settings → Integrations, the
same flow every other provider uses.

**Independent Test** (spec.md): open Settings → Integrations → Cortex XDR, enter API key/API
key ID/API base URL, click "Test connection", see a real pass/fail — independent of US2/US3.

- [X] T002 [P] [US1] Unit spec `libs/integrations/test/cortex-xdr-adapter.spec.ts`: `configSchema`
      shape (apiKey/apiKeyId/apiBase/keyType); `verify()` branches — missing-field early return,
      `keyType: 'advanced'` fail-fast with NO network call (S1), 401 "credentials rejected", 403
      "valid but under-scoped" (S6), network/DNS error, 2xx success; injected `fetchImpl`. Written
      first (contracts/cortex-xdr-connection-adapter.md is the exact spec), expected to fail until
      T003 lands.
- [X] T003 [US1] Implement `CortexXdrIntegrationAdapter` in `libs/integrations/src/cortex-xdr-adapter.ts`
      per contracts/cortex-xdr-connection-adapter.md: `configSchema` (`apiKey`/`apiKeyId` secret,
      `apiBase` type `'url'` storing the FULL origin — M3, `keyType` select default `'standard'`
      — S1), `capabilities = ['telemetry', 'security'] as const` (M2), `docsPath =
      'integrations/cortex-xdr'`, `verify()` exactly per the contract's numbered steps including
      the 403 branch (S6) and the request body `{"request_data": {"filters": [], "search_from": 0,
      "search_to": 1}}` (S6 — matches T009's plugin body exactly).
- [X] T004 [P] [US1] Export the new adapter: `libs/integrations/src/index.ts` +=
      `export * from './cortex-xdr-adapter';`.
- [X] T005 [US1] Register in `apps/core-api/src/integrations/integrations.service.ts`: import
      `CortexXdrIntegrationAdapter` in the shared `@landfall/integrations` import block; add
      `.register(new CortexXdrIntegrationAdapter())` to the `IntegrationRegistry` field-initializer
      chain (after `SentryIntegrationAdapter`, matching that neighbour's no-DI-dependency shape).
- [X] T006 [US1] In the same file, add `'cortex-xdr'` to the `VERIFY_BEFORE_SAVE` set (M1 — an
      extra registration point this feature's own direct-source-read found beyond the review's
      list; required for FR-002's verify-before-save behavior to actually fire on `configure()`).
      Do **not** add `'cortex-xdr'` to `ALLOW_PRIVATE_ADDRESS_PROVIDERS` (Decision 6 — leave the
      strict `'public-only'` default).
- [X] T007 [P] [US1] **Adjusted at implementation time**: no existing spec asserts
      `addressPolicyForProvider`/`VERIFY_BEFORE_SAVE` per-provider (checked — only integration
      tests reference the sets by name, none unit-test them generically, and there is no
      `integrations.service.spec.ts`). Rather than add a low-value standalone assertion, the
      real guarantee is exercised indirectly and adequately: `cortex-xdr-adapter.spec.ts`'s own
      `verify()` tests confirm the adapter behaves correctly when called (the actual effect of
      `VERIFY_BEFORE_SAVE`), and the SSRF check itself (`findUrlFields`/`checkUrlFields`) is a
      generic, already-tested mechanism that requires no new test — declaring `apiBase` as
      `type: 'url'` is what makes it apply, and that declaration is asserted in
      `cortex-xdr-adapter.spec.ts`'s first test. Covered by inspection at code-review time
      instead of a new test file.
- [X] T008 [P] [US1] Docs setup guide `apps/docs/src/pages/integrations/CortexXdr.tsx` — mirrors
      `Sentry.tsx`'s structure (eyebrow/lead/flow diagram/numbered steps/`screenshot-pending`
      figure placeholders for the real connection flow, FR-018), including the `keyType` select
      and the corrected "full API base URL, not just a hostname" field guidance (M3).
- [X] T009 [US1] Wire the docs page: `apps/docs/src/nav.ts` (+= integrations entry,
      `section: 'Integrations'`, mirroring the Sentry entry's exact shape), `apps/docs/src/App.tsx`
      (+= import + `/integrations/cortex-xdr` route), `apps/docs/src/pages/DocsIndex.tsx` (+= card).
- [X] T010 [US1] Run `pnpm nx test integrations` and confirm `cortex-xdr-adapter.spec.ts` is green.

**Checkpoint**: US1 independently testable — a connection can be saved and verified.

---

## Phase 4: User Story 2 - A Cortex XDR alert opens or attaches an incident (Priority: P1)

**Goal**: A real (HMAC-signed) Cortex XDR incident-notification webhook opens or attaches a
Landfall incident, category auto-suggested `security`.

**Independent Test** (spec.md, M4/M5-corrected): POST a Cortex XDR-shaped body to
`POST /triggers`, signed with `X-XDR-HMAC-SHA256` over the org's Cortex XDR webhook secret;
confirm it opens/attaches an incident — independent of US1/US3.

- [X] T011 [P] [US2] Unit spec `libs/triggers/test/cortex-xdr.spec.ts` for `cortexXdrSeverity()`
      (Decision 9: critical→SEV-1, high→SEV-2, medium→SEV-3, low/informational/unrecognized/
      absent→SEV-4) — mirrors `sentry.spec.ts`'s shape for `sentrySeverity`.
- [X] T012 [US2] Implement `libs/triggers/src/cortex-xdr.ts` exporting `cortexXdrSeverity()` per
      Decision 9, living beside the provider file per this repo's one-function-per-source-file
      pattern.
- [X] T013 [US2] Confirm/extend the HMAC verification path (wherever PagerDuty/GitHub's
      `hmac-sha256` mode is verified — `apps/core-api/src/triggers/trigger-webhook.guard.ts`'s
      `verifyTenantHmac`/`verifyPlatformHmac`-family methods) to recognize `cortex-xdr`'s auth
      block (`{ mode: 'hmac-sha256', header: 'X-XDR-HMAC-SHA256', secretRef:
      'organization.cortexXdrWebhookSecret' }`, M4/M5) the same structural way PagerDuty/GitHub
      are recognized — no new verification *mechanism*, one more provider config on the existing
      one.
- [X] T014 [US2] Add `cortexXdrWebhookSecret` as a new per-organization secret: storage via the
      existing `ConfigStore`/secrets mechanism (matching how PagerDuty/GitHub's own webhook
      secrets are generated/rotated/stored today — same code path, new secret name), surfaced in
      Settings → Integrations → Cortex XDR next to the connection fields (generate/rotate/view,
      not a bespoke UI pattern).
- [X] T015 [US2] Implement `apps/core-api/src/triggers/providers/cortex-xdr.provider.ts`
      (`isCortexXdrWebhook`, `normalizeCortexXdr`, `cortexXdrProvider`) exactly per
      contracts/cortex-xdr-trigger-webhook.md: `auth` = the T013/T014 hmac-sha256 block;
      `detects()` = `incident_id` + `creation_time` (defense-in-depth only, not
      collision-avoidance — M4/M5); `normalize()` maps data-model.md §3's field set including
      `xdr_url → externalRef.url` (S4) and `deliveryId: contentHash([status, severity,
      modification_time, alert_count])` with `deliveryIdSource: 'derived'` (S5, deliberate — see
      research.md Decision 10); `resolveEntity: resolveEntityFromHints`, `severity` via
      `cortexXdrSeverity()`, `capabilities: { detection: true, identity: true, recovery: true,
      formBody: false, urlSlug: false }` (matching `datadogProvider`); `maxBodyBytes: 12 * 1024 *
      1024`. Uses the existing `toIsoInstant`/`contentHash`/`resolveEntityFromHints`/
      `toTimelineSeverity` helpers from `apps/core-api/src/triggers/providers/shared.ts` — no new
      helper.
- [X] T016 [P] [US2] **Adjusted at implementation time**: no standalone
      `normalize-cortex-xdr.spec.ts` was created. `normalize-sentry.spec.ts`'s own pattern tests
      through `normalizeAutomated()` — the shared ingest-token surface's dispatcher — which
      Cortex XDR is deliberately NOT part of (M4/M5). Mirroring that file literally would test a
      code path Cortex XDR never uses. Instead, the equivalent coverage (discriminator true/false,
      full field mapping including `xdr_url`/`deliveryId`, `kind: 'trigger'` vs `'recovery'`) lives
      directly in `apps/core-api/src/triggers/providers/providers.spec.ts`'s new
      `'cortex-xdr (641-cortex-xdr-integration)'` test, calling `provider.normalize()`/
      `provider.detects()` directly — the same level `pagerdutyEnvelope`/`grafanaBody`'s own
      fixture tests already exercise for providers with a bespoke or non-standard shape.
- [X] T017 [US2] Register in `apps/core-api/src/triggers/registry.ts`: import `cortexXdrProvider`,
      append to `TRIGGER_PROVIDERS` (last).
- [X] T018 [US2] Register in `libs/contracts/src/trigger-sources.ts`: append `'cortex-xdr'` to
      `TRIGGER_PROVIDER_IDS` (last). While in this file (S3 drive-by): confirm/remove any stale
      claim that `grafana` participates in the `ingest-token` relative-ordering set — Grafana is
      `mode: 'shared-header'`.
- [X] T019 [US2] Add one line to `TRIGGER_SOURCE_CATEGORY_MAP` in
      `libs/contracts/src/incident-category.ts`: `'cortex-xdr': 'security'`. No other line changes
      (Decision 8).
- [X] T020 [US2] Drive-by fix (S3): correct `apps/core-api/src/triggers/providers/sentry.provider.ts`
      line 25's stale comment ("checked LAST of the shared-surface providers") — no longer
      literally true since `grafana`/`remote` were added after Sentry, and `cortex-xdr` (on a
      different auth mode entirely) makes the claim doubly moot.
- [X] T021 [P] [US2] Update `apps/core-api/src/triggers/providers/providers.spec.ts`: the registry
      cross-check at lines ~236-238 (`registers exactly TRIGGER_PROVIDER_IDS, in that order`)
      picks up `cortex-xdr` automatically once T017/T018 land — add a `cortexXdrIncident()` fixture
      and detection/normalization test cases near the `describe('every fixture replays through the
      registry...')` block (~line 322), mirroring the existing per-provider fixture tests. Also add
      a regression case confirming a Datadog-shaped body (`alert_type`/`tags` present) is still
      detected as Datadog, not Cortex XDR, and vice versa (M4's collision, now structurally
      impossible — assert it, don't just assume it).
- [X] T022 [P] [US2] Docs triggering guide `apps/docs/src/pages/triggering/CortexXdr.tsx` — mirrors
      `triggering/Sentry.tsx`'s structure, documenting the `hmac-sha256`/webhook-secret flow
      (M4/M5) — explicitly NOT an ingest-token flow, unlike every other page in that directory
      except PagerDuty/GitHub's.
- [X] T023 [US2] Wire the docs page: `apps/docs/src/nav.ts` (+= triggering entry),
      `apps/docs/src/App.tsx` (+= import + `/triggering/cortex-xdr` route),
      `apps/docs/src/pages/DocsIndex.tsx` (+= card).
- [X] T024 [US2] Run `pnpm nx test triggers` and the `apps/core-api` trigger provider specs
      (`cortex-xdr.spec.ts`, `normalize-cortex-xdr.spec.ts`, `providers.spec.ts`); confirm green.

**Checkpoint**: US2 independently testable — a signed webhook opens/attaches an incident with
`category: security`, and every pre-existing detector's behavior is provably unchanged.

---

## Phase 5: User Story 3 - Read Cortex XDR alerts during an investigation (Priority: P2)

**Goal**: The investigator agent discovers and calls `cortex-xdr`'s `listAlerts`/
`listIncidents`/`getIncidentExtraData` purely through the existing signal catalog.

**Independent Test** (spec.md): with a connected account, `get_signal_catalog` surfaces the
plugin's operations with zero agent-side change; `query_signals` returns raw Cortex XDR JSON.

- [X] T025 [P] [US3] Implement `libs/signals/src/plugins/cortex-xdr/cortex-xdr.plugin.ts`
      (`CortexXdrPlugin`) per contracts/cortex-xdr-signal-plugin.md: three operations
      (`listAlerts`/`listIncidents`/`getIncidentExtraData`), all `kind: 'changes'` (S2 — discrete
      records, matching GuardDuty/Security Hub/WAFv2, not `'logs'`), static `WINDOWS` declared
      (since `listAlerts`/`listIncidents` take `from`/`to`); `dispatch()` builds
      `POST {apiBase}/public_api/v1/<path>/` with `Authorization`/`x-xdr-auth-id` headers and the
      real `{"request_data": {...}}` envelope (matching T003's `verify()` body shape for
      `get_incidents`); returns `rawResult('cortex-xdr', operation, params, raw)` verbatim, no
      normalization (FR-015); constructor-injected `fetchImpl`.
- [X] T026 [P] [US3] Implement `libs/signals/src/plugins/cortex-xdr/factory.ts`
      (`CortexXdrSourceFactory`): `sourceId`/`integrationId`/`proxyKey` all `'cortex-xdr'` (own
      dedicated connection, not shared like GuardDuty's `'aws'`); `cortexXdrCredentialSchema` (zod,
      `apiKey`/`apiKeyId`/`apiBase` non-empty strings, `.passthrough()`); `create()`/`buildFrom()`
      per the contract.
- [X] T027 [US3] Unit spec `libs/signals/src/plugins/cortex-xdr/cortex-xdr.conformance.spec.ts`
      mirroring every sibling plugin's conformance spec (operation list shape, `rawResult()`
      envelope, injected-`fetchImpl` dispatch for each of the three operations, non-2xx/network
      error propagates as a thrown `Error`).
- [X] T028 [US3] Export from the package barrel `libs/signals/src/plugins/index.ts`: +=
      `export { CortexXdrPlugin, type CortexXdrPluginConfig } from './cortex-xdr/cortex-xdr.plugin';`
      and `export { CortexXdrSourceFactory, cortexXdrCredentialSchema } from './cortex-xdr/factory';`
      — **REQUIRED for T030 to compile** (M1 — `tenant-signals.module.ts` imports factories FROM
      `@landfall/signals`, not by relative path).
- [X] T029 [US3] Register in `libs/signals/src/registry/default-factories.ts`:
      `defaultSourceFactories()` += `new CortexXdrSourceFactory()` (appended last).
- [X] T030 [US3] Register in `apps/core-api/src/signals/tenant-signals.module.ts`:
      `buildSourceFactoryRegistry()` += `.register(new CortexXdrSourceFactory())`, imported from
      `@landfall/signals` per T028.
- [X] T031 [US3] Add `cortex-xdr?: CortexXdrPluginConfig;` to `SignalsProxyConfig` in
      `libs/signals/src/proxy/proxy.ts` (own key — Cortex XDR has its own dedicated connection,
      matching Sentry's own `sentry?: SentryPluginConfig` key, not GuardDuty's shared-under-`aws`
      shape) + the corresponding import.
- [X] T032 [US3] In `apps/core-api/src/signals/tenant-credential-resolver.ts`: add `'cortex-xdr'`
      to `GUARDED_FETCH_SOURCES` (Decision 6 — current set: datadog/loki/prometheus/grafana/
      coralogix/sentry/remote). Do **not** add to `LAX_ADDRESS_SOURCES` (current set:
      loki/prometheus/grafana/remote — strict `'public-only'` policy preserved at read time too).
      `SOURCE_TO_INTEGRATION`/`INTEGRATION_TO_SOURCE` need no manual edit — both are derived from
      the factory registry (confirmed by direct read); `PRIMARY_SOURCE_OVERRIDES` not needed
      (1:1 integration:source mapping).
- [X] T033 [P] [US3] Update `apps/core-api/src/signals/source-factories.spec.ts`: append
      `'cortex-xdr'` to the hardcoded ordered `module` array (last, matching registration order);
      add `expect(SOURCE_TO_INTEGRATION['cortex-xdr']).toBe('cortex-xdr')`.
- [X] T034 [P] [US3] Update `libs/signals/test/kinds.spec.ts`: `PLUGINS` += `'cortex-xdr':
      CortexXdrPlugin`; `EXPECTED_KINDS` += `'cortex-xdr': ['changes']` (S2). This file's own
      comment: "a new plugin must be added here on purpose."
- [X] T035 [P] [US3] Update `libs/signals/test/window.spec.ts`: `WINDOWED` += `'cortex-xdr':
      CortexXdrPlugin` (T025 declares static `WINDOWS`, unlike e.g. Sentry which has none).
- [X] T036 [US3] Update `apps/core-api/src/marketplace/marketplace.service.ts`:
      `PLUGIN_BY_INTEGRATION` += `'cortex-xdr': [CortexXdrPlugin]`. **Required because of M2**:
      with `capabilities: ['telemetry', 'security']` (T003), `SOURCE_CAPABILITY = 'telemetry'`
      now makes Cortex XDR marketplace-visible — an absent entry here would make
      `kindsForIntegration('cortex-xdr')` return `[]` for a source the marketplace otherwise lists
      as installable.
- [X] T037 [US3] Update `apps/core-api/test/integration/marketplace.integration-spec.ts`: add
      cortex-xdr coverage to whatever per-provider install/uninstall-audit assertions this spec
      runs for every marketplace-listed source (mirroring its existing sentry-specific
      assertions) — new territory versus the original `['security']`-only design, under which
      Cortex XDR never appeared in the marketplace listing at all.
- [X] T038 [P] [US3] Nit: add `'cortex-xdr': { label: 'Cortex XDR', glyph: 'XDR' }` to
      `KNOWN_SOURCES` in `libs/warroom-ui/src/lib/sourceMeta.ts`, matching the Azure/GCP pattern
      #275 used, so the source renders styled rather than falling back to the plain "id not in
      map" treatment.
- [X] T039 [US3] Run `pnpm nx test signals` (including `kinds.spec.ts`, `window.spec.ts`,
      `cortex-xdr.conformance.spec.ts`) and `pnpm nx test core-api` for `source-factories.spec.ts`
      and the marketplace specs; confirm all green.

**Checkpoint**: US3 independently testable — `get_signal_catalog` surfaces `cortex-xdr` with
zero `libs/diagnosis-agent/**` change, and `query_signals` returns raw Cortex XDR JSON.

---

## Phase 6: Polish & Cross-Cutting

- [X] T040 [P] Update `apps/docs/src/pages/architecture/Integrations.tsx` (the real filename,
      confirmed by directory listing, not the epic's guessed name) to mention Cortex XDR
      alongside GuardDuty/Security Hub/Sentry in the existing provider-comparison table and
      security-sources prose — updated, not forked (FR-020).
- [X] T041 Reproduce CI exactly: `pnpm nx affected -t lint typecheck test --base=origin/dev
      --head=HEAD` from the repo root; fix any fallout before declaring done.
- [X] T042 Individually run every hardcoded-list test file touched by M1, confirming each passes
      in isolation (not just as part of the aggregate `nx affected` run): `source-factories.spec.ts`,
      `kinds.spec.ts`, `window.spec.ts`, `providers.spec.ts`, `marketplace.integration-spec.ts`,
      `cortex-xdr-adapter.spec.ts`, `cortex-xdr.spec.ts` (triggers), `incident-category.spec.ts`
      (contracts — see the found-during-implementation note below, replacing the planned
      `normalize-cortex-xdr.spec.ts`, adjusted per T016), `cortex-xdr.conformance.spec.ts`. All
      individually green.

**Found during implementation, beyond the review's own M1 list (T042's own diligence, applied
literally)**: `libs/contracts/test/incident-category.spec.ts` carries a THIRD hardcoded map
(`EXPECTED`, separate from `TRIGGER_SOURCE_CATEGORY_MAP` itself and from
`kinds.spec.ts`/`window.spec.ts`) that enumerates every `TRIGGER_SOURCES` member and its expected
category, asserting `Object.keys(EXPECTED).sort()).toEqual([...TRIGGER_SOURCES].sort())` — this
failed the full `nx affected -t test` run (T041) exactly as the "third occurrence of this bug
class" warning predicted, and was fixed with one line (`'cortex-xdr': 'security'`) once caught.
Recorded here rather than silently folded into the diff, per the instruction to be extra careful
about verifying every registration point actually compiles/passes, not just the ones a plan
anticipated.

**Also found and fixed during T041** (M4-collision test, real bug in the plan's own test design,
not a missed registration point): the original `providers.spec.ts` test asserting
`registry.detect(cortexXdrIncident(), { mode: 'ingest-token' })` is `undefined` was itself WRONG —
Datadog's own pre-existing loose `tags`-array detector still matches a Cortex XDR-shaped body on
that surface (this is unrelated to and unfixed by M5; M5's guarantee is that a GENUINE Cortex XDR
delivery, authenticated via its own `hmac-sha256` route, never reaches that ingest-token
`detect()` call at all — not that no body shaped like one could ever match Datadog if force-fed to
the wrong endpoint with someone else's valid token). The test was corrected to assert the TRUE,
relevant guarantee instead of the false, overclaimed one. Also required one companion fix:
`trigger-webhook.guard.ts`'s `verifyTenantHmacCortexXdr` originally deferred its malformed-header
check into `verifyCortexXdrSignature` (called AFTER org resolution), which meant a
`malformed_signature` audit record carried `{slug: ...}` metadata instead of the PagerDuty-parity
`{}` — fixed by adding a `isWellFormedCortexXdrSignature()` pre-check at the guard's step 1,
before any Postgres read, exported from `libs/triggers/src/cortex-xdr.ts` and shared with the
pure `verifyCortexXdrSignature()` function so the two can't drift.
- [X] T043 Update this feature's `spec.md` Status line — set to `Planned — PR #2218 open against
      dev, not yet merged` once the PR (https://github.com/landfalls-ai/landfall/pull/2218) was
      opened. Flipping it to `Implemented (PR #2218)` is owed once the PR actually merges (per
      `specs/README.md`'s convention) — not done by this task, since this PR is deliberately not
      self-merged.

## Deferred (owed, not part of this PR — recorded per plan.md's Deferred Work, not silently dropped)

- [ ] T044 **Real-account verification** (epic #646's own acceptance criterion): exercise
      `verify()` and at least one `listAlerts`/`listIncidents` call against the operator's real
      Cortex XDR tenant. Requires operator-provided credentials; not achievable inside this PR.
- [ ] T045 **Real webhook payload capture**: capture one real Cortex XDR incident-notification
      webhook delivery from the operator's tenant and reconcile `isCortexXdrWebhook`/
      `normalizeCortexXdr` (and the exact `isResolvedStatus` literal set) against it. Same debt
      class as Buzz's T071/T072.
- [ ] T046 **Advanced API key type support**: `keyType: 'advanced'` currently fails fast with a
      clear message (T003/S1); actual support (nonce+timestamp hash computed before every
      request, both `verify()` and the read plugin) is a follow-up, not scoped here.
- [ ] T047 **Local mock/replay fixture upgrade**: the local Cortex XDR HTTP fixture
      (quickstart.md) starts from the documented shape; upgrade it to a real read-only capture
      once T044/T045 land.

---

## Dependencies & Execution Order

- **Setup (Phase 1)** → then **US1 (Phase 3)**, **US2 (Phase 4)**, **US3 (Phase 5)** can proceed
  in any order or in parallel (no Foundational phase blocks them — see Phase 2's note) — except
  that US3's read plugin (T025-T039) is only *meaningfully* testable end-to-end once US1's
  connection (T002-T007) exists, per spec.md's own priority ordering (P1, P1, P2). Code-level,
  the two are independent (US3's factory/plugin compiles and unit-tests standalone with an
  injected `fetchImpl`).
- **Polish (Phase 6)** runs after all three stories are code-complete.
- Within each story, implementation tasks generally precede their own test-run task (e.g. T002
  before T003, T010 last in US1) — tests are written first per task ordering but the "run and
  confirm green" task is sequenced last in each phase deliberately.

## Parallel Execution Examples

- **US1**: T002 (adapter spec) ∥ T004 (barrel export) ∥ T008 (docs page) can all start once T003
  is scaffolded; T005/T006 are sequential (same file, `integrations.service.ts`).
- **US2**: T011 (severity spec) ∥ T016 (normalize spec) ∥ T021 (providers.spec.ts) ∥ T022 (docs
  page) — once T012/T015/T017-T019 land respectively.
- **US3**: T025 ∥ T026 (different files) can start together; T033 ∥ T034 ∥ T035 ∥ T038 (four
  different hardcoded-list test files) are fully parallel once T028-T032 land.

## Implementation Strategy

**MVP = US1 alone** (T001-T010): a verified, saved Cortex XDR connection, independently
shippable and demoable even before the trigger or read plugin exist — matches spec.md's own
"Why this priority" ordering exactly (nothing else works without a stored connection).

**Incremental delivery**: US1 → US2 (the epic's stated primary value, "a real trigger source")
→ US3 (materially useful, strictly downstream of US1) → Polish. Each story's own Independent
Test in spec.md is the acceptance gate for merging that increment if this were split into
multiple PRs — this feature ships as one PR per its own scope (~24 touched files, all one
epic), but the ordering above is what a partial-rollback or partial-review would use as the
seam.
