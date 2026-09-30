# Feature Specification: Findings as a brief with a linked timeline

**Feature Branch**: `20260929-230000-finding-text-timeline`
**Created**: 2026-09-29
**Status**: Implemented (PR #2303) <!-- Draft → Planned → Implemented (PR #N) → Superseded by <spec>. Update this
line when the feature merges; a spec left at Draft after shipping is worse than no status at all,
because it reads as unbuilt work. See specs/README.md. -->
**Input**: Operator request (2026-09-29): an opened context item "has a lot of timestamps … instance
IDs and different kinds of information … I would like them also to be looking better and not just as
plain text … something generic … as dynamic as possible because we do not actually know how the
context text is going to be shared." Research and options: <https://claude.ai/artifact/LteV7m6LPPhgfUs5sxikBm>.
Follow-up on the combination: <https://claude.ai/artifact/AmYgGfHT195iAq7F9DA2Wd>.
**Operator decisions, same day:** option B (structured brief) combined with D (timeline) as
**variant 1, a sticky timeline linked to the brief by scrolling**; **lanes coloured** from each
line's own words; **one shared component** for the Context tab, the chat's long findings and the
postmortem ("to maintain the same user experience").
**Defaults recorded for the questions left open** (the page's recommendations): keep the text as the
agent wrote it next to the flattened copy every existing use reads; 4,000 characters kept, a visible
"…" when the flattened copy is cut; times shown in UTC with the viewer's local time on hover. The
writing convention for agents is **not** part of this feature (it changes agent behaviour and waits
for the operator's approval).

## Why

The server collapses every staged statement to one line and cuts it at 2,000 characters with no marker
(`sanitizeText`, `apps/core-api/src/vetting/admission.service.ts`), so an agent's bullet list arrives
as `a. - b - c`, and the Context tab prints it as a single paragraph. Findings are dense with times,
hosts, addresses, status codes, metrics, key=value fields and quoted log lines; nothing marks them.
Nothing structured travels with the text, and agents write however their person asks, so the reading
experience has to be recovered from the text itself.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Read a long finding as a brief (Priority: P1)

A responder opens a context item whose statement is a long, list-shaped finding. They see a headline
(its first sentence), then one numbered line per point: "Label: value" points as a labelled row,
quoted log lines as a log block with its level, sources as chips. Inside every line, times, time
spans, regions, identifiers, addresses, status codes, requests, numbers and fields are marked and can
be copied with one click.

**Why this priority**: This is the complaint: a wall of text. It stands alone without the timeline.

**Independent Test**: Open the production statement from Landfall 166 (1,247 characters); it shows a
headline, five numbered lines, two log blocks and a sources row, with its times, IPs, status and
fields marked.

**Acceptance Scenarios**:

1. **Given** a statement "A. - Label: b - Other label: c", **When** it is opened, **Then** "A." is the
   headline and two numbered rows show "Label" and "Other label" with their values.
2. **Given** a statement containing `09:23:37Z`, `10.20.1.11:8080`, `502 Bad Gateway`, `GET /api/cart`
   and `detail=OriginConnectError`, **When** it is opened, **Then** each is shown as a distinct marked
   token and a click copies its exact text.
3. **Given** a quoted log line `“WARN edge=eu-west-1 …”`, **When** it is opened, **Then** it shows as a
   log block with a WARN badge and its fields marked.
4. **Given** a one-sentence finding, **When** it is opened, **Then** it shows as that sentence, with
   only its tokens marked; nothing is split or reordered.
5. **Given** any statement, **When** "Show original text" is turned on, **Then** the exact stored words
   appear as one plain block.

---

### User Story 2 - See when it happened, linked to what you are reading (Priority: P1)

When a finding mentions at least two different times, or any time span, a timeline sits above the
brief: one lane per numbered line, on one shared axis, spans as bars with their length, moments as
dots. It stays pinned while the reader scrolls through that item. The line the reader is looking at
(the one crossing about 40% of the screen) lights up its lane, the others fade, and a cursor marks its
first moment. Clicking a lane scrolls to its line; hovering a time in the text shades that moment on
the timeline. A lane is red when its line speaks of a 5xx, an error, a failure or a crash, and amber
for a warning or degradation.

**Why this priority**: The operator chose this combination; it turns a list of times into the shape
of the incident.

**Independent Test**: Scroll through the Landfall 166 statement: as each line passes the reading
position, its lane is the only one at full strength and the cursor label shows its first time.

**Acceptance Scenarios**:

1. **Given** a statement with times on several lines, **When** it opens, **Then** a timeline shows a
   numbered lane for each line that has a time, and an axis with round-minute ticks.
2. **Given** the reader scrolls so line 3 crosses the reading position, **Then** lane 3 and line 3 are
   marked, other lanes fade, and the cursor shows line 3's first time.
3. **Given** a click on lane 5, **Then** line 5 scrolls into the reading position.
4. **Given** all of a statement's times sit in one sentence, **Then** the single lane labels each
   moment with the words just before it (for example "web-edge-origin-3 and -4 joined").
5. **Given** a statement with fewer than two distinct times and no span, **Then** no timeline shows.
6. **Given** the item fits on screen, **Then** nothing pins; given the reader scrolls past the item,
   **Then** the timeline lets go with it.

---

### User Story 3 - The same view in chat and in the postmortem (Priority: P2)

A long finding in the war-room chat keeps its headline and chips in the row, with the brief and
timeline one click away in its fold ("show more"). An established finding in the postmortem shows
the same brief and timeline. Short findings look as they do today in both places.

**Why this priority**: The operator asked for one experience across the room; the Context tab is the
main surface and ships first.

**Independent Test**: The Landfall 166 finding appears in chat, in the Context tab and in the
postmortem with the same numbered lines, lanes and chips.

**Acceptance Scenarios**:

1. **Given** a chat finding whose text has a list or a timeline, **When** its fold is opened, **Then**
   it shows the brief and timeline component.
2. **Given** a one-line chat finding, **Then** it renders exactly as today.
3. **Given** an established finding in the postmortem with a list-shaped statement, **Then** it shows
   the same component; a short one stays a quoted sentence.

---

### User Story 4 - Keep what the agent wrote (Priority: P2)

When an agent or a person stages a statement with line breaks, or longer than 2,000 characters, the
text as written (line breaks kept, up to 4,000 characters) is stored next to the flattened copy. The
Context tab and the postmortem read the as-written text when it exists; every existing single-line
use keeps reading the flattened copy. When the flattened copy is cut, it ends with "…".

**Why this priority**: The renderer recovers structure from flattened text already; the stored text
makes it exact for everything staged from now on, at no risk to other uses.

**Independent Test**: Stage "Line one.\n\n- A: 1\n- B: 2" through the claims route: the stored event
carries the flattened `statement` exactly as before and a `statementText` with the line breaks; the Context tab
shows two rows from the line breaks.

**Acceptance Scenarios**:

1. **Given** a statement with line breaks, **When** it is staged, **Then** `statement` is unchanged
   from today's behaviour and `statementText` holds the version with line breaks.
2. **Given** a one-line statement under 2,000 characters, **When** it is staged, **Then** no `statementText` is
   stored.
3. **Given** a 3,000-character statement, **Then** `statement` is the first 1,999 characters plus "…"
   and `statementText` holds all 3,000.
4. **Given** a withdrawn claim, **Then** neither `statement` nor `statementText` shows any content.

### Edge Cases

- **No structure and no tokens**: one plain paragraph, identical to today.
- **Hyphenated words and ranges** ("web-edge-origin-1", "0.16–0.21%", "1-min avg") are never bullets.
- **Version numbers** (`v2.3.1`, `1.2.3.4` after "v") are never IP addresses; `5.07%` is never a time.
- **Times past midnight**: a later time smaller than the first is placed on the next day.
- **Very long lanes lists**: more than 8 lanes fold the rest behind "+N more" in the timeline.
- **Credentials** in a statement are not revealed by the renderer beyond what the stored text holds;
  chips never turn text into links except `https://` URLs.
- **Untrusted text**: rendered as text nodes only; no HTML is interpreted.
- **Narrow width** (Edge panel, phone): lane names give way to numbers; no sideways scrolling.
- **Reduced motion**: the cursor moves without animation.
- **No JavaScript interaction available** (string render in tests or a static export): the brief and
  timeline render complete; only the reading highlight is absent.

## Requirements *(mandatory)*

### Functional Requirements

**Recognising structure and tokens (one shared, pure module)**

- **FR-001**: The system MUST recover a statement's structure: a headline, ordered points, labelled
  points ("Label: value"), quoted log lines with their level, and a trailing "Sources:" list, from
  line breaks when present and from inline " - " separators and "Label:" patterns when the text was
  flattened.
- **FR-002**: The system MUST recognise, inside any text: absolute times and ISO timestamps, time
  spans, cloud regions, identifiers, IPv4 addresses with optional ports, HTTP status codes with their
  names, HTTP method plus path, paths, URLs, percentages and percentage ranges, durations, counts,
  ratios, versions, key=value fields (quoted values included), SCREAMING_CASE settings, error codes
  (ENOSPC, CrashLoopBackOff, …) and CamelCase names; an unrecognised span MUST stay plain text.
- **FR-003**: Recognition MUST be deterministic, run on the original text each time (never stored),
  and keep the exact characters of every token.
- **FR-004**: A regression set of at least 35 real and realistic statements MUST be kept with the
  module, and its expected structure and token kinds asserted in tests.

**The brief**

- **FR-005**: The brief MUST show the headline, then one numbered line per point: labelled points as a
  label and a value, log lines as a log block with a level badge and marked fields, other points as
  text; sources MUST show as chips after the lines.
- **FR-006**: Every marked token MUST be copyable with one click, show what it is on hover, and remain
  selectable text; times MUST show UTC with the viewer's local time on hover; HTTP 5xx, 4xx and 2xx
  status tokens MUST differ in colour and always carry their text.
- **FR-007**: A "Show original text" switch MUST show the exact stored words as plain text.

**The timeline**

- **FR-008**: A timeline MUST show above the brief only when the statement has at least one numbered
  line and, across its lines, at least two distinct times or at least one time span; it MUST have one numbered lane per line that has a time, one
  shared axis with round-minute ticks, spans as bars with their duration, moments as dots.
- **FR-009**: When only one lane has times, each of its moments MUST be labelled with the words that
  precede it in its clause.
- **FR-010**: A lane MUST be red when its line mentions a 5xx status, an error, a failure, a crash, an
  unhealthy target or a refused connection, and amber when it mentions a warning, an elevated rate, a
  degradation or a pause; log lines take their level (ERROR/FATAL red, WARN amber). The line's number
  badge MUST carry the same colour; the words themselves carry the meaning.
- **FR-011**: The timeline MUST stay pinned at the top of its scrolling area while its item is on
  screen and let go when the item ends.
- **FR-012**: The line crossing about 40% of the visible height MUST be marked as the one being read;
  its lane MUST be at full strength with the others faded, and a cursor MUST show its first time.
- **FR-013**: Clicking a lane MUST bring its line to the reading position; hovering a time or span in
  the text MUST shade that moment or span on the timeline.
- **FR-014**: More than 8 lanes MUST fold the rest behind "+N more", which opens them.

**Reading the timeline: the plan** (revision 2026-09-30, second pass. The operator rejected the
first strip ("the times do not reach the round circles") and then a rebuild that wrote a time beside
every circle ("still not good enough ... so it will be like the plan"). The approved screenshots are
in `plan/`; a senior review measured them and found why the first strip failed: its gridlines were
11px dashes in 8% grey that stopped short of the axis, and the prototype's phone layout fired below
560px, so the Context tab on a laptop lost its lane names and range.)

- **FR-014a**: The strip MUST look like the plan: 22px lanes on a solid hairline (58px for the one
  lane; 17 and 52 on a phone), 6px solid bars in the lane's colour (8px while read) with no text
  inside, 9px rings filled with the strip's surface so a moment on a bar punches through it (filled
  dark and 1.25x while read), a long bar's duration faint over it, neutral lane numbers with names,
  the range at the header's right, and the other lanes faded while one is read.
- **FR-014b**: Every gridline MUST be drawn once, unbroken, from the first lane to the last, with its
  axis time just below, so each time visibly reaches the circles above it; at 1x at least 95% of a
  gridline's pixels in that run MUST differ visibly from the surface.
- **FR-014c**: The time of the line being read MUST sit in a chip in the header row, its line through
  the circle from the first lane to the last; no axis time gives way to it, and the header's range or
  title steps aside only where the chip would cover it.
- **FR-014d**: No text MAY touch other text, cover any mark (its own bar included) or leave the plot.
  A duration sits over its bar, rising into the lane above only where that lane is empty; failing
  that, beside the bar's end; failing that, it is left out (the bar's tooltip and the lane's
  accessible name keep every time).
- **FR-014e**: Lane names MUST show at every strip width from 440px (the Context tab, the Edge panel);
  numbers alone only on a phone-width strip.
- **FR-014f**: Cases the plan did not draw stay in its language: two spans at once share the lane one
  row either side of the hairline; a burst of moments is overlapping rings; a very short span is a
  9px bar; one lane holding every time writes each moment's own words above it (never an earlier
  time) and the span's words and duration below; lane names drop the word that introduced a removed
  time.

