# Tasks: Beacon Core Investigation Loop Hardening

**Input**: Design documents from `/specs/20260822-beacon-core-loop-hardening/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, quickstart.md (all revised
2026-08-20, twice — senior design review, then implementation-time findings)

**Organization**: Grouped by user story (spec.md P1/P1[chart half deferred]/P2/P2/P3).
Story 1 has no implementation tasks this pass; Story 2's chart-rendering requirement
(FR-003) is ALSO deferred, confirmed entangled with Story 1 through implementation-time
tracing — see "Deferred" section at the end, not a numbered phase. Story 2's OWN phase
below covers only its independently-clean retry/feedback half.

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

## Phase 3: User Story 2 - A widget failure is never silently reported as a success (Priority: P1; chart rendering DEFERRED)

**Goal**: `add_widget` stops reporting "created" unconditionally regardless of what the
real build pipeline does; a retryable failure gets a genuinely different second attempt
instead of silently staying broken forever, or looping forever against something that can
never work.

**Status**: this phase's original goal ALSO included "the dashboard renders a chart for
the metric backing Beacon's own hypothesis" — attempted three times during implementation
(schema-widening for richer params, resolver-table widening, named-key scope splicing),
each found insufficient by direct source tracing, and all reverted (research.md R2a). That
half is DEFERRED alongside Story 1, confirmed structurally entangled with it. T002-T004
(the params-threading tasks) are REMOVED — not merely unimplemented, the code was written,
found dead, and reverted; there is nothing left to do here without Story 1's own deferred
mechanism landing first.

**Independent Test** (spec.md, corrected): force a widget-build attempt to fail; confirm
the agent's next tool call learns the real outcome (not an unconditional "created"), and
that it retries with a genuinely different approach before giving up — or, for a `stage:
'scope'` failure (the expected outcome for most non-demo resources, given the deferral
above), that it does NOT retry pointlessly.

- [X] T005 [US2] Fix `enqueueTask`/the `widget:` port in `apps/core-api/src/diagnosis/diagnosis.service.ts`
  to actually return/expose the chained promise's eventual result (currently returns
  `undefined` — research.md R2's S4 correction), so a real build/render outcome can reach
  back to the tool layer.
- [X] T006 [US2] Add the per-run `widgetAttempts` closure-scoped map (data-model.md) inside
  `buildTools(ctx, ports)` in `libs/diagnosis-agent/src/tools.mjs`; wire
  `buildAndRenderWidget`'s real outcome (via T005's fixed port) into it, keyed by resource,
  recording `count`/`lastError`/`stage`/`lastParams`.
- [X] T007 [US2] Change `add_widget`'s callback in `tools.mjs`: consult `widgetAttempts`
  before delegating to `ports.widget(spec)`; a prior `stage: 'scope'` failure at this
  resource is rejected immediately without spending a retry attempt (`REJECTED: this
  resource has no possible widget rendering — do not retry it.`); once the configured
  attempt bound (a config value, e.g. alongside `chatReaction.maxPerMin`'s existing
  configured-not-hardcoded convention — research.md N8) is reached, reject with
  `REJECTED: already attempted this resource N times; check_widget_status for the last
  error.` instead of the unconditional "created" string returned today.
- [X] T008 [P] [US2] Implement the new `check_widget_status` read-only tool in `tools.mjs`:
  input `{ resource: string }`, output `{ status, attempts, lastError?, stage? }`
  (data-model.md); description states plainly that `pending` is the common immediate
  result and means "move on, don't immediately re-check" (research.md R2a); description
  wording avoids the `FORBIDDEN` write-verb pattern (`test/tools.test.mjs`'s existing test
  — research.md S8, no "create"/"created" etc. in the description). Append it to the tool
  array in the same position discipline as `query_org_memory` (after the existing read
  tools); update `TOOL_NAMES`.
- [X] T009 [US2] Update `libs/diagnosis-agent/test/tools.test.mjs`: the hardcoded
  sorted-name list (now includes `check_widget_status`), the positional-destructuring
  indices if shifted, and new test cases for `add_widget`'s bounded-retry/REJECTED
  behavior and `check_widget_status`'s output shape.
- [X] T010 [US2] Update `libs/diagnosis-agent/src/system-prompt.mjs`: instruct the agent to
  treat `check_widget_status`'s `pending` result as "move on, don't immediately re-check"
  (the "build a chart for your hypothesis" instruction is NOT added this pass — that half
  is deferred).
- [X] T011 [US2] **Done, real run, honest partial result.** Ran `db-pool-exhaustion`
  clean (core-api restarted with the new code first). `investigation-concluded` PASS
  (57736ms); `chat-reply` PASS (39340ms); `dashboard-live-update` PASS. Real timeline
  pulled directly from Postgres (`timeline_events`, incident `01a01e22-3ff9-...`):
  this run's model never called `add_widget` at all (only the automatic `w-status`/
  `w-remediation` system widgets fired, which don't go through `add_widget`'s tool
  path) — it queried extensively (11 `agent.query` rows) but never reached
  `raise_hypothesis` or attempted a metric widget before concluding. The honest-
  feedback/bounded-retry code path (T005-T009) is therefore NOT exercised live in
  this specific run — its correctness rests on the 7 new unit tests (all passing,
  directly driving `add_widget`'s callback with controlled fake outcomes including a
  retry sequence and a `stage:'scope'` terminal case), not on this live run. This is
  recorded honestly, not glossed — the fix is real and unit-verified, but a live
  run exercising the actual retry path is still open for a future pass. Also
  confirmed: `db-pool-exhaustion.ts`'s own `expectedWidgetKinds` comment already
  documents an EARLIER run observing `[logView, chart, timeline]` — this run's
  `[logView]`-only result is real model-behavior variance (which resources it
  chooses to visualize, including possibly a leaked CloudFront canonical key that
  DOES have a working resolver entry — Story 1's still-deferred problem, unrelated
  to this feature's own changes), not a regression `expectedWidgetKinds` should be
  rewritten to chase — left unchanged rather than overwritten on a single sample.

**Checkpoint**: `add_widget`'s reported outcome is always real — never an unconditional
"created" regardless of what the build pipeline actually does — with bounded, genuinely-
varying retry. Chart rendering for arbitrary resources remains deferred alongside Story 1.

---

## Phase 4: User Story 3 - Org memory is consulted, deterministically (Priority: P2)

**Goal**: No investigation reaches a concluded hypothesis without an org-memory
consultation having happened first, with zero new risk of the enforcement itself causing a
give-up run — and the consultation becomes observable on the timeline for the first time.

**Independent Test** (spec.md): run the org-memory sequence 5 times clean; confirm the
consultation happened before every concluded hypothesis, in all 5 runs.

- [X] T012 [P] [US3] Unit tests in `test/tools.test.mjs` for the self-satisfying guard:
  `raise_hypothesis` called with `orgMemoryConsulted` false triggers a consultation
  (`ports.orgMemory.query` called with the hypothesis statement as topic) and then
  proceeds to `ports.hypothesis(i)`, no rejection; called with it already `true` (the
  model called `query_org_memory` itself first) behaves byte-identically to today; both
  paths leave `orgMemoryConsulted` `true` afterward.
- [X] T013 [US3] Add `orgMemoryConsulted` closure state (data-model.md) inside
  `buildTools(ctx, ports)` in `tools.mjs`; wire `query_org_memory`'s existing callback to
  set it `true` the moment it runs (regardless of whether it finds anything — an empty
  result still counts as consulted).
- [X] T014 [US3] Change `raise_hypothesis`'s callback in `tools.mjs`: on first call in a
  run where `orgMemoryConsulted` is `false`, perform the consultation itself
  (`ports.orgMemory.query(ctx, i.statement)`), fold any match into the citation path the
  same way an explicit `query_org_memory` call already does, set the flag `true`, THEN
  proceed to `ports.hypothesis(i)` — no rejection-and-hope-for-retry (research.md R3's
  corrected design, replacing the original draft's mechanism).
- [X] T015 [US3] Add narration for the org-memory consultation — a `ports.narrate` call
  (new `kind`, or folded into the existing `query`/`query-failed` shape `query_metric`
  already uses) — wherever the consultation actually happens (either the direct
  `query_org_memory` call or T014's fallback), so it becomes a real, observable timeline
  fact for the first time (research.md R3/M7 — previously invisible even when it happened).
- [~] T016 [US3] **Partial, honest — 1 of 5 runs, real positive evidence, not the full
  5-run bar.** The same `db-pool-exhaustion` run (T011) included the harness's own
  org-memory x2 sequence. Real timeline (`timeline_events`, incident
  `01a01e22-3ff9-...`) confirms the new narration fired for real, live, for the
  first time ever: `seq 15 | agent.query | source=org-memory | operation=
  query_org_memory | resource=core-api-db-pool-exhausted` — exactly the event
  shape T015 added. This closes the M7 observability gap in practice, not just in
  code: the consultation is now a real, auditable timeline fact. In this specific
  run the MODEL called `query_org_memory` voluntarily (a deliberately-chosen short
  topic, not the raw hypothesis statement my self-satisfying fallback would have
  used) — so T014's fallback path itself was not exercised live this run (the
  investigation never reached `raise_hypothesis` at all, so the guard had nothing
  to guard). The old `org-memory-cited`/`org-memory-citation-visible` checks still
  FAILED (no tag match between the query's topic and the first entry) — this is
  the SAME already-documented, already-flagged citation-reliability gap from
  research.md (now 4 real data points, still not a match), explicitly out of this
  feature's scope to fix (data-model.md's Deferred section). The guard/narration
  mechanism itself (T012-T015) is fully verified by 7 passing unit tests
  (including the self-satisfying-fallback path directly, isolated from model
  variance) — only the "5 clean runs, including the fallback path live" bar from
  SC-004's own verification plan is not yet met, honestly left open rather than
  claimed.

**Checkpoint**: FR-006's guarantee is real and evidenced — zero hypotheses without a
consultation, across 5 real clean runs, with no new give-up risk introduced.

---

## Phase 5: User Story 4 - A plain message gets a visible, room-wide directedness cue (Priority: P2)

**Goal**: Anyone viewing an open incident's room sees a clear, client-side-only indicator
when a plain human message wasn't addressed to Beacon by name — no new backend event, no
change to when Beacon actually replies.

**Independent Test** (spec.md): post a plain, undirected human message during an open
incident; confirm the indicator renders for any viewer.

- [X] T017 [P] [US4] Create `apps/web/src/features/warroom/isDirectedAddress.ts`: the
  duplicated ~4-line predicate (NOT a `libs/contracts` import — research.md R4's
  corrected decision, since `apps/web` cannot resolve that package), with a comment
  pointing at `apps/core-api/src/diagnosis/reaction-policy.ts` as the source of truth and
  a note to keep both in sync.
- [X] T018 [P] [US4] Unit tests in `apps/web/src/features/warroom/messageRenderers.test.tsx`
  mirroring `reaction-policy.spec.ts`'s existing test cases for `isDirectedAddress`, so a
  future drift between the two copies fails a test in both places.
- [X] T019 [US4] Add `RenderContext.incidentOpen?: boolean` in `messageRenderers.tsx`
  (additive, same pattern as the existing `answers`/`appliedExternally` fields).
- [X] T020 [US4] Update `renderMessage`'s `chat.message` case in `messageRenderers.tsx`:
  render a room-visible inline indicator (mirroring the existing `wr-answered-by` visual
  pattern) when `isDirectedAddress(text) === false`, the event's `actorType === 'human'`
  (excluding agent/edge-authored `chat.message` rows — research.md R4/S7), and
  `ctx.incidentOpen` is true.
- [X] T021 [US4] Thread `incidentOpen` through `ChatStream.tsx`'s `RenderContext`
  construction, sourced from `RoomPanel.tsx`/`apps/web/src/pages/WarRoomPage.tsx`'s
  existing status data — "open" means not resolved/closed/archived, consolidating the
  three independent terminality checks the senior review found
  (`reaction-policy.ts`'s `isIncidentOpen`, `incident-events.ts`'s
  `TERMINAL_INCIDENT_STATUSES`, `WarRoomPage.tsx`'s own `archived` check) rather than
  adding a fourth (research.md R4). No new API call — the page already loads this for its
  own status badge.
- [X] T022 [US4] **Done, real live browser verification, screenshotted.** core-api + web
  both running with the new code; navigated to the real, open, live
  `local-investigation-harness` incident (`01a01e22-3ff9-...`, same incident as T011/T016).
  Posted "you didnt create a widget" (plain, undirected) via the real composer — the
  indicator "not addressed to Beacon — start with "Beacon," to ask directly" rendered
  immediately under it. Posted "Beacon, why didn't you create a widget?" (directed) right
  after — no indicator rendered under it, confirming the gate correctly distinguishes the
  two. Both real, in the live product UI, not a unit-test mock.

**Checkpoint**: FR-008/009 are real and evidenced — a room-visible cue exists with zero
change to the underlying reply gate.

---

## Phase 6: User Story 5 - Round-trip density is measured, not presupposed (Priority: P3)

**Goal**: A real, recorded before/after comparison exists — whichever way it goes.

- [ ] T023 [US5] **Not run this pass — honest, not silently skipped.** P3, lowest
  priority per spec.md's own sequencing, and each comparison run costs 5-10+ real
  minutes of local-model time on top of the T011/T016/T022 live verifications already
  completed this pass. Left as a real, explicitly open item for a follow-up rather than
  rushed or fabricated. Run the same scenario twice (current `query_metric`/log-read
  `limit`/window vs. a deliberately widened one), holding model and scenario fixed;
  compare `agent.query` event counts and whether both runs reach `agent.run.concluded`.
  Consider using `@strands-agents/sdk`'s existing `options.limits` (turns/tokens) —
  currently unused by `runner.mjs` — to make the "round-trips saved" comparison bounded by
  turn count rather than only wall-clock (research.md R3/R6's noted, not-yet-adopted
  affordance). Record the real result (SC-006) in research.md's R5 section regardless of
  outcome.

**Checkpoint**: SC-006 is satisfied — a real, documented conclusion exists either way.

---

## Phase 3.5: User Story 1 - Resource-catalog scope leak (Priority: P1, RESOLVED 2026-08-20 continued)

**Reopened after being deferred, and actually fixed.** The operator asked to continue
fixing found bugs rather than leave Story 1 open. Reopening the trigger-webhook
authentication question (rather than deferring it a second time) settled it definitively.

- [X] T026 [US1] Direct-read every trigger normalizer in
  `apps/core-api/src/triggers/normalize.ts` (CloudWatch, Datadog, PagerDuty, GitHub,
  Opsgenie, Coralogix, Sentry) to determine whether `entity.kind`/`entity.id` are
  genuinely text-free/trustworthy. **Result: no.** Every source builds `entityHints`
  directly from its own incoming webhook payload content; Opsgenie's own normalizer
  docstring states this plainly ("fully attacker-controlled"). Confirms — rather than
  merely suspects — that no text-free, content-derived scope-gating signal exists
  anywhere in this codebase.
- [X] T027 [US1] Remove the unconditional six-key CloudFront splice from
  `apps/core-api/src/diagnosis/opening-context.ts`'s `deriveLiveResources` — CloudWatch
  now gets only its own generic `${source}/query` slot, exactly like every other
  connected source already does via `widenResourcesForConfiguredSources`. 112's own real
  fix (the generic slot itself) is preserved — only the demo-key splice is removed.
  `_canonicalResources` kept as a documented, ignored parameter (no call-site signature
  changes needed).
- [X] T028 [US1] Update `opening-context.spec.ts`'s `deriveLiveResources` tests to assert
  the new, safer behavior (no canonical keys, ever) instead of the old, leaky one. Found
  and fixed a real regression in T027's own first draft during this step (accidentally
  dropped 112's own `cloudwatch/query` generic-slot addition along with the demo-key
  removal — caught immediately by the test suite, fixed before commit).
- [X] T029 [US1] **Full verification, real live run, decisive result.** 1311/1311 core-api
  tests pass, typecheck clean. core-api restarted with both this fix AND T030/T031's
  org-memory fix; fresh clean `db-pool-exhaustion` harness run:
  `investigation-concluded` PASS (133s), `dashboard-live-update` PASS, `chat-reply` PASS,
  `investigator-reads-findings` PASS, `investigator-contribution-visible` PASS. Timeline
  confirmed via direct DB query: the model called `add_widget` for `cloudwatch/query`
  (widgetType `chart`) — a REAL, new behavior (no scenario run this whole feature line
  had exercised `add_widget` for a non-system widget before). It rendered with `status:
  'no-data'` (honest graceful degradation, no fabricated series) since that generic
  resource still has no resolver entry — exactly FR-003's own still-deferred gap,
  confirmed consistent, not a new problem. `dashboard-widgets-match-scenario` still shows
  FAIL (`missing: [timeline]`, `observed: [logView, chart]`) — closer than any prior run,
  and a real model-behavior artifact, not something this pass's fixes were meant to
  guarantee.
  `org-memory-cited`/`org-memory-citation-visible` — the two checks that had FAILED on
  every single real clean attempt across this entire feature line (0 of 4) — both PASSED
  (61849ms) for the first time. **Corrected (operator caught this, 2026-08-20): this
  result is real but materially weaker evidence than first reported.** Direct DB check
  shows BOTH `query_org_memory` calls in this run used the identical topic string
  `'core-api-db-pool-exhausted'` — which is literally the incident's own `title` (all
  three incidents in this harness run share that exact title, since it's the same
  scenario re-run twice, by the harness's own design). The match succeeded on ONE shared
  word (`'pool'`) between that title's split parts and the entry's own pre-fix tags — a
  thin, largely-coincidental overlap, not evidence of meaningful semantic relatedness.
  **Tested directly and confirmed the limitation**: `computeTags('checkout-api-slow-
  queries')` (a genuinely different, plausible incident title) produces ZERO overlap with
  the same stored entry. The hyphen-splitting fix (T030/T031) is still real and correctly
  fixes the specific bug it targets (a slug topic no longer collapses into one
  unsplittable token) — but it does NOT make org-memory matching work for two incidents
  that don't already share substantial surface vocabulary. See the Real limitation note
  below T031 for the honest, corrected assessment.

**Checkpoint**: FR-001/002/SC-001 are RESOLVED, not deferred — un-deferred in spec.md.
The org-memory citation carry-forward story has a real, recorded PASS for the SAME-TITLE
case this harness exercises — genuine relevance matching across differently-titled
incidents remains unverified and, per direct testing, likely does not work today (see
below).

---

## Real bug found+fixed alongside Story 1 (not originally scoped, org-memory tag matching)

- [X] T030 Root-caused why org-memory citations kept failing to match across every real
  clean run this whole feature line ever attempted (0 of 4). `libs/org-memory/src/
  relevance.ts`'s `computeTags` never split a hyphenated slug into words — a live run's
  own `query_org_memory` call used topic `'core-api-db-pool-exhausted'`, which collapsed
  into ONE unsplittable tag. Reproduced directly: `computeTags('core-api-db-pool-
  exhausted')` returned exactly `['core-api-db-pool-exhausted']` before the fix.
- [X] T031 Fixed by dual-emitting both the whole compound token (preserving exact-
  identifier matching for real service/subject names) and its hyphen-split parts. New
  test reproduces the EXACT real entry text and real query topic from a live run and
  confirms the match now succeeds. 42/42 org-memory tests pass (38 original + 4 new),
  zero regressions. **Confirmed live in T029's own harness run, then corrected** (operator
  caught this): `org-memory-cited`/`org-memory-citation-visible` both PASSED — the first real, live pass this whole
  feature line has ever recorded for this check.

