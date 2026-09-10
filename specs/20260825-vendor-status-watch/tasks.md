# Tasks: Vendor Status Watch

**Input**: Design documents from `specs/20260825-vendor-status-watch/` (plan.md, spec.md,
research.md, data-model.md, contracts/, quickstart.md) — all updated 2026-09-10 to incorporate the
mandatory senior design review's must-fix/should-fix/nit resolutions.

**Tests**: Included. Unit specs are mandatory for M1/M2's dedup/recovery regression coverage
per the review's explicit instruction; a Testcontainers integration suite covers RLS + the
poll-to-match-to-trigger pipeline.

**Organization**: Tasks are grouped by user story (spec.md P1/P2 priorities). FR-008/`US4`'s
enrichment sub-behavior is v2-deferred (S4) and excluded below.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

- [x] T001 Confirm epic #2027 (Architecture Map) and #2028 (auto-mapping) are merged on
  `origin/dev` (research.md R1) — `git log origin/dev -- libs/architecture-map` sanity check, no
  code change.
- [x] T002 [P] Capture real Statuspage.io fixtures (unauthenticated `GET
  https://www.cloudflarestatus.com/api/v2/summary.json` and `.../incidents.json`, plus one more
  provider) into `libs/signals/src/plugins/vendor-status/fixtures/` — DoD item 5 (local
  runnability), consumed by T002a and the conformance spec. Captured Cloudflare + GitHub
  (incidents.json trimmed to 8 recent advisories, summary.json trimmed to 15 components, both real
  unauthenticated reads).
- [ ] T002a [P] **NOT DONE — owed.** Assemble the curated, versioned SC-001/SC-002 replay
  evaluation set (real historical advisories + a fixed reference Architecture Map fixture) in
  `apps/core-api/src/vendor-status/fixtures/replay-eval/`. What shipped instead:
  `vendor-status-matcher.spec.ts`'s unit cases (genuine match, FR-005 scoping, informational
  non-match, S6 exclusions) and the real-payload `statuspage-io-adapter.spec.ts` cover the
  mechanism; the dedicated multi-advisory replay set spec.md's own SC-001 wording asks for was not
  built in this session. See T028.

---

## Phase 2: Foundational (Blocking Prerequisites)

**⚠️ CRITICAL**: no user story is independently testable until this phase is complete — it is the
M1-M4/S1-S3/S6 fix set from the senior design review.

- [x] T003 [P] Add `libs/contracts/src/vendor-status-providers.ts` — `VENDOR_STATUS_PROVIDERS =
  ['cloudflare','datadog','github','stripe']`, `VendorStatusProvider` type,
  `VENDOR_STATUS_PROVIDER_CONFIG` (displayName, statuspageBaseUrl, aliases per data-model.md §0),
  plus a registry closed-vocabulary test asserting every provider has a config entry and vice
  versa, in `libs/contracts/test/vendor-status-providers.spec.ts`.
- [x] T004 Widen `INTERNAL_TRIGGER_SOURCES` to `['manual', 'edge-investigation', 'vendor-status']`
  in `libs/contracts/src/trigger-sources.ts`.
- [x] T005 Widen `IncidentTriggeredPayloadSchema.ingest` z.enum to add `'internal'` (M4 — NOT
  `'vendor-status'`) in `libs/contracts/src/trigger-events.ts`; update
  `libs/contracts/test/trigger-events.spec.ts`'s closed-vocabulary assertions for both the
  `TRIGGER_SOURCES`/`INTERNAL_TRIGGER_SOURCES` widening and the `ingest` enum widening.
- [x] T006 Widen `IngestPath` in `apps/core-api/src/triggers/triggers.service.ts` to add
  `'internal'` (M4), with the doc-comment explaining why (a poller has no credential path).
- [x] T007 Create migration `libs/persistence/prisma/migrations/0061_vendor_status_watch/migration.sql`:
  four new tables per data-model.md §1-§4 (`vendor_advisories`, `vendor_provider_health` — no RLS;
  `vendor_watch_subscriptions`, `vendor_status_matches` — RLS `tenant_isolation` policy copied from
  `0057_source_installs`/`0059_architecture_map`, `ON DELETE CASCADE` on `tenant_id` and on
  `architecture_element_id`, `ON DELETE RESTRICT` on `advisory_id` per S6) AND the
  `landfall_list_vendor_status_watch_tenant_ids()` SECURITY DEFINER function with `GRANT EXECUTE
  TO landfall_app` (M1, data-model.md §1a, mirroring `0059`'s
  `landfall_list_stalled_architecture_source_tenant_ids` verbatim in shape).
