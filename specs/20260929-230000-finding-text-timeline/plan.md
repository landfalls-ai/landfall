# Implementation Plan: Findings as a brief with a linked timeline

**Branch**: `20260929-230000-finding-text-timeline` | **Date**: 2026-09-29 | **Spec**: [spec.md](spec.md)
**Design**: variant 1 of <https://claude.ai/artifact/AmYgGfHT195iAq7F9DA2Wd> (screenshot:
`design-variant1.png`); research: <https://claude.ai/artifact/LteV7m6LPPhgfUs5sxikBm>. The prototype
that drew both pages (tokenizer, structure recovery, lanes, scroll linking) is the reference
implementation, ported to TypeScript here.

## Summary

One pure recognition module (structure + tokens + lanes) and one React component, `FindingText`,
in `libs/warroom-ui/src/findingText/`, used by the Context tab's opened item, the chat's long
findings (inside the existing fold) and the postmortem's established findings. Server side, one
additive field: `claim.staged` keeps its flattened `statement` and gains an optional `statementText`
with the line breaks the author wrote (up to 4,000), set inside the one event builder every writer
uses and carried by the claim fold, the governance view and the postmortem draft. No route, migration
or CLI change, and no single-text reader (human or agent) switches to it.

## Technical Context

**Language/Version**: TypeScript 5, React 18; NestJS for the one service change
**Primary Dependencies**: none new. `IntersectionObserver` (browser) for the reading position;
`navigator.clipboard` for copy
**Storage**: one optional key on the `claim.staged` event payload
**Testing**: Jest string renders (no jsdom) for components; pure unit tests for recognition with a
35-statement regression fixture; Playwright e2e (`apps/web/test/e2e/governance.e2e.ts`) for the
scroll linking; vetting, scribe and core-api unit suites for the field
**Target Platform**: web app, Edge panel, postmortem page
**Constraints**: text nodes only (no innerHTML); tokens keep exact characters; no sideways scroll at
400px; renders complete without interaction (string render)
**Scale/Scope**: ~900 lines of new UI code and tests; ~60 lines across vetting, core-api, scribe, web
types

## Constitution Check (v2.2.1)

| Principle | Status | Evidence |
|---|---|---|
| I. Buy/adopt over build | PASS | No infra. Considered `linkifyjs` (URLs only; every other detector would still be custom) and markdown+`mdast-util-find-and-replace` (the text is not markdown after flattening); research page §3. The chat's `renderMarkdown` stays for non-qualifying findings. |
| II. Security & tenant isolation | PASS | No new route or table. `statementText` rides the same `claim.staged` row, so the row-level agent gating (`context-filter.ts`) and the postmortem's single redaction pass (`serializeCapture` over the whole record, `scribe.service.ts`) cover it; no reader that picks one text field chains on it (named to avoid the existing `text ?? statement` chains; FR-021). Rendering uses text nodes only; links only for `https:`. |
| III. Stateless & N-up safe | PASS | No background path. |
| IV. Event-sourced truth & provenance | PASS | One optional payload key set at genesis (`stagedEvent`), omitted when equal to `statement`, so replays of old timelines compare equal. The flattened `statement` is unchanged except for an ellipsis on a cut. |
| V. Suggest only, one approval | PASS | Display only. |
| VI. Monorepo & NestJS | PASS | `libs/warroom-ui`, `libs/vetting`, `libs/scribe`, `libs/org-ui`, `apps/core-api`. |
| VII. Spec-driven, test-backed | PASS | Regression set of 35 statements; unit tests for every detector and for structure; component string renders; e2e for the linking. |

**Mandatory senior design review**: see the end of this file.

## Design decisions

1. **Additive `statementText`, not a changed `statement`** (spec default). `libs/vetting/src/statement.ts`
   holds `flattenStatement` (the old `sanitizeText(…, 2000)` behaviour plus a "…" on a cut, 1,999 + 1),
   `keepLines` (strip control characters except `\n` and `\t`, collapse spaces and tabs within a
   line, at most one blank line in a row, trim, cut at 4,000 with "…") and `splitStatement`, which
   returns `statementText` only when it differs from `statement`. `stagedEvent` calls it, so both
   writers of `claim.staged` (`AdmissionService.stage()` and Beacon's `hypothesis-claim.ts`) get the
   same contract. `stage()` still flattens first for its own check, `reuseIfStaged` and `inferClass`,
   then hands the raw words to `stagedEvent`. `sanitizeText` itself is unchanged, so reasons,
   descriptor refs and quotes keep their plain cut.
2. **Recognition is one ordered pass.** Ported from the prototype: detectors in priority order, a
   claimed-range array so later detectors never match inside earlier tokens, trailing punctuation
   trimmed from a token, guards for time validity and IP octets. Structure: line breaks when present;
   otherwise split on " - " outside quotes (at least two items), "Label: value" (label up to 9 words),
   `verbatim: “…”` log lines, a trailing `Sources:`. With no list, a paragraph of more than two
   sentences keeps its first sentence as the headline and the rest as lines.
3. **Lanes.** A lane per line with times; tone from the line's words (FR-010); axis ticks at 1, 2, 5,
   10, 15, 30, 60 minute steps so there are at most 6; a moment's label is the clause before it (up
   to five words). Times that wrap past midnight are moved to the next day when the spread would
   otherwise exceed 12 hours.
