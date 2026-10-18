# Feature Specification: UI overhaul (fit, focus and text)

**Feature Branch**: `20261018-ui-overhaul`
**Created**: 2026-10-18
**Status**: Implemented (PRs #2394, #2396, #2398, #2397, #2400, #2399; phases 0 to 5, merged and deployed 2026-10-18; record in verification.md) <!-- Draft → Planned → Implemented (PR #N) → Superseded by <spec>. Update this
line when the feature merges; a spec left at Draft after shipping is worse than no status at all,
because it reads as unbuilt work. See specs/README.md. -->
**Input**: User description: "Implement the whole-app design and UX review (artifact
https://claude.ai/artifact/PKn2X9nQhWguVmRGeE4jqk): pages that do not fit the screen, pages with too
many buttons and too much information, and every piece of text that is not mandatory removed or moved
into hover helpers. Six phases: hotfixes, shared foundations, war room, daily pages, setup and
settings, knowledge and sign-in pages."

The evidence behind every requirement (45 production screenshots at 1440, 1024 and 390 CSS px, the
per-page measurements, four reviewer reports and the best-practice sources) is in `review/` next to
this file. `review/notes.md` is the live record; `review/agent-*.md` are the reviewer reports.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Every page fits the screen it is opened on (Priority: P1)

A responder opens Landfall on a 13-inch laptop, a small external screen or a phone. Every page fits
its width: nothing runs off the right edge, no part covers another, navigation is always reachable,
and the war room keeps a canvas wide enough to read a chart.

**Why this priority**: Today the war room canvas can shrink to 228 px at 1024 px, the Integrations
setup panel covers its own catalog on a phone, the phone navigation bar is wider than the phone, and
the settings tab row hides its last tab at 1024 px. People cannot work on a page they cannot see.

**Independent Test**: Open every signed-in page at 390x844, 1024x768, 1366x768 and 1440x900 and
measure: no horizontal page scroll, no element wider than the viewport outside its own scroll area,
every navigation destination reachable.

**Acceptance Scenarios**:

1. **Given** a 1024 px wide window and any saved chat width, **When** a person opens a war room,
   **Then** the canvas is at least 420 px wide, or the room shows one pane at a time with a switch.
2. **Given** a 390 px wide phone, **When** a person opens any page, **Then** every navigation
   destination is reachable and nothing overflows the screen.
3. **Given** a 1024 px window, **When** an admin opens Settings, **Then** every settings section is
   visible or reachable from the section navigation, with none cut off.
4. **Given** a 390 px phone, **When** a person opens Integrations, **Then** the catalog is readable
   and a provider's setup opens as a full-screen sheet that does not cover the catalog behind it.

---

### User Story 2 - Pages say only what is needed (Priority: P1)

A person reading any page sees labels, data and the warnings that matter. Explanations of why a
setting exists, what a term means or where data came from are one tap, hover or keypress away in an
info tooltip, never paragraphs in the way.

**Why this priority**: The operator's explicit rule. Today 2,290 words of helper text are visible by
default across the measured pages; Governance alone shows 336.

**Independent Test**: Measure visible helper text on every page's default view and confirm each
moved explanation is reachable through an info tooltip by mouse, keyboard and touch.

**Acceptance Scenarios**:

1. **Given** any page in its default state, **When** it is measured, **Then** it shows at most 120
   words of helper text and no visible paragraph longer than 20 words.
2. **Given** an info tooltip next to a heading or field, **When** a person hovers it, focuses it with
   the keyboard or taps it, **Then** the explanation appears, stays while hovered, and closes with Esc.
3. **Given** a page with a consequence warning (for example "No channel connected, so this is
   recorded in the room and not delivered"), **When** the page is simplified, **Then** that warning is
   still visible without any interaction.

---

### User Story 3 - The war room stays focused under stress (Priority: P1)

During an incident the room shows the incident, one obvious next action, the conversation and the
evidence, without a second row of status chips, a toolbar with nothing to control, or the same
button in three places.

**Why this priority**: The war room is the product's main screen and the one used under the most
pressure. Today an empty room shows about 30 controls and 12 status indicators before any content,
and the first widget starts halfway down a 1024x768 screen.

**Independent Test**: Open an empty room and a room with widgets at 1440x900, 1024x768 and 390x844
and count controls, check where the first widget starts and confirm every previous action is still
reachable.

**Acceptance Scenarios**:

1. **Given** any room at 1024 px or wider, **When** it loads, **Then** its header is one row with at
   most one filled (primary) button.
2. **Given** a room with no live widgets, **When** it loads, **Then** no canvas time or refresh
   controls are shown.
3. **Given** a resolved room, **When** it loads, **Then** it shows the resolved state and offers no
   stage advance.
4. **Given** a phone, **When** a person opens a room, **Then** chat, canvas and context are each
   reachable through a switch and the message box stays on screen.
5. **Given** any room, **When** a person looks for Start investigation or Resolve, **Then** each
   appears once on the screen.

---

### User Story 4 - Home and the incident list read at a glance (Priority: P2)

A responder opening Landfall sees what is open now and can find any incident fast: severity, status,
age and who is on it, with open, closed and all views and a search.

**Why this priority**: These are the most visited pages after the room. Today the list holds about
ten incidents per screen with the title repeated three times per row and no way to filter.

**Independent Test**: Load Home and Incidents at 1366x768 and check the number of incidents visible,
that Open is the loudest number, that filters and search work and survive a reload.

**Acceptance Scenarios**:

1. **Given** 30 or more incidents, **When** the list loads at 1366x768, **Then** at least 12 are
   visible and each shows severity, title, status and age.
2. **Given** the list, **When** a person picks Closed or types in search, **Then** only matching
   incidents show and the choice survives a reload.
3. **Given** Home for a person who already finished the guided demo, **When** it loads, **Then** the
   guided-demo card is not shown and replay is still reachable.

---

### User Story 5 - Setup and settings are calm and safe (Priority: P2)

An admin connects a provider, sets up on-call, changes governance or reads the audit log without
wading through always-open forms, repeated sentences and jargon, and nothing destructive happens on a
single click.

**Why this priority**: These pages hold the heaviest text load and the most controls (Marketplace 38
buttons, Architecture 33, Governance 17 inputs) and several destructive actions act immediately.

**Independent Test**: Walk each settings and setup page, count controls and helper words, and try
each destructive action to confirm it asks first.

**Acceptance Scenarios**:

1. **Given** Integrations, **When** it loads, **Then** one catalog lists every provider once and no
   setup panel is open until a provider is chosen.
2. **Given** an admin, **When** they delete a maintenance window, revoke a connected assistant or
   revoke an API key, **Then** they are asked to confirm first.
3. **Given** Settings, **When** an admin opens it, **Then** sections are grouped in one navigation
   and each section has one way to save.
4. **Given** the audit log, **When** it loads, **Then** each row says in words what happened and
   routine heartbeat traffic is hidden until asked for.
5. **Given** Governance, **When** it loads, **Then** the admission gate is explained in one visible
   sentence and its options are labelled in plain words, with detail in info tooltips.

---

### User Story 6 - Knowledge and sign-in pages are lean (Priority: P3)

Company second brain, Architecture and the sign-in pages show their content first: one title, one
toolbar row, one architecture page, and sign-in screens without subtitles that repeat their titles.

**Why this priority**: Lower traffic, but they carry the same duplicated titles and instruction panels,
and the architecture view exists in two places.

**Independent Test**: Load each view and check one title, toolbar height and control count; follow
old architecture links and confirm they land on the merged page.

**Acceptance Scenarios**:

1. **Given** Company second brain, **When** any view loads at 1440 px, **Then** the title and toolbar
   together are at most 96 px tall with at most three buttons and one field.
2. **Given** a link to the second brain's old architecture view, **When** it is followed, **Then** it
   opens the Architecture page.
3. **Given** a sign-in, register or reset page, **When** it loads, **Then** no subtitle repeats its
   title and every dead end offers an action.

---

### Edge Cases

- A chat width saved on a large monitor is opened on a small one: the room re-fits it, never leaving
  the canvas below its minimum.
- A person who explicitly expanded the navigation opens a room in a 1024 px window: the room body is
  about 828 px, so the room shows one pane at a time, and its header still fits on one row.
- A person who explicitly expanded or collapsed the navigation keeps that choice; only the automatic
  default follows the screen width.
- Touch devices have no hover: every info tooltip and every hover-revealed row action has a tap and
  keyboard path.
- A room where every widget failed to read its source: error cards stay readable and do not multiply
  the same message.
- Guests (incident-scoped sessions) see the room without organization navigation.
- Non-admins who open a settings link see who manages it, not an empty layout.
- Old links (`section=general`, `section=beacon`, `section=instructions`, `view=architecture`,
  `section=marketplace`, `section=vendor-status`, `?status=1`) keep working and land on the new home.
- The Edge desktop app renders the same war room and organization pages, so it receives the same
  changes and must still work.

## Requirements *(mandatory)*

### Functional Requirements

**Fit**

- **FR-001**: No signed-in page may scroll horizontally at 390, 1024, 1366 or 1440 CSS px; only data
  tables, code and diagrams may scroll sideways, inside their own area.
- **FR-002**: The navigation MUST default to a compact icon form below 1280 px and inside every war
  room below 1600 px, MUST keep a person's explicit choice, and MUST show at most four destinations
  plus More on a phone.
- **FR-003**: The war room canvas MUST never be narrower than 420 px at 880 px of room width or more;
  below that the room MUST show one pane at a time (chat, canvas, context, more) with the message box
  kept on screen.
- **FR-004**: Settings sections MUST be reachable from one grouped navigation at every width.
- **FR-005**: Setup and edit forms MUST open as side panels (full-screen sheets on phones), not as
  always-open inline forms, on On-call, Maintenance windows, Members and Integrations.
- **FR-006**: Helper text MUST wrap between words, never inside a word.
- **FR-007**: Radio buttons and checkboxes MUST sit beside their labels.

**Text**

- **FR-008**: An info tooltip MUST exist that opens on hover, keyboard focus and tap, stays open while
  hovered, closes on Esc and returns focus, and is announced to screen readers.
- **FR-009**: Page descriptions that restate the page title MUST be removed or moved into an info
  tooltip; each page MUST have exactly one visible title.
- **FR-010**: Each page's default view MUST show at most 120 words of helper text, with no visible
  paragraph over 20 words and at most one helper line per field or section.
- **FR-011**: Errors, required formats, consequences of destructive or sending actions, "nothing was
  sent or delivered" states, the suggest-only label on remediation, the comms approval state, the
  governance mode names and secret-handling notices MUST stay visible.
- **FR-012**: Icon-only buttons MUST have an accessible name and a matching tooltip.

**Focus**

- **FR-013**: Each view MUST have at most one primary action and at most two other visible actions in
  its header; further actions go into a menu with destructive items last.
- **FR-014**: The war room header MUST be a single row from 1024 px up, combining severity, stage or
  status, and classification into one state control.
- **FR-015**: Start investigation and Resolve MUST each appear once on screen in a room; a resolved or
  archived room MUST not offer a stage advance.
- **FR-016**: Canvas time and refresh controls MUST be hidden until a live widget exists, then shown as
  one compact control plus a menu.
- **FR-017**: A widget whose data is flagged wrong or stale MUST say so visibly, not only in a tooltip.
- **FR-018**: The room's Comms and Status tabs MUST merge into one Comms tab whose draft shows its
  sent or not-sent state; old Status links MUST land there.
- **FR-019**: Repeated identical sentences on one page (per row or per card) MUST appear once.

**Daily pages**

- **FR-020**: The incident list MUST show severity, title, status and age per row, with Open, Closed
  and All filters and a search, kept across reloads; category stays visible as required by spec 639.
- **FR-021**: Severity MUST be listed in one order everywhere (SEV1 to SEV4), with distinct visual
  treatment for each level.
- **FR-022**: Home MUST lead with what is open now and show the guided-demo card only to people who
  have not finished it.

**Setup, settings and safety**

- **FR-023**: Integrations, Marketplace and Vendor Status Watch MUST become one catalog where each
  provider appears once and nothing is preselected; old links MUST land on it.
- **FR-024**: Deleting a maintenance window, revoking a connected assistant and revoking an API key
  MUST ask for confirmation.
- **FR-025**: The audit log MUST describe each entry in words and hide routine heartbeat and
  widget-data traffic by default, with a way to show it.
- **FR-026**: Beacon and Investigation settings MUST merge into one Agent instructions section with
  the editor first and the default instructions collapsed.
- **FR-027**: Governance MUST explain the admission gate in one visible sentence with plain option
  labels; detailed bars move to a collapsed advanced area.
- **FR-028**: Members MUST list people before any invite form; inviting opens a dialog.

**Knowledge and sign-in**

- **FR-029**: There MUST be one Architecture page holding graph, list, sources and (when enabled)
  business views; the Company second brain keeps Map, List, Wiki and Improvements.
- **FR-030**: Company second brain views MUST share one toolbar row; the map legend MUST be a popover.
- **FR-031**: Sign-in, registration, password reset, invitation, verification, share-link, CLI
  sign-in and assistant-consent pages MUST not show subtitles that repeat their title, and every
  error state MUST offer one action.

**Guardrails**

- **FR-032**: No product guardrail may weaken: remediation stays suggest-only, the comms approval gate
  stays explicit, admission governance keeps its modes, and credential handling stays as today.
- **FR-033**: Keyboard and screen-reader access MUST not regress; every hover-revealed control MUST
  have a keyboard and touch path.

### Key Entities

- **Navigation preference**: per person, per browser: automatic, expanded or collapsed.
- **Room split**: per person, per browser: the share of the room given to chat, re-fitted to the
  current room width.
- **Incident list view**: per person, per browser: the chosen filter and search.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 0 signed-in pages scroll horizontally at 390, 1024, 1366 and 1440 CSS px (today at
  least 4 overflow or overlap).
- **SC-002**: Visible helper text across the measured pages falls from 2,290 words to under 1,000,
  and no page exceeds 120 words (today 6 pages do).
- **SC-003**: The war room canvas is at least 420 px wide or the room is in one-pane mode at every
  width from 1024 to 1920 px, for any saved chat width.
- **SC-004**: In a room at 1440x900 the first widget starts within the top 15% of the screen (today
  27%).
- **SC-005**: An empty room shows at most 15 interactive controls (today about 30).
- **SC-006**: At 1366x768 the incident list shows at least 12 incidents (today about 8).
- **SC-007**: 0 destructive actions complete without confirmation on the reviewed pages (today 3).
- **SC-008**: Every moved explanation is reachable by mouse, keyboard and touch (100% of info
  tooltips pass the keyboard and touch checks).
- **SC-009**: Every page has exactly one visible title (today Second brain, Architecture and Beacon
  show two; Governance renders four top-level headings).

## Assumptions

- The review's decisions stand as the operator accepted them by asking for everything to be
  implemented: Status merges into Comms, Marketplace and Vendor Status Watch fold into Integrations,
  the Company second brain's architecture view moves to the Architecture page, Beacon and
  Investigation merge, Home drops the Resolved and Total tiles.
- Category stays a visible badge in the incident list because spec 639 requires it (FR-009: a badge
  where severity and status render; FR-010: unconfirmed, confirmed and unclassified distinguishable at
  a glance). The unclassified state renders quietly (a muted dash carrying the badge's title) so a
  column of identical "Unclassified" chips stops dominating the row.
- "Ended" means one list everywhere: resolved, closed, mitigated, recovered, done and archived,
  compared case-insensitively; the incident list's Closed view, Home's open count and the room
  clock all use it.
- Commander and responder columns in the incident list are shown only if the list's data already
  carries them, or can carry them without a request per row; otherwise the column is deferred and
  recorded.
- The audit log's readable descriptions may start as a mapping in the web app from known actions to
  sentences; anything unmapped falls back to the method and path.
- Per-browser preferences (navigation, room split, list filter) stay in browser storage, as the
  current navigation and chat width already do.
- The marketing site, the docs site and the CLI are out of scope. Docs screenshots of changed pages
  will go stale and are recorded as a follow-up.
- The Edge desktop app renders the same war room and organization pages and is checked after the war
  room phase, not redesigned separately.
- Delivery follows the review's six phases, one pull request each, verified with screenshots at
  390, 1024, 1366 and 1440 px and the review's measurement script before merging.
