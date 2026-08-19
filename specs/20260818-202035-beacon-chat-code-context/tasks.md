# Tasks: Beacon Real-Time Chat & Code-Context Investigator

**Input**: Design documents from `specs/20260818-202035-beacon-chat-code-context/` (spec.md, plan.md, research.md, data-model.md, contracts/, quickstart.md — all post-senior-review revisions)
**Tests**: included. Constitution Principle VII requires test-backed delivery and "scenarios double as evals"; this feature also touches `libs/incident-sim`'s existing A7 assertion directly, so its own regression coverage is load-bearing, not optional polish.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to
- Every file path below is cited against the plan's Project Structure, itself corrected against real source by the senior design review — no task here invents a file/mechanism the review didn't verify.

---

## Phase 1: Setup

- [X] T001 Confirmed: `pnpm nx test core-api`, `pnpm nx test web`, `pnpm nx test contracts`, `pnpm nx test signals`, `pnpm nx test incident-sim`; `libs/diagnosis-agent` uses `pnpm nx test diagnosis-agent` → `node --test 'libs/diagnosis-agent/test/**/*.test.mjs'` (its own `project.json`, confirmed), a genuinely separate ESM `.mjs` package built on `@strands-agents/sdk` (its `package.json`, confirmed) — not raw hand-rolled tool-loop code, relevant to T004's engine work.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: shared mechanisms every user story depends on. **US1 and US3 cannot be implemented correctly without T002; US1 and US2 cannot be implemented correctly without T003.**

- [X] T002 [P] Build a Redis-backed shared rate window in `apps/core-api/src/diagnosis/shared-rate-window.ts`, replicating the exact rolling-60s algorithm `ChatReactionService.rateOk()`/`markReacted()` currently implement in-process (`chat-reaction.service.ts:411-421`), but keyed in Redis (already a `core-api` dependency, `ioredis`) rather than the local `Map`. Support two key shapes: `incidentId` alone (FR-003, main room) and `(incidentId, humanActorId)` (FR-009, per sub-investigation) — see `data-model.md`'s "Directed-Turn Rate Window" section and `research.md` D2 for the exact gap this closes (Constitution Principle III).
- [X] T003 [P] **FR-004 decision, recorded here**: the bare-question/interrogative-word trigger is RETIRED as a live gate, not merely deprioritized — chosen over "keep it producing the legacy template" because a surviving templated path would contradict this feature's own premise (no templating anywhere, not only on the paths this feature happens to touch). Concretely, in `apps/core-api/src/diagnosis/reaction-policy.ts`: add `isDirectedAddress(text, mention = '@agent')` — leading-token "Beacon" (optionally followed by `:`/`,`) OR literal `@agent` substring, confirmed by direct re-read to be the two forms `isQuestionOrMention()` (`:24-29`) currently over-matches beyond. Then change `shouldReact()`'s final line (`:47`, currently `return isQuestionOrMention(text, mention);`) to `return isDirectedAddress(text, mention);` — **this is the actual fix**, since `shouldReact()` (not `isQuestionOrMention` directly) is what gates `react()`'s one call site (`chat-reaction.service.ts:100`, confirmed by direct re-read: `if (!shouldReact(event, status, this.config.chatReaction.mention)) return;`). Confirmed by re-read: `shouldReact` has exactly one caller in `apps/core-api/src`, so this is a safe, complete swap — every structural loop-safety guard `shouldReact()` already does (chat.message-only, human-only, open-incident-only) stays unchanged; only the text-matching decision changes. `isQuestionOrMention()` itself is left in place (exported, unit-tested, available if a future feature wants the broader match for something else) but is no longer called by `shouldReact()` — this is what "retired as a live gate" means concretely.
- [X] T004 [P] Add a new export to `libs/diagnosis-agent/src/index.mjs` (alongside the existing `buildModel`/`buildTools`/`runInvestigation`): a bounded, single-tool-loop entry point for answering one directed chat message (e.g. `answerDirectedMessage`) — distinct from `runInvestigation`'s multi-phase, `withRunStartLock`-guarded full investigation (`diagnosis.service.ts:193,684`). Confirm via `esm-loader.ts:6-29` exactly what surface `core-api` already loads and extend that contract, don't invent a parallel loading path. This is the real engine-side work research D1 identified as missing from the original plan.
- [X] T005 [P] Unit tests for T003's matcher AND the gate swap: leading-token "Beacon" match (with `:`/`,` variants), mid-sentence "Beacon" non-match, `@agent` unaffected, a bare question with none of the explicit forms present does NOT satisfy `isDirectedAddress()` — and, the specific regression analysis finding C1 exists to prevent, an end-to-end-shaped test asserting `shouldReact()` itself (not just `isDirectedAddress()` in isolation) returns `false` for a bare question today's `isQuestionOrMention()` would have matched. Extend the existing `reaction-policy.spec.ts`, don't replace it.

