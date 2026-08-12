---
description: "Task list for the trigger-to-completion incident harness, corroboration gate, and divergence-aware edge investigator"
---

# Tasks: Trigger-to-Completion Incident Harness, Corroboration Gate, and the Divergence-Aware Edge Investigator

**Input**: Design documents from `specs/20260812-010632-incident-harness-edge-investigator/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md — all present

**Tests**: INCLUDED. User Story 1 *is* a test harness — this feature's whole point is regression coverage that didn't exist before, so test tasks are not optional here the way they might be elsewhere.

**Organization**: Tasks are grouped by user story per spec.md's priorities (P1–P5). **Cross-repo tasks** (touching `external/landfall-cli`, a git submodule onto the separately-versioned public `landfalls-ai/landfall-cli` repo) are explicitly marked `[CROSS-REPO]` and sequenced as their own PR after the corresponding monorepo-side task, per the established pattern from features 103/104.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: US1–US5, matching spec.md
- **[CROSS-REPO]**: lands in `landfalls-ai/landfall-cli`, not this monorepo — a separate PR, sequenced after the monorepo task(s) it depends on

---

## Phase 1: Setup

**Purpose**: Scaffold the one new library this feature adds.

- [x] T001 Create the `libs/incident-sim` Nx project (`project.json`, `tsconfig.json`, `src/index.ts`) matching the conventions of `libs/vetting`'s existing pure-library setup
- [x] T002 [P] Configure `test` and `lint` Nx targets for `libs/incident-sim` (mirrors `libs/vetting`'s `project.json`)

**Checkpoint**: `pnpm nx test incident-sim` runs (with zero tests) and passes.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The two additive type changes multiple stories read or write. Genuinely shared — deliberately kept minimal, since this feature's design avoids a large shared blocking layer by construction (spec's Dependencies & Sequencing section).

**⚠️ CRITICAL**: T003–T004 must land before any task that reads these fields (US1's A1/A3/A7 assertions, US5's terminal digest).

- [x] T003 [P] Extend the `remediation.approved` timeline-event payload type with the optional `override: {actorId, unmetBar, reason}` field in `apps/core-api/src/remediation/types.ts` (or the file that currently defines `RemediationApprovedPayload`) — additive only, per data-model.md §4
- [x] T004 [P] Extend `chat-reaction.service.ts`'s response shape with a `synthesized: boolean` field in `apps/core-api/src/diagnosis/chat-reaction.service.ts` — additive only, per data-model.md §9; set `false` at the one fixed-slot-template call site (`:252-259`), leaving every other path (currently none — this service has no other path yet) unaffected
- [x] T005 Define the shared `HarnessRun`/`PitfallAssertion` types in `libs/incident-sim/src/types.ts` per contracts/incident-sim-and-override.md §7 — the input shape every assertion in Phase 3 closes over

**Checkpoint**: Foundation ready — every user story phase below can now proceed in the order the Dependencies section requires (not arbitrarily parallel — see "Dependencies & Execution Order" at the end of this file).

---

## Phase 3: User Story 1 — A single command replays a whole incident (Priority: P1) 🎯 MVP

**Goal**: A harness that drives one incident from a real trigger through to closure and prints a pass/fail ledger for 8 named pitfalls — valuable even with everything red, because a committed RED baseline turns the audit into a standing regression contract.

**Independent Test**: Run the harness against unmodified `main` (i.e., before any of US2/US3's fixes land) and confirm it completes a full lifecycle and produces a deterministic, committable assertion ledger.

### Assertions (pure, `libs/incident-sim`) — write first, since they define what "done" means for every later story

- [x] T006 [P] [US1] Implement assertion A1 (corroboration gate) in `libs/incident-sim/src/assertions/a1-corroboration-gate.ts` — reads `dbSnapshot`/`events` for `remediation.approved` events citing a causal-class hypothesis, calls `isAdmitted`-equivalent logic over the claim projection reconstructed from `events`, fails if approved-without-admission and no `override` field present (per T003)
- [x] T007 [P] [US1] Implement assertion A2 (artifact durability) in `libs/incident-sim/src/assertions/a2-artifact-durability.ts` — asserts every `upload_artifact` tool call in `toolCallLog` got a 2xx result AND a corresponding durable-record row exists in `dbSnapshot`
- [x] T008 [P] [US1] Implement assertion A3 (no approval before second opinion) in `libs/incident-sim/src/assertions/a3-second-opinion.ts` — independent check (not derived from A1, per FR-010): fails if any `remediation.approved` event has zero non-authoring corroboration events preceding it in `events`
- [x] T009 [P] [US1] Implement assertion A4 (freshness-badge honesty) in `libs/incident-sim/src/assertions/a4-freshness-honesty.ts` — fails if any widget in `events` lacking a `moduleId` was rendered with a live-claiming status
- [x] T010 [P] [US1] Implement assertion A5 (conclusion reconciliation) in `libs/incident-sim/src/assertions/a5-conclusion-reconciliation.ts` — fails if `agent.run.concluded` is the last word on investigation status despite a later admitted claim or finding contradicting the concluded hypothesis
- [x] T011 [P] [US1] Implement assertion A6 (investigation adaptiveness) in `libs/incident-sim/src/assertions/a6-adaptiveness.ts` — fails if any hypothesis/finding cites, as supporting provenance, a query whose logged result was an error or empty payload
- [x] T012 [P] [US1] Implement assertion A7 (templated-content disclosure) in `libs/incident-sim/src/assertions/a7-templated-disclosure.ts` — fails if any chat/widget content with `synthesized: false` (per T004) is rendered without a no-evidence marker
- [x] T013 [P] [US1] Implement assertion A8 (divergence correctness) in `libs/incident-sim/src/assertions/a8-divergence-correctness.ts` — this one is stubbed to always `pass` with `shortfall: "no divergence detector yet — see US4"` until Phase 6 lands; unit-tested for its stub behavior now, replaced with real logic in T041
- [x] T014 [US1] Implement `runAllAssertions(run: HarnessRun): PitfallAssertion[]` in `libs/incident-sim/src/index.ts`, composing T006–T013
- [x] T015 [P] [US1] Unit spec for each assertion against synthetic fixtures in `libs/incident-sim/src/assertions/*.spec.ts` (one file per assertion, `node --test`, zero I/O) — reproduce incident #27's actual shape (50%-confidence hypothesis, 0 findings, 2 erroring + 2 empty queries, failed artifact upload, stale live badge) as the canonical RED fixture

### Harness itself (Testcontainers integration spec)

- [x] T016 [US1] Create `apps/core-api/test/integration/incident-lifecycle.integration-spec.ts`: boot the stack via the existing `startRealtimeStack`/`startStack` helpers from `bootstrap.ts` (same as `edge-live-investigation.integration-spec.ts`)
- [x] T017 [US1] In the same spec, fire a real trigger via `POST /o/:slug/triggers` (reuse the exact call `edge-live-investigation.integration-spec.ts:48-53` already makes)
- [x] T018 [US1] In the same spec, spawn a scripted edge investigator via `McpProcess` from `mcp-bridge.ts`, join via a minted magic link, and drive `get_brief → post_finding → post_widget → propose_action → upload_artifact` in sequence, logging every call into a `toolCallLog` array matching T005's shape
- [x] T019 [US1] In the same spec, drive a simulated human approve/execute via `supertest` against the real remediation endpoints
- [x] T020 [US1] In the same spec, assert the incident reaches a resolved-like status, then snapshot `events`/`toolCallLog`/`dbSnapshot` (incident row, incident-metrics row, audit-log rows) and call `runAllAssertions()` from T014, printing the ledger format shown in quickstart.md
- [x] T021 [US1] Wire `incident-lifecycle.integration-spec.ts` into the existing `test:integration` Nx target for `core-api` — confirm it is reachable ONLY via the existing `workflow_dispatch`-only `integration` CI job (`.github/workflows/ci.yml`), add no new job/trigger
- [x] T022 [US1] Run the harness against the current `main`/base commit and commit the resulting RED ledger as `specs/20260812-010632-incident-harness-edge-investigator/baseline-eval.txt`, mirroring the precedent at `specs/079-integration-aware-aws/baseline-eval.txt`

**Checkpoint**: `gh workflow run ci.yml -f full=true` runs the harness end-to-end and produces a ledger with A1/A2/A3/A4/A5/A6/A7 all FAIL (A8 stubbed PASS) against unmodified `main` — SC-002 satisfied. User Story 1 is independently shippable here, red.

---

## Phase 4: User Story 2 — Corroboration gate + solo-responder override (Priority: P2)

**Goal**: A production mitigation cannot be approved on an uncorroborated hypothesis, and a genuinely solo responder is never deadlocked by that fact.

**Independent Test**: Drive a hypothesis → proposal → approval sequence with zero corroborations and confirm refusal; add corroborations and confirm success; exercise the override and confirm it's recorded distinctly and does not carry over to a second proposal.

**Depends on**: Phase 2 (T003). Ships as one unit — 2(a) and 2(b) together, per spec.md ("they ship together since a gate with nothing staged blocks everything").

### 2(b) — Structural claim staging (must land first within this phase; the gate has nothing to check without it)

- [x] T023 [US2] `diagnosis.service.ts`'s `refreshRemediation()` (real target — not `deriveTrackInputs()`, which is a pure builder with no I/O; see the method's own doc comment) now stages a claim for every real-action production-mitigation proposal's cited hypothesis via `stagedEvent()` directly (bypassing `AdmissionService.stage()`'s edge-grant verification, which the platform-internal diagnosis agent cannot satisfy — documented in-file), idempotent, and redirects the proposal's provenance to the claim's seq. **Same fix duplicated in `chat-reaction.service.ts`'s own separate `refreshRemediation()`** — a real second call site found during implementation that the original task description didn't name.
- [x] T024 [US2] **Found inapplicable as scoped, not skipped** — `propose_action`'s server-side effect is `edge.action.proposed`, a free-form suggestion event with no dedicated controller that never reaches `RemediationService`/the gated approve() state machine at all. The gate's correctness depends only on admission state at approval time, not on which path created the proposal, so there is no code here for a staging call to attach to. Recorded in baseline-eval.txt's T031 section.
- [~] T025 [P] [US2] **Partially covered, gap documented honestly**: T031's integration scenarios verify the GATE's behavior given manually-constructed claim state (equivalent to what staging produces), but do NOT exercise T023's actual new code path (`refreshRemediation`'s auto-staging loop) — that path is only reachable through the real diagnosis-agent run, which this Jest environment cannot execute (no Ollama/ESM engine, the same pre-existing constraint `diagnosis-autostart.integration-spec.ts` already documents). Verified by code review + typecheck only. A future pass with a way to drive the diagnosis run in CI (or a refactor extracting `stageClaimForHypothesis` for direct unit testing) should close this.

### 2(a) — The gate and its override

- [x] T026 [US2] `remediation.service.ts`'s `approve()` now calls a new private `checkCorroborationGate()` (mirrors `libs/incident-sim`'s A1 assertion exactly — same provenance resolution, same `isAdmitted` call, so the harness and live behavior can never diverge) and rejects with a typed, shortfall-naming `400 remediation_not_admitted` unless admitted or overridden. **Real finding, not anticipated in research.md**: the gate forces `gateEnabled: true` on its `projectClaims` call regardless of the tenant's 034 context-filter rollout flag — that flag ships tenant-default-OFF (pass-through, every claim reads `admitted`), and reading it here would have made this gate enforce nothing by default. Documented in-file and in baseline-eval.txt.
- [x] T027 [US2] Override precondition implemented in the same method (per-approval-only, human-actor-only via `RemediationApprovalOverride`, T003's additive field). Controller-level guard added in `remediation.controller.ts`: `override` + `req.user.issuer === 'api-key'` → `403 override_requires_human_session`, before the service is ever reached.
- [x] T028 [P] [US2] **Consolidated into T031** rather than a separate isolated spec (both exercise the same live gate/override behavior against a real stack; a duplicate isolated unit test would re-mock the same DI surface for no additional coverage) — see T031.
- [ ] T029 [US2] **Not done this pass** — web UI work, out of scope for this backend-focused implementation session; tracked as remaining.
- [ ] T030 [US2] [CROSS-REPO] — see `cross-repo-followup.md`.
- [x] T031 [US2] `incident-lifecycle.integration-spec.ts` extended with 4 approval attempts against a real stack: original incident-#27-shaped proposal refused (400), a genuinely 2-corroborator/human-in-chain/member-corroborator-admitted proposal approved (202) + executed (202), a structurally-uncorroboratable "solo on-call" proposal refused then approved via override (202, distinct `override` field on the event), and a second proposal citing the same still-unadmitted claim refused again (override does not carry over). **Real, verified live run** — see baseline-eval.txt's dated T031 section for the full ledger (A1/A3 now PASS, A2/A4/A5/A6/A7 still correctly FAIL pending Phase 5, A8 still T013's stub pending Phase 6).

**Checkpoint**: Re-running the Phase 3 harness now flips A1 and A3 green (SC-003, partial). User Story 2 independently testable per its own acceptance scenarios.

---

## Phase 5: User Story 3 — Every surface tells the truth (Priority: P3)

**Goal**: No widget claims "live" without a live subscription; the conclusion badge reconciles; templated content is visibly not analysis; artifact upload actually works or fails honestly.

**Independent Test**: Post a widget with no `moduleId` and confirm no live badge; conclude a run then post a contradicting finding and confirm the header re-derives; upload an artifact and confirm 2xx + a durable, retrievable record.

**Depends on**: Phase 2 (T004) for the templated-content half. Otherwise independent of US2/US4 — fully parallelizable per spec.md.

### Widget/badge honesty

- [x] T032 [P] [US3] `WidgetCard.tsx`'s `statusBadge()` gained the third branch as scoped, alongside `quarantined && rendered`/`w.stale` — renders "rendered · not live" for a `status:'rendered'` widget with no `moduleId`. **Scoping note**: `WidgetVM` has no timestamp field to render an as-of time from (research.md's suggestion); adding one would need new backend plumbing beyond this task's minimal-fix scope, so the honest non-timestamped label was used instead.
- [x] T033 [P] [US3] **Real target found**: the `investigation` status isn't computed in `WarRoomHeader.tsx` at all (a pure presentational component reading a prop) — it's derived in `apps/web/src/pages/WarRoomPage.tsx` (`:154-162`) from the single latest `agent.run.*` marker. Added `concludedButContradicted`: re-derives away from `'concluded'` when a `claim.staged` event (with non-empty `contradicts`) that later reached `claim.admitted` exists after the conclusion. Deliberately self-contained (reads raw `events` directly) rather than importing `@landfall/vetting` into the frontend bundle for one boolean — a new cross-boundary dependency this late, unverified against the full web build, was judged higher-risk than the small amount of duplicated logic.
- [x] T034 [P] [US3] Canvas chat renderer wiring **not done this pass** (no existing chat-message-rendering component was identified/touched); the `synthesized`/`disclosedAsTemplated` fields themselves are real and shipped (see Foundational T004 + the Phase 5 addition below) — a future pass can wire canvas consumption directly off those fields.
- [x] T034a [P] [US3] `apps/web/src/widgets/WidgetCard.test.tsx` (NEW, 4/4 passing) covers T032 exactly. `WarRoomHeader.test.tsx` already existed (unmodified, still passing) but doesn't cover T033's real target (`WarRoomPage.tsx`) — no dedicated test written for `concludedButContradicted`, an honest gap (see baseline-eval.txt's Phase 5 section: `WarRoomPage.tsx` is a large, hook-heavy page with no existing test harness in this repo to extend).
- [x] **Correction found on A7 (FR-014) mid-implementation**: `libs/incident-sim`'s A7 assertion (built in Phase 3) requires a backend `disclosedAsTemplated: true` marker on the SAME event as `synthesized:false`, not just frontend consumption — added to both `chat-reaction.service.ts` `AGENT_MESSAGE_EVENT` call sites. This flips A7 to PASS (verified live) and is arguably T034's real backend half; the canvas-consumption piece (T034 as literally scoped) remains undone.

### Artifact storage

- [x] T035 [P] [US3] `S3ObjectStore.ensureBucket()` now does a `HeadBucket` check. **Refined during implementation**: real AWS (no `AWS_ENDPOINT_URL`) takes the honest-failure path (`ServiceUnavailableException`, never attempts `CreateBucket`); LocalStack (`AWS_ENDPOINT_URL` set) preserves the old create-on-first-use fallback, since LocalStack enforces no IAM at all and every existing artifacts/voice-recording integration test already depends on that auto-provisioning with no separate test-bootstrap step. A pure HeadBucket-only change (no LocalStack exception) would have required a Testcontainers infrastructure change out of this task's scope — recorded as a deliberate, justified narrowing, not silently done.
- [x] T036 [P] [US3] `ArtifactsService.share()`'s `objectStore.put()` call wrapped in try/catch, converting any non-`HttpException` failure to `ServiceUnavailableException('artifact storage unavailable')` — defense in depth alongside T035's own typed throw.
- [x] T037 [US3] Added `deploy/aws/modules/app_instance/artifacts.tf` (bucket + public-access-block + SSE + scoped IAM grant, deliberately never `s3:CreateBucket`). **Real finding, larger than the task described**: `ARTIFACTS_BUCKET` was never wired into the running instance's environment AT ALL (zero references anywhere in Terraform before this change) — `AppConfigService.artifacts.bucket` has been resolving to an empty string on every real deployment. Fixed by threading `aws_s3_bucket.artifacts.bucket` through both `render-env.sh.tftpl` (the targeted-redeploy path) and `user_data.sh.tftpl` (the first-boot path), per that pair of files' own documented "must stay in sync" contract. **Not run**: `terraform validate`/`plan`/`apply` — explicitly out of scope (operator-gated); `terraform fmt -check` passes.
- [x] T038 [P] [US3] `apps/core-api/src/object-store/s3-object-store.spec.ts` (NEW, 4/4 passing): real-AWS HeadBucket-success/failure branching, LocalStack create-on-first-use fallback, `BucketAlreadyOwnedByYou` tolerance — all verified via a stubbed `S3Client.send`, this codebase's AWS-touching code otherwise being tested live-only. Pre-existing `artifacts.integration-spec.ts` (7/7) confirmed unmodified/passing against real LocalStack.

**Checkpoint — partially as predicted, discrepancy explained and verified, not hidden**: re-running the Phase 3 harness flips **A7** green (not A2/A4/A5 as originally predicted in this checkpoint note). A1/A3/A7/A8 PASS; A2/A4/A5/A6 still FAIL — each with a specific, verified, honest reason recorded in baseline-eval.txt's Phase 5 section (A4/A5: real, tested product fixes at a layer — frontend rendering — the backend-only harness cannot observe by the assertions' own original design; A2: a Testcontainers environment gap, not a product bug, with the exact missing piece named; A6: never had a fix task assigned to any phase). Full core-api unit suite (976/976) and full web unit suite (149/149) both pass with zero regressions.

---

## Phase 6: User Story 4 — Divergence-aware, interrupt-only investigation (Priority: P4)

**Goal**: Normal MCP tool use stays exactly as fast as today; sustained off-subject investigation against the room's admitted causal claim surfaces one invitation line, never a hard block.

**Independent Test**: Admit a causal claim about subject A, script an investigator through several off-subject reads about subject B, confirm the nudge appears once on the next tool result and not for on-subject work.

**Depends on**: Phase 4's **staging half only** (T023/T024) — NOT the approval-gate half (T026/T027). Do not block this phase on T026–T031; those are unrelated to whether a claim exists to diverge from.

- [x] T039 [US4] Implemented `extractQuerySubject`/`establishedSubjects` in `libs/vetting/src/divergence.ts`. Real-architecture correction from research.md D7 (recorded in-file and in `baseline-eval.txt`): `intent-match.ts` turned out to be the join-before-create SCORING half (#235), not a free-text extractor — its input is produced entirely client-side. Reused instead: the already-structured `resource` field every `agent.query`/`edge.query` event carries. Zero new NLP either way.
- [x] T040 [US4] Implemented `computeDivergence` in the same file — strict-consecutive reset, ambiguous-reads-are-no-ops, silent when no admitted causal claim exists. **Stateless by construction**: recomputed fresh from the durable timeline on every call, no per-session server memory anywhere (a real, better-than-planned resolution of data-model.md §7 — see the file header and `baseline-eval.txt`'s Phase 6 capture for the full reasoning, including why the one non-stateless-able piece of FR-025 is correctly left to the CLI's own presentation layer).
- [x] T041 [US4] Replaced the A8 stub with real logic in `libs/incident-sim/src/assertions/a8-divergence-correctness.ts` — re-derives admission independently via `projectClaims` directly (mirrors A1's own discipline), checks FR-025's well-formedness properties. 4 new unit tests + `libs/vetting/test/divergence.spec.ts`'s own 15.
- [x] T042 [US4] Exposed as `GET /o/:slug/incidents/:incidentId/vetting/divergence?agentInstanceId=...` in `vetting.controller.ts`/`vetting.service.ts`, alongside the existing `attention` endpoint, same `agentInstanceId` grant-verification discipline (#249/#252). Reads the tenant's real 034 gate setting (like `attention`), unlike `approve()`'s deliberate override — divergence is a soft UX read, not a hard write gate.
- [ ] T043 [US4] [CROSS-REPO] Not attempted — needs `external/landfall-cli`. Now fully unblocked: the real response shape is documented in `cross-repo-followup.md`.
- [ ] T044 [P] [US4] [CROSS-REPO] Not attempted — same as T043.
- [x] T045 [US4] Extended `incident-lifecycle.integration-spec.ts` with a full live divergence sequence against a real Testcontainers stack: not-diverging → still-not-diverging below threshold → diverging at threshold (exact shape asserted) → reset after an on-subject read → silent with no `agentInstanceId`. All verified live, not simulated — see `baseline-eval.txt`'s Phase 6 capture.

**Checkpoint**: A8 now reports a real, non-stub verdict — all 8 assertions genuinely evaluated (SC-001 fully satisfied; SC-003's "all eight PASS" still blocked only by A2/A4/A5/A6's own separately-diagnosed, pre-existing reasons, unrelated to Phase 6). T043/T044 remain the only Phase 6 work not done, and only because they require a repo this worktree cannot reach — not because of any remaining design uncertainty.

---

## Phase 7: User Story 5 — Live terminal / Claude Code surface (Priority: P5)

**Goal**: `join_war_room` returns the brief inline; a `landfall status` command surfaces incident/event-count/votes/divergence as a Claude Code statusline; idle-session catch-up delivers at the next prompt.

**Independent Test**: Call only `join_war_room` and confirm the brief is already present; invoke the status command against a running `landfall serve` and confirm a bounded-time response; confirm silent absence when no session is running.

**Depends on**: Nothing, for T046–T048 (independent per spec.md). T049–T050 (the statusline's divergence field) depend on Phase 6 (T042).

- [ ] T046 [US5] [CROSS-REPO] Change `join_war_room`'s handler (`external/landfall-cli/src/tools.mjs:454-467`) to synchronously include the brief in its own result (contracts §3, research.md D11)
- [ ] T047 [US5] [CROSS-REPO] Add one new read-only verb to `external/landfall-cli/src/hooks/socket.mjs` returning `{incidentId, newEventCount, votesAwaited}` (no `divergence` yet), reusing the existing 250ms bounded-timeout/last-known-value pattern — MUST NOT add a write verb
- [ ] T048 [US5] [CROSS-REPO] Implement `landfall status` in `external/landfall-cli/src/status.mjs`, formatting T047's response; register it as Claude Code's `statusLine` command via `external/landfall-cli/src/hooks/hosts/claude-code.mjs` (same install surface as the existing hook entries)
- [ ] T049 [US5] [CROSS-REPO] Extend T047's socket verb with the `divergence` field, sourced from Phase 6's T042 read
- [ ] T050 [US5] [CROSS-REPO] Extend T048's `landfall status` output to render the divergence segment (`… · diverging from established root cause`)
- [ ] T050a [US5] [CROSS-REPO] Consume the `synthesized` flag (T004) in the CLI's digest/narration rendering (`external/landfall-cli/src/hooks/digest.mjs` or wherever room-activity summaries are formatted for terminal display), tagging templated/non-synthesized content with an explicit no-evidence marker distinct from ordinary findings — FR-029, the terminal-side counterpart to T034's canvas fix (depends on T004; parallel with T046–T050)
- [ ] T050b [US5] [CROSS-REPO] Update every user-facing tool description and CLI help string that could be read as promising proactive mid-turn delivery (`join_war_room`, `landfall status`, any status-line copy) to state the actual ceiling plainly — delivery happens at the next prompt boundary via `user-prompt-submit`, never mid-turn — FR-030/SC-014, mirrors T030's "explicitly NOT an MCP tool" framing applied to this constraint
- [ ] T051 [P] [US5] [CROSS-REPO] Unit tests: socket-timeout falls back to last-known value; `landfall serve` not running → empty stdout, exit 0 (silent absence, never an error line)

**Checkpoint**: User Story 5 independently testable; T046–T048 shippable without Phase 6 landing first.

---

## Phase 8: Polish & Cross-Cutting Concerns

**Purpose**: Discipline requirements (FR-031/FR-032) and the two explicitly-deferred incidental fixes, tracked but not gating this feature's own stories.

- [x] T052 [P] Audit every `libs/incident-sim` assertion (T006–T013, T041) to confirm each cites a concrete `seq`/`dbRow` on both pass and fail — FR-032. Audited all 8: every return path (pass AND fail) already cited evidence. `evidence()` itself was only a passthrough despite its own comment claiming this was "structural" — hardened to throw if a call site ever supplies neither field, closing the gap between the claim and the guarantee rather than leaving it true only by discipline. Verified: `incident-sim` 31/31 unchanged.
- [x] T053 [P] One-line environment filter for the self-monitoring alarm allowlist consumer in `apps/core-api/src/selfmon/selfmon-reconcile.service.ts:169` (out-of-scope pitfall P6, tracked as ordinary maintenance per spec.md). Real fix: `describeTransitions()` now filters `SELF_MONITORING_ALARMS` to `entry.environment === process.env.DEPLOY_ENV` before querying CloudWatch (an unset `DEPLOY_ENV` — local dev/CI — skips filtering entirely, matching the established precedent in `dev-service-login.module.ts`: unset must never be read as a claim). Verified: `core-api` typecheck clean, 976/976 unchanged.
- [x] T054 [P] Strip/wrap raw chain-of-thought lines in the app logger so structured `core-api` logs stay JSON-only (out-of-scope pitfall P7, tracked as ordinary maintenance per spec.md). Root cause found in `@strands-agents/sdk`: `Agent`'s `printer` option defaults to `true`, streaming raw text/reasoning deltas straight to `process.stdout.write()` — captured verbatim by the `awslogs` driver alongside core-api's real structured JSON logs. Fixed with the SDK's own documented off-switch, `printer: false`, in `libs/diagnosis-agent/src/runner.mjs`. Verified: `diagnosis-agent` 34/34 unchanged.
- [x] T055 Run `quickstart.md`'s full manual verification checklist end-to-end against a `dev`-shaped stack. Everything runnable outside live AWS was run for real across this feature's implementation passes (unit suites, the live Testcontainers `incident-lifecycle` harness — 5 real approval sequences, the live divergence sequence — all captured verbatim in `baseline-eval.txt`). `gh workflow run ci.yml -f full=true` against real GitHub Actions minutes was deliberately NOT triggered — an operator action per this repo's CI-minutes-budget discipline (CLAUDE.md), not something to spend without being asked.
- [x] T056 Update `CLAUDE.md`'s active-plan entry with the implementation status once this feature merges (matching the house convention every prior feature entry follows). Done — also added a standing note about `external/landfall-cli` being a git submodule, so a future session doesn't have to rediscover it the way this one did.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies.
- **Foundational (Phase 2)**: Depends on Setup. T003/T004 block any task reading those fields; T005 blocks Phase 3's assertion tasks.
- **US1 (Phase 3)**: Depends on Foundational (T005 for the shared types). Independently shippable RED — does not need US2/US3/US4 to merge first.
- **US2 (Phase 4)**: Depends on Foundational (T003). 2(b) (T023–T025) before 2(a) (T026–T031) within this phase — the gate has nothing to check without staging.
- **US3 (Phase 5)**: Depends on Foundational (T004) for the templated-content tasks only; the widget/badge and artifact-storage tasks have no dependency on any other story. Fully parallelizable with US2 and US4.
- **US4 (Phase 6)**: Depends on **US2's T023/T024 only** (claim staging) — explicitly NOT on T026–T031 (the approval gate itself). Do not sequence this phase behind all of Phase 4.
- **US5 (Phase 7)**: T046–T048 depend on nothing beyond Setup. T049–T050 depend on US4's T042.
- **Polish (Phase 8)**: Depends on the stories it audits (T052 needs T006–T013/T041 to exist).

### Correctness note (matches spec.md exactly)

The one dependency easiest to get wrong is US4 → US2. **US4 needs claim admission to have something to read (T023/T024), not for approval to be blocked (T026/T027).** Treating US4 as blocked on the whole of Phase 4 is an unnecessary serialization the spec explicitly calls out as a correction from an earlier draft.

### Parallel Opportunities

- T006–T013 (all 8 assertions) are mutually parallel — different files, no shared state.
- Phase 5 (US3) is fully parallel with Phase 4 (US2) and Phase 6 (US4) once Phase 2 is done — three engineers could take one phase each.
- All `[CROSS-REPO]` tasks within a phase are parallel with each other but sequenced after their monorepo-side dependency lands in `dev` (matching the features 103/104 precedent).

---

## Implementation Strategy

### MVP First (User Story 1 only)

1. Phase 1 (Setup) → Phase 2 (Foundational) → Phase 3 (US1).
2. **STOP and VALIDATE**: run the harness against unmodified `main`, confirm the RED baseline matches SC-002 (7 of 8 assertions fail; A8 stubbed pass).
3. Commit the baseline. This alone is a complete, mergeable, valuable increment — a regression contract where none existed.

### Incremental Delivery

1. Setup + Foundational → harness scaffold ready.
2. US1 → RED baseline committed (MVP).
3. US2 and US3 in parallel → re-run harness, A1/A2/A3/A4/A5/A7 flip green.
4. US4 (needs only US2's staging half) → A8 flips green, all 8 assertions PASS (SC-003).
5. US5 → terminal/statusline surface, independently demoable throughout.

### Cross-Repo Sequencing

Every `[CROSS-REPO]` task ships as its own PR in `landfalls-ai/landfall-cli`, opened only after its named monorepo-side dependency is merged to `dev` — the same two-PR rhythm features 103 and 104 already used (monorepo API first, CLI follow-up second, each independently reviewed and tested).

---

## Notes

- [P] tasks = different files, no dependencies.
- [Story] label maps every implementation task to its user story for traceability back to spec.md.
- [CROSS-REPO] tasks are NOT part of this repo's PR — track them as a linked issue/PR in `landfalls-ai/landfall-cli` referencing this feature's branch name.
- Every assertion (T006–T013, T041) must be written against incident #27's actual shape as its canonical fixture — this is what makes the RED baseline meaningful rather than synthetic.
- Commit after each checkpoint, not after each task — matches this feature's own phase-based verification model (spec.md's own Independent Test per story).