**Where it is used**

- **FR-015**: The Context tab's opened item MUST render its statement with this component (the
  collapsed row keeps its one-line statement).
- **FR-016**: A chat finding, claim or hypothesis whose text qualifies MUST keep its headline (the
  recovered first sentence) and chips in the row and open this component from a "show more" fold whose
  summary adds the line count and time range ("show more · 6 lines · 09:12 to 09:32 UTC"); other
  findings, every chat answer and every edge note MUST render exactly as today. A text qualifies when
  it has no block markdown (fences, headings) and it has two or more marked points (bullets, numbers
  or inline " - " items), or a "Label: value" or quoted log line, or a timeline (FR-008). Plain
  paragraphs are never points.
- **FR-017**: A postmortem established finding that qualifies MUST render with this component; other
  findings MUST render as today.

**Keeping what was written**

- **FR-018**: Staging a claim MUST store, next to the unchanged flattened `statement`, a
  `statementText` holding the statement with its line breaks kept (control characters other than line
  breaks and tabs removed), up to 4,000 characters, only when it differs from the flattened statement.
  Both MUST be produced by the one event builder every writer of `claim.staged` uses, so Beacon's
  hypothesis claims get the same contract as claims staged through the route. The field is not named
  `text`: several readers, two of them agent-facing, already prefer `text` over `statement`.
