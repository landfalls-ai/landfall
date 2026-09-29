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
additive field: `claim.staged` keeps its flattened `statement` and gains an optional `text` with
the line breaks the author wrote (up to 4,000), carried by the claim fold, the governance view and
the postmortem draft. No route, migration, agent-facing or CLI change.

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
| II. Security & tenant isolation | PASS | No new route or table. `text` rides the same `claim.staged` row, so the row-level agent gating (`context-filter.ts`) and the postmortem's single redaction pass (`serializeCapture` over the whole record, `scribe.service.ts`) cover it; no agent-facing projection reads it (FR-021). Rendering uses text nodes only; links only for `https:`. |
| III. Stateless & N-up safe | PASS | No background path. |
| IV. Event-sourced truth & provenance | PASS | One optional payload key set at genesis (`stagedEvent`), omitted when equal to `statement`, so replays of old timelines compare equal. The flattened `statement` is unchanged except for an ellipsis on a cut. |
| V. Suggest only, one approval | PASS | Display only. |
| VI. Monorepo & NestJS | PASS | `libs/warroom-ui`, `libs/vetting`, `libs/scribe`, `libs/org-ui`, `apps/core-api`. |
| VII. Spec-driven, test-backed | PASS | Regression set of 35 statements; unit tests for every detector and for structure; component string renders; e2e for the linking. |

**Mandatory senior design review**: see the end of this file.

## Design decisions

1. **Additive `text`, not a changed `statement`** (spec default). `sanitizeText` keeps flattening
   `statement` for every single-line use (CLI brief line, stakeholder update Cause line, on-call bridge,
   postmortem export sentences). A new `keepLines` sanitiser builds `text`: strip control characters
   except `\n` and `\t`, collapse runs of spaces and tabs within a line, collapse three or more line
   breaks to two, trim, cut at 4,000 with "…". `text` is stored only when it differs from
   `statement`. `statement` cut: 1,999 characters plus "…".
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
6. **Fold in chat.** `FindingBody` keeps its headline and chips; when `qualifies(text)` it renders the
   component (without the headline, which is already shown) inside the same `<details>` fold the chat
   uses today, summary "show the detail · N lines · 09:12 to 09:32".
7. **Qualifies** = a recovered list of two or more points, or a timeline (FR-008 rule). Otherwise the
   caller's existing rendering stays (SC-004).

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
libs/vetting/src/{events,claims,types,governance}.ts   optional `text`
libs/scribe/src/{types,postmortem}.ts                  EstablishedFinding.text
apps/core-api/src/vetting/admission.service.ts         keepLines + ellipsis
libs/warroom-ui/src/api/governance.ts                  ContextItem.text
apps/edge/src/panel/ui/main.tsx                        imports findingText.css (Edge loads css per module)
apps/web/test/e2e/governance.e2e.ts                    linking e2e
```

## Phasing

1. Recognition module + regression set (pure, tests first).
2. `FindingText` component + CSS; Context tab uses it (MVP, US1+US2).
3. Stored `text` end to end (US4).
4. Chat and postmortem (US3).
5. Verify: suites, e2e with scrolling, screenshots in both themes and at 400px, then deploy and look
   at Landfall 166.

## Senior design review

Not yet run.
