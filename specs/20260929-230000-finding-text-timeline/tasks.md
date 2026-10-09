# Tasks: Findings as a brief with a linked timeline

**Input**: [spec.md](spec.md), [plan.md](plan.md) (revised after the senior design review recorded at
its end). Tests were requested by the spec (FR-004, SC-002, SC-004), so each story carries them.

## Phase 1: Setup

- [x] T001 Build the regression set: 35 statements from production (Landfall 166), Beacon's recorded runs, the harness, tests and demo scripts, in `libs/warroom-ui/src/findingText/corpus.fixture.json`

## Phase 2: Foundational (the recognition module)

- [x] T002 [P] Token detectors in one ordered pass, lossless, no lookbehind, status plurals before durations and counts, IP guard against build numbers, in `libs/warroom-ui/src/findingText/tokenize.ts` (+ `tokenize.test.ts`)
- [x] T003 [P] Structure recovery (headline, numbered lines, "Label: value", `verbatim: “…”` log lines, trailing Sources; line breaks first, inline " - " second; `marked` flag; inline markdown stripped) in `libs/warroom-ui/src/findingText/structure.ts`
- [x] T004 Lanes (steps, tone from words or log level, clause labels, midnight wrap, scale with round-minute ticks, 8-lane fold) in `libs/warroom-ui/src/findingText/lanes.ts`
- [x] T005 Corpus assertions: lossless tokens, every word kept, short statements not split, production statement shape, qualification in `libs/warroom-ui/src/findingText/corpus.test.ts`

## Phase 3: US1 + US2, the Context tab (MVP)

- [x] T006 [US1] `Marked`, `TokenChip` (copy on click, local time on hover, `https://` only as links) and `LogLine` in `libs/warroom-ui/src/findingText/Tokens.tsx`
- [x] T007 [US1] `FindingText`: brief, "Show original text", memoised recognition, exported `isRichFinding`/`findingSummary`/`findingLead` in `libs/warroom-ui/src/findingText/FindingText.tsx`
- [x] T008 [US2] Pinned timeline, reading position by `IntersectionObserver` created in an effect, lane click by `scrollIntoView` honouring reduced motion, hover shading, in `FindingText.tsx`
- [x] T009 [P] [US1] Styles, `ft-` prefixed, both themes, container queries for narrow widths, in `libs/warroom-ui/src/findingText/findingText.css`
- [x] T010 [US1] String-render tests in `libs/warroom-ui/src/findingText/FindingText.test.tsx`
- [x] T011 [US1] Opened item renders its statement through `FindingText` in `libs/warroom-ui/src/governance/ItemPanel.tsx`; export from `libs/warroom-ui/src/index.ts`

## Phase 4: US4, keeping what was written

- [x] T012 [US4] `flattenStatement`, `keepLines`, `splitStatement` in `libs/vetting/src/statement.ts` (+ `libs/vetting/test/statement.spec.ts`)
- [x] T013 [US4] `stagedEvent` stores `statementText`; the claim fold and governance view carry it and blank it when withdrawn, in `libs/vetting/src/{events,claims,types,governance}.ts`
- [x] T014 [US4] `AdmissionService.stage()` flattens for its checks and passes the raw words on, in `apps/core-api/src/vetting/admission.service.ts`
- [x] T015 [P] [US4] `ContextItem.statementText` in `libs/warroom-ui/src/api/governance.ts`

## Phase 5: US3, chat and postmortem

- [x] T016 [US3] `FindingBody` opt-in `structured` fold keeping "show more" with a summary span; flagged on findings, admitted claims (using `statementText`), non-note edge findings and hypotheses, in `libs/warroom-ui/src/warroom/messageRenderers.tsx` (+ `messageRenderers.findingText.test.tsx`)
- [x] T017 [US3] `EstablishedFinding.statementText` in `libs/scribe/src/{types,postmortem}.ts`
- [x] T018 [US3] Established findings that qualify render through `FindingText` in `libs/org-ui/src/pages/PostmortemPage.tsx`
- [x] T019 [P] [US3] Edge panel loads `findingText.css` in `apps/edge/src/panel/ui/main.tsx`

## Phase 6: Polish and verification

- [x] T020 Typecheck, lint and unit tests for every affected project (warroom-ui, org-ui, web, edge, core-api, vetting, scribe, org-memory, architecture-map)
- [x] T021 The claims and postmortem core-api integration suites, one at a time, compared against `origin/dev` (GitHub Actions has no minutes left, so nothing runs in CI)
- [x] T022 Playwright e2e in `apps/web/test/e2e/governance.e2e.ts`: a long statement opens as a brief with a timeline, and scrolling marks the line being read
- [x] T023 Screenshots in both themes and at 400px, then `verification.md`
- [x] T024 Deploy from this machine (images built and pushed locally, staged rollout) and look at Landfall 166 on app.landfalls.ai

## Phase 7: Revision 2026-09-30, the timeline strip

- [x] T025 Pure strip layout (gridlines, marks, labels, ticks, cursor in pixels; rows, clusters, brackets, end padding) in `libs/warroom-ui/src/findingText/stripLayout.ts`
- [x] T026 [P] Timeline gallery of 12 realistic statements in `libs/warroom-ui/src/findingText/timeline.fixture.json`
- [x] T027 Layout invariants at four widths with every line being read in `libs/warroom-ui/src/findingText/stripLayout.test.ts`; five deliberate breakages each caught
- [x] T028 Timeline drawn as one SVG from the layout, measured width and font, "+N more" as its own row, opaque strip, in `FindingText.tsx` and `findingText.css`
- [x] T029 Lane names drop the word that introduced a removed time in `libs/warroom-ui/src/findingText/lanes.ts`
- [x] T030 Browser geometry checks with real fonts for the gallery (3 widths, 2 themes) and review screenshots in `apps/web/test/e2e/governance.e2e.ts`
- [x] T031 Deploy from this machine and look at Landfall 166 again

## Phase 8: Revision 2026-09-30, second pass: like the plan

- [x] T032 Senior design review of the plan against both builds, with a measured visual spec (Fable 5.1)
- [x] T033 [P] The approved screenshots stored with the spec in `specs/20260929-230000-finding-text-timeline/plan/`, and `plan/compare.py` to pair them with the product's captures
- [x] T034 Layout redrawn to the plan (lanes, bars, rings, durations, chip in the header row, continuous gridlines, overlap rows, clause words) in `libs/warroom-ui/src/findingText/stripLayout.ts` and `lanes.ts`
- [x] T035 Timeline drawn as the plan, names kept down to 440px, neutral strip numbers, solid strip, in `FindingText.tsx` and `findingText.css`
- [x] T036 Layout tests against the plan's numbers and rules in `stripLayout.test.ts`; five deliberate breakages each caught
- [x] T037 Browser checks: the plan's five states at 2x, the gallery, and a 1x pixel test for gridlines and colours in `apps/web/test/e2e/governance.e2e.ts`; two deliberate breakages each caught
- [x] T038 Independent validation of the result against the plan (Fable 5.1)
- [x] T039 Merge, deploy from this machine, and look at Landfall 166 on a laptop-width Context tab

## Dependencies

T001 → T002-T005 → T006-T011 (MVP) → T012-T015 → T016-T019 → T020-T024. US4 does not depend on US1
at runtime (the renderer recovers structure from flattened text), only for being seen.