- **FR-019**: When the flattened `statement` is cut, it MUST end with "…" and be at most 2,000
  characters.
- **FR-020**: The claim fold, the governance view and the postmortem's established findings MUST carry
  `statementText` when present, blank it for a withdrawn claim, and every existing single-line use MUST keep
  reading `statement`.
- **FR-021**: `statementText` MUST be subject to exactly the gating and redaction `statement` has
  today. Gating is per row, so it reaches exactly the readers that already receive the row's
  `statement` (including whole-row agent deliveries); no reader that picks one text field, human or
  agent, MUST switch to it except the three surfaces in FR-015 to FR-017.

### Key Entities

- **Statement text**: the stored `statement` (flattened, at most 2,000) and optional `statementText` (as
  written, at most 4,000) of a claim. Untrusted display data.
- **Recovered brief**: headline, ordered lines (label and value, log line and level, or text),
  sources. Derived, never stored.
- **Token**: a span of the text with a kind; derived, never stored.
- **Lane**: one line's times and spans on the shared axis, with a tone (red, amber or neutral).

## Success Criteria *(mandatory)*

- **SC-001**: For the Landfall 166 statement, a reader can name the first error's time, host, address
  and status without reading the whole paragraph (each is a marked token in a labelled line).
- **SC-002**: On the 35-statement regression set, every statement renders with no lost characters
  (the original text is recoverable from the rendered tokens) and no hyphenated word is split into a
  bullet.