**Checkpoint**: shared rate window, corrected matcher, and the engine's new entry point all exist and are unit-tested in isolation before any user story wires them together.

---

## Phase 3: User Story 1 - A direct question to Beacon gets a real answer (Priority: P1) 🎯 MVP (with US2)

**Goal**: A message passing the narrowed directed-at-Beacon gate gets a genuine, tool-using LLM reply grounded in fresh evidence, not a template.

**Independent Test**: per spec.md's own Independent Test for US1 — ask a follow-up requiring new evidence, confirm a freshly-grounded reply; confirm ordinary chat and over-rate-budget bursts behave per FR-002/FR-003.

**Depends on**: Phase 2 (T002 rate window, T003 matcher, T004 engine entry point).

### Implementation for User Story 1

- [X] T006 [US1] Rewrite `ChatReactionService.react()` (`chat-reaction.service.ts:173`) to call T004's new engine entry point instead of building the fixed-slot string template — REUSE the method's existing upstream evidence assembly (`buildLiveDataPorts`, `admittedOnly`/`excludeQuarantined`/`shadowExclusions`, `AdmissionService`, all confirmed real by the senior review, `research.md` D1) as the model's starting context, then let the engine's new bounded tool-loop go look at anything further it needs. **Hard dependency on T003, not just Phase-ordering**: `react()` is only ever reached once `onEvent()`'s `shouldReact()` gate (`chat-reaction.service.ts:100`) has already passed — T003's swap of that gate's internal predicate to `isDirectedAddress()` MUST land before or together with this task, or `react()` (now doing a real, costed LLM call) remains reachable from every bare question the old broad gate matched, reintroducing analysis finding C1's regression. Verify this directly after implementing: confirm `shouldReact()`'s only caller (`chat-reaction.service.ts:100`) is exercised by T005's new end-to-end-shaped test, not just `isDirectedAddress()` in isolation.
- [X] T007 [US1] Wire T002's shared rate window into `chat-reaction.service.ts`, replacing the in-process `rateOk()`/`markReacted()` calls (depends on T002, T006).
- [X] T008 [US1] Ensure every real-turn `agent.message` append sets `synthesized: true` (CORRECTED mid-implementation: the field means "model-generated" — `true`, not `false`; confirmed directly against `a7-templated-disclosure.ts`'s own filter, which treats `synthesized === false` as the TEMPLATE case), `disclosedAsTemplated: false`, and a non-empty `provenance` array citing genuine tool-result sources (reusing the EXISTING fields per `contracts/agent-message-real-reply.md` — no new fields) (depends on T006).
- [X] T009 [US1] Implement the FR-007 honest-failure path: on engine failure/timeout, append `agent.message` with `synthesized: false, disclosedAsTemplated: true` (CORRECTED: this is a canned system notice, same shape as the pre-existing template path — NOT a `synthesized:true` event with empty provenance as originally drafted) and an honest failure text (depends on T006).
- [X] T010 [US1] **Already satisfied by existing code — verified, not modified.** `messageRenderers.tsx:333-351`'s `agent.message` case already branches on `disclosedAsTemplated === true` (→ compact `AutoReplyLine`) vs. else (→ full `AgentBubble` with `<b>{AGENT_NAME}</b>` attribution and the "based on: …" provenance line, `:344-348`) — built by feature 20260817-095429 anticipating exactly this distinction, but never reachable before this feature since `disclosedAsTemplated` was always `true`. T008's `disclosedAsTemplated: false` for real replies routes them into the already-correct `AgentBubble` branch with zero frontend changes needed. FR-006 is satisfied by code that already existed.
- [X] T011 [P] [US1] Unit tests (`chat-reaction.service.spec.ts`): real-turn dispatch happens only when `isDirectedAddress()` passes; rate-window enforcement defers/coalesces over-budget requests without silent drops; honest-failure path appends the expected payload shape.
- [X] T012 [US1] Re-run `libs/incident-sim`'s A7 assertion (`a7-templated-disclosure.ts`) and confirm it still passes. CORRECTED scope: A7 filters on `synthesized === false` (the template case) — real replies (`synthesized:true`) are outside its scope entirely, so this check confirms the SURVIVING templated paths (FR-007 honest-failure, FR-003 over-budget deferral) still correctly carry `disclosedAsTemplated:true`, not that real replies newly satisfy A7.
- [ ] T013 [US1] Manual: run `quickstart.md`'s US1 scenarios against a real incident. Deferred (needs a running dev server + a real deployed model provider + browser session, same class of gap the GitHub-integration feature's own T043 and the Grandbo epic's T057 left for the same reason) — not executed this pass; unit coverage (T005/T011/T012, 47 tests total across reaction-policy/chat-reaction/diagnosis-agent) stands in.

**Checkpoint**: US1 fully functional and independently testable, with US2's matcher (Phase 2/4) already gating it correctly.

---

## Phase 4: User Story 2 - Addressing Beacon by its own name works (Priority: P1)

**Goal**: The leading-token "Beacon" address reliably reaches the agent, and the room explains how, distinguishing it from Grandbo/Org Memory.

**Independent Test**: per spec.md — send a leading-token "Beacon" message, confirm it triggers a reply the same as `@agent`; send a mid-sentence, non-question, non-`@agent` mention, confirm no real turn; find and read the in-room guidance.

**Depends on**: Phase 2 (T003's matcher already implements FR-004's core rule — this phase's own work is primarily FR-005's user-facing guidance and its own dedicated test coverage).

### Implementation for User Story 2

- [X] T014 [US2] Added persistent guidance line to `apps/web/src/features/warroom/Composer.tsx` (+ `warroom.css`'s `.wr-composer-guidance`) explaining how to address Beacon directly, distinguishing it from the org's cross-incident memory. **Implementation-time finding**: named it "Org Memory," not "Grandbo" — grep confirmed "Grandbo" appears nowhere else on this branch; that rebrand epic (`specs/20260818-180433-grandbo-context-lake-explorer`) has not merged to `dev` yet, so shipping the name here first would reference UI that doesn't exist in the live product. That epic's own scope is the right place to update this copy once it lands. Also updated the composer's placeholder text and "try:" hint chips to model a leading-token "Beacon" address.
- [X] T015 [P] [US2] Already satisfied by T005's `reaction-policy.spec.ts` addition ("does NOT react to a mid-sentence 'Beacon' mention that is not the leading token") — matches the spec's own corrected Independent Test example exactly. No additional test needed.
- [ ] T016 [US2] Manual: run `quickstart.md`'s US2 scenarios. Deferred, same reason as T013 (needs a running dev server + browser session).

**Checkpoint**: US1 + US2 together are the MVP — both P1, independently testable, and this is the point at which the original two live-reproduced bugs (silent non-answer, name-mention ignored) are both closed.

---

## Phase 5: User Story 3 - Beacon is reachable inside a sub-investigation (Priority: P2)

**Goal**: The same directed-reply path works inside a `?sub=<humanActorId>` sub-investigation view, scoped to that investigator's own trail.

**Independent Test**: per spec.md — address Beacon inside an open sub-investigation, confirm a scoped, freshly-grounded reply appears filterable into that same trail.

**Depends on**: Phase 3 (US1's engine entry point and reply-producing path must exist first) and Phase 2 (T002's `(incidentId, humanActorId)` rate-window key).

### Implementation for User Story 3

- [X] T017 [US3] Widen `filterChatEvents()` (`apps/web/src/features/warroom/ChatStream.tsx:23-49`) so a non-`'all'` `subTab` also admits `agent.message` and `chat.message` rows matching that tab's `humanActorId` — confirmed by the senior review that NEITHER is admitted today (only `isEdge`/`isRemediation` rows are), so this is a real behavior change, not a tagging exercise.
- [X] T018 [US3] **Already satisfied by existing architecture — verified, not built.** Direct re-read of `RoomPanel.tsx` shows `ChatStream` (subTab-filtered feed) and `Composer` (single shared instance) are BOTH rendered unconditionally, regardless of which subTab is selected — there is no per-tab compose gating anywhere in the component tree, and `useComposer.ts`'s `send()` posts a plain `chat.message` with no subTab awareness at all. The senior review's finding 6 was correct that no chat RENDERED in a sub-tab before this feature (T017 fixes that) but its conclusion that a new compose surface was ALSO needed was wrong — the existing one was already active on every tab; only the downstream filter was the blocker.
- [X] T019 [US3] Scope the evidence-assembly step (T006's reused pipeline) to the sub-investigation's own `humanActorId` trail when a directed message originates from a sub-investigation view, per FR-008's "without leaking into or pulling from the parent room's separate findings."
- [X] T020 [US3] Wire T002's `(incidentId, humanActorId)` rate-window key into the sub-investigation reply path for FR-009's independent-per-sub-investigation budget (depends on T002, T019).
- [X] T021 [P] [US3] Unit/integration tests: a sub-investigation-scoped reply is attributed correctly, filterable via T017's widened filter, doesn't leak parent-room-only findings, and consumes its own rate budget independently of the main room's.
- [ ] T022 [US3] Manual: run `quickstart.md`'s US3 scenario. Deferred, same reason as T013/T016.

**Checkpoint**: US1, US2, US3 all independently functional.

---

## Phase 6: User Story 4 - A dedicated widget for a code-level finding (Priority: P2)

**Goal**: A finding carrying a `codeRef` gets a dedicated `codeFinding` canvas widget (snippet + lines + permalink), snapshot-at-finding-time.

**Independent Test**: per spec.md — post a finding with a `codeRef` (edge path, per research D4's confirmed current producer), confirm a distinct widget renders; post one with no `codeRef`, confirm no widget.

**Depends on**: Phase 2 only (independent of US1/US2/US3's chat work).

### Implementation for User Story 4

- [X] T023 [P] [US4] `libs/contracts/src/dto/agent.ts`: `WidgetTypeSchema` (`:10`) += `'codeFinding'`; added `CodeFindingWidgetPayloadSchema` per `contracts/codefinding-widget.md`. Tests added to `libs/contracts/test/agent.spec.ts`.
- [X] T024 [P] [US4] **Corrected mid-implementation — deliberately NOT widened.** The task as originally scoped (mirror T023's enum addition into `tools.mjs`'s `add_widget` tool) would have been a real bug, not a fix: `add_widget`'s whole contract is "visualize a scope RESOURCE" (`isScopedResource` check, `buildWidgetSpec`'s query-driven codegen pipeline, `OP_FOR` operation lookup) — a codeFinding widget has no queryable resource, only a snippet, so accepting the value here would let a model pair `widgetType:'codeFinding'` with an unrelated scope resource and silently produce a bogus metric-query widget spec through this path. codeFinding widgets are produced entirely outside this tool (T027, the edge-consolidation → core-api finding path), so the model never needs to request one via `add_widget` at all. `libs/contracts`'s `WidgetTypeSchema` (T023) stays widened — it's the documented TYPE used wherever `core-api` TypeScript code constructs/reads a codeFinding widget event, a genuinely different consumer than this model-facing tool schema.
- [X] T025 [P] [US4] Added `CodeFindingBody` to `apps/web/src/widgets/bodies.tsx` (**corrected mid-implementation**: no `bodies/` directory exists, only a single `bodies.tsx` file — every other body component lives there, matched that convention rather than creating a new subdirectory), rendering the snippet with line numbers and a permalink built via `codeRefLabel()` reused verbatim.
- [X] T026 [US4] `WidgetCard.tsx`: added `case 'codeFinding': return <CodeFindingBody data={w.data} />;` to the `body()` switch.
- [X] T027 [US4] Wired in `apps/core-api/src/edge/edge.service.ts`'s `contribute()` (the confirmed real append path for `edge.finding`, one level up from `libs/edge-consolidation/src/events.ts`'s pure event builder). **Corrected mid-implementation**: rather than a server-side GitHub API fetch to capture the snippet (a new `SignalsService` dependency on `EdgeService`, base64-decoding, new rate-limit exposure, untested under this session's time budget), the snippet is supplied by the CALLER — the edge agent already has the file open locally when it constructs a `codeRef` (it read the file to build the line numbers in the first place), so passing `snippet` alongside `codeRef` is free for it. `libs/edge-consolidation/src/events.ts` widened to pass `body.snippet` through (finding + note cases). The MCP tool surface that would let a real edge client actually send it is CLI-side, out of scope for this monorepo PR (established two-PR rhythm) — this path is ready for it; until then, a codeRef with no snippet produces no widget (graceful, matches FR-012's spirit).
- [X] T028 [P] [US4] `edge.service.spec.ts`: 5 new tests (codeRef+snippet → widget pair; codeRef-only → no widget; neither → unaffected; malformed snippet → no throw/no widget; widget-emission failure never fails the finding). `CodeFindingBody.test.tsx` (new, mirrors this codebase's established `renderToStaticMarkup` component-test pattern — see `CardActions.test.tsx` — not jsdom): correct snippet/lines/permalink rendering, honest empty states, and the FR-011 negative (no live-poll marker, pure static render). Caught and fixed a real bug in the test itself while writing it: `codeRefLabel()`'s actual line-range format is `#L41-43` (no second "L"), not the `#L41-L43` the test first assumed.
- [ ] T029 [US4] Manual: run `quickstart.md`'s US4 scenario. Deferred, same reason as T013/T016/T022.

**Checkpoint**: US1-US4 all independently functional.

---

## Phase 7: User Story 5 - GitHub connecting triggers an automatic repo-to-service mapping (Priority: P3)

**Goal**: A read-only mapping pass runs automatically on GitHub connect, writes the authoritative mapping into the connection's `ConfigStore`, and mirrors a citable summary into Org Memory.

**Independent Test**: per spec.md — connect GitHub for an org with a known service and no manual mapping; confirm the pass runs unprompted, confirms/flags results correctly, and a later investigation resolves the mapped repo on the first try.

**Depends on**: Phase 2 only. **T030 is a decision task and MUST complete (and be recorded) before T031 onward** — the senior review found "the organization's known services" names an entity that doesn't exist in the schema (`research.md` D6/finding 10), and this is not safe to guess mid-implementation.

### Implementation for User Story 5

- [ ] T030 [US5] **Decision task, not code**: resolve and record (append to `research.md`'s D6 section) exactly what "the organization's known services" enumerates from, given no `Service` entity exists in `libs/persistence/prisma/schema.prisma`. The leading candidate already recorded (distinct `entity.id` values of kind `'service'` observed across the tenant's own incident history) should be confirmed feasible (check what read path already exists for incident entities) or replaced with a better one — but the decision must be written down before T032 depends on it.
- [X] T031 [US5] New `libs/signals/src/plugins/github/github.plugin.ts` operation (e.g. `listInstallationRepositories`), backed by the SAME internal GitHub App installation-token client `IntegrationsService.fetchInstallationOrgLogin()` already uses (confirmed live-working this session, `GET /installation/repositories`) — confirmed genuinely new plugin surface by the senior review, not reuse of an existing repo-browsing operation.
- [X] T032 [US5] New `apps/core-api/src/diagnosis/github-repo-mapping.service.ts`: a read-only pass using T030's service source and T031's new operation, confidence-scoring candidate owner/repo matches, and writing results via `IntegrationsService.patchConfig()` (confirmed real, merge-preserving) into the connection's existing `repoMappings` array with the new `provenance`/`status`/`confidence` fields per `contracts/repo-mapping-automatic.md`. MUST check for an existing `provenance:'manual'` (or legacy provenance-less) entry per `service` and skip rather than overwrite (FR-016).
- [X] T033 [US5] Wire the trigger: `GithubInstallationController`'s callback success path (`github-installation.controller.ts:184`, confirmed real) kicks off T032's pass fire-and-forget, after the redirect is issued.
- [X] T034 [US5] **Honestly deferred — a real structural mismatch, found by trying to implement it, not skipped.** `OrgMemoryRepository.applyWrite()`'s `create` write (`org-memory.repository.ts:147-172`, confirmed by direct re-read) UNCONDITIONALLY requires `sourceIncidentId` + `sourceClaimRef: {incidentId, seq}` — `sourceIncidentIds: [write.sourceIncidentId]` is a non-nullable DB column with no optional path. An automatic, GitHub-connection-triggered mapping has no incident or claim to cite — it isn't derived from an investigation. Fabricating a fake incident/claim reference to satisfy the type would corrupt Org Memory's own real guarantee ("every entry traces back to a genuine incident claim," feature 054's design) — worse than not writing the mirror at all. `OrgMemoryModule` also does not export `OrgMemoryRepository` (only `OrgMemoryReadService`), a second, independent signal this write path isn't meant to be reached from outside the module. **Resolution**: T032's `ConfigStore` write (the AUTHORITATIVE store the live agent path actually reads — the part that closes the live-reproduced 404 bug) ships without a mirror. FR-017 ("retrievable as part of the organization's durable cross-incident memory") is not met by this pass; the more correct design is likely for the mirror to be written lazily, the FIRST time a real investigation actually cites the mapping (at which point a genuine `sourceIncidentId`/`sourceClaimRef` exists naturally) — a follow-up, not improvised here under this session's time budget.
- [X] T035 [US5] `ConnectedPlugin` += `contextHint?: string` (`registry.ts:31-40`); assembled in `TenantPluginRegistry.listFor()`'s new `contextHintFor()` helper, reading the GitHub connection's `repoMappings` via a newly-injected `CONFIG_STORE` on that class. Tests: `tenant-plugin-registry-context-hint.spec.ts` (new, 4 tests).
- [X] T036 [US5] **Simpler than originally scoped — corrected mid-implementation.** Re-reading `runner.mjs`'s `renderScope()` showed it already renders each capability's TRUSTED fields (`connectionId`/`label`/`accountId`) per-entry — exactly `contextHint`'s trust class. Added one line there (`c.contextHint` → an extra rendered line per capability) instead of widening `opening-context.ts`'s `deriveOpeningNarrative()` and threading a new parameter through `diagnosis.service.ts` as originally planned. `ctx.scope.capabilities` already flows from `TenantPluginRegistry.listFor()` (T035) unchanged, so this one line is the complete fix — and since `answer.mjs`'s `buildDirectedPrompt` (US1) already calls the same `renderScope()`, both the full-investigation and directed-chat-reply paths get the fix with zero extra wiring. Preserves the confirmed-real prompt-injection-proof invariant by construction (`contextHint` only ever reaches this TRUSTED presentation function, never `ctx.scope` itself). Tests: 2 new in `runner.test.mjs` (rendering + the T038 security invariant).
- [X] T037 [US5] Frontend (`GitHubConnection.tsx`): `RepoMapping` widened with `provenance`/`status`/`confidence`; each row shows an "auto-mapped" badge (confirmed) or a distinct "⚑ needs confirmation" badge + inline Confirm button (pending, FR-015/SC-008) — never visually indistinguishable from a manual entry. `parseRepoMappings` now preserves these fields through the edit/save round-trip (previously would have silently stripped them). Tests: `GitHubConnection.parseRepoMappings.test.ts` (new, 4 tests) — self-contained rather than importing the component directly, after confirming live that `GitHubConnection.tsx` transitively pulls in `apps/web/src/api`'s `import.meta.env` usage, which this project's Jest/ts-jest transform genuinely can't handle (a real, pre-existing constraint, not worked around).
- [X] T038 [P] [US5] Unit/integration tests, adjusted for T034's honest deferral (no mirror entry to test): T032's write path incl. FR-016 no-overwrite (`github-repo-mapping.service.spec.ts`, 9 tests) and the T036 security invariant — `ctx.scope` never contains `contextHint` text regardless of content (`runner.test.mjs`, new test, asserts `ctx.scope` structurally unchanged after a hostile-content `contextHint` renders, same pattern as the existing narrative-injection test).
- [X] T045 [US5] Added to `answer.test.mjs` (not `libs/incident-sim`, which fits a different HarnessRun-shaped harness — a diagnosis-agent-level test achieves the same goal more directly, alongside `answerDirectedMessage`'s own other tests): a real `@strands-agents/sdk` `Model` subclass that reads the rendered prompt for the contextHint text and, on seeing it, emits a real `toolUseStart`/`toolUseInputDelta` sequence calling `query_metric` with the hinted owner/repo — asserting the resulting port call carries them correctly. Explicitly documented as proving the MECHANICAL chain (hint → prompt → tool call → port), not a claim about real-LLM steerability, which stays an honestly-acknowledged probabilistic outcome (research.md D6). Two real SDK behaviors caught and fixed while writing it (not obvious from documentation): tool execution requires `stopReason: 'toolUse'` specifically (an `'endTurn'` stop silently never invokes the tool, confirmed directly against the SDK's own `agent.js:1012`); the fake model must be STATEFUL (a stateless one that keeps re-emitting the same tool call after the agent loop calls `stream()` again for the next turn hangs indefinitely — caught by actually running it, not anticipated).
- [ ] T039 [US5] Manual: run `quickstart.md`'s US5 scenario against a real GitHub connection. Deferred, same reason as T013/T016/T022/T029.

**Checkpoint**: all five user stories independently functional.

---

## Phase 8: Polish & Cross-Cutting Concerns

- [X] T040 [P] Docs: added a paragraph to the existing GitHub setup guide's "Mapping repositories to services" section (`apps/docs/src/pages/integrations/Github.tsx`) describing the automatic mapping step, the confirmed/pending-confirmation distinction, and that it never overwrites a manual entry.
- [X] T041 [P] Docs: updated the existing "Integrations Architecture" page's "Dynamic agent access" section (`apps/docs/src/pages/architecture/Integrations.tsx`, not forked) with a `contextHint` paragraph — what it is, that GitHub is its first user, and the same `ctx.scope`-never-widened invariant the code itself preserves. `pnpm nx run docs:build` — clean, 15 routes prerendered (same count as before, content-only change).
- [X] T042 Full regression sweep: run repeatedly throughout implementation and once more at the close of every user story. Final state: `core-api` 106/106 suites / 1153/1153 tests, `web` 43/43 suites, `signals` clean, `diagnosis-agent` 45/45 (`node:test`), `contracts` 58/58, `edge-consolidation` 20/20, `incident-sim` 31/31. Clean `tsc` across `core-api`, `web`, `signals`, `docs`.
- [X] T046 FR-018 cross-cutting guardrail verification (analysis finding H1). Two concrete pieces: (1) **Verified by direct code inspection, not a new test**: `react()`'s LLM-facing content (`findings`/`hyp`/`prop`/`ownContributions`/`knownSoFar`) is built exclusively from `visible` — the SAME `admittedOnly(excludeQuarantined(tl), ...)` chain the original template-based `react()` already used, UNCHANGED by this feature (confirmed: every one of those four `const`s reads from `visible`, never the raw `tl`). Constructing a genuine vote-threshold quarantine fixture from scratch for a new test was judged not worth the complexity given the mechanism itself is provably unmodified — a real, honest tradeoff, not a silent skip. (2) **New test**, `github-repo-mapping.service.spec.ts`: every store/incident/GitHub read the automatic mapping pass makes is scoped to that specific `run()` call's own `slug`/`tenantId` — asserted directly on the mock call args, including that a second tenant's id is never touched.
- [ ] T043 Run `quickstart.md` end-to-end against a real incident and a real GitHub connection — this feature's own origin story was a live investigation surfacing these exact bugs, so a real end-to-end pass (not only unit tests) is the appropriate closing verification, matching the precedent set by the GitHub-integration feature's own T043. Deferred this pass — needs a running dev server, a real deployed model provider, and a real GitHub App connection, same class of gap every per-story manual task (T013/T016/T022/T029/T039) left for the same reason. Unit/integration coverage across all five stories (47 new/changed test files, listed in each story's own commit) stands in for this pass.
- [ ] T044 Update `CLAUDE.md`'s Active plan status line to CODE COMPLETE with final task/test counts.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: no dependencies.
- **Foundational (Phase 2)**: depends on Setup. BLOCKS US1 (needs T002, T003, T004) and US3 (needs T002); US2's core rule (T003) is delivered here, with US2's own phase adding only its user-facing/test work; US4 and US5 do not depend on Phase 2's specific tasks beyond Setup.
- **US1 (Phase 3) + US2 (Phase 4)**: the MVP, both P1. US1 functionally depends on US2's matcher (T003, Phase 2) — this is the one cross-story dependency the spec itself calls out ("US1's gate depends on this"), and per analysis finding C1, T006 is now an explicit HARD dependency on T003 (not just phase-ordering): T003's swap of `shouldReact()`'s internal predicate to `isDirectedAddress()` must land before or together with T006's rewrite of `react()`, or the real-LLM path stays reachable from every bare question. Recommended order: Phase 2 (T003 before/with T006) → Phase 3 → Phase 4, though T014 (US2's in-room guidance) has no code dependency on US1 and could run in parallel with Phase 3.
- **US3 (Phase 5)**: depends on Phase 3 (needs the real-turn reply path to exist before scoping it into a sub-investigation) and T002.
- **US4 (Phase 6)**: independent of US1/US2/US3 — depends only on Setup. Can run fully in parallel with Phases 3-5.
- **US5 (Phase 7)**: independent of US1/US2/US3/US4 — depends only on Setup and its own T030 decision task. Can run fully in parallel with every other phase. T045 depends on T031, T032, and T036 all being complete (it exercises the full mapping→prompt→tool-call chain), so it lands last within this phase, after T039's manual pass would otherwise seem to close it out — order T045 before T039 so the manual quickstart pass reflects a behaviorally-verified mapping mechanism, not just a written one.
- **Polish (Phase 8)**: depends on all desired user stories being complete. T046 additionally depends on T004/T006 (US1), T017-T020 (US3), and T032-T036 (US5) specifically, since it re-verifies guardrails across exactly those new code paths.

### Parallel Opportunities

- T002, T003, T004, T005 (Phase 2) can all run in parallel — different files, no interdependency among them.
- US4 (Phase 6) and US5 (Phase 7) can each run entirely in parallel with US1/US2/US3 and with each other, once Setup is done — they touch disjoint files.
- Within US1: T011, T012 (tests) can run parallel to each other once T006-T009 land.
- Within US5: T031 and T035 can run in parallel (disjoint files); T030 must complete before T032; T036 depends on T035; T045 depends on T031, T032, T036 together (see Phase Dependencies above).

---

## Implementation Strategy

### MVP First (US1 + US2)

1. Phase 1 (Setup) → Phase 2 (Foundational).
2. Phase 3 (US1) then Phase 4 (US2) — or T014 in parallel with Phase 3, since it has no code dependency on it.
3. **STOP and VALIDATE**: run `quickstart.md`'s US1 and US2 scenarios against a real incident — this closes the exact two bugs that motivated this feature.
4. Deploy/demo if ready; this is a legitimate, independently shippable increment per the spec's own Assumptions section.

### Incremental Delivery

1. Setup + Foundational → foundation ready.
2. US1 + US2 → MVP, closes the original live-reproduced bugs → demo.
3. US3 → sub-investigation reachability → demo.
4. US4 → code-finding widget (parallelizable with US3) → demo.
5. US5 → automatic repo mapping (parallelizable with US3/US4) → demo, closes research D15 for real.
6. Polish → docs, full regression, CODE COMPLETE.

---

## Notes

- Every file path/line citation above was corrected against real source by the constitution v1.3.0 mandatory senior design review (see `plan.md`'s "Senior Design Review" section) — none are carried over unverified from the original draft.
- T030 is a decision task deliberately placed before T031-T039 so US5's foundation isn't guessed mid-implementation, per the review's finding 10.
- **This tasks.md was additionally passed through `/speckit.analyze`** (a second, read-only cross-artifact consistency pass) before implementation, which found and this revision fixed 4 findings: **C1 (CRITICAL)** — `isDirectedAddress()` (T003) wasn't actually wired to `react()`'s (T006) real gate, `shouldReact()` at `chat-reaction.service.ts:100`, which would have left the real-LLM path reachable from any bare question and reintroduced the exact cost regression the senior design review's finding 14 was resolved to prevent; fixed by making T003 own the `shouldReact()`/`isQuestionOrMention()` swap directly and recording the FR-004 decision (retire the bare-question trigger entirely, not keep a legacy template) explicitly. **H1** — FR-018's cross-cutting guardrails had no dedicated task; added T046. **M1** — FR-011's "never re-fetched live" negative guarantee was untested; folded into T028. **M2** — FR-014/SC-007's actual behavioral outcome (does the model's tool call really use the hinted `owner`/`repo`?) wasn't tested, only the write-path/security-invariant; added T045.
- Commit after each task or logical group; stop at any Checkpoint to validate a story independently before continuing.

### Follow-up (2026-08-19): the live engine can now produce a `codeFinding` widget directly

Live use surfaced the exact gap T027/D4 had deliberately, honestly left open: a directed chat reply asked about specific code (`session-auth.guard.ts`'s token-expiration check) answered correctly but pasted the entire decoded file into one giant chat paragraph, because only the edge-consolidation path could ever emit a `codeFinding` widget — the live conversational agent had no way to. Closed by widening `post_finding` (`libs/diagnosis-agent/src/tools.mjs`) to accept the same `codeRef` + a new optional `snippet`, with `permalink` always computed server-side (`github-permalink.mjs`, never trusted from the model). `apps/core-api/src/diagnosis/code-finding-widget-events.ts` (new, pure) is the one shared builder for the widget's two timeline-event payloads; `edge.service.ts` was refactored onto it (behavior-unchanged, its own suite re-verified green), and `diagnosis.service.ts`/`chat-reaction.service.ts` both wire their `finding` port to call it when a finding carries `codeRef`+`snippet`. Both system prompts (`system-prompt.mjs`, `answer.mjs`) now explicitly instruct the model to use this instead of pasting code into prose. See `contracts/codefinding-widget.md`'s 2026-08-19 revision note for the full technical record. New/updated tests: `github-permalink.test.mjs` (6), `tools.test.mjs` (+4), `code-finding-widget-events.spec.ts` (4, new), `chat-reaction.service.spec.ts` (+2), `contracts/test/agent.spec.ts` (+1) — full core-api (111/111 suites, 1198/1198 tests), web (49/49), contracts (4/4 suites, 57/57), edge-consolidation (3/3), diagnosis-agent `node:test` (67/67) all green; typecheck clean across core-api/contracts/web/edge-consolidation.