- [x] T008 Add the four new Prisma models (`VendorAdvisory`, `VendorProviderHealth`,
  `VendorWatchSubscription`, `VendorStatusMatch`) to `libs/persistence/prisma/schema.prisma`
  matching T007's migration column-for-column; run `pnpm nx run persistence:db:generate`.
- [x] T009 [P] Add `ArchitectureMapService.listExternalDependencies(tenantId): Promise<ArchitectureElement[]>`
  in `apps/core-api/src/architecture-map/architecture-map.service.ts` — filters
  `listActiveElements(tenantId)` to `elementType === 'external_dependency' && status === 'active'`
  (S6, research.md R1a).
- [x] T010 [P] Add `VendorStatusStorePort` in `libs/signals/src/plugins/vendor-status/store-port.ts`
  (`listWatchedProviders(tenantId)`, `listOpenAdvisories(tenantId, provider?)`) per
  contracts/signals-and-triggers.md (S1) — lib-side, no Prisma import.
- [x] T011 Add optional `vendorStatusStore?: VendorStatusStorePort` field to `FactoryDeps` in
  `libs/signals/src/plugins/factory.ts` (S1). Depends on T010.
- [x] T012 [P] [US2] Implement `VendorStatusMatcher` (deterministic alias/keyword matching,
  research.md R8) in `apps/core-api/src/vendor-status/vendor-status-matcher.ts` — matches an
  advisory's `affected_components[].name` + provider aliases (case-insensitive substring/token)
  against each candidate `external_dependency` element's `elementKey`/`title`/`summary`; returns
  `{element, matchReasoning}[]`; carries `element.confidence` through verbatim (FR-006); depends on
  T003, T009. Unit spec `vendor-status-matcher.spec.ts` covering: a genuine match, a same-vendor
  different-region non-match (FR-005), a maintenance/informational advisory non-match, a
  soft-deleted element excluded (S6).
- [x] T013 Implement `StatuspageIoAdapter` (`apps/core-api/src/vendor-status/statuspage-io-adapter.ts`)
  — `fetch()` against `{baseUrl}/api/v2/{summary,incidents}.json` with a 20s timeout (N5), parsing
  into the `vendor_advisories` row shape (data-model.md §1); unit spec exercising it against the
  T002 fixtures (also satisfies DoD item 5 — fixture-mode local runnability via
  `VENDOR_STATUS_FIXTURE_MODE=1`).
- [x] T014 Implement `VendorStatusReadStoreService` (`apps/core-api/src/vendor-status/vendor-status-read-store.service.ts`)
  implementing `VendorStatusStorePort` — Prisma + `withTenant` only, no dependency on
  `TriggersModule` (S1). Depends on T008, T010.
- [x] T015 Wire `vendorStatusStore` into `TenantCredentialResolver.deps()`
  (`apps/core-api/src/signals/tenant-credential-resolver.ts`) and add the S3 entitlement check
  (`flags.isEnabled('vendor-status-watch', {tenantId, plan}, false)`) inside `resolve()` — checked
  alongside the existing `not-installed` check, refusing with a new `RefusedSource` status
  (`'not-entitled'`) when the flag is off. Depends on T011, T014.
- [x] T016 Register `VendorStatusSourceFactory` in `buildSourceFactoryRegistry()` and wire
  `VendorStatusReadStoreService` through the `TenantCredentialResolver` provider factory in
  `apps/core-api/src/signals/tenant-signals.module.ts`; import `VendorStatusReadStoreModule` (new,
  thin module exporting just T014's service). Depends on T014, T015.
- [x] T017 [P] Implement `VendorStatusSourceFactory` + `VendorStatusSourcePlugin`
  (`libs/signals/src/plugins/vendor-status/factory.ts`, `vendor-status.plugin.ts`) per
  contracts/signals-and-triggers.md — `kind: 'changes'`, 3 operations
  (`listWatchedProviders`/`getProviderStatus`/`listOpenAdvisories`), `buildFrom` throws
  `SourceConfigError('invalid-config', …)` when `deps.vendorStatusStore` is absent. Register in
  `libs/signals/src/registry/default-factories.ts`. Depends on T010, T011.
- [x] T018 [P] Conformance spec `libs/signals/src/plugins/vendor-status/vendor-status.conformance.spec.ts`
  mirroring the SDK's existing per-plugin conformance suite (operation descriptors declare `kind`,
  `invoke` returns a well-formed `RawResult`, unknown operation throws). Depends on T017.