4. **Reading position.** One `IntersectionObserver` per component, `rootMargin: '-40% 0px -59% 0px'`,
   observing the numbered lines: a line entering that 1% band becomes active. It works in any
   scrolling container (the war room's panel, the chat list, the page) because intersection is
   measured against the viewport after clipping. Disconnect on unmount. No scroll listeners.
5. **Pinning.** `position: sticky; top: 0` on the timeline inside the component's own box, so it is
   bounded by its item and never covers another item. Frames up the tree must not set `overflow:
   hidden` (the ledger's open row does not; checked in the e2e).
6. **Fold in chat.** `FindingBody` takes an opt-in `structured` flag (findings, admitted claims,
   hypotheses; never `agent.message`, never an edge note). When the text qualifies it renders the
   recovered headline and the chips in the row, then a `<details class="wr-fold-more">` whose summary
   keeps "show more" / "show less" and adds "· N lines · 09:12 to 09:32 UTC" as a secondary span, with
   the component (no headline) inside. `splitHeadline` could not be reused: it splits on a blank line,
   and a flattened claim or a single-newline edge finding has none.
7. **Qualifies** (`isRichFinding`): no block markdown (fences, headings), and two or more marked points
   (bullets, numbers, inline " - "), or any "Label: value" or log line, or a timeline. Plain
   paragraphs are not points, so a multi-paragraph prose finding keeps `renderMarkdown`. Inline
   markdown (`**`, `__`, backticks, `[t](https…)`) is stripped before recognition.

## Project Structure

```text
libs/warroom-ui/src/findingText/
├── tokenize.ts        detectors, one pass            (+ tokenize.test.ts)
├── structure.ts       headline, lines, logs, sources (+ structure.test.ts)
├── lanes.ts           steps, tones, labels, scale    (+ lanes.test.ts)
├── corpus.fixture.json  35 statements (regression)   (+ corpus.test.ts)
├── Tokens.tsx         a token as a chip; inline text
├── FindingText.tsx    brief + pinned timeline + linking + "Show original text" (+ FindingText.test.tsx)
└── findingText.css
libs/warroom-ui/src/governance/ItemPanel.tsx           uses FindingText
libs/warroom-ui/src/warroom/messageRenderers.tsx       FindingBody uses FindingText in its fold
libs/org-ui/src/pages/PostmortemPage.tsx               established findings use FindingText
libs/vetting/src/statement.ts                          flattenStatement, keepLines, splitStatement (+ test/statement.spec.ts)
libs/vetting/src/{events,claims,types,governance}.ts   stagedEvent splits; optional `statementText`
libs/scribe/src/{types,postmortem}.ts                  EstablishedFinding.statementText
apps/core-api/src/vetting/admission.service.ts         flattens for its checks, passes the raw words on
libs/warroom-ui/src/api/governance.ts                  ContextItem.statementText
apps/edge/src/panel/ui/main.tsx                        imports findingText.css next to the other room sheets
apps/web/test/e2e/governance.e2e.ts                    linking e2e
```

## Phasing

1. Recognition module + regression set (pure, tests first).
2. `FindingText` component + CSS; Context tab uses it (MVP, US1+US2).
3. Stored `statementText` end to end (US4).
4. Chat and postmortem (US3).
5. Verify: suites, e2e with scrolling, screenshots in both themes and at 400px, then deploy and look
   at Landfall 166.

## Revision 2026-09-30: the timeline strip

The operator found the first strip hard to read: times did not reach their circles, gridlines were
short dashes that stopped above the axis, a bar's duration sat in the lane above it, and the cursor's
time covered the header. The cause was structural: each lane was its own HTML box with its own
gridline pieces and percentage offsets, so nothing tied a mark to the axis, and no test looked at
the picture.

- **One layout, one coordinate system.** `stripLayout.ts` is pure: given the lanes, the scale, a width
  and a text-measuring function, it returns every gridline, mark, label, tick and the cursor in
  pixels. The component draws exactly that as one SVG, measuring its own width (`ResizeObserver`)
  and the real font (a canvas `measureText`); tests use an estimate.
- **Placement rules** (FR-014a to FR-014f): labels try positions in order (inside a bar, beside it,
  above or below for the one-lane case) and keep the first that fits and touches nothing; spans
  stack on rows only when they overlap something; bursts of moments cluster; short spans are
  brackets; the plot keeps room at its ends for the first and last times.
- **Validation** (SC-007): `stripLayout.test.ts` checks every rule on 15 timelines (12 in the new
  `timeline.fixture.json` gallery plus the 3 in the regression set that have a timeline) at four
  widths with every line in turn being read. The same rules are then measured in the real page
  (`governance.e2e.ts`, "The finding timeline": 12 timelines x 3 widths x 2 themes), which also
  writes a screenshot of each for review. Each check was shown to fail when its rule is broken on
  purpose (five mutations, `verification.md`).

## Revision 2026-09-30, second pass: like the plan

The operator rejected the rebuild above too ("still not good enough ... so it will be like the plan")
and suggested a more capable model. A senior design review (Fable 5.1) compared the approved
screenshots, the prototype that drew them (`app2.js`, `page2.css`), the first build and the rebuild,
measured the plan in pixels, and found the root cause of the first complaint: the first build had
copied the prototype's phone rules and fired them below 560px, so the Context tab on a laptop showed
17px lanes with no names and no range, and its only link from an axis time to a circle, the gridline,
was an 11px dash in 8% grey that stopped short of the axis. The rebuild answered the symptom with
labels everywhere and left the plan behind.

This pass draws the plan's picture from the same pure layout (`stripLayout.ts`) and keeps what was
right: one coordinate system, the measured width and font, and the geometry checks. It fixes two of
the plan's own defects (dashed gridlines, a duration spilling onto the lane above's marks). The spec
now states the plan as FR-014a to FR-014f, and SC-007 makes "like the plan" checkable:
- the product draws the plan's five states at the plan's size (`governance.e2e.ts`, "against the plan");
- `plan/compare.py` pairs each with its approved screenshot;
- a 1x pixel test samples every gridline and the plan's colours;
- the layout tests pin the plan's measurements as numbers;
- each check was broken on purpose and caught.

## Senior design review

Run 2026-09-29 by a more capable model than the plan's author (Fable 5.1), against the live worktree
source and the prototype. Verdict: not ready until findings 1, 2 and 5 were fixed. All thirteen are
resolved below; the plan above already reads as revised.

| # | Severity | Finding | Resolution |
|---|---|---|---|
| 1 | must-fix | A field named `text` would flip five readers that take `text ?? statement`, two agent-facing (Beacon's room updates in `diagnosis.service.ts`, the CLI delta in `context-frame/delta.ts`), plus the pinned pill and the status page. | Renamed to `statementText`; FR-021 rewritten to say it follows the row's gating and rides whole-row deliveries exactly as `statement` does. |
| 2 | must-fix | Beacon's hypothesis claims call `stagedEvent` directly and bypass `stage()`, so a helper in the service would leave them on another contract. | `splitStatement` lives in `libs/vetting` and runs inside `stagedEvent`; `statement.spec.ts` asserts it for a direct `stagedEvent` call. |
| 3 | note | Gating is row-level (`context-filter.ts`), so the new key inherits `statement`'s exposure. | Recorded in FR-021 and the constitution check. |
| 4 | note | Postmortem redaction runs over the whole record, so the new key is covered. | No change needed. |
| 5 | must-fix | `splitHeadline` finds no fold in a flattened or single-newline text, and the fold's "show more" label is asserted by existing tests. | Headline comes from the recognition module; the fold keeps "show more"/"show less" with a secondary summary span (decision 6, FR-016). |
| 6 | should-fix | Counting paragraphs as points would turn prose into numbered lines and break an existing chat test. | `marked` flag on the brief; only marked points, labelled rows, log lines or a timeline qualify (decision 7). |
| 7 | should-fix | Beacon findings are markdown; text-node rendering would show `**` and backticks. | Inline markdown stripped before recognition; block markdown never qualifies. |
| 8 | should-fix | `502s` read as a duration and `502 errors` as a count; lookbehind breaks Safari before 16.4. | Status-plural rule before duration and count; both lookbehinds rewritten as capture groups. Corpus tests cover the four statements. |
| 9 | should-fix | The prototype's lane click scrolled the window; the real scroll areas are nested. | `scrollIntoView({ block: 'center' })`, with no animation under reduced motion. |
| 10 | note | Sticky and the observer check out for web; confirm the Edge panel's scroll container. | Result recorded in `verification.md`. |
| 11 | note | Import the CSS from the component, and create the observer only in an effect. | `FindingText.tsx` imports `findingText.css`; both observers are created in `useEffect`. |
| 12 | note | `sanitizeText` is shared with reasons and refs; keep the ellipsis to the statement. | Only `flattenStatement` adds the ellipsis; `sanitizeText` is untouched. |
| 13 | note | Local-time hover needs a date; memoise recognition. | The claim's time is passed as `dateHint`; `structure`, `stepsOf` and `scaleOf` are memoised on the text. |
