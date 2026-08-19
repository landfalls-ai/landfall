# Tasks: Sentry Integration

**Input**: Design documents from `specs/20260819-121117-sentry-integration/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md (all present)

**Tests**: Included — this repo's binding testing convention (CLAUDE.md) requires real pass counts
in this file before the feature is considered done, and plan.md's Testing section names three
required new spec files plus one promoted-to-required direct unit test.

**Organization**: Grouped by user story (spec.md priorities). Every task cites the exact file and,
where useful, the exact research.md/plan.md wiring-point number it implements.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no unresolved dependency)
- **[Story]**: US1 (connection adapter), US2 (trigger source), US3 (read plugin), US4 (docs)
- No new dependencies, no new database migration, no new top-level project (plan.md Structure Decision)

---

## Phase 1: Setup

**Purpose**: Project initialization.

No setup tasks. This feature adds no new dependency, no new package, no new deployable, and needs no
scaffolding beyond what already exists — confirmed in `research.md` Decision 1 (no `Capability` union
widening needed) and Decision 9 (no migration). Proceed directly to user story phases.

---

## Phase 2: Foundational

**Purpose**: Blocking prerequisites shared by more than one user story.

No cross-story foundational work is required — every wiring point in `research.md`'s 29-row index
belongs to exactly one user story's phase below, and the three stories' file sets do not overlap
(confirmed by `plan.md`'s Project Structure). Proceed directly to Phase 3.

---

## Phase 3: User Story 1 — Connect Sentry with a verified credential (Priority: P1)

**Goal**: An org admin can add a Sentry connection (auth token, org slug, optional project
slug/apiBase) that is verified against Sentry's real API before being stored as connected, and never
partially saved on a failed verify.

**Independent Test** (spec.md): add a connection with a valid token (200 response) and an invalid one
(401/404) via the injected-fetch adapter test; confirm `connected` only in the first case, `failed`
in the second, never partially saved in between.

- [X] T001 [P] [US1] Create `SentryIntegrationAdapter` in `libs/integrations/src/sentry-adapter.ts` — `id: 'sentry'`, `name: 'Sentry'`, `capabilities: ['telemetry']`, `docsPath: 'integrations/sentry'`, `configSchema` (`authToken` secret required, `orgSlug` text required, `projectSlug` text optional, `apiBase` url optional), and `verify(config, ctx)` calling `GET {apiBase||'https://sentry.io'}/api/0/organizations/{orgSlug}/?detailed=0` with `Authorization: Bearer {authToken}` via `ctx.fetchImpl ?? globalThis.fetch`, mapped per `contracts/sentry-connection-lifecycle.md`'s response table. Model field-for-field on `libs/integrations/src/coralogix-adapter.ts` (research.md Decision 1).
- [X] T002 [US1] Export the new adapter: add `export * from './sentry-adapter';` to `libs/integrations/src/index.ts` (research wiring point 2).
- [X] T003 [US1] Wire registration in `apps/core-api/src/integrations/integrations.service.ts` (research wiring points 3-5, depends on T001): (a) import `SentryIntegrationAdapter`; (b) add `.register(new SentryIntegrationAdapter())` to the constructor's `new`-in-chain registry group (alongside Datadog/Coralogix, NOT the DI-injected AWS/GitHub group); (c) add `'sentry'` to the `VERIFY_BEFORE_SAVE` set — load-bearing for FR-002/FR-003, do not skip. **Do NOT add `'sentry'` to the separate `SINGLE_CONNECTION_PROVIDERS` set** (it must continue to contain only `'datadog'`) — Sentry is deliberately multi-connection-capable (plan.md Decision 5 / spec.md Key Entities); this is easy to add by habit when working right next to Datadog's lines, so it is called out here explicitly.
- [X] T004 [P] [US1] Write `libs/integrations/test/sentry-adapter.spec.ts`, mirroring `libs/integrations/test/coralogix-adapter.spec.ts`'s `fetchReturning()` pattern (depends on T001). Cover: capability + configSchema field types/secret marking; `connected` on 200; `failed` (with detail) on 401, 404, 500, missing `authToken`, missing `orgSlug`, and a rejecting `fetchImpl` (network/timeout).

**Checkpoint**: User Story 1 is independently complete and testable here — an org can connect and verify Sentry, with no dependency on US2/US3.

---

## Phase 4: User Story 2 — Open an incident from a Sentry alert (Priority: P1)

**Goal**: A Sentry issue-alert webhook posted to the existing shared `POST /triggers` endpoint opens
a real incident through the existing normalization/severity pipeline, with correct provenance
(`source: sentry`, never a false `cloudwatch` severity basis), and zero change to existing
Datadog/CloudWatch/Coralogix recognition.

**Independent Test** (spec.md): POST a fixture Sentry issue-alert webhook body to the trigger-ingest
endpoint; assert a new incident with `source: sentry`, a derived title, and the raw payload preserved
— independent of whether a live Sentry connection exists.

- [X] T005 [P] [US2] Add `'sentry'` to `TriggerSourceSchema` in `libs/contracts/src/trigger-events.ts` (after the `'github'` member, ~line 86), with a doc comment in the same voice as the `'coralogix'`/`'github'` entries. Purely additive — every prior `incident.triggered` payload still validates (research wiring point 6).
- [X] T006 [P] [US2] Create `sentrySeverity(nativeSeverity)` in new file `libs/triggers/src/sentry.ts`, mirroring `githubSeverity` (`libs/triggers/src/github.ts:114-135`): `fatal→SEV-1`, `error→SEV-2`, `warning|info|debug|absent|unknown→SEV-3` (floor), `basis: \`sentry level=${normalized}\``. Export it from `libs/triggers/src/index.ts` (`export * from './sentry';`) (research wiring points 10-11).
- [X] T007 [US2] Add a `// --- Sentry ---` section to `apps/core-api/src/triggers/normalize.ts` (after the existing Coralogix section, end of file) containing `isSentryWebhook(body)` and `normalizeSentry(body)`, plus insert the dispatch branch `if (isSentryWebhook(body)) { return normalizeSentry(body); }` in `normalizeAutomated` as the fourth branch — checked LAST, after Coralogix, before the 422 throw (update the throw's message to name Sentry too); extend the file's "ORDER IS PART OF THE CONTRACT" doc block. Discriminator accepts BOTH the current Integration-Platform shape (`data.event.event_id` + `issue_id`/`issue_url`) and the legacy WebHooks shape (top-level `event.event_id` + `project_slug`), per `contracts/sentry-incident-trigger.md` and `data-model.md` §2. `normalizeSentry` maps fields per `data-model.md` §3, reusing the file's own existing `toIsoInstant`/`fromEpoch` for the timestamp chain `data.event.timestamp → event.timestamp → event.datetime → receipt time`, and produces `entityHints` of `service:<slug>` when a slug is present or a non-resolving `project:<numeric-id>` hint otherwise (never fabricated). `rawPayload` is the full, unredacted body. Depends on T005 for `TriggerSource` typing.
- [X] T008 [US2] Add a `trigger.source === 'sentry'` arm to `resolveSeverity` in `apps/core-api/src/triggers/resolve.ts`, inserted after the `github` arm and before the `datadog` arm, delegating to `sentrySeverity()`. **This is the single highest-risk item in this feature** — omitting it silently stamps a Sentry incident with the false `basis: "cloudwatch state=ALARM"` provenance string (this file's own comments record this exact bug class caught four times already: `edge-investigation`, `opsgenie`, `coralogix`, `github`). Depends on T006.
- [X] T009 [P] [US2] Write `libs/triggers/test/sentry.spec.ts` — a direct table test for `sentrySeverity()` covering every documented level plus the unknown-value floor. **Required, not optional** (promoted by senior design review, since this is the pure function backing T008). Depends on T006.
- [X] T010 [P] [US2] Write `apps/core-api/src/triggers/normalize-sentry.spec.ts`, mirroring `normalize-coralogix.spec.ts`'s four `describe` blocks: (1) field mapping from a realistic Integration-Platform fixture AND a legacy-shape fixture, including `occurredAt` parsed correctly from the float-epoch and from a `datetime` string; (2) discriminator narrowness — near-miss bodies (bare `data`, bare `event_id`, bare `installation`) still 422; (3) pre-existing branches unchanged (SC-002) — CloudWatch/Datadog/Coralogix fixtures, including ones carrying an incidentally Sentry-ish field, still resolve to their own source; (4) severity provenance — `resolveTrigger(normalizeAutomated(sentryFixture))` asserts `severityBasis` matches `/^sentry /` and does NOT contain `cloudwatch` (this is the regression test for T008). Depends on T007, T008.

**Checkpoint**: User Story 2 is independently complete and testable — Sentry incidents open correctly with honest provenance, with no dependency on US1's UI or US3's read plugin.

---

## Phase 5: User Story 3 — Investigator agent reads Sentry issues and events (Priority: P2)

**Goal**: Once an org has a connected Sentry adapter, the investigator agent can discover and call
`sentry`'s two read operations through the existing dynamic signal-catalog mechanism, with zero
Sentry-specific code in the agent itself, returning Sentry's raw response verbatim.

**Independent Test** (spec.md): register the plugin for an org with a connected Sentry adapter, call
the catalog discovery operation, confirm `sentry` appears with its operations with no agent-file
change, then invoke each operation against a fixture response and confirm it returns verbatim.

- [X] T011 [P] [US3] Create `SentryPlugin`/`SentryPluginConfig` in new file `libs/signals/src/plugins/sentry/sentry.plugin.ts`, modelled on `libs/signals/src/plugins/coralogix/coralogix.plugin.ts` (plain `fetch` + bearer token). `operations()` returns `listIssues` (`GET {apiBase}/api/0/projects/{orgSlug}/{projectSlug}/issues/`, params per `data-model.md` §6) and `listIssueEvents` (`GET {apiBase}/api/0/organizations/{orgSlug}/issues/{issueId}/events/`, params per `data-model.md` §6). `invoke()` returns `rawResult('sentry', operation, params, <verbatim JSON>)`; a non-2xx response throws `Error('Sentry HTTP <status> for <path>')`. `dispatch()` contains only `GET`s (FR-011).
- [X] T012 [US3] Export from `libs/signals/src/plugins/index.ts`: `export { SentryPlugin, type SentryPluginConfig } from './sentry/sentry.plugin';`. Depends on T011.
- [X] T013 [US3] Wire `libs/signals/src/proxy/proxy.ts` (depends on T011): import `SentryPlugin`/`SentryPluginConfig`; add `sentry?: SentryPluginConfig;` to `SignalsProxyConfig`; add `if (config.sentry) registry.register(new SentryPlugin(config.sentry));` to `createPluginRegistry()`. The `if (config.X)` guard is what keeps Sentry unoffered when unconfigured (FR-013).
- [X] T014 [US3] Wire `apps/core-api/src/signals/tenant-credential-resolver.ts` (depends on T013): (a) add `sentry: 'sentry'` to `SOURCE_TO_INTEGRATION`; (b) add an exported `sentryApiBase(config)` helper mirroring `datadogApiBase`/`coralogixApiBase` (override-wins, trailing-slash strip, default `https://sentry.io`); (c) add a `source === 'sentry'` arm to `buildRegistry()` (after the `github` arm), reading `authToken`/`orgSlug`/`projectSlug` from the merged `nonSecrets`+`secrets` config, refusing with a named reason when `authToken` or `orgSlug` is missing, else returning `createPluginRegistry({ sentry: { apiBase: sentryApiBase(config), authToken, orgSlug, ...(projectSlug && { defaultProjectSlug: projectSlug }) } })`.
- [X] T015 [P] [US3] Write `libs/signals/test/sentry.plugin.spec.ts`, mirroring `libs/signals/test/github.plugin.spec.ts`'s `jsonResponse()`/captured-URL pattern (depends on T011). Cover: `operations()` returns exactly `['listIssues', 'listIssueEvents']`; each operation's captured URL matches the documented Sentry path exactly; the response body is returned verbatim as `result.raw`; a non-2xx throws with the status in the message; an unknown operation throws.
- [X] T016 [P] [US3] Write a structural discovery test (new or appended to an existing `tenant-credential-resolver` spec file) proving SC-004: build a `TenantCredentialResolver` over an in-memory `ConfigStore` seeded with a `sentry` connection and assert `configuredConnections()`/`listFor()` include a `sentry` entry — with no file under `libs/diagnosis-agent/**` touched by this feature. Depends on T014.

**Checkpoint**: User Story 3 is independently complete and testable — the read plugin works and is dynamically discoverable, with no dependency on US1's UI flow or US2's trigger path.

---

## Phase 6: User Story 4 — Docs guide + architecture page (Priority: P3)

**Goal**: A public setup guide, a public triggering guide, and the shared Integrations Architecture
page all describe Sentry, satisfying constitution v1.2.0's Integration-requirements gate items 1, 3
(docs half), and 4.

**Independent Test** (spec.md): build the docs site; confirm the new guide renders at its route, is
linked from the integrations index and site nav, and the architecture page's rendered output
includes a Sentry-specific passage.

- [X] T017 [P] [US4] Create `apps/docs/src/pages/integrations/Sentry.tsx` exporting `SentryDoc()`, structured like `apps/docs/src/pages/integrations/Coralogix.tsx` (eyebrow → h1 → lead → flow diagram → "What you'll need" → numbered steps with placeholder `<figure>` screenshots using the established `Telegram.tsx`/`Opsgenie.tsx`/`Gcp.tsx` "Real screenshot pending" convention verbatim → troubleshooting callout → reference table). Document: creating a Sentry auth token, the org/project slug fields, the optional self-hosted `apiBase` override, verify-before-save behavior, the `?full=true`/PII note for `listIssueEvents` (spec Assumptions), and a "Triggering Landfall from Sentry" subsection heading linking to T018's page.
- [X] T018 [P] [US4] Create `apps/docs/src/pages/triggering/Sentry.tsx` exporting `SentryTriggeringDoc()`, structured like `apps/docs/src/pages/triggering/Github.tsx`/`apps/docs/src/pages/integrations/AlertWebhooks.tsx`: minting the ingest token, the exact webhook body Sentry sends (both shapes), a field-mapping table, worked `curl` examples, a troubleshooting table (401/422/no-service-attached), and the legacy-plugin-vs-Internal-Integration diagnostic note (no `Sentry-Hook-Signature` header ⇒ legacy plugin).
- [X] T019 [US4] Add two entries to `apps/docs/src/nav.ts` `PAGES`: `{ path: '/integrations/sentry', label: 'Sentry', section: 'Integrations', ... }` (after the GitHub entry) and `{ path: '/triggering/sentry', label: 'Sentry', section: 'Triggering integrations', ... }` (after `/triggering/github`). No `SECTIONS` change needed. Depends on T017, T018.
- [X] T020 [US4] Add two imports and two `ROUTES` map entries to `apps/docs/src/App.tsx` (`'/integrations/sentry': () => <SentryDoc />`, `'/triggering/sentry': () => <SentryTriggeringDoc />`) — keys must match `nav.ts` paths exactly. Depends on T017, T018.
- [X] T021 [US4] Add two `doc-card` entries to `apps/docs/src/pages/DocsIndex.tsx`'s card grid, mirroring the GitHub cards' shape. Depends on T017, T018.
- [X] T022 [US4] Update `apps/docs/src/pages/architecture/Integrations.tsx` (do not fork it — FR-016): add Sentry to the `p.lead` provider list; add one `<tr>` to the summary table's `<tbody>` after the GitHub row (`Sentry` / `Per-tenant auth token (org + optional project slug)` / `Yes` / `Yes — issue-alert webhook`); add one clause to the `#incident-triggering` section noting that shared-`POST /triggers` sources (Sentry included) authenticate by per-tenant ingest token rather than the signature-verified family the rest of that section describes, so the page stays accurate.

**Checkpoint**: All four user stories are independently complete. Constitution v1.2.0 Integration-requirements gate items 1/3/4 (docs) are satisfied; item 2 (dynamic agent access) was satisfied structurally in Phase 5.

---

## Phase 7: Polish & Cross-Cutting

**Purpose**: Small, cosmetic wiring points that don't block any single story's independent test but complete the feature end-to-end (senior design review must-fix #1).

- [X] T023 [P] Add `sentry: { label: 'Sentry', glyph: 'SEN' }` to `KNOWN_SOURCES` in `apps/web/src/lib/sourceMeta.ts` (consumed by `SourceBadge` for chat/widget provenance badges). Degrades gracefully without this task, but do it for a correctly-labeled badge instead of a bare monogram.
- [X] T024 [P] Add `sentry: 'Sentry'` to `ALERT_SOURCE_LABELS` in `apps/web/src/lib/alertSourceLabel.ts` (consumed by the incident list/tile). Degrades gracefully without this task, but do it for a correctly-cased label instead of the raw `sentry` string.
- [X] T025 Run the full affected test suites (`libs/integrations`, `libs/triggers`, `libs/signals`, `apps/core-api`) and monorepo `typecheck`; run `pnpm nx run docs:build` (vite build → SSR build → prerender → sitemap) to confirm the new docs pages/routes are genuinely clean. Record real pass counts in this file's own completion note (per CLAUDE.md's binding "paste real pass counts" convention) — do not report a task done without having actually run it.

---

## Dependencies & Execution Order

- **US1 (Phase 3)**: T001 → T002 → T003; T004 depends on T001. No dependency on US2/US3/US4.
- **US2 (Phase 4)**: T005 and T006 are independent of each other and of US1; T007 depends on T005; T008 depends on T006; T009 depends on T006; T010 depends on T007 and T008. No dependency on US1/US3.
- **US3 (Phase 5)**: T011 independent of US1/US2; T012 depends on T011; T013 depends on T011; T014 depends on T013; T015 depends on T011; T016 depends on T014. No dependency on US1/US2 code, though a real end-to-end demo needs a US1-created connection to exist.
- **US4 (Phase 6)**: T017/T018 independent of US1/US2/US3 code (the guide can be written and reviewed before the backend lands); T019/T020/T021 depend on both T017 and T018; T022 is independent of T017-T021.
- **Phase 7**: T023/T024 are independent of everything else; T025 depends on all prior phases being code-complete.

**Suggested MVP scope**: User Story 1 alone (Phase 3) is a deployable increment — an org can connect
and verify Sentry, even before a trigger or read path exists. User Stories 1+2 together are the
epic's primary incident-response value. All four stories are required for constitution v1.2.0
compliance before this feature is Done.

## Parallel Execution Examples

- Within Phase 3: T001 and T004 can start together once T001's shape is agreed (T004 literally needs T001's exports, so in practice T001 → T004 sequentially, but T001 has no other parallel blocker).
- Across phases: **T001 (US1), T005+T006 (US2), and T011 (US3) can all start in parallel** — they touch entirely disjoint files (`sentry-adapter.ts`, `trigger-events.ts`+`sentry.ts`, `sentry.plugin.ts`) and none depends on another story's output.
- T017 and T018 (US4 docs pages) can be written in parallel with any backend phase — they only need the design artifacts (`data-model.md`, `contracts/`), not the implemented code.
- T023 and T024 (Phase 7) can run any time after nothing (they touch pre-existing files unrelated to every other task) — could even run first, though logically they read better as a finishing pass.

## Completion Note

**Implementation status (2026-08-19): CODE COMPLETE, 25/25 tasks done** on branch
`20260819-121117-sentry-integration`.

**Test results, this pass, real numbers:**
- `pnpm nx run-many -t typecheck` — **39/39 projects clean**, zero errors (including the new/edited
  `integrations`, `triggers`, `signals`, `contracts`, `core-api`, `web`, `docs` projects).
- `pnpm nx run-many -t test` — **32 test-bearing projects, 113 test suites, 3,484/3,484 tests
  passing, zero failures.** Scoped breakdown for the packages this feature touched:
  - `libs/integrations` — 17 suites / 116 tests (incl. new `sentry-adapter.spec.ts`, 11 tests)
  - `libs/triggers` — 3 suites / 46 tests (incl. new `sentry.spec.ts`, 8 tests)
  - `libs/signals` — 2 suites / 24 tests (incl. new `sentry.plugin.spec.ts`, 12 tests)
  - `apps/core-api` — 113 suites / 1233 tests, incl. new `normalize-sentry.spec.ts` (27 tests) and
    new `sentry-source.spec.ts` (8 tests); the full `triggers/*` scope re-run separately confirmed
    16/16 suites, 345/345 tests with **zero regression** on Datadog/CloudWatch/Coralogix/PagerDuty/
    Opsgenie/GitHub trigger recognition (SC-002); the full `signals/*` scope confirmed 9/9 suites,
    85/85 tests
  - `apps/web` — `sourceMeta.test.ts` + `alertSourceLabel.test.ts`: 12/12 tests
- `pnpm nx run docs:build` (vite build → SSR build → prerender → sitemap) — **succeeded**, 23 routes
  prerendered (was 21 before this feature). Both new pages (`/integrations/sentry`,
  `/triggering/sentry`) confirmed present with real rendered content (not blank) in
  `dist/_pages/`, both present in `sitemap.xml`, and the updated `architecture/integrations` page's
  Sentry table row confirmed in its prerendered HTML.

**Honest gaps, recorded rather than glossed over** (this repo's convention):
- No live Sentry organization was available in this environment, so: (a) the adapter/plugin/
  normalizer were verified against injected-fetch fixtures matching Sentry's documented API/webhook
  shapes (independently re-verified against `docs.sentry.io` twice — once by the Phase 0 research
  agent, once by the senior design review), never against a real Sentry call; (b) the setup guide's
  screenshots are the established placeholder-figure convention (real markup, "Real screenshot
  pending" captions), the same accepted gap six existing provider guides already carry — and, per
  the senior design review's finding, those existing guides' placeholder `<img>` tags point at files
  that don't exist in `apps/docs/public/images/` (only aws/coralogix/datadog/github/pagerduty have
  real assets) — this feature's Sentry guide inherits that same pre-existing, cross-cutting defect
  for consistency rather than introducing a one-off different convention, and fixing it repo-wide is
  explicitly out of scope here (recorded in plan.md's Complexity Tracking).
- No live-browser quickstart walkthrough was executed (`quickstart.md`'s manual steps) — same class
  of gap this repo's convention already accepts for a feature without a running dev server + browser
  session in this environment (e.g. the Grandbo/GitHub features' own T057/T043 gaps).
- The legacy Sentry WebHooks-plugin shape's exact field names (`project_slug`, `event.datetime`) are
  based on third-party documentation of a deprecated Sentry feature, not Sentry's own current docs
  site (which no longer documents it) — medium-high confidence per research.md 12.4, not verified
  against a real legacy delivery.
- `libs/triggers/src/sentry.ts`'s `sentrySeverity()` level enumeration beyond the documented
  `"error"` value (`fatal`/`warning`/`info`/`debug`) is Sentry SDK-level inference, not verified
  against Sentry's own docs directly — mitigated by a safe SEV-3 floor for any unrecognized value
  (research.md Decision 5).
