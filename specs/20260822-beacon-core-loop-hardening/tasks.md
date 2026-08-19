# Tasks: Beacon Core Investigation Loop Hardening

**Input**: Design documents from `/specs/20260822-beacon-core-loop-hardening/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, quickstart.md (all revised
2026-08-20 per the senior design review)

**Organization**: Grouped by user story (spec.md P1/P1[deferred]/P2/P2/P3). Story 1 (P1) has
no implementation tasks this pass — see "Deferred" section at the end, not a numbered
phase, per the operator decision recorded in spec.md's Clarifications (2026-08-20).

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

- [X] T001 Confirm the local verification environment is ready (feature 119/120's own
  setup, unchanged by this feature): `pnpm dev:up`, `ollama serve` with `qwen3-coder:30b`
  pulled, `pnpm nx serve core-api` and `pnpm nx serve web` both up,
  `DIAGNOSIS_DATA_SOURCE=live` in `.env`. No new setup this feature requires — this task is
  a verification checkpoint, not new provisioning. **Done** — LocalStack + Postgres up,
  both Ollama models pulled (`qwen3-coder:30b` default), core-api on :3001, web on :5173,
  `DIAGNOSIS_DATA_SOURCE=live` confirmed.

---

## Phase 2: Foundational

None — no shared, blocking prerequisite spans multiple stories. Note (not a task): Stories
2 and 3 both edit `libs/diagnosis-agent/src/tools.mjs`, but touch different tools
(`add_widget`/`check_widget_status` vs. `raise_hypothesis`/`query_org_memory`) — sequence
them (Story 2's tasks before Story 3's within that one file) rather than parallelizing
edits to the same file, per Dependencies below.

---

## Phase 3: User Story 2 - Widget resolution is general, and retries genuinely (Priority: P1)

**Goal**: A concluded hypothesis naming a queryable metric gets a real chart on the
dashboard, for any resource the investigation can query — not only a small hardcoded set —
and a retryable widget failure gets a genuinely different second attempt instead of a
silent, invisible "success."

**Independent Test** (spec.md): run `db-pool-exhaustion`; confirm a `chart` widget exists
for the DB-connection-pool metric named in the concluded hypothesis's evidence.

- [ ] T002 [P] [US2] Unit tests in `libs/diagnosis-agent/test/tools.test.mjs` and
  `apps/core-api/src/dashboards/widget-request.spec.ts` for the corrected params-threading
  design (research.md R2a, refined during implementation): `add_widget` called with
  optional `operation`/`params` (mirroring `query_metric`'s own shape) carries them through
  `buildWidgetSpec` into `AgentWidgetSpec.request.query`; `mapWidgetRequest` passes them
  through into `MappedWidget`; omitted, behavior is byte-identical to today (`OP_FOR`
  default applies). Also confirm the existing 12 demo-scenario entries in
  `live-resource-catalog.ts` are UNCHANGED (that file is not edited by this story — the
  fix lives entirely in the tool schema + mapping layer, not the resolver).
- [ ] T003 [US2] Widen `add_widget`'s `inputSchema` in `libs/diagnosis-agent/src/tools.mjs`
  with two OPTIONAL fields, `operation`/`params`, in `query_metric`'s exact existing shape
  — a concept the model already knows. Wire them through the callback into
  `buildWidgetSpec`'s request object.
- [ ] T004 [US2] Update `codegen.mjs`'s `buildWidgetSpec` and
  `apps/core-api/src/dashboards/widget-request.ts`'s `AgentWidgetSpec`/`mapWidgetRequest`
  to carry `operation`/`params` through end to end when supplied, falling back to today's
  `OP_FOR`-derived operation and no-params behavior when omitted (research.md R2a's
  implementation-time correction — `live-resource-catalog.ts` itself is NOT edited;
  `SignalsDataProxy.fetch`'s existing null-resolver fallback already uses
  `invocation.operation`/`invocation.params` directly once they're populated).
- [ ] T005 [US2] Fix `enqueueTask`/the `widget:` port in `apps/core-api/src/diagnosis/diagnosis.service.ts`
  to actually return/expose the chained promise's eventual result (currently returns
  `undefined` — research.md R2's S4 correction), so a real build/render outcome can reach
  back to the tool layer.
- [ ] T006 [US2] Add the per-run `widgetAttempts` closure-scoped map (data-model.md) inside
  `buildTools(ctx, ports)` in `libs/diagnosis-agent/src/tools.mjs`; wire
  `buildAndRenderWidget`'s real outcome (via T005's fixed port) into it, keyed by resource,
  recording `count`/`lastError`/`stage`/`lastParams`.
- [ ] T007 [US2] Change `add_widget`'s callback in `tools.mjs`: consult `widgetAttempts`
  before delegating to `ports.widget(spec)`; a prior `stage: 'scope'` failure at this
  resource is rejected immediately without spending a retry attempt (`REJECTED: this
  resource has no possible widget rendering — do not retry it.`); once the configured
  attempt bound (a config value, e.g. alongside `chatReaction.maxPerMin`'s existing
  configured-not-hardcoded convention — research.md N8) is reached, reject with
  `REJECTED: already attempted this resource N times; check_widget_status for the last
  error.` instead of the unconditional "created" string returned today.
- [ ] T008 [P] [US2] Implement the new `check_widget_status` read-only tool in `tools.mjs`:
  input `{ resource: string }`, output `{ status, attempts, lastError?, stage? }`
  (data-model.md); description states plainly that `pending` is the common immediate
  result and means "move on, don't immediately re-check" (research.md R2a); description
  wording avoids the `FORBIDDEN` write-verb pattern (`test/tools.test.mjs`'s existing test
  — research.md S8, no "create"/"created" etc. in the description). Append it to the tool
  array in the same position discipline as `query_org_memory` (after the existing read
  tools); update `TOOL_NAMES`.
- [ ] T009 [US2] Update `libs/diagnosis-agent/test/tools.test.mjs`: the hardcoded
  sorted-name list (now includes `check_widget_status`), the positional-destructuring
  indices if shifted, and new test cases for `add_widget`'s bounded-retry/REJECTED
  behavior and `check_widget_status`'s output shape.
- [ ] T010 [US2] Update `libs/diagnosis-agent/src/system-prompt.mjs`: instruct the agent
  to build a widget for the metric backing its own hypothesis (before or immediately after
  `raise_hypothesis`, if no widget already visualizes that resource) — explicitly telling
  it to pass the SAME `operation`/`params` it already used in the `query_metric` call that
  produced that evidence, using `add_widget`'s new optional fields (T003), so a
  non-canonical metric actually renders instead of silently failing — and to treat
  `check_widget_status`'s `pending` result as "do something else now."
- [ ] T011 [US2] Local-harness live verification (quickstart.md Story 2): run
  `db-pool-exhaustion` clean via `pnpm nx run diagnosis-agent:local-harness --
  --scenario=db-pool-exhaustion`; pull the real timeline; confirm a `chart` widget exists
  for the DB-connection-pool metric, and that any non-`scope`-stage `agent.widget.failed`
  is followed by a genuinely-varied retry. Record the real result (pass/fail, with
  evidence) in this file's own outcome notes once run.

**Checkpoint**: A concluded hypothesis's own evidence metric is genuinely renderable, for
any resource the investigation can query — not contingent on Story 1's deferred fix.

---

## Phase 4: User Story 3 - Org memory is consulted, deterministically (Priority: P2)

**Goal**: No investigation reaches a concluded hypothesis without an org-memory
consultation having happened first, with zero new risk of the enforcement itself causing a
give-up run — and the consultation becomes observable on the timeline for the first time.

**Independent Test** (spec.md): run the org-memory sequence 5 times clean; confirm the
consultation happened before every concluded hypothesis, in all 5 runs.

- [ ] T012 [P] [US3] Unit tests in `test/tools.test.mjs` for the self-satisfying guard:
  `raise_hypothesis` called with `orgMemoryConsulted` false triggers a consultation
  (`ports.orgMemory.query` called with the hypothesis statement as topic) and then
  proceeds to `ports.hypothesis(i)`, no rejection; called with it already `true` (the
  model called `query_org_memory` itself first) behaves byte-identically to today; both
  paths leave `orgMemoryConsulted` `true` afterward.
- [ ] T013 [US3] Add `orgMemoryConsulted` closure state (data-model.md) inside
  `buildTools(ctx, ports)` in `tools.mjs`; wire `query_org_memory`'s existing callback to
  set it `true` the moment it runs (regardless of whether it finds anything — an empty
  result still counts as consulted).
- [ ] T014 [US3] Change `raise_hypothesis`'s callback in `tools.mjs`: on first call in a
  run where `orgMemoryConsulted` is `false`, perform the consultation itself
  (`ports.orgMemory.query(ctx, i.statement)`), fold any match into the citation path the
  same way an explicit `query_org_memory` call already does, set the flag `true`, THEN
  proceed to `ports.hypothesis(i)` — no rejection-and-hope-for-retry (research.md R3's
  corrected design, replacing the original draft's mechanism).
- [ ] T015 [US3] Add narration for the org-memory consultation — a `ports.narrate` call
  (new `kind`, or folded into the existing `query`/`query-failed` shape `query_metric`
  already uses) — wherever the consultation actually happens (either the direct
  `query_org_memory` call or T014's fallback), so it becomes a real, observable timeline
  fact for the first time (research.md R3/M7 — previously invisible even when it happened).
- [ ] T016 [US3] Local-harness live verification (quickstart.md Story 3): run the
  harness's org-memory sequence
  (`libs/diagnosis-agent/local-harness/checks/org-memory.ts`) 5 times clean; confirm the
  new narration event appears in the second investigation's timeline in all 5 runs; confirm
  at least one run exercises T014's self-satisfying fallback path directly (not just the
  model voluntarily complying). Record the real result.

**Checkpoint**: FR-006's guarantee is real and evidenced — zero hypotheses without a
consultation, across 5 real clean runs, with no new give-up risk introduced.

---

## Phase 5: User Story 4 - A plain message gets a visible, room-wide directedness cue (Priority: P2)

**Goal**: Anyone viewing an open incident's room sees a clear, client-side-only indicator
when a plain human message wasn't addressed to Beacon by name — no new backend event, no
change to when Beacon actually replies.

**Independent Test** (spec.md): post a plain, undirected human message during an open
incident; confirm the indicator renders for any viewer.

- [ ] T017 [P] [US4] Create `apps/web/src/features/warroom/isDirectedAddress.ts`: the
  duplicated ~4-line predicate (NOT a `libs/contracts` import — research.md R4's
  corrected decision, since `apps/web` cannot resolve that package), with a comment
  pointing at `apps/core-api/src/diagnosis/reaction-policy.ts` as the source of truth and
  a note to keep both in sync.
- [ ] T018 [P] [US4] Unit tests in `apps/web/src/features/warroom/messageRenderers.test.tsx`
  mirroring `reaction-policy.spec.ts`'s existing test cases for `isDirectedAddress`, so a
  future drift between the two copies fails a test in both places.
- [ ] T019 [US4] Add `RenderContext.incidentOpen?: boolean` in `messageRenderers.tsx`
  (additive, same pattern as the existing `answers`/`appliedExternally` fields).
- [ ] T020 [US4] Update `renderMessage`'s `chat.message` case in `messageRenderers.tsx`:
  render a room-visible inline indicator (mirroring the existing `wr-answered-by` visual
  pattern) when `isDirectedAddress(text) === false`, the event's `actorType === 'human'`
  (excluding agent/edge-authored `chat.message` rows — research.md R4/S7), and
  `ctx.incidentOpen` is true.
- [ ] T021 [US4] Thread `incidentOpen` through `ChatStream.tsx`'s `RenderContext`
  construction, sourced from `RoomPanel.tsx`/`apps/web/src/pages/WarRoomPage.tsx`'s
  existing status data — "open" means not resolved/closed/archived, consolidating the
  three independent terminality checks the senior review found
  (`reaction-policy.ts`'s `isIncidentOpen`, `incident-events.ts`'s
  `TERMINAL_INCIDENT_STATUSES`, `WarRoomPage.tsx`'s own `archived` check) rather than
  adding a fourth (research.md R4). No new API call — the page already loads this for its
  own status badge.
- [ ] T022 [US4] Live verification (quickstart.md Story 4): post a plain, undirected,
  human-authored chat message during an open incident via the real UI; load the room as a
  different viewer and confirm the indicator renders; confirm it does NOT render on a
  resolved/closed/archived incident or under an agent-authored message. Record the real
  result.

**Checkpoint**: FR-008/009 are real and evidenced — a room-visible cue exists with zero
change to the underlying reply gate.

---

## Phase 6: User Story 5 - Round-trip density is measured, not presupposed (Priority: P3)

**Goal**: A real, recorded before/after comparison exists — whichever way it goes.

- [ ] T023 [US5] Run the same scenario twice (current `query_metric`/log-read
  `limit`/window vs. a deliberately widened one), holding model and scenario fixed;
  compare `agent.query` event counts and whether both runs reach `agent.run.concluded`.
  Consider using `@strands-agents/sdk`'s existing `options.limits` (turns/tokens) —
  currently unused by `runner.mjs` — to make the "round-trips saved" comparison bounded by
  turn count rather than only wall-clock (research.md R3/R6's noted, not-yet-adopted
  affordance). Record the real result (SC-006) in research.md's R5 section regardless of
  outcome.

**Checkpoint**: SC-006 is satisfied — a real, documented conclusion exists either way.

---

## Deferred (Story 1 — not implemented this pass)

Story 1 (resource-catalog scoping) is NOT implemented in this pass — an operator decision
(spec.md Clarifications, 2026-08-20) made after the senior design review found the
originally-planned mechanism (inferring relevance from incident/alert text) would have
breached a documented invariant that investigation scope must never depend on untrusted
text. The finding remains real, evidenced, and recorded (research.md R1); a correct,
text-free fix (gating on which account/connection is being read — a structured,
server-known fact) needs its own dedicated design pass before implementation. No tasks are
generated for it this round; FR-001/002/SC-001 are marked deferred in spec.md.

## Phase 7: Polish

- [ ] T024 Update `specs/119-local-investigation-harness/quickstart.md` or
  `specs/120-harness-findings-fix/`'s own notes with a cross-reference to this feature's
  real Story 2/3/4 outcomes, if the harness's own scenario-outcome expectations
  (`expectedWidgetKinds`) need correcting given Story 2's widget-resolver widening
  (e.g. `db-pool-exhaustion` may now produce an additional `chart` widget kind beyond what
  feature 120 recorded).
- [ ] T025 Update `CLAUDE.md`'s Active plan entry with this feature's final real outcomes
  — ONLY once implementation is genuinely complete (not during planning — per operator
  correction, 2026-08-19: CLAUDE.md's Active-plan pointer is updated at ship time, not at
  plan time).

## Dependencies

- Phase 1 (Setup) blocks everything.
- Phase 2 (Foundational): none — no blocking cross-story prerequisite.
- Within Phase 3 (US2): T002 before T003 (test-first for the resolver change); T003→T004
  sequential (same widget-mapping path); T005 independent of T003/T004, can run in
  parallel; T006 depends on T005 (needs the fixed port); T007 depends on T006; T008 is
  parallel to T006/T007 (different tool, same file — sequence commits, not necessarily
  authorship order); T009 depends on T007+T008 (updates tests for both); T010 depends on
  T007 (references the real retry/status contract); T011 depends on all of the above.
- Within Phase 4 (US3): T012 before T013/T014 (test-first); T013 before T014 (T014 reads
  the flag T013 introduces); T015 depends on T014 (narrates the consultation T014
  performs, or the direct-call path T013 already covers); T016 depends on all of the above.
- Within Phase 5 (US4): T017/T018 parallel (new file + its own tests); T019 independent,
  can run parallel to T017/T018; T020 depends on T017 (uses the predicate) and T019 (uses
  the field); T021 depends on T019; T022 depends on T020+T021.
- Phase 6 (US5) is independent of Phases 3-5 — could run in parallel with any of them, but
  sequenced last since Stories 2/3's fixes may change what it measures (spec.md's own
  Story 5 rationale).
- Phase 3 (US2) and Phase 4 (US3) both edit `libs/diagnosis-agent/src/tools.mjs` — land
  Phase 3's tasks (T006-T010) and commit before starting Phase 4's tool edits (T013/T014),
  even though they touch different tools, to avoid merge conflicts in one file's shared
  `buildTools`/tool-array structure.
- Phase 7 (Polish) is last, after Phases 3-6.

## Implementation Strategy

**Suggested MVP**: Phase 3 (User Story 2) alone — it's P1, independently testable, and
directly closes the most human-visible gap this whole feature exists to fix (a correct
conclusion with no chart to show for it). Phases 4/5 (P2) are independently valuable next
increments; Phase 6 (P3) is a measurement task that can land whenever convenient.

**Incremental delivery**: each phase's Checkpoint is a real, independently-shippable
increment — Phase 3 alone already delivers value without Phases 4-6 being done.