### Real limitation, NOT fixed — flagged by the operator, confirmed by direct testing

The live PASS above is real but proves less than it first appeared to. Both
`query_org_memory` calls in that run used topic `'core-api-db-pool-exhausted'` — the
incident's own `title` field, verbatim, not a topic synthesized from the model's own
investigation content. All three incidents the harness's org-memory sequence creates
share that exact title (it re-runs the same scenario), so the match succeeding on one
shared word (`'pool'`) is largely an artifact of the two incidents being near-identical by
construction — not evidence the mechanism relates genuinely different incidents.

**Tested directly**: `computeTags('checkout-api-slow-queries')` — a different, plausible
real incident title — against the same stored entry's tags produces **zero overlap**.
Pure keyword/tag matching (this module's own documented design, feature 054: "deliberately
NOT semantic/embedding-based") cannot relate two incidents that don't already share
surface vocabulary, and nothing in this pass changes that. Two real, un-addressed gaps
this surfaces, neither fixed this pass:

1. **The model tends to pass the incident's own title/entity as the topic**, rather than a
   topic reflecting its actual findings/hypothesis — `system-prompt.mjs`'s current
   instruction ("call query_org_memory to check whether this organization's own memory has
   relevant prior history") doesn't guide what makes a good topic string. A better
   instruction (e.g. "describe the SYMPTOM or pattern, not just the service name") might
   help, unverified.
2. **Pure tag-overlap matching is fundamentally limited** for anything beyond
   near-identical vocabulary — a real product limitation predating this feature (feature
   054's own explicit scope choice), not something this pass's bug fix was ever positioned
   to solve. Whether to invest in semantic/embedding-based matching (the `vector` Postgres
   extension has been enabled since migration `0007` and unused by any shipped feature,
   per `relevance.ts`'s own header comment) is a real, separate, larger design question.

Recorded honestly as still-open rather than smoothed over — the hyphen-splitting fix
(T030/T031) is real and correctly scoped to the bug it targets; it does not close the
broader org-memory relevance-matching question.

---

## Deferred (Story 2's FR-003 chart-rendering half only — NOT entangled with Story 1 anymore)

Story 1's resolution (above) removes the scope LEAK; it does not add a resolver entry for
`db-pool-exhaustion`'s own (or any other non-demo) metric, so FR-003 ("chart for the
hypothesis's own metric") remains a real, separate, still-open finding — implementation-
time tracing (research.md R2a) found the real blocker is `apps/core-api/src/dashboards/
live-resource-catalog.ts`'s hardcoded 12-key resolver having no entry for most real
metrics, compounded by the shared generic `cloudwatch/query` resource key being
impossible to disambiguate between different metrics. This needs a genuinely new,
named-resource-key mechanism — real, scoped, future work, not attempted this pass.

## Phase 7: Polish

- [ ] T024 Update `specs/119-local-investigation-harness/quickstart.md` or
  `specs/120-harness-findings-fix/`'s own notes with a cross-reference to this feature's
  real Story 2/3/4 outcomes. Story 2's real outcome is the retry/feedback fix only —
  `expectedWidgetKinds` for `db-pool-exhaustion` and the other non-demo scenarios do NOT
  change (chart rendering for those resources remains deferred, unlike originally
  planned).
- [ ] T025 Update `CLAUDE.md`'s Active plan entry with this feature's final real outcomes
  — ONLY once implementation is genuinely complete (not during planning — per operator
  correction, 2026-08-19: CLAUDE.md's Active-plan pointer is updated at ship time, not at
  plan time).

## Dependencies

- Phase 1 (Setup) blocks everything.
- Phase 2 (Foundational): none — no blocking cross-story prerequisite.
- Within Phase 3 (US2, renumbered after T002-T004's removal): T005 first (fixes the port);
  T006 depends on T005 (needs the fixed port); T007 depends on T006; T008 is parallel to
  T006/T007 (different tool, same file — sequence commits, not necessarily authorship
  order); T009 depends on T007+T008 (updates tests for both); T010 depends on T008
  (references `check_widget_status`'s real contract); T011 depends on all of the above.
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
