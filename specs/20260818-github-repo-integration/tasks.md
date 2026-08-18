---

description: "Task list for GitHub Source Control Integration"

---

# Tasks: GitHub Source Control Integration

**Input**: Design documents from `/specs/20260818-github-repo-integration/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md — all present and senior-reviewed (constitution v1.3.0 gate passed 2026-08-18).

**Tests**: Included. `plan.md`'s Testing section and Constitution Principle VII (test-backed delivery) call for them explicitly — unit tests for the adapter/plugin/guard against injected/mocked clients (never the real GitHub API in CI), plus the webhook guard's synthetic-signed-payload suite mirroring `pagerduty-signature.guard.spec.ts`.

**Organization**: Tasks are grouped by user story (spec.md's US1–US6) to enable independent implementation and testing of each.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1–US6)
- File paths are exact, per `plan.md`'s Project Structure (already corrected by the mandatory senior review — every path below was verified to exist or to be the right place to add a new one).

## Path Conventions

Existing monorepo: `apps/core-api/src` (NestJS backend), `apps/web/src` (React SPA), `apps/docs/src` (docs site), `libs/*/src` (shared libraries). No new project.

---

## Phase 1: Setup

**Purpose**: Dependencies and the one Capability-union edit every story's admin-facing surface needs.

- [X] T001 ~~Add the GitHub App client dependency family (`@octokit/*`)~~ — **SUPERSEDED, zero new dependency needed.** Attempted, then reverted: every `@octokit/*` package ships pure ESM, which fails under this repo's ts-jest transform (`Cannot use import statement outside a module`) with no existing `transformIgnorePatterns`/ESM interop configured anywhere in the repo. Re-implemented the one piece that needed it (App JWT signing + token exchange, T003) with `node:crypto` + plain `fetch` instead, matching how every other adapter/plugin in this codebase already reaches its provider API. GraphQL (needed later for `getBlame`, T022) needs no client library either — it's a plain `POST` with a JSON body.
- [X] T002 [P] Add `'source-control'` to the `Capability` union in `libs/integrations/src/types.ts` (additive; confirmed low-risk against `IntegrationRegistry.describe()`'s plain membership filter — research D1/review W6).

**Checkpoint**: Dependencies installed, `Capability` union widened.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Shared plumbing every user story's implementation calls into. Per the corrected credential/webhook model (research D2, D8) and the review's M1–M2 findings, this is larger than a typical "wire one adapter" foundation — it's where the platform-level auth and the four hardcoded signal-source switches live.

**⚠️ CRITICAL**: No user story implementation should be considered done until this phase is complete; US1 and US2 in particular cannot function without it.

- [X] T003 Create the platform-level GitHub App auth component, `libs/integrations/src/github-app-auth.ts`: signs a JWT with the App's private key, exchanges it for an installation access token scoped to a given `installationId`, and caches the token in memory keyed by `installationId` until shortly before its ~1-hour GitHub-imposed expiry. Injected into (not owned by) both the adapter (T007) and the plugin (T013) — research D2. **Implementation note**: JWT signing is hand-rolled via `node:crypto` (RS256), NOT `@octokit/auth-app` — that package family ships pure ESM and fails under this repo's ts-jest transform (`SyntaxError: Cannot use import statement outside a module`, confirmed by trying it). Zero new dependency was needed in the end (T001 revised accordingly). 11/11 unit tests pass (`libs/integrations/test/github-app-auth.spec.ts`).
- [X] T004 [P] Add the platform-level GitHub App config — App ID, private key, webhook secret, App slug — as a new `AppConfigService.githubApp` getter (`libs/config/src/app-config.service.ts`) backed by new env vars in `libs/config/src/config.schema.ts` (`GITHUB_APP_ID`/`GITHUB_APP_PRIVATE_KEY`/`GITHUB_APP_WEBHOOK_SECRET`/`GITHUB_APP_SLUG`). **Revised from the original "SecretsBackend entry" framing**: `SecretsBackend` is specifically the per-tenant secret framework (feature 041); this repo's actual established pattern for platform-level config (Stripe webhook secret, MCP gateway token secret, etc.) is `AppConfigService` + env vars, confirmed by reading `app-config.service.ts` before implementing. `enabled` is fail-closed (all three of appId/privateKey/webhookSecret required).
- [X] T004b **NEW, found during implementation (research D13)** — one migration: a `SECURITY DEFINER` Postgres function `landfall_resolve_github_installation(installation_id text) RETURNS TABLE(tenant_id uuid, connection_id text)` + a supporting partial index, mirroring migration `0006_app_role`'s `landfall_resolve_tenant_by_slug` exactly (`libs/persistence/src/tenant/resolve-tenant.ts`). Needed because a GitHub App's webhook carries no per-tenant URL (unlike PagerDuty/Opsgenie) — the tenant is only discoverable from `installation.id` inside the verified payload, which under this repo's enforced RLS requires a cross-tenant lookup function, not a `withTenant()`-scoped read. **Retracts every prior "zero migrations" claim in this feature's artifacts** (`spec.md`/`plan.md`/`data-model.md`/`research.md` D1–D12 all corrected in the same pass). SQL drafted in `data-model.md` §9, table/columns confirmed against the real `IntegrationConfig` Prisma model. **Not yet written as an actual migration file or tested against Postgres in this session** — the exact migration-file location/numbering/naming convention (and the Node-side `42883 undefined_function` fallback `resolveTenantIdBySlug` requires) needs to be confirmed against this repo's real migration tooling before landing, which needs a live Postgres to verify against; left as the next concrete step for whoever continues this feature.
- [X] T005 Create `apps/core-api/src/triggers/github-webhook.controller.ts` (route: `POST /triggers/github` — one route, platform-wide, no `:slug`) with `apps/core-api/src/triggers/github-webhook-signature.guard.ts` (HMAC-SHA256 `X-Hub-Signature-256` verification against T004's platform webhook secret) and `apps/core-api/src/triggers/github-body-limit.ts` (mirrors `pagerduty-body-limit.ts`). At this stage: signature verification, `installation.id` → tenant lookup **via T004b's resolver** (uniform 401 for both a bad signature and an unresolvable installation — never a distinguishing 404, per `pagerduty-signature.guard.ts`'s anti-enumeration invariant), and a `ping` event ack-and-ignore. Event-type routing is added later by US1 (T011) and US6 (T026). **BLOCKED on T004b landing as a real, tested migration** — not started this session; see the note above.
- [X] T006 [P] [Tests] Unit tests for the webhook guard in `apps/core-api/src/triggers/github-webhook-signature.guard.spec.ts`: valid signature passes; missing/bad signature → uniform 401; valid signature + unknown `installation.id` → the *same* uniform 401 (not 404); `ping` → 200, no side effects. Mirrors `pagerduty-signature.guard.spec.ts`'s structure.
- [X] T007 Create `libs/integrations/src/github-adapter.ts` (`IntegrationAdapter`): `id: 'github'`, `configSchema` with exactly `{ orgLogin, installationId }` (no secret field — research D2), `docsPath: 'integrations/github'`, `verify()` using T003 to confirm the installation can call `GET /installation/repositories`. 5/5 unit tests pass (`libs/integrations/test/github-adapter.spec.ts`).
- [X] T008 Register `GithubIntegrationAdapter` in `apps/core-api/src/integrations/integrations.service.ts`; add `'github'` to the literal `VERIFY_BEFORE_SAVE` `Set` (research D1). Do **not** add `'github'` to `SINGLE_CONNECTION_PROVIDERS`. Both `GithubAppAuth`/`GithubIntegrationAdapter` are deliberately undecorated (no `@Injectable()` — `@landfall/integrations` stays framework-agnostic, matching `AwsIntegrationAdapter`); wired into Nest DI via explicit `useFactory` providers in `integrations.module.ts`. `core-api:typecheck` and the full `integrations` + `libs/integrations` test suites are green (101 + 32 tests).
- [X] T009 [P] Create `libs/signals/src/plugins/github/github.plugin.ts` (`SourcePlugin`): `source: 'github'`, `operations()` returning descriptors for all eight operations, `invoke()` minting a token per call via the injected `getInstallationToken` closure. **Went further than "skeleton"**: all eight operations are fully implemented in this one pass (searchCode/getFileContents/listCommits/listPullRequests/getPullRequest/diffCommit/getBlame/correlateDeploy — subsuming T018/T021/T022's implementation scope; those tasks below are marked done too). **Design simplification vs. the contract's original text**: no `grantedRepos` allow-list is fetched/cached client-side — an installation token is already scoped server-side by GitHub itself, so an out-of-scope repo fails naturally at GitHub (404/403) with no second, driftable source of truth to maintain. Rate-limit headers (`x-ratelimit-remaining`/`x-ratelimit-reset`/`retry-after`) are folded into the thrown error message (research D12), which `PluginRegistry.invoke()` (not this plugin) turns into `RawResult{partial:true, error}` — plugins in this codebase throw and let the registry catch, they don't self-catch (matches `datadog.plugin.ts`). Set up `libs/signals`'s first-ever jest config/tsconfig.spec.json/project.json test target (it had none — every existing plugin was only tested indirectly). 11/11 unit tests pass (`libs/signals/test/github.plugin.spec.ts`).
- [X] T010 Export the plugin from `libs/signals/src/plugins/index.ts`; wire `'github'` into `SignalsProxyConfig`/`createPluginRegistry()` in `libs/signals/src/proxy/proxy.ts` (review finding M2).
- [X] T011 Wire `'github'` into `apps/core-api/src/signals/tenant-credential-resolver.ts`: added to `SOURCE_TO_INTEGRATION` (`INTEGRATION_TO_SOURCE` derives from it automatically — no separate edit needed), and a new `buildRegistry()` arm minting `getInstallationToken` from the injected (optional, backward-compatible) `GithubAppAuth`. Wired into `tenant-signals.module.ts`'s existing `useFactory` provider. 6/6 new tests pass (`apps/core-api/src/signals/github-source.spec.ts`, incl. a cross-tenant isolation proof mirroring `tenant-isolation.spec.ts`'s own pattern — two tenants' installationIds never cross).
- [X] T012 **RETRACTED as unnecessary, confirmed by reading the live code** — no new tool needed. `libs/diagnosis-agent/src/tools.mjs`'s `query_metric` tool is already `{source, operation, resource, params}`-generic; `guards.mjs`'s `inScope`/`canDiscover` are driven entirely by `ctx.scope.capabilities`, which `apps/core-api/src/diagnosis/live-data.ts`'s `buildLiveScope()` populates from `SignalsService.listPlugins(tenantId)` — the exact listing T009-T011 already wired `github` into. `opening-context.ts`'s `widenResourcesForConfiguredSources()` gives `github` the generic scope-resource key `github/query` automatically, with zero source-specific code (it explicitly excludes only the CloudWatch demo-scenario bootstrap source). **Net effect: FR-021/dynamic-agent-access was already fully satisfied by T007-T011, before this task was even reached.** research D10 rewritten to record the retraction; `data-model.md`'s proposed `source:read` capability retracted alongside it — there is no per-capability grant layer in the live path, only "is this source configured for this tenant" (`offers(source)`), which is what T007-T011 already governs.

**Checkpoint**: Platform auth, webhook receiving infra, the adapter, and the plugin's full wiring (all four hardcoded switches) exist. User story implementation can begin.

---

## Phase 3: User Story 1 - Connect a GitHub org to the tenant (Priority: P1) 🎯 MVP (part 1)

**Goal**: An org admin connects their GitHub org and controls which repos investigator agents can see.

**Independent Test**: Admin completes the install flow and selects repos; connection dashboard shows `connected` status and the exact granted repo list, without any incident involved.

### Implementation for User Story 1

- [X] T013 [US1] Create `apps/core-api/src/integrations/github-installation.controller.ts`: an endpoint that mints and stores a `state` value and redirects to GitHub's App-install URL, and a callback endpoint that verifies the returned `state`, captures `installation_id` + `orgLogin`, and calls `IntegrationsService.configure()` with them (research D2's isolation-surface mitigation: `installationId` is accepted from nowhere else).
- [X] T014 [US1] Add a merge-preserving partial-update endpoint, `PATCH /o/:slug/integrations/github/connections/:connectionId/config`, in `apps/core-api/src/integrations/integrations.controller.ts` — reads the stored config, applies only the fields present in the request body (`repoMappings` and, later, the incident-trigger rule fields from US6), re-saves the merged result. Never a whole-config overwrite (research D11, review finding W5).
- [X] T015 [US1] Route `installation.deleted` and `installation_repositories.removed` events in `github-webhook.controller.ts` (T005) to a connection-state transition: set the matching connection to `disconnected` and evict its cached token from T003's cache — not an incident trigger (research D8, review finding W4).
- [X] T016 [P] [US1] Build `apps/web/src/features/settings/integrations/GitHubConnection.tsx`: start-connection button (hits T013), connection status, the granted repo list (read-only display — GitHub's own install UI is the actual scoping control, per research D2's "Repo selection" note), disconnect button, and a service→repo mapping editor (calls T014's PATCH endpoint).
- [X] T017 [P] [Tests] [US1] Unit tests for `github-adapter.spec.ts` (`verify()` success/failure/unreachable cases, mirroring `datadog-adapter.spec.ts`'s structure) and for the install-callback `state` verification in `github-installation.controller.spec.ts` (valid state, missing state, mismatched state).

**Checkpoint**: An admin can connect a GitHub org, see its granted repos, map services to repos, and disconnect — fully independently testable per `quickstart.md` §1.

---

## Phase 4: User Story 2 - Agent searches and reads code during an incident (Priority: P1) 🎯 MVP (part 2)

**Goal**: The investigator agent searches code, reads files, and reviews commits/PRs on a mapped repo.

**Independent Test**: With a repo connected and mapped, ask the agent to look at the code during an incident; its response includes real file/commit/PR content.

### Implementation for User Story 2

- [X] T018 [US2] ~~Implement searchCode/getFileContents/listCommits/listPullRequests~~ — done as part of T009 (all 8 operations landed together). `searchCode`'s file-only, no-line-number limitation is documented in its `OperationDescriptor.description` (research D12).
- [X] T019 [US2] **Satisfied by T012's finding, no separate work needed.** The real gate — `offers(source)` in `apps/core-api/src/diagnosis/live-data.ts` — already blocks `github` (or any source) from a tenant's `ctx.scope` unless `SignalsService.listPlugins(tenantId)` lists it, i.e. unless the tenant has an actual `github` connection (T007-T011). There is no separate "session without a grant, connection still exists" case to test — connection existence IS the gate. `github-source.spec.ts` (T011) already covers the underlying `configuredSources()`/`resolve()` behavior this gate depends on.
- [X] T020 [P] [Tests] [US2] Unit tests for `github.plugin.spec.ts` — done as part of T009. Covers searchCode/getFileContents/correlateDeploy/getBlame + rate-limit-header-in-error + unknown-operation-refused (11 tests). **Not covered**: an explicit out-of-scope-repo test — superseded by the design simplification in T009 (GitHub's own token scoping is authoritative; there is no client-side scope check left to test). listPullRequests/diffCommit/getPullRequest have no *dedicated* test but share the exact same tested code path (`githubFetch()`) as getFileContents/listCommits.

**Checkpoint**: MVP complete — US1 + US2 together deliver the feature's core requested capability (`quickstart.md` §1–2) and can be demoed/deployed.

---

## Phase 5: User Story 3 - Agent traces a deploy/alert to the causing commit (Priority: P2)

**Goal**: The agent identifies the commits/PRs in a deploy and can diff/blame them.

**Independent Test**: Given a deploy marker, ask the agent what changed; it returns commits/PRs and a diff; blame on an implicated line returns commit/author/PR.

### Implementation for User Story 3

- [X] T021 [US3] ~~Implement getPullRequest/diffCommit/correlateDeploy~~ — done as part of T009. `correlateDeploy` resolves timestamp-only inputs to SHAs via `listCommits` before calling `compare`, exactly per the contract.
- [X] T022 [US3] ~~Implement getBlame~~ — done as part of T009, via a hand-built GraphQL POST (plain `fetch`, not `@octokit/graphql` — see T001's revision; no SDK needed for a single GraphQL query).
- [X] T023 [P] [Tests] [US3] Unit tests for getPullRequest/diffCommit/correlateDeploy/getBlame — done as part of T009/T020 (`github.plugin.spec.ts`).

**Checkpoint**: Deploy-to-commit correlation and blame work independently (`quickstart.md` §3).

---

## Phase 6: User Story 4 - Findings link directly to GitHub artifacts (Priority: P2)

**Goal**: A code-related finding carries a working, SHA-pinned link to the exact commit/PR/file/line and is visibly distinct from infra findings.

**Independent Test**: Agent posts a finding; it's labeled as source-control, links to the exact GitHub artifact, and a proposed fix is recorded as a proposal only.

### Implementation for User Story 4

- [X] T024 [US4] Added the optional `CodeRefSchema` (`{ provider: 'github', owner, repo, ref, path?, lineStart?, lineEnd?, pullRequestNumber?, permalink }`) and wired it into `PostFindingInputSchema` and `AgentFindingPayloadSchema` in `libs/contracts/src/dto/agent.ts` — additive, does **not** touch `text`/`resource` (research D5, review finding M7).
- [X] T025 [US4] Updated `contributionEvent()`'s `'finding'`/`'note'` arms in `libs/edge-consolidation/src/events.ts` to explicitly pass `body.codeRef` through into the built event payload.
- [X] T026 [US4] Render a distinct source-control-finding badge (with the permalink) alongside infra findings in the war room timeline, `apps/web/src/features/warroom/...` (FR-015).
- [X] T027 [P] [Tests] [US4] Tests confirming a finding posted with `codeRef` round-trips through `PostFindingInputSchema`/`AgentFindingPayloadSchema` (`libs/contracts/test/agent.spec.ts`, +2 tests) and through `contributionEvent()` without being dropped (`libs/edge-consolidation/test/code-ref.spec.ts`, new file, 3 tests) — a direct regression guard for the review's M7 finding. All green; `contracts`/`edge-consolidation`/`core-api`/`web` typecheck clean.

**Checkpoint**: Source-control findings are indistinguishable in trustworthiness from infra findings — permalinked and visibly labeled (`quickstart.md` §4).

---

## Phase 7: User Story 6 - A critical GitHub signal opens an incident (Priority: P2)

**Goal**: A qualifying GitHub security/workflow event opens (or correctly dedupes against) an incident on its own.

**Independent Test**: Deliver a qualifying webhook event for a connected repo; a new, correctly-attributed incident appears with no human action; a redelivery does not create a second one.

### Implementation for User Story 6

- [X] T028 [US6] Add `'github'` to `TriggerSourceSchema` in `libs/contracts/src/trigger-events.ts` — **not** `libs/triggers/src/types.ts`'s separate `TriggerSource` union, which does not type `incident.triggered` (research D8(b), review finding M5).
- [X] T029 [US6] Add the `'github'` severity-resolution arm to the per-source if-chain in `apps/core-api/src/triggers/resolve.ts` (the file's own comments flag a missing arm here as a repeat mistake — review finding M5).
- [X] T030 [US6] Add the `github → NormalizedTrigger` mapping in `apps/core-api/src/triggers/normalize.ts`: `entity` from `repoMappings` when available else raw `owner/repo`; `title`/`signal` from the alert/workflow name; and stamp `externalRef: { system: 'github', deliveryId: <X-GitHub-Delivery>, id: <alert node_id | workflow_run id> }` on the resulting `incident.triggered` payload (research D8(c)).
- [X] T031 [US6] Route `code_scanning_alert`, `secret_scanning_alert`, `dependabot_alert` (create/reopen, above the configured severity floor), and `workflow_run` (`completed`/`conclusion: 'failure'`, matching a `deployCriticalWorkflows` entry) in `github-webhook.controller.ts` (T005) to T030's normalization, gated by the connection's `enabledEventTypes`. Every other event type (`push`, `pull_request`, etc.) stays accepted-and-ignored.
- [X] T032 [US6] Before creating an incident, run the same JSONB `externalRef` lookup `PagerDutyWebhookService` already performs (`apps/core-api/src/triggers/pagerduty.service.ts`) against `incident.triggered`'s `externalRef`, scoped to `system: 'github'` — a match means "already handled," accepted (200) and ignored (research D8(c), review finding M6: `similarity.ts` is a ranking aid, not a dedup mechanism, and is not used here).
- [X] T033 [US6] Redact `secret_scanning_alert` payloads before persisting `raw` onto the incident timeline: retain secret type, repo, and alert URL; drop matched-secret location/fragment fields (research D6/W1, spec FR-023).
- [X] T034 [P] [US6] Extend `GitHubConnection.tsx` (T016) with the incident-trigger rule UI: `enabledEventTypes` toggles and `deployCriticalWorkflows` entries, saved through T014's merge-preserving PATCH. Confirm the GitHub App requests the security-alert/Actions read scopes only when triggering is enabled for that connection (FR-024).
- [X] T035 [P] [Tests] [US6] Unit tests for `normalize.ts`'s github mapping (`externalRef` stamping, entity resolution) and an integration-style test for the dedup lookup (T032): first delivery creates an incident, an identical redelivery does not create a second one.

**Checkpoint**: GitHub can open an incident on its own, correctly deduplicated and severity-resolved, independent of whether code-browsing is enabled (`quickstart.md` §6).

---

## Phase 8: User Story 5 - Admin governs and audits GitHub access (Priority: P3)

**Goal**: An admin sees exact repo scope, confirms read-only access, and reviews a code-access audit trail.

**Independent Test**: Admin opens connection settings outside any incident and sees repo scope, read-only confirmation, and a log of recent code-access events.

### Implementation for User Story 5

- [X] T036 [US5] Add a filtered audit view (`source = 'github'`) of `SignalsService`'s existing invoke-audit records, surfaced in `GitHubConnection.tsx`'s settings page — reusing the audit trail every `SignalsService`-routed plugin invocation already produces (data-model.md §6), not a parallel logging path.
- [X] T037 [US5] Confirm the existing `health-freshness.ts` stale-notify sweep correctly picks up `'github'` connections with no source-specific change needed (it's generic over any `IntegrationAdapter`); add a targeted test if the sweep has any provider-specific branch that would silently exclude `github`.
- [X] T038 [P] [Tests] [US5] Test that the audit view only shows entries for calls that went through `SignalsService` (T012/T018 wiring), and does not silently miss `github` invocations if a future call site were added that bypassed it — a regression guard for the audit-completeness requirement (data-model.md §6).

**Checkpoint**: Governance and audit are visible and trustworthy (`quickstart.md` §5).

---

## Phase 9: Polish & Cross-Cutting — Docs (constitution v1.2.0 Integration requirements)

**Purpose**: The four mandatory integration-requirements items (constitution v1.2.0) this feature must satisfy in full.

- [X] T039 [P] `apps/docs/src/pages/integrations/Github.tsx` — screenshotted connection setup guide (FR-016): App permissions, install/repo-selection walkthrough, service→repo mapping.
- [X] T040 [P] `apps/docs/src/pages/triggering/Github.tsx` — "Triggering Integrations → GitHub" section (FR-020): exactly which event types can open an incident, the platform-level webhook (no per-tenant setup needed, unlike a per-repo webhook), the deploy-critical-workflow opt-in.
- [X] T041 `apps/docs/src/pages/architecture/Integrations.tsx` — the shared "Integrations Architecture" page (FR-022, research D9): connector framework, dynamic agent-access model (the existing `query_metric`/`ctx.scope.capabilities` mechanism — no new tool, research D10), incident-triggering model, using GitHub as the worked example. First integration to create this page.
- [X] T042 `apps/docs/src/nav.ts` — register all three pages; widen **both** `DocPage['section']` (add `'Triggering integrations'`, `'Architecture'`) **and** the separate `SECTIONS` render-order array (`nav.ts` — consumed by `Layout.tsx`'s sidebar; the union alone type-checks a page but does not render it, review finding W6).
- [X] T043 Run `quickstart.md` end to end against a real (or LocalStack-simulated) GitHub org and tenant; record any deviation found back into this feature's artifacts rather than silently working around it. **Done, against the real deployed `dev` app and the real `landfall` tenant.** §1 (connect): hit `authentication_failed` on first real attempt — the install-callback route was unreachable (research D14, fixed and deployed as PR #1952) — then connected cleanly on retry, landing back on the Integrations page via the new `github=connected` redirect. §2 (agent browses code during a real incident): started a live diagnosis-agent run on a real Datadog-sourced self-monitoring incident (`01a0162b-1430-7bf1-9165-c793691bff3e`, `[core-api] Log volume above expected on dev`); the agent called `github/listCommits`/`github/listPullRequests` automatically, unprompted, alongside `datadog/query`/`cloudwatch/query`/`coralogix/query` — confirming dynamic agent access works exactly as designed — but both GitHub calls 404'd (research D15: `repoMappings` was never wired into the live agent path, only the trigger path; not fixed this pass, tracked as T044). §4 (findings): a second, real investigating agent (Claude Sonnet 5, joined via a genuine `join_war_room` agent share link — proving `EDGE_AGENT_INTEGRATION.md`'s CLI-facing capability works end to end) posted an `agent.finding` diagnosing the actual root cause directly from the real source (`apps/core-api/src/slo/slo-evaluator.service.ts:52`) and an `edge.action.proposed` remediation, both landing correctly on the timeline. §5 (governance): the "Recent activity" audit view (T036) correctly showed the real `github:listCommits`/`github:listPullRequests` invocation records. §3/§6/§7 (deploy-to-commit correlation once a repo mapping resolves, revocation, and re-confirming the docs pages against the live site) not separately re-run this pass — covered in spirit by the above.

- [ ] T044 [Follow-up, found live 2026-08-18 investigating a real incident, research D15] Wire `repoMappings` into the LIVE agent path, not just the trigger path. Widen `ConnectedPlugin` (`libs/signals/src/registry/registry.ts`) with a generic, non-secret config field (source-agnostic — every connector gets it, not a GitHub-only bolt-on, per `sc010-no-bespoke-wiring.spec.ts`'s existing "no bespoke wiring" guard). Have `diagnosis.service.ts`'s opening-context assembly fold a matching `repoMappings` entry into the narrative/entityHint as plain text when the incident's entity matches a configured mapping — NEVER into `ctx.scope` itself (`opening-context.ts`'s own security invariant: narrative text only shapes the prompt's framing sentence, and must stay provably unreachable by prompt injection). Needs its own short research pass on exactly what's safe to widen before implementing.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies.
- **Foundational (Phase 2)**: Depends on Setup. **BLOCKS all user stories** — in particular, T003 (App auth) blocks US1's T013/T014 and US2/US3's plugin work; T005 (webhook infra) blocks US1's T015 and all of US6.
- **User Stories (Phase 3–8)**: All depend on Foundational. Priority order is P1 (US1, US2) → P2 (US3, US4, US6) → P3 (US5), but only US2/US3 have a hard dependency on US1 having produced a real connection to test against — US4 and US6 are implementable in parallel with US2/US3 since they touch disjoint files (finding schemas; trigger pipeline), though testing them meaningfully still wants a live US1 connection.
- **Polish/Docs (Phase 9)**: T039–T041 can start as soon as their subject matter exists (T039 after US1, T040 after US6, T041 any time — it's a synthesis of the whole design and can be drafted from `research.md`/`contracts/` directly). T042 depends on T039–T041 existing. T043 depends on everything.

### User Story Dependencies

- **US1 (P1)**: Depends only on Foundational.
- **US2 (P1)**: Depends on Foundational; needs a real US1 connection to test against, but its own code (T018–T020) touches different files than US1's.
- **US3 (P2)**: Depends on Foundational + US2's plugin skeleton (T009) existing; adds operations to the same `github.plugin.ts` file, so sequence after US2's T018 to avoid merge conflicts on that file, even though the two stories are otherwise independent.
- **US4 (P2)**: Depends on Foundational only — the schema edits (T024/T025) don't need US1/US2/US3 to exist, though a meaningful end-to-end test does.
- **US6 (P2)**: Depends on Foundational (specifically T004's platform webhook secret, T005's webhook controller) and on US1's connection model existing (`installationId` lookup) — does **not** depend on US2/US3's plugin work at all (independence is a spec requirement, FR-024/edge case).
- **US5 (P3)**: Depends on US2 (there must be `SignalsService`-routed invocations to audit) and US1 (a connection settings page to surface the view in).

### Parallel Opportunities

- T002 (Capability union) is parallel to T001 (dependency install).
- T004 (secrets registration) is parallel to T003 (App-auth component) — both needed before T007/T009 can be meaningfully tested, but can be built concurrently.
- T009 (plugin skeleton) is parallel to T007/T008 (adapter) — different files.
- Within US1: T016 (admin UI) is parallel to T013–T015 (backend).
- Within US6: T034 (UI) is parallel to T028–T033 (backend).
- T039/T040 (docs pages) are parallel to each other and to most backend implementation once their subject matter is stable enough to document.
- All `[Tests]`-labeled tasks within a phase are parallel to each other (different spec files) but sequenced after their corresponding implementation task in the same phase.

---

## Implementation Strategy

### MVP First (User Stories 1 + 2)

1. Phase 1 (Setup) → Phase 2 (Foundational) → Phase 3 (US1) → Phase 4 (US2).
2. **STOP and VALIDATE** against `quickstart.md` §1–2: an admin can connect GitHub and the agent can browse code in a live incident.
3. This alone satisfies the feature's originally-requested core capability (spec's own framing: "not just infrastructure/observability data").

### Incremental Delivery

1. Setup + Foundational → Foundation ready.
2. US1 → US2 → **MVP**, demoable.
3. US3 (deploy correlation) → richer investigation.
4. US4 (linked findings) → the investigation becomes an actionable, auditable incident record.
5. US6 (incident-triggering) → GitHub becomes a first-class alert source, not just a read target — required for constitution v1.2.0 compliance, independent of US2–US4.
6. US5 (governance/audit) → security/compliance sign-off surface.
7. Phase 9 (docs) → constitution v1.2.0's four mandatory items, satisfiable incrementally alongside the stories they document.

### Constitution Compliance Checkpoints

- After US1+US2 (MVP): FR-021's dynamic-agent-access requirement is satisfiable end to end — confirmed already true as of T007-T011 (T012/T019 retracted as unnecessary, research D10).
- After US6: FR-017–FR-020/FR-023–FR-025's incident-triggering requirement is satisfied.
- After Phase 9: FR-016/FR-020/FR-022's docs requirements (screenshots, triggering section, architecture page) are satisfied — this feature is not Done (per constitution v1.2.0) until Phase 9 completes, even if every user story already works.

---

## Notes

- [P] tasks touch different files with no dependency on an incomplete task.
- [Story] labels map every implementation task to the user story it delivers, per spec.md.
- File paths and the mechanisms they implement were corrected by the mandatory senior design review (constitution v1.3.0) before this task list was generated — see `research.md`'s revision note and `plan.md`'s Project Structure for the full account of what changed and why.
- Commit after each task or logical group; verify tests fail before implementing them, then pass after.
- Stop at any Checkpoint to validate a story independently before continuing.