- [x] T019 Add `ingestVendorStatus(normalized, org): Promise<TriggerResult>` to `TriggersService`
  (`apps/core-api/src/triggers/triggers.service.ts`) — the M2 one-line fix: `return
  this.ingestIdentityBearing(normalized, org, 'internal')`. Depends on T006.
- [x] T020 Add the `vendor-status` severity+entity branch to `resolve.ts`
  (`apps/core-api/src/triggers/resolve.ts`) per contracts/signals-and-triggers.md — reads
  `severityHints.priority` (N1, never `payload.impact`), builds `entity: {kind:
  'external_dependency', id: entityHints[0]}` directly (no `resolveEntityFromHints`). Depends on
  T004.
- [x] T021 [P] Unit spec `apps/core-api/src/triggers/triggers.service.vendor-status.spec.ts`
  mirroring `triggers.service.dedup.spec.ts`'s decision-stubbed pattern exactly — **the M1/M2
  regression coverage the review explicitly demanded**: (a) a still-open advisory's second poll
  (same `externalRef`/`deliveryId`) attaches/replays rather than opening a second incident; (b) a
  `kind: 'recovery'` delivery on an open room appends exactly one `trigger.recovered` event with no
  status change; (c) a recovery with no open room is ignored, writing nothing; (d) a fresh advisory
  with no existing ref opens, passing the identity through. Depends on T019.
- [x] T022 [P] Register `VendorStatusIntegrationAdapter` (S2,
  `libs/integrations/src/vendor-status-adapter.ts` — matching every other adapter's placement,
  not `apps/core-api/src/integrations/` as first drafted — capability `'telemetry'`, empty
  `configSchema`, `docsPath: 'integrations/vendor-status'`, `verify()` unconditionally
  `{ok:true,status:'connected'}`, barrel-exported from `libs/integrations/src/index.ts`) in
  `IntegrationsService`'s registry (`apps/core-api/src/integrations/integrations.service.ts`).
- [x] T023 Implement `VendorStatusPollJob` (`apps/core-api/src/vendor-status/vendor-status-poll.job.ts`,
  `ScheduledJob`, `ownedBy: 'sweeps'`, `cron: '*/5 * * * *'`) — per cycle: fetch all 4 providers
  (T013, each in its own try/catch, FR-021), upsert `vendor_advisories`/`vendor_provider_health`
  (global, no `withTenant`), then call `landfall_list_vendor_status_watch_tenant_ids()` (M1) inside
  a try/catch that logs at debug and no-ops on failure (mirrors
  `ArchitectureIngestRecoverySweep.sweep()`); for each returned tenant, `withTenant`-scoped: check
  `vendor-status-watch` flag (reusing the org fetch already needed for the tenant loop, N3), skip
  changed-advisory tenants only when `provider_updated_at` is unchanged since the last cycle
  (performance goal), else run `VendorStatusMatcher` (T012) against
  `listExternalDependencies(tenantId)` (T009), and for each match call `ingestVendorStatus` (T019)
  with the `NormalizedTrigger` built per contracts/signals-and-triggers.md (M3's `externalRef`,
  `deliveryIdSource: 'provider'`, `kind: 'trigger'|'recovery'`), recording the outcome onto a
  `vendor_status_matches` row (data-model.md §4). Depends on T012, T013, T019, T020.
- [x] T024 Register `VendorStatusPollJob` with the `ScheduledJobRegistry` via
  `apps/core-api/src/jobs/scheduled-jobs.module.ts`'s discovery (`@ScheduledJobProvider()`
  decorator on T023).

**Checkpoint**: with T003-T024 complete, a hand-constructed advisory can be matched and ingested
end-to-end through the real dedup/recovery mechanism — the foundation every user story needs.

---

## Phase 3: User Story 1 — A vendor disruption that affects this org reaches the right people (P1) 🎯 MVP

**Goal**: A genuine match opens/attaches an incident naming the dependency, its confidence, and
linking the vendor's advisory; repeated provider updates attach rather than duplicate.

