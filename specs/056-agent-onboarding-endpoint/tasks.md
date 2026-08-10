---

description: "Task list for feature 056 — agent-led onboarding endpoint"
---

# Tasks: Agent-Led Onboarding Endpoint

**Input**: Design documents from `/specs/056-agent-onboarding-endpoint/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/

**Tests**: Included. Constitution Principle VII requires test-backed delivery, and plan.md carries a
requirement → verification matrix that names a test for every FR and SC. Test tasks reference that
matrix rather than restating it.

**Organization**: Grouped by user story so each is independently implementable and testable.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependency on incomplete work)
- **[Story]**: `[US1]` / `[US2]` / `[US3]` — user-story phases only

## Two repositories

This feature spans both repos, on the **same branch name** in each
(`claude/agent-onboarding-endpoint-7e9992`):

- Paths with no prefix are in the **monorepo** (`landfalls-ai/landfall`).
- Paths prefixed **`landfall-cli/`** are in the **public CLI repo** (`landfalls-ai/landfall-cli`).

The split is inherited from feature 050 and is recorded as a justified Principle VI deviation in
plan.md's Complexity Tracking. Nothing here re-litigates it.

---

## Phase 1: Setup

**Purpose**: Scaffolding and configuration. No behavior.

- [ ] T001 [P] Scaffold the new library at `libs/onboarding-kit/` — `package.json`, `project.json`, `tsconfig.json`, `tsconfig.lib.json`, `tsconfig.spec.json`, `jest.config.ts` — mirroring `libs/self-monitoring/`'s shape exactly (same target names, same placeholder lint executor)
- [ ] T002 [P] Register the `@landfall/onboarding-kit` path alias in `tsconfig.base.json`
- [ ] T003 [P] Add `ONBOARDING_KIT_ENABLED: z.string().default('false')` to `libs/config/src/config.schema.ts`, alongside `SELFMON_ENABLED`
- [ ] T004 [P] Add the matching accessor to `libs/config/src/app-config.service.ts` following the `selfmon`/`voiceAudio` accessor pattern

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The manifest every artifact renders from, and the harness inspection every checklist
reads. Both are needed by more than one story.

**⚠️ No user story work can begin until this phase is complete.**

### The manifest (monorepo)

- [ ] T005 [P] Define the manifest types in `libs/onboarding-kit/src/types.ts` — `OnboardingManifest`, `InstallRoute` (including the terminal `stopReason` variant), `HarnessMatrixEntry`, per data-model.md
- [ ] T006 Author the manifest constant in `libs/onboarding-kit/src/manifest.ts` — `minCliVersion` = **`0.3.0`** (the decided release; this is the single place it is declared, and every other mention derives from it), ordered `installRoutes` (package manager → tagged package at `#v0.3.0` → terminal stop), `steps`, `prohibitions`, and the six-entry harness matrix. **Content only; no logic, no imports outside this lib** (FR-005)
- [ ] T007 [P] Unit-test the manifest's own invariants in `libs/onboarding-kit/test/manifest.spec.ts` — `minCliVersion` parses as semver, `prohibitions` is non-empty, `installRoutes` ends in a terminal stop, harness ids are unique
- [ ] T008 Export the public surface from `libs/onboarding-kit/src/index.ts`

### The harness inspection refactor (CLI repo)

> **This is an extraction, not new logic.** Each adapter already performs this exact read at the
> top of its `install()`; the task is to name it and have `install()` call it. See research.md D2.
> `inspect()` returns `configured` | `conflict` | `not-configured`.

- [ ] T009 [P] Extract `inspect()` in `landfall-cli/src/install/harnesses/cursor.mjs` from the existing `planInstall()` call; `install()` now calls it
- [ ] T010 [P] Extract `inspect()` in `landfall-cli/src/install/harnesses/claude-desktop.mjs`
- [ ] T011 [P] Extract `inspect()` in `landfall-cli/src/install/harnesses/windsurf.mjs`
- [ ] T012 [P] Extract `inspect()` in `landfall-cli/src/install/harnesses/vscode.mjs` (note the `servers.` key path, not `mcpServers.`)
- [ ] T013 [P] Extract `inspect()` in `landfall-cli/src/install/harnesses/claude-code.mjs` — reads `~/.claude.json` via `planInstall()`; the write still goes through `claude mcp add-json`
- [ ] T014 [P] Extract `inspect()` in `landfall-cli/src/install/harnesses/codex.mjs` — the literal `BLOCK_RE`/`EXPECTED_RE` match, deliberately not a TOML parse; an unexpected rendering reports `conflict` (research.md open item 3)
- [ ] T015 Run `node --test 'test/**/*.test.mjs'` in `landfall-cli/` and confirm the **existing** install/uninstall tests pass **unmodified**. If any needed editing, the extraction changed behavior — revert and redo it
- [ ] T016 [P] Add `inspect()` unit tests covering all four states per adapter in `landfall-cli/test/install/inspect.test.mjs`

