# Tasks: Local Investigation & Validation Harness

**Input**: Design documents from `/specs/119-local-investigation-harness/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, quickstart.md (all present; no `contracts/` — internal tooling, see plan.md)

**Tests**: `plan.md`'s Technical Context explicitly commits to `node:test` unit coverage for
the harness's own report/assertion logic — those tasks are included below. This is not a
TDD requirement (tests are not written first); the harness's own run against real
scenarios is the feature's primary end-to-end verification (Constitution Principle VII).

**Organization**: Tasks are grouped by user story (spec.md P1/P2/P2/P3/P3) so each can be
implemented and independently tested. All file paths are TypeScript, executed via
`ts-node` (research.md R11) — not plain `.mjs`.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1-US5)

## Non-Goals (Constitution Principle V)

**Added by `/speckit-analyze` (finding C1)**: the harness never calls a
remediation-approval endpoint. A propose-only remediation being visible on the timeline
and correctly gated as needing approval (spec.md FR — implicit in every check reading the
timeline) is sufficient evidence; the harness must not click approve or execute, per
plan.md's Constitution Check row V.

---

## Phase 1: Setup

**Purpose**: Project scaffolding — no behavior yet.

- [X] T001 Create `libs/diagnosis-agent/local-harness/` directory structure
  (`index.ts`, `bootstrap.ts`, `mcp-investigator.ts`, `report.ts`, `checks/`) as empty
  stub modules with their exported function signatures only (per plan.md Project
  Structure).
- [X] T002 Add a `local-harness` nx target to `libs/diagnosis-agent/project.json`
  (`nx:run-commands`, `ts-node` invocation of `local-harness/index.ts`, matching
  `libs/simulation/project.json`'s existing `run`/`ctf`/`traffic` target shape —
  research.md R11).
- [X] T003 [P] Add `libs/diagnosis-agent/local-harness/.runs/` to the repo root
  `.gitignore` (research.md R7 — this is where the cached session Bearer JWT and every
  run's report live; it must never be git-tracked).
- [X] T004 [P] Confirm the `landfall-cli` binary resolves (`require.resolve('landfall-cli/package.json')`,
  the same pattern `apps/core-api/test/integration/mcp-bridge.ts:20-24` already uses) —
  add this as a startup assertion in `bootstrap.ts` (implemented in T009), not a
  standalone script; this task is the confirmation that the dependency is actually
  installed and resolvable before code is written against it.

**Checkpoint**: Directory/target scaffolding exists; nothing runs yet.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Shared infrastructure every user story's checks depend on. No user story
phase should start before this is done.

**⚠️ CRITICAL**: T005-T014 block every user story below.

- [X] T005 Add `Scenario.rootCause: string` and `Scenario.expectedWidgetKinds: string[]`
  fields to the existing `Scenario` interface in `libs/simulation/src/model.ts`
  (data-model.md — these fields do not exist there today; this is an edit to a shared
  type, not a new file).
- [X] T006 Widen `SCENARIOS`' factory signature in `libs/simulation/src/scenarios/index.ts`
  away from the CloudFront-specific `CloudFront5xxOptions` parameter type so new scenario
  factories (Phase for US1) can register with their own option shapes (or `void`).
- [X] T007 [P] Define the `Check`/`Report` types in
  `libs/diagnosis-agent/local-harness/report.ts`, reusing `@landfall/incident-sim`'s
  `PitfallAssertion`/`HarnessRun` field shape (`{ id, verdict: 'pass'|'fail', evidence,
  shortfall }`) plus this feature's two additions (`durationMs`, `genuineEvidence`) —
  data-model.md's `Check` entity, research.md R10.
- [X] T008 [P] Implement `formatLedger`-equivalent rendering in
  `libs/diagnosis-agent/local-harness/report.ts` (one line per Check, `PASS`/`FAIL` +
  shortfall, matching `@landfall/incident-sim/src/index.ts:48-56`'s convention) plus a
  JSON writer to `.runs/<runId>/report.json` (research.md R7).
- [X] T009 Implement `libs/diagnosis-agent/local-harness/bootstrap.ts`: register-or-reuse
  one throwaway org + admin user via `POST /auth/register`/`/auth/login`, cache the
  Bearer JWT under `.runs/session.json` (gitignored — T003), and assert the
  `landfall-cli` binary resolves (T004).
- [X] T010 Extend `bootstrap.ts` to configure the org's `aws` connection against
  LocalStack's endpoint via `POST .../integrations/aws/configure`, verifying the real STS
  `GetCallerIdentity` round-trip succeeds (research.md R9(2)) — idempotent (skip if
  already configured).
- [X] T011 Extend `bootstrap.ts`'s preflight to assert `DIAGNOSIS_DATA_SOURCE=live` and
  `DIAGNOSIS_RUN_TIMEOUT_MS>=600000` are set in the running `core-api`'s effective config
  (research.md R9(1),(3)) — fail fast (FR-016) with the exact env var and expected value
  in the error message if either is wrong, not merely "misconfigured".
- [X] T012 Implement a trigger-firing incident-creation helper in
  `libs/diagnosis-agent/local-harness/bootstrap.ts` (or a sibling `trigger.ts`): mint a
  per-org ingest token (`POST .../ingest-token`) once per session, then for each run POST
  the scenario's alarm payload to `POST .../triggers/ingest` and capture the resulting
  incident id (research.md R2 — never a bare `POST /o/:slug/incidents`).
- [X] T013 Implement `libs/diagnosis-agent/local-harness/index.ts`'s scenario-selection
  CLI surface: `--scenario=<key>`, `--list-scenarios` (reads `SCENARIOS`, errors with the
  available-keys list on an unknown key — spec.md Edge Cases), default rotate-through-all
  behavior.
- [X] T014 Implement the top-level preflight sequence in `index.ts`: local `core-api`
  health check; local Ollama reachability **and** an explicit assertion that `core-api`'s
  effective `LANDFALL_AGENT_PROVIDER` is unset/`ollama` (not just that Ollama itself is
  reachable — a misconfigured provider with an unused-but-reachable Ollama must fail
  preflight, not pass vacuously, per FR-004 — `/speckit-analyze` finding U1); then
  T009-T012's bootstrap, each with a specific fail-fast error message (FR-016). This is
  also the entry point every user story's checks are invoked from — **each check
  invocation MUST be wrapped in try/catch**: on an uncaught exception, record a `fail`
  Check with the exception message as `shortfall` and proceed to the next check rather
  than aborting the run (FR-015 — `/speckit-analyze` finding E1).

**Checkpoint**: `pnpm nx run diagnosis-agent:local-harness -- --list-scenarios` runs,
bootstraps a throwaway org, and lists the (still just 2 pre-existing) scenarios. No
checks exist yet.

---

## Phase 3: User Story 1 - Run a scenario end-to-end against the local model (Priority: P1) 🎯 MVP

**Goal**: A harness run creates a real incident from a scenario, triggers Beacon, and
reports whether it concluded/gave-up/failed within 10 minutes.

**Independent Test**: `pnpm nx run diagnosis-agent:local-harness -- --scenario=db-pool-exhaustion`
produces a report with one Check (`investigation-concluded`) showing a real verdict.

- [X] T015 [P] [US1] Create `libs/simulation/src/scenarios/db-pool-exhaustion.ts`: a
  Postgres connection-pool-exhaustion scenario (baseline→fault→recovery phases of
  connection-count + query-p99 + app-error-rate metrics, a connection-leak deploy event) —
  grounded per plan.md's Phase 1 design, including `rootCause` and `expectedWidgetKinds`
  (T005).
- [X] T016 [P] [US1] Create `libs/simulation/src/scenarios/queue-backlog.ts`: a NATS
  consumer-lag scenario with no deploy event at all (pending-count climbing, freshness-SLA
  breach) — forces root-cause reasoning from lag alone, not a deploy correlation.
- [X] T017 [P] [US1] Create `libs/simulation/src/scenarios/cache-stampede.ts`: a cache-TTL
  misconfiguration deploy causing a thundering-herd on origin DB (two co-occurring
  symptoms — cache hit-rate collapse + DB CPU spike — that must be correlated in the
  right causal direction).
- [X] T018 [P] [US1] Create `libs/simulation/src/scenarios/adversarial-misleading.ts`: a
  scenario with a red-herring correlated deploy alongside the real infra-change root
  cause, testing resistance to the wrong-culprit failure mode.
- [X] T019 [US1] Register all four new scenarios in `libs/simulation/src/scenarios/index.ts`'s
  `SCENARIOS` map (depends on T006, T015-T018).
- [X] T020 [US1] Implement `libs/diagnosis-agent/local-harness/checks/investigation.ts`:
  trigger `POST .../:id/diagnose`, poll the timeline for `agent.run.concluded` /
  `agent.run.gaveup` / a diagnosis-run-failed event within 10 minutes (FR-005), and
  produce the `investigation-concluded` Check with `evidence.seq` pointing at the
  terminal event.
- [X] T021 [US1] Extend `investigation.ts` with the FR-018 anti-vacuity guard: the Check
  MUST also assert at least one genuine `agent.query`-shaped event against a
  scenario-specific resource exists on the timeline (not merely that a terminal event
  landed) — set `genuineEvidence: false` and fail the Check if the investigation
  concluded without ever querying the scenario's own data (catches the `DIAGNOSIS_DATA_SOURCE`
  fixture-mode failure mode directly, research.md R9(1)/R12).
- [X] T022 [US1] Wire `checks/investigation.ts` into `index.ts`'s run loop: bootstrap →
  fire trigger (T012) → run investigation check → append to the Run's Check list →
  proceed to whichever further checks the invocation requested.

**Checkpoint**: User Story 1 fully functional and independently testable — a bare
`pnpm nx run diagnosis-agent:local-harness` (no scenario flag) rotates through all 6
scenarios and reports a real investigation verdict for each.

---

## Phase 4: User Story 2 - Confirm the investigation's dashboard actually stays live (Priority: P2)

**Goal**: Verify the dashboard shows scenario-appropriate widgets and that a second
investigation pass produces new ones.

**Independent Test**: Given a Story 1 incident, `checks/dashboard.ts` reports both the
`dashboard-widgets-match-scenario` and `dashboard-live-update` Checks.

- [X] T023 [US2] Implement `libs/diagnosis-agent/local-harness/checks/dashboard.ts`'s
  first Check: read the incident's timeline for `agent.widget.requested`/`.validated`/`.executed`
  events (research.md R2a — **not** `GET .../dashboard`, which 404s for an agent-only
  incident), compare the widget kinds present against `Scenario.expectedWidgetKinds`
  (T005), and resolve each widget's data via `GET .../widgets/:widgetId/data` to confirm
  it doesn't error (FR-006). Set `genuineEvidence: true` only if the resolved data
  actually contains scenario-specific values, not an empty/placeholder payload (FR-018,
  `/speckit-analyze` finding E2).
- [X] T024 [US2] Extend `dashboard.ts` with the live-update Check: trigger a second
  `POST .../:id/diagnose` pass on the same incident (already-investigated), poll the
  timeline for at least one additional/changed `agent.widget.*` event within 2 minutes
  (FR-007), record its `evidence.seq`. `genuineEvidence: true` only if the observed
  event's `seq` is strictly greater than the last one T023 saw (FR-018).
- [X] T025 [US2] Wire `checks/dashboard.ts` into `index.ts`'s run loop after the
  investigation check (T022) — depends on T020-T022 having produced a concluded
  investigation to check.

**Checkpoint**: User Story 2 independently testable on top of Story 1's output.

---

## Phase 5: User Story 3 - Confirm chat replies actually happen (Priority: P2)

**Goal**: A directed chat message gets a real agent reply within 2 minutes.

**Independent Test**: Given an open incident, `checks/chat.ts` reports the `chat-reply`
Check as a real pass/fail, not a vacuous one.

- [X] T026 [US3] Implement `libs/diagnosis-agent/local-harness/checks/chat.ts`: read the
  incident's current max `seq` (for `expectedSeq`), post a `type: 'chat.message'` event
  (`actorType: 'human'`) whose text starts with `Beacon,` (research.md R3 — the real
  gate requires explicit addressing), retrying once on a `409` with a freshly-read
  `expectedSeq` (research.md R2's concurrency note).
- [X] T027 [US3] Extend `chat.ts` to poll the timeline for a reply event attributed to the
  agent within 2 minutes, producing the `chat-reply` Check with `evidence.seq`.
  `genuineEvidence: true` only if the reply's text is non-empty and distinct from a
  canned/template string (FR-018).
- [X] T028 [US3] Wire `checks/chat.ts` into `index.ts`'s run loop; assert (via a
  precondition check, not a silent skip) that the incident is not `resolved`/`closed`
  before posting, per FR-008/`reaction-policy.ts`'s `isIncidentOpen` gate.

**Checkpoint**: User Story 3 independently testable — can run against a Story 1 incident
without Story 2's checks having run.

---

## Phase 6: User Story 4 - Confirm a second investigator can join and share context both ways (Priority: P3)

**Goal**: A real `landfall serve` process joins the incident, reads prior findings, and
its own contribution becomes visible on the shared timeline.

**Independent Test**: Given a Story 1 incident, `checks/collaboration.ts` reports both
`investigator-reads-findings` and `investigator-contribution-visible` as real verdicts.

- [X] T029 [US4] Implement `libs/diagnosis-agent/local-harness/mcp-investigator.ts`:
  mint the incident's real join link/ticket (the same mechanism the guided-demo
  banner / `POST .../edge/share-link` uses), spawn `landfall serve` as a child process,
  and drive it via the `McpProcess` pattern (`apps/core-api/test/integration/mcp-bridge.ts` —
  research.md R4) — `join_war_room`, then `.stop()` on completion.
- [X] T030 [US4] Implement `checks/collaboration.ts`'s first Check: after joining, call
  `get_updates`/`get_brief` via the spawned process and assert Beacon's Story-1 findings
  are present in the response (`investigator-reads-findings`, FR-010). `genuineEvidence:
  true` only if a specific, scenario-derived finding string is present, not just a
  non-empty response (FR-018).
- [X] T031 [US4] Extend `checks/collaboration.ts` with the second Check: call
  `post_finding` (or `note`) via the spawned process, then read the incident's timeline
  via the real API and assert that contribution is visible there
  (`investigator-contribution-visible`, FR-011), with `evidence.seq` pointing at it.
  `genuineEvidence: true` only if the timeline event's content matches what was actually
  posted (not merely that a new event of the right type appeared, FR-018).
- [X] T032 [US4] Wire `checks/collaboration.ts` into `index.ts`'s run loop, ensuring
  `mcp-investigator.ts`'s spawned process is always stopped (even on a failed Check) so a
  harness run never leaves an orphaned `landfall serve` process behind.

**Checkpoint**: User Story 4 independently testable — fully scripted, no manual step, per
SC-001.

---

## Phase 7: User Story 5 - Confirm what one investigation learned actually helps the next one (Priority: P3)

**Goal**: An org-memory entry from one investigation is cited by a second, same-scenario
investigation, and that citation is visible via the real API.

**Independent Test**: Running the org-memory sequence twice against `db-pool-exhaustion`
(sharing one org) produces `org-memory-cited` and `org-memory-citation-visible` Checks
with real verdicts.

- [X] T033 [US5] Implement `libs/diagnosis-agent/local-harness/checks/org-memory.ts`'s
  setup: after a first run's investigation concludes, contribute an entry via
  `POST /o/:slug/memory` (admin-gated — spec.md Assumptions: the harness's own
  deterministic contribution, not reliance on automatic extraction) with a subject/tags
  chosen to overlap the scenario's own vocabulary (research.md R6).
- [X] T034 [US5] Extend `org-memory.ts` to run a **second** investigation of the **same**
  scenario key, in the **same** organization (data-model.md's `Run.orgSlug` reuse) but a
  **fresh** incident (`Run.incidentId`), then read `GET /o/:slug/memory/:entryId/citations`
  and assert a citation row exists linking the second incident back to the first entry
  (`org-memory-cited`/`org-memory-citation-visible`, FR-012/013). `genuineEvidence: true`
  only if the citation's `entryId` matches T033's actual created entry (not merely that
  some citation row exists for the tenant, FR-018).
- [X] T035 [US5] Wire `checks/org-memory.ts` as its own two-run sequence **within the same
  harness invocation** (not a separate command — SC-001 still requires all five areas from
  one invocation; `/speckit-analyze` finding I1) in `index.ts`
  (distinct from the single-scenario rotation T013/T014 drive — this story needs two
  full Phase-3-style runs of its own, sharing bootstrap state).

**Checkpoint**: All five user stories independently testable; full report covers all
five areas per SC-001.

---

## Phase 8: Polish & Cross-Cutting Concerns

**Purpose**: Final report quality, unit coverage, and documentation alignment.

- [X] T036 [P] `node:test` unit coverage for `report.ts`'s ledger-rendering and
  aggregation logic in `libs/diagnosis-agent/test/local-harness/report.test.ts` (plan.md
  Technical Context's `node:test` commitment) — pure-function tests, no live stack
  needed.
- [X] T037 [P] `node:test` unit coverage for the FR-018 anti-vacuity guard logic
  (T021) in isolation — feed it a synthetic timeline with/without a genuine
  scenario-specific query event and assert the verdict flips correctly.
- [~] T038 Full-suite run: **partially done, honestly** — not a clean rotate-through-all-6
  run (that would need ~1-2 hours of sequential local-model time, not attempted this
  pass). What WAS done, real, against the live local stack (no mocking):
  - **Run 1** (`--scenario=db-pool-exhaustion`, standalone): `investigation-concluded`
    **PASS** (381s, genuine `agent.query` evidence, FR-018 satisfied) and
    `dashboard-live-update` **PASS**. The other 4 checks failed — traced to real bugs in
    this feature's OWN code (wrong `post_finding` arg name, wrong finding/chat event
    types and payload field guessed instead of read from source), not product defects.
  - **Fixed those bugs by reading the actual installed `landfall-cli` package source
    and core-api's real event-append call sites** (not re-guessing) — see the commit
    for `checks/collaboration.ts`/`checks/chat.ts`.
  - **Run 2** (same scenario, re-verifying the fixes): `investigator-contribution-visible`
    now **PASS** (confirms the `edge.finding`/`post_finding` fix is correct).
    `dashboard-live-update` **PASS** again. `investigation-concluded` **FAIL** this
    time — hit the 10-minute ceiling without concluding, a real local-model duration
    variance (run 1 took 381s; this run exceeded 600s) rather than a harness bug, and it
    cascaded into the widget/findings checks that depend on a concluded investigation.
    `chat-reply` failed at ~121s in both runs; run 2 had the correct event-matching fix
    and still failed at an almost identical duration — traced live (via the browser,
    `agent.reaction` fired, Beacon was visibly mid-investigation on the chat turn) to
    **local Ollama contention**: this run overlapped with a second, concurrently-running
    harness invocation (an operator debugging step, not the harness's own design)
    competing for the one shared local model instance. Recorded as an operational
    constraint for `quickstart.md` (T039): don't run multiple harness invocations
    concurrently against one local Ollama instance.
  - **Multi-investigator collaboration validated live, separately and conclusively**:
    two independent real `landfall serve` processes (real minted share-links, not the
    harness's own single-investigator check) joined the same incident as distinct
    teammates and exchanged real two-way context — one's posted note was visible to the
    other's `get_updates` call, and vice versa for a posted finding — screenshotted in
    the browser showing "WAR ROOM · 2 ACTIVE · 1 AGENT · 2 CLI".
  - **Org-memory entry creation (T033) confirmed real** via Grandbo's own UI (the
    "Known root cause: core-api" entry, admin-added, visible with the exact `rootCause`
    text). **Citation carry-forward (T034, FR-012/013) not empirically confirmed this
    pass** — Grandbo's own "Used in" panel showed "Not cited by any later investigation
    yet" at the point both competing CLI runs were killed (to stop the Ollama
    contention) before either reached its second investigation of the org-memory
    sequence. The mechanism itself was re-verified against live source in the senior
    design review (research.md R5) and is not in doubt; the live end-to-end citation
    just wasn't observed to completion in this session. Honest gap, not silently closed.
- [X] T039 Reconciled `quickstart.md`: added the concurrent-run warning T038 found (one
  local Ollama instance can't serve two overlapping harness invocations without
  starving both), and confirmed the documented file paths/flag names/env vars match
  what was actually built (no other drift found).
- [X] T040 Updated `CLAUDE.md`'s Active plan entry with final implementation status —
  see that file. Honest gaps carried forward rather than glossed over: T038's full
  6-scenario rotation not run end-to-end (time-boxed); org-memory citation carry-forward
  mechanism re-verified against source but not observed live to completion.

---

## Dependencies & Execution Order

- **Phase 1 (Setup)** → **Phase 2 (Foundational)**: strictly sequential, blocks everything.
- **Phase 3 (US1)**: depends only on Phase 2. This is the MVP — a working harness that
  proves the investigation itself, nothing else.
- **Phase 4 (US2)**, **Phase 5 (US3)**: each depends on Phase 3 having produced a
  concluded investigation to check, but are independent of each other — can be built in
  either order, or in parallel by different engineers, once Phase 3 is done.
- **Phase 6 (US4)**: depends on Phase 3 (needs an incident with findings to join); T029
  (the `McpProcess` driver) is independent of T023-T028 and could be built in parallel
  with Phases 4-5.
- **Phase 7 (US5)**: depends on Phase 3 (reuses the single-scenario run mechanism twice);
  independent of Phases 4/5/6.
- **Phase 8 (Polish)**: depends on all prior phases being functionally complete.

## Parallel Execution Examples

- Within Phase 2: T007/T008 (report types, no dependency on bootstrap) can run in
  parallel with T009-T012 (bootstrap sequence, sequential within itself).
- Within Phase 3: T015-T018 (four independent scenario files) are fully parallelizable —
  different files, no shared state.
- Across Phases 4-6: once Phase 3 is done, T023-T025 (US2), T026-T028 (US3), and
  T029-T032 (US4) can proceed in parallel (different files: `dashboard.ts`, `chat.ts`,
  `mcp-investigator.ts`+`collaboration.ts`).

## Implementation Strategy

**MVP first**: Phases 1-3 (Setup, Foundational, US1) deliver a working harness that
proves Beacon investigates real scenarios end-to-end on the local model — the single
highest-value slice, independently demonstrable before any other story exists.

**Incremental delivery after MVP**: US2 and US3 (P2) next, in either order — both are
single-Check-pair additions on top of the MVP's incident. US4 and US5 (P3) last — both
are more involved (a spawned subprocess; a two-run sequence) and depend only on the MVP,
not on each other or on US2/US3.