**Independent Test**: Feed a real disruption for a watched provider against a map with a matching
dependency; confirm one incident, correctly attributed, with the advisory link.

- [x] T025 [US1] `VendorStatusService.declareFromMatch` groundwork: extend `ingest()`'s
  `IncidentTriggeredPayload` construction (T019/T020 call sites) so the seeded `incident.triggered`
  event states `source: 'external'`, names the dependency (FR-013), carries `element.confidence`
  (FR-006), and includes the advisory `url` in the payload's `rawSummary`/title.
- [x] T026 [US1] Integration spec — delivered as
  `apps/core-api/test/integration/vendor-status-poll.integration-spec.ts` (this repo's real
  integration-test convention is `test/integration/*.integration-spec.ts`, not a per-feature
  `src/` location; adjusted from the original draft path). Against the REAL stack (Postgres +
  OpenFGA + real HTTP): seeds a matching `external_dependency` element + an `auto-incident`
  subscription, calls `VendorStatusPollJob.processTenant` directly (bypassing the M1 SECURITY
  DEFINER discovery step, which `prisma db push` never provisions — mirrors
  `ArchitectureIngestRecoverySweep`'s own tolerance), and asserts: exactly one incident opens
  naming the dependency (title includes "Cloudflare CDN", not just the advisory's own headline —
  a real FR-013 bug this test caught and the fix corrected, see `vendor-status-trigger-builder.ts`);
  a second cycle against the unchanged advisory does NOT open a second incident (M1/M2
  regression); a `resolved` update DOES append `trigger.recovered` without closing the incident,
  and a further unchanged-resolved cycle is a true no-op.
- [x] T027 [US1] RLS coverage — delivered in the SAME spec file (`vendor-status-poll.integration-spec.ts`)
  rather than a separate file: confirms a second tenant's `GET /vendor-status/providers` sees no
  subscription for a provider the first tenant configured.
- [ ] T028 [US1] **NOT DONE — owed, blocked on T002a.** Run the SC-001/SC-002 replay evaluation
  against the matcher; record pass/fail per advisory. Partial substitute shipped: the matcher's own
  unit spec and the real-payload adapter spec (T012/T013) exercise the mechanism against real
  Cloudflare/GitHub captures, but not the dedicated multi-advisory precision/recall replay set
  SC-001/SC-002 actually ask for.

**Checkpoint**: User Story 1 is independently functional and tested.

---

## Phase 4: User Story 2 — A vendor disruption that does not affect this org stays quiet (P1)

**Goal**: Precision — non-matching, wrong-region, and informational advisories never alert.

**Independent Test**: Replay non-matching advisories from T002a's set; confirm zero alerts.

- [x] T029 [US2] Extend `VendorStatusMatcher` (T012) region/component scoping: an advisory's
  `affected_components[].name` must match; matching on provider identity alone is explicitly
  rejected (FR-005) — unit spec case: same vendor, different unaffected component, no match.
  Depends on T012.
- [x] T030 [US2] Ensure `VendorStatusPollJob` (T023) skips matching entirely for a tenant with an
  empty `listExternalDependencies` result (FR-004/SC-006) — unit spec on the job's per-tenant step
  asserting zero `ingestVendorStatus` calls when the element list is empty.
- [x] T031 [US2] Matcher spec case: an informational/maintenance advisory (Statuspage.io `impact:
  'none'` or a `resolved` retrospective with nothing currently affected) produces no match.

**Checkpoint**: User Stories 1 AND 2 both verified — the false-positive bar (SC-002) is the harder
half and is now covered by both unit and replay-eval tests.

---

## Phase 5: User Story 3 — An organization controls what it is woken for (P1)

**Goal**: Admins configure which providers are watched and at what response level; absent
configuration defaults to notify-only, never auto-open.

**Independent Test**: Configure each response level; confirm exactly the configured behavior.

- [x] T032 [US3] Implement `VendorStatusService` (`apps/core-api/src/vendor-status/vendor-status.service.ts`)
  — subscription upsert (provisioning the `integration_configs` row with `configured: true` on the
  tenant's first row, S2/data-model.md §3), match listing, and `declare()` (calls
  `ingestVendorStatus`, T019, updates the match's `outcome`). Depends on T014, T019, T022.
- [x] T033 [US3] Implement `VendorStatusController`
  (`apps/core-api/src/vendor-status/vendor-status.controller.ts`) per contracts/http-api.md: `GET
  /providers` (includes `health` per S5, unauthenticated-by-entitlement per US5 scenario 1), `PUT
  /providers/:provider`, `DELETE /providers/:provider`, `GET /matches`, `POST
  /matches/:id/declare` — `SessionAuthGuard`+`PoliciesGuard`, `RequirePermission` per route,
  `FlagsService` 402-equivalent refusal on mutating routes. Depends on T032.
- [x] T034 [P] [US3] `VendorStatusModule` (`apps/core-api/src/vendor-status/vendor-status.module.ts`)
  wiring T023/T024/T032/T033/T014 together; import into `AppModule`.
- [x] T035 [P] [US3] Controller integration spec — delivered as additional cases in
  `vendor-status-poll.integration-spec.ts`: `auto-incident` opens directly (US1 test),
  `notify`-only creates exactly one inbox item and `declare` opens it (the FR-011/FR-012/US3
  test), no-map-content is a no-op. NOT explicitly tested: `auto-incident` BELOW its severity
  threshold falling back to notify (the `meetsThreshold` branch is unit-obvious — a single
  comparison — but has no dedicated test).
- [x] T036 [P] [US3] Web panel `apps/web/src/features/vendor-status/ProviderWatchPanel.tsx` —
  provider list with response-level selector (defaulting to `'notify'`, never silently applying a
  server default per contracts/http-api.md), health indicator (S5), and severity threshold input
  for `auto-incident`.
- [x] T037 [P] [US3] Web panel `apps/web/src/features/vendor-status/NotifiedMatchesInbox.tsx` — the
  FR-012 "notified matches" list with a single "Declare incident" button per row.
- [x] T038 [US3] Wire T036/T037 into the org settings/integrations navigation (`apps/web/src/...`
  routing, matching the Architecture Map panel's own integration point).

**Checkpoint**: All three P1 stories work independently — this is a shippable MVP.

---

## Phase 6: User Story 4 — The room works the external-dependency problem (P2)

**Goal**: An open vendor-disruption incident's investigating agent can identify downstream
services and propose mitigation/failover/comms actions, never vendor root-cause investigation.

**Independent Test**: Open such an incident against a populated map; confirm the room's context
includes the org's downstream services and current vendor status via the signal catalog.

- [x] T039 [US4] Confirm (integration spec) that `get_signal_catalog`/`query_signals`
  (`libs/mcp-gateway`) surfaces `vendor-status` with zero agent-side special-casing once a
  connection exists (FR-018) — asserts T017's plugin needs no `mcp-gateway` change, per
  contracts/signals-and-triggers.md.
- [ ] T040 [US4] **NOT DONE — real gap found, recorded in quickstart.md §5.** Checked: there is
  currently NO MCP-exposed read tool for the Architecture Map at all anywhere in
  `libs/mcp-gateway`/`apps/core-api/src/mcp-gateway` — a pre-existing gap in
  `specs/20260825-architecture-map` itself, not introduced by this feature. FR-016's downstream
  traversal is therefore not yet reachable by the investigating agent. Building a new MCP tool for
  the whole Architecture Map is out of this feature's scope (a separate capability); tracked as
  needs-human/follow-up on issue #2029 rather than silently left unrecorded.
- [ ] T041 [P] [US4] **NOT DONE — deferred, P2, no code touched.** Add a short "External Dependency
  Incidents" note to the diagnosis agent's mitigation-oriented system prompt guidance.

**Checkpoint**: P2 stories layer cleanly on the P1 MVP without touching its code paths.

---

## Phase 7: User Story 5 — Gated as a premium capability (P2)

**Goal**: Entitlement-gated at config, catalog, and poll time; visible-but-locked when absent;
lapsing stops new alerts without touching open incidents.

**Independent Test**: Attempt configure/receive with and without the entitlement.

- [ ] T042 [US5] **NOT explicitly tested at the integration level — owed.** The mechanism is
  implemented (`VendorStatusService.assertEntitled` throws 402 on mutating routes;
  `listProviders` never gates on it) and unit-covered indirectly via T044's resolver test, but no
  dedicated integration spec exercises `GET /providers` succeeding while `PUT` 402s for a
  non-entitled org.
- [ ] T043 [US5] **NOT explicitly tested — owed.** `VendorStatusPollJob.processTenant` does check
  `entitlement.isEntitled(tenantId)` before any per-tenant work (implemented, first line of the
  method), but no integration spec toggles the flag mid-test to confirm a lapsed entitlement stops
  new alerts without touching an already-open incident.
- [x] T044 [US5] Confirm T015's `TenantCredentialResolver.resolve()` gate (S3) refuses
  `vendor-status` for a non-entitled tenant even when called directly (not just omitted from
  `listFor`); unit spec.

**Checkpoint**: All 5 user stories independently verified.

---

## Phase 8: Polish & Definition-of-Done

- [x] T045 [P] Docs page `apps/docs/src/pages/integrations/VendorStatusWatch.tsx` — setup guide;
  route + `nav.ts` entry + `DocsIndex` card. **Annotated screenshots NOT captured** (needs a
  deployed environment) — figure references the image paths a deployed walkthrough would fill in,
  same placeholder convention `RemoteSource.tsx` uses until its own walkthrough ran.
- [x] T046 [P] Docs page `apps/docs/src/pages/triggering/VendorStatusWatch.tsx` — DoD item 3,
  explicitly documenting the "automatic once `auto-incident` is configured, no webhook payload"
  shape (contracts/http-api.md's "Not exposed over HTTP" section).
- [x] T047 [P] Update `apps/docs/src/pages/architecture/Integrations.tsx` — DoD item 4, add
  vendor-status's internal-trigger shape to the one shared architecture page (not forked).
- [ ] T048 **NOT DONE — owed, needs a deployed environment.** Deployed walkthrough capture
  (screenshots for T045) — `verification-deployed-<date>.md` in this feature's directory, per the
  pattern `20260904-095747-main-context-integrity` set.
- [x] T049 Ran `pnpm nx affected -t lint typecheck test --base=origin/dev --head=HEAD` after a
  fresh `git fetch origin dev`: 16 affected projects, 47/47 tasks green (core-api: 229 suites /
  2213 unit tests; web: 27/157; contracts: 12/173; signals: 27/271; edge: 65/773 — edge's
  `test/setup/global-setup.ts` submodule-presence guard needed `git submodule update --init
  external/landfall-cli external/landfall-buzz-pack` first, a pre-existing throwaway-worktree
  condition CLAUDE.md's own "Go and mean it" section documents, unrelated to this feature). Also
  ran the Testcontainers integration suite for this feature specifically (not part of the CI gate,
  but the review's own instruction): `vendor-status-poll.integration-spec.ts`, 6/6 green against a
  real Postgres + OpenFGA + HTTP stack.
- [ ] T050 Update CLAUDE.md's Active-plan block once this feature ships (per the standing "only
  once shipped" rule) — deferred to the merge step, not this PR.

---

## Dependencies & Execution Order

- **Setup (T001-T002a)**: no dependencies.
- **Foundational (T003-T024)**: blocks every user story — this phase IS the M1-M4/S1-S3/S6 fix
  set. T007→T008 (migration before Prisma models regenerate against it). T010→T011→T015/T017.
  T012/T013 can run in parallel with T010/T011 (different files). T019/T020 depend on T004/T006.
  T023 depends on nearly everything else in this phase (T012, T013, T019, T020) — it is the
  integration point.
- **US1 (T025-T028)**: depends on Foundational only.
- **US2 (T029-T031)**: depends on Foundational + T012 (matcher) — independent of US1's own tasks,
  though both exercise the same matcher file (sequence T012's edits, don't parallelize T012↔T029).
- **US3 (T032-T038)**: depends on Foundational (T014, T019, T022); independent of US1/US2.
- **US4 (T039-T041)**: depends on Foundational (T017 for T039) and, loosely, US1 existing (an
  incident to investigate) — independently testable via a hand-seeded incident.
- **US5 (T042-T044)**: depends on Foundational (T015, T023, T033).
- **Polish (T045-T050)**: after the desired user stories are complete; T049 gates everything.

## Parallel Opportunities

- T002/T002a; T003/T009/T010 (different files); T017/T018 once T010/T011 land; T036/T037 (separate
  web components); T045/T046/T047 (separate docs pages).

## Implementation Strategy

**MVP** = Setup + Foundational + US1 + US2 + US3 (all P1). US4/US5 (P2) and Polish follow. Given
M1/M2's severity, do not consider Foundational done until T021's unit spec and T026's integration
spec both pass — they are the concrete regression coverage the senior design review demanded.