**Checkpoint**: The manifest exists and every harness can be read without being written to.

---

## Phase 3: User Story 1 — From a bare URL to a working setup (Priority: P1) 🎯 MVP

**Goal**: A person with nothing tells their agent "onboard me to Landfall — `<url>`" and ends up
with the CLI installed, signed in, in an organization, with their coding agents registered.

**Independent Test**: On a clean machine with no `landfall` binary, point a real coding agent at
the URL. Done when the machine has the CLI, a cached session, an organization, and ≥1 registered
harness — with the operator having touched only the browser.

> `/onboard` and `landfall onboard --status` ship **together**. Neither is useful alone: the URL's
> only job is to reach the CLI, and the CLI is where every instruction after installation comes
> from. This is why P1 spans both repos.

### Tests for User Story 1

- [ ] T017 [P] [US1] Test the rendered markdown's guaranteed properties in `libs/onboarding-kit/test/render-markdown.spec.ts` — under 100 lines (SC-005), prohibitions appear before any step (FR-021), a version check precedes any install (FR-009/FR-013), install routes are in priority order with a terminal stop (FR-010/FR-012), and **no shell-piped install** matches `/curl.*\|\s*(sh|bash)/` (FR-011)
- [ ] T018 [P] [US1] Test the JSON manifest against `contracts/onboard-http.md` in `libs/onboarding-kit/test/render-json.spec.ts`
- [ ] T019 [P] [US1] Test byte-identity in `libs/onboarding-kit/test/byte-identity.spec.ts` — rendering twice yields identical output, and no renderer accepts a request-derived argument (FR-004)
- [ ] T020 [P] [US1] Test the next-action resolver's full table in `landfall-cli/test/onboard/resolver.test.mjs` — `login`, `create-org`, `install-harness`, `null`, with the resolution order asserted (data-model.md). Also assert `create-org` resolves to the **web app root** and not `?start=create` (FR-028): the signed-in, org-less caller is already routed to org creation by `OnboardingFlow.resolveDestination()`, and `?start=create` is a signed-*out* affordance that would be the wrong address here
- [ ] T021 [P] [US1] Integration-test the route in `apps/core-api/test/integration/onboarding-kit.integration-spec.ts` — flag off → 404 on every path; flag on → 200 unauthenticated; `Accept` negotiation; two differing callers get identical bytes

### Implementation for User Story 1 — monorepo

- [ ] T022 [US1] Implement the markdown and JSON renderers in `libs/onboarding-kit/src/render.ts`, both pure functions of the manifest with no request input
- [ ] T023 [US1] Add the minimal HTML rendering to `libs/onboarding-kit/src/render.ts` for the browser case (research.md D5) — same content, readable, no external assets
- [ ] T024 [US1] Create `apps/core-api/src/onboarding-kit/onboarding-kit.module.ts` with a `static register(): DynamicModule` that registers the controller **only** when `process.env.ONBOARDING_KIT_ENABLED === 'true'`, mirroring `SelfMonitoringModule` (research.md D6)
- [ ] T025 [US1] Create `apps/core-api/src/onboarding-kit/onboarding-kit.controller.ts` with `GET /onboard` (Accept-negotiated) and `GET /onboard.json`, setting `Content-Type` and `Cache-Control: public, max-age=300` via `@Header`. **No constructor dependencies** — it serves rendered constants
- [ ] T026 [US1] Register `OnboardingKitModule.register()` in `apps/core-api/src/app.module.ts`
- [ ] T027 [US1] Add the structural isolation spec `apps/core-api/src/onboarding-kit/onboarding-kit-isolation.spec.ts` — walk the module's transitive imports and fail if a Prisma client, `withTenant`, or a tenant-context import is reachable (FR-007 / SC-009), and if any harness-detection symbol is reachable (FR-029 / SC-007)

### Implementation for User Story 1 — CLI repo