- **SC-003**: Scrolling through a long finding, the marked line and the lit lane always agree.
- **SC-004**: Short findings (130 characters or fewer, 24 of the 35) render with the same words and
  order as today.
- **SC-005**: No existing single-line consumer of `statement` (CLI brief, postmortem export text,
  stakeholder update, on-call bridge) changes its output for a statement without line breaks.
- **SC-006**: Opening a finding with 50 tokens renders within one frame of perceived delay.
- **SC-007**: The plan's own five states (reading line 2, reading line 3, hovering a range, one lane,
  a dark phone) drawn by the product at the plan's size sit beside the approved screenshots
  (`plan/compare.py`) and an independent reviewer judges them a match; FR-014a to FR-014f hold, as
  checks, for every timeline in the regression set and a 12-statement gallery at a phone's width and
  three panel widths with every line in turn being read, and again in a browser with real fonts; the
  1x pixel check of FR-014b and the plan's colours passes; and each check fails when its rule is
  deliberately broken.

## Assumptions

- The web client, the Edge panel and the postmortem page all render through `libs/warroom-ui`
  components, so one component serves all three.
- Recognition stays in the browser; there is no model and no server enrichment in this feature.
- Linking tokens to Landfall entities (a host to its resource page), filter-by-value actions, an
  optional structured envelope on `share_with_room`, and the agent writing convention are later work.
- `statementText` is added to `claim.staged` payloads as an optional field; old events are unaffected and
  replays compare equal.