- [ ] T028 [P] [US1] Implement checklist assembly in `landfall-cli/src/onboard/status.mjs` — `cliVersion` and `signedIn` locally, `organizations` from `GET /me/organizations` **only when signed in**, `harnesses` from each adapter's `inspect()`
- [ ] T029 [US1] Implement the next-action resolver in `landfall-cli/src/onboard/status.mjs` as a pure function over the assembled checklist, returning exactly one of the closed set (FR-015)
- [ ] T030 [US1] Implement the command body in `landfall-cli/src/onboard/commands.mjs` — `--status` emits JSON on stdout, returns `{ outcomes, exitCode }`, never calls `process.exit` (feature 049's convention)
- [ ] T031 [US1] Wire the `onboard` command branch in `landfall-cli/bin/landfall.mjs` and add it to `HELP_TEXT`
- [ ] T032 [US1] Structurally assert that **no `landfall onboard` code path accepts a credential**, in `landfall-cli/test/onboard/no-credential.test.mjs` — no flag, positional argument, environment variable, or prompt anywhere under `landfall-cli/src/onboard/` reads a password, API key, or token (FR-022 / FR-024 / FR-025, SC-003). Placed alongside the implementation for the same reason T027 is: it asserts a property of the source, not of a behavior. **This is the enforced half of the credential guarantee — T017 covers only the prose prohibition the agent is *asked* to follow.** Without it the spec's central security claim rests entirely on instruction-following

**Checkpoint**: US1 is fully functional. The real-journey walkthrough (quickstart.md §6) can run.

---

## Phase 4: User Story 2 — Resuming or repairing a partial setup (Priority: P2)

**Goal**: On a machine with history — an old CLI, a stale session, one harness configured and two
not — nothing already correct is touched, only gaps are filled, and the report says plainly what
was already in place.

**Independent Test**: Run US1's flow to completion, then run it again unchanged. Done when the
second run makes zero modifications and reports every item already satisfied.

> Largely a test battery over US1's resolver plus the states US1 didn't need: `upgrade-cli`,
> `conflict`, an expired session, and the non-admin integrations read.

### Tests for User Story 2

- [ ] T033 [P] [US2] Test idempotency in `landfall-cli/test/onboard/idempotent.test.mjs` — over an already-complete state, `next` is `null` and **zero** write calls occur on any injected effect (SC-004)
- [ ] T034 [P] [US2] Test `upgrade-cli` in `landfall-cli/test/onboard/upgrade.test.mjs` — resolved whenever `cliVersion < minCliVersion`, ahead of every other action
- [ ] T035 [P] [US2] Test the expired-session path in `landfall-cli/test/onboard/session.test.mjs` — resolves to `login` with no silent re-authentication
- [ ] T036 [P] [US2] Test `conflict` in `landfall-cli/test/onboard/conflict.test.mjs` — reported, never overwritten, and does **not** block `next` reaching `null`
- [ ] T037 [P] [US2] Test the integrations path in `landfall-cli/test/onboard/integrations.test.mjs` — a 403 yields `integrations: null` (never `[]`), exit code stays 0, and `next` still reaches `null` (SC-010); a **readable** integrations list gives every entry a `configureUrl` pointing at the existing browser settings surface (FR-023), a `null` list carries **no** URL anywhere, and **no** integration ever appears in `next` (FR-018)
- [ ] T038 [P] [US2] Test multi-organization handling in `landfall-cli/test/onboard/multi-org.test.mjs` — all listed, none selected, integrations `null` (FR-020)
- [ ] T039 [P] [US2] Test the no-install-route case in `landfall-cli/test/onboard/no-route.test.mjs` — the terminal stop is surfaced verbatim and nothing is mutated (SC-006)

### Implementation for User Story 2

- [ ] T040 [US2] Implement semver comparison and the `upgrade-cli` action in `landfall-cli/src/onboard/status.mjs`, reading `minCliVersion` from `/onboard.json` (no semver dependency — a small comparison helper, consistent with the repo's zero-dependency posture)
- [ ] T041 [US2] Implement the integrations read and the `IntegrationStatus` shape in `landfall-cli/src/onboard/status.mjs` — attempted only with exactly one organization; **403 and any failure map to `null`**, never to `[]` (research.md D4). Each visible entry carries `{ id, displayName, configured, configureUrl }`, where `configureUrl` is **composed locally** from the existing web base URL and the existing settings path (FR-023) — **no new endpoint**, and no URL at all when the field is `null`
- [ ] T042 [US2] Implement the human-readable report in `landfall-cli/src/onboard/report.mjs`, reusing `formatOutcomeLine`'s established line style, and include one line per visible integration naming where to configure it — phrased as an offer, never as an outstanding step (FR-018)
- [ ] T043 [US2] Wire bare `landfall onboard` (no `--status`) to the report in `landfall-cli/bin/landfall.mjs`. It **acts on nothing** — no `--fix` flag (contracts/cli-onboard.md)

**Checkpoint**: US1 and US2 both work. Onboarding is safe to run at any moment, including mid-incident.

---

## Phase 5: User Story 3 — Harness-native artifacts (Priority: P3)

**Goal**: A person installs Landfall's onboarding guidance into their harness in its own native
format, and their agent recognizes onboarding intent without being handed a URL.

**Independent Test**: On a machine with **no** Landfall CLI, install the Claude Code artifact, then
ask the agent to set up Landfall without providing any URL. Done when the flow runs to completion.

### Tests for User Story 3

- [ ] T044 [P] [US3] Test artifact equivalence in `libs/onboarding-kit/test/artifacts.spec.ts` — every artifact renders from the same manifest and contains the identical `prohibitions` set, so no format is more permissive than another (SC-008 / FR-031)
- [ ] T045 [P] [US3] Extend `apps/core-api/test/integration/onboarding-kit.integration-spec.ts` for `GET /onboard/skill/:harnessId` — known-with-artifact 200; known-without-artifact and unknown both 404 with **byte-identical** bodies

### Implementation for User Story 3

- [ ] T046 [US3] Implement the artifact renderer in `libs/onboarding-kit/src/render.ts` — one function, per-harness output, same manifest source
- [ ] T047 [US3] Add `GET /onboard/skill/:harnessId` to `apps/core-api/src/onboarding-kit/onboarding-kit.controller.ts`, matching `:harnessId` against the manifest's own list and never using it as a path fragment
- [ ] T048 [P] [US3] Author the Claude Code onboarding skill at `landfall-cli/agents/onboarding.md`, with frontmatter that triggers on onboarding intent. **It must not depend on the CLI it installs** (FR-032)
- [ ] T049 [US3] Add the onboarding agent to `landfall-cli/.claude-plugin/plugin.json` so the existing plugin ships both it and `investigation-dashboard` — complementary, not a replacement (FR-033)
- [ ] T050 [P] [US3] Generate and commit the Codex artifact to `landfall-cli/` in `AGENTS.md` form
- [ ] T051 [P] [US3] Generate and commit the Cursor artifact to `landfall-cli/.cursor/rules/landfall-onboarding.mdc`
- [ ] T052 [US3] Add the two-repo drift check as a test in `libs/onboarding-kit/test/drift.spec.ts` — fail if the artifacts committed in the CLI repo no longer match what the manifest renders (research.md D7). **The check is the deliverable; the discipline is not**
- [ ] T053 [US3] Add the artifact-generation step to `landfall-cli/RELEASING.md`, which is deliberately the whole process rather than a summary

**Checkpoint**: All three stories independently functional.

---

## Phase 6: Polish & Cross-Cutting

- [ ] T054 [P] Document `landfall onboard` in `landfall-cli/README.md`, alongside the existing `install`/`hooks` sections
- [ ] T055 Run the real-journey walkthrough in `specs/056-agent-onboarding-endpoint/quickstart.md` §6 and record measured results for SC-001 (under 5 min), SC-002 (one instruction, ≤2 browser interactions, zero pasted commands), SC-003 (transcript scanned, zero credentials) and SC-004 (second run changes nothing)
- [ ] T056 [P] Add the `landfalls.ai/onboard` Caddy route in `deploy/aws/` so the public address is not the raw API host. Sequenced last deliberately — the feature is fully functional without it

---

## Phase 7: Release gate (blocks **enablement**, not implementation)

> **These are not tick-boxes over work already done — each is a real action that must actually
> happen.** `landfall-cli`'s newest tag is `v0.1.1` while `package.json` is `0.2.0`, so
> `brew install landfall` currently delivers a build without `landfall hooks` and, once this ships,
> without `landfall onboard`. Enabling the endpoint before this is discharged publishes
> instructions that install a CLI which cannot follow them (FR-035).
>
> **The release is `v0.3.0`** (operator decision, 2026-08-08). One release carries this feature and
> clears the lag — the unreleased `hooks` work at `0.2.0` rides along, so there is **no separate
> `v0.2.0` tag**. `minCliVersion` is `0.3.0`.
>
> **This phase runs LAST, after Phases 1–6.** Unlike the rest of the file it is not merely
> "sequenced late" — cutting `v0.3.0` before `landfall onboard` exists would publish a release that
> fails its own `minCliVersion` contract, telling an agent to upgrade to a version still missing the
> subcommand it was upgrading for.
>
> Everything in Phases 1–6 may be completed and merged with this phase still open.
> `ONBOARDING_KIT_ENABLED` **must remain `false` in every environment** until T061 passes.

- [ ] T057 Cut **`v0.3.0`** of `landfall-cli` following `landfall-cli/RELEASING.md` in full — bump `package.json` to `0.3.0`, tag `v0.3.0`, push the tag. Only after `landfall onboard` is implemented and merged
- [ ] T058 Compute the `v0.3.0` tarball's sha256 and update `url` + `sha256` in `homebrew-landfall/Formula/landfall.rb`
- [ ] T059 Verify from a clean environment: `brew update && brew install landfall && landfall onboard --status`
- [ ] T060 Confirm the installed version is at or above `minCliVersion` (`0.3.0`) in `libs/onboarding-kit/src/manifest.ts`
- [ ] T061 Only then set `ONBOARDING_KIT_ENABLED=true` for `dev` and re-run quickstart.md §3 against the deployed environment

---

## Dependencies & Execution Order

### Phase dependencies

- **Setup (P1)** — no dependencies
- **Foundational (P2)** — depends on Setup; **blocks all user stories**
- **US1 (P3)** — depends on Foundational
- **US2 (P4)** — depends on US1 (extends its resolver and command)
- **US3 (P5)** — depends on Foundational only; **does not depend on US1 or US2** and can run in parallel with either
- **Polish (P6)** — depends on the stories being delivered
- **Release gate (P7)** — independent of all of the above; can start immediately and **must** finish before enablement

### Within-story notes

- Tests are listed before implementation in each story and should be written first.
- T015 is a **gate, not a step**: if the existing install/uninstall tests needed editing, the T009–T014 extraction changed behavior and must be redone.
- T029 depends on T028 (same file). T040/T041 depend on T029. T042 depends on T041.
- T023 depends on T022 (same file). T046 also touches `render.ts` — sequence it after T023 or accept a merge.

### Parallel opportunities

- **Setup**: T001–T004 all parallel.
- **Foundational**: T005/T007 parallel; the six extractions T009–T014 are six different files and fully parallel; T016 parallel with them.
- **Across stories**: once Foundational lands, **US1 and US3 can proceed simultaneously** — US3 touches the artifact renderer and the CLI repo's plugin files, US1 touches the routes and the checklist.
- **Test tasks** within any story are parallel with each other.

### Parallel example: Foundational harness extraction

```bash
# Six different files, no shared state — the whole refactor at once:
Task: "Extract inspect() in landfall-cli/src/install/harnesses/cursor.mjs"
Task: "Extract inspect() in landfall-cli/src/install/harnesses/claude-desktop.mjs"
Task: "Extract inspect() in landfall-cli/src/install/harnesses/windsurf.mjs"
Task: "Extract inspect() in landfall-cli/src/install/harnesses/vscode.mjs"
Task: "Extract inspect() in landfall-cli/src/install/harnesses/claude-code.mjs"
Task: "Extract inspect() in landfall-cli/src/install/harnesses/codex.mjs"
# then, serially and as a gate:
Task: "Confirm the existing install/uninstall tests pass UNMODIFIED"
```

---

## Implementation Strategy

### MVP — User Story 1 only

1. Phase 1 (Setup) → Phase 2 (Foundational) → Phase 3 (US1).
2. **Stop and validate**: run quickstart.md §6 on a genuinely clean machine, with a real agent.
   Measure SC-001/002/003 rather than asserting them.
3. That is a demonstrable product: a URL that onboards someone end to end.

### Incremental delivery

US2 next — it is mostly tests and turns the MVP from "works on a fresh machine" into "safe on any
machine". US3 last; it can be developed concurrently with either by a second person.

### Start Phase 7 now

The release gate is the only thing on the critical path to *shipping* rather than *building*, it
depends on nothing in Phases 1–6, and it involves a human at a terminal. Starting it early costs
nothing and removes the one item that can otherwise leave finished code unshippable.
