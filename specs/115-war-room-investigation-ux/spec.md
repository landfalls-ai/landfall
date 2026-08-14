# Feature Specification: War Room Investigation UX — Artifact Viewing & Cross-Agent Visibility

**Feature Branch**: `115-war-room-investigation-ux`
**Created**: 2026-08-14
**Status**: Draft
**Input**: User description: live UX review of a real war room (Landfall 39, 3 connected
edge agents) after validating the artifacts pipeline end-to-end: (1) the artifact
viewer opens as a small dialog instead of using the available space; (2) a Markdown
file is not rendered as Markdown; (3) artifacts should appear as part of the
widgets/dashboard, not a popup; (4) entering an investigator's sub-investigation gives
no immediate, prominent indication of whether they shared any artifacts; (5) with
multiple agents connected, selecting one investigator's sub-investigation should still
surface what the OTHER (non-system) investigators did, not hide it.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - An artifact opens full-size and rendered in its native format (Priority: P1)

An investigator shares a Markdown report, an HTML export, or a plain-text log excerpt
into the war room. A teammate opens it. Today it opens in a small popup, and a
Markdown file shows its raw, unformatted source text rather than rendered Markdown.
The person opening it should get a view sized to actually read the content, and each
supported format should look the way that format is meant to look — Markdown
rendered, HTML rendered, plain text as plain text.

**Why this priority**: This is the reported, reproduced defect: a real Markdown/text
artifact was uploaded and validated as reaching storage and opening without error, but
the viewing experience itself does not do the content justice — confirmed by reading
`ArtifactViewer.tsx`, which renders EVERY text-classified format (including Markdown)
as raw escaped text inside a small modal dialog.

**Independent Test**: Share a Markdown artifact and an HTML artifact into a room; open
each. The Markdown one shows formatted headings/lists/emphasis, not literal `#`/`*`
characters; the HTML one shows its rendered layout; both use most of the available
screen, not a small centered box.

**Acceptance Scenarios**:

1. **Given** a shared Markdown artifact, **When** a participant opens it, **Then** it
   renders with Markdown formatting applied (headings, lists, emphasis, code blocks,
   links) — not as literal source text.
2. **Given** a shared HTML artifact, **When** a participant opens it, **Then** it
   renders visually as that HTML lays out — consistent with today's existing safety
   posture (still isolated, still incapable of running a script against the app's own
   session or reaching the network).
3. **Given** a shared plain-text or CSV/JSON artifact, **When** a participant opens
   it, **Then** it is shown as plain text — unchanged from today's behavior for these
   formats.
4. **Given** any supported artifact is open, **When** the person is viewing it,
   **Then** the view uses substantially more of the available screen than a small
   centered dialog — sized for actually reading real content, not a preview.
5. **Given** an artifact is open, **When** the person wants to return to the rest of
   the investigation, **Then** closing it is at least as easy as it is today (no
   regression in the ability to dismiss it and keep working).

### User Story 2 - Entering a sub-investigation immediately shows whether artifacts were shared (Priority: P1)

A person clicks into a specific investigator's sub-investigation to see what that
investigator found. Today, whether that investigator shared any artifacts is
discoverable only by scrolling down the page far enough to reach the artifacts
section — there is nothing that says so up front. This must change: the first thing
a person sees on entering a sub-investigation should already tell them whether
artifacts exist there.

**Why this priority**: Directly reported and reproduced: after re-entering a live
sub-investigation that DID have a shared artifact, nothing above the fold indicated
it — a real gap in how the existing `ARTIFACTS SHARED BY THIS INVESTIGATOR` section
(confirmed present in `CanvasPanel.tsx`, but positioned after that investigator's
full widget wall) is currently surfaced.

**Independent Test**: Share an artifact under one investigator's identity, then (as a
different viewer) click into that investigator's sub-investigation. A visible
indication that artifacts exist is present without scrolling past their other
content first.

**Acceptance Scenarios**:

1. **Given** an investigator shared one or more artifacts, **When** another
   participant opens that investigator's sub-investigation, **Then** a count or
   indicator of shared artifacts is visible immediately, before any scrolling is
   needed.
2. **Given** an investigator shared no artifacts, **When** their sub-investigation is
   opened, **Then** no misleading indicator appears (an honest, not fabricated, signal
   — silence, not a false "0 artifacts" banner competing for attention with real
   content, consistent with how this product already treats absence elsewhere).
3. **Given** the SAME person has more than one connected investigating session at
   once (e.g. reconnected, or joined from two devices), **When** artifacts were
   shared under any of those sessions, **Then** the indicator still accounts for all
   of that person's shared artifacts — not just whichever session happens to be
   selected.

### User Story 3 - Viewing one investigator's work still surfaces what the others found (Priority: P2)

Multiple investigators — human members, guests, and their connected coding agents —
work the same incident side by side. A person clicks into one investigator's
sub-investigation to focus on their specific findings. Today that view is fully
isolated: it shows only that one investigator's widgets, trail, and artifacts, with
no reference at all to what anyone else in the room found. That makes it easy to miss
that a DIFFERENT investigator already found something directly relevant. The
automated diagnosis agent is a special case — it already has its own dedicated shared
canvas and does not need to be folded into this cross-referencing.

**Why this priority**: A real usability gap reported after working a room with three
concurrently connected investigating sessions — focusing on one person's work
shouldn't mean losing sight of the room's other human/agent findings. Prioritized
below User Story 1/2 because the underlying data (every investigator's findings) is
already visible today via the "All" view — this story is about making the FOCUSED
view better, not about data that is otherwise inaccessible.

**Independent Test**: With two or more investigators active in a room, each having
posted at least one finding, open one investigator's sub-investigation. Findings from
the OTHER investigator(s) are visible or clearly reachable from that same view,
distinguishable from the focused investigator's own work, and the automated
diagnosis agent's own activity is not mixed into this cross-referenced set.

**Acceptance Scenarios**:

1. **Given** two investigators have each posted at least one finding, **When** one
   investigator's sub-investigation is opened, **Then** the other investigator's
   finding is visible from that same view, visually distinguishable from the focused
   investigator's own contributions.
2. **Given** the automated diagnosis agent has also posted findings on the shared
   canvas, **When** any investigator's sub-investigation is opened, **Then** the
   diagnosis agent's activity is not folded into the cross-referenced other-
   investigators view (it remains reachable the way it already is today, on the
   shared canvas).
3. **Given** only one investigator has ever been active in the room, **When** their
   sub-investigation is opened, **Then** no misleading "others" section appears —
   nothing to cross-reference is honestly represented as nothing, not as an empty
   placeholder competing for attention.

### Edge Cases

- What happens when an artifact's declared format doesn't match its actual content
  (e.g. a file named `.md` that isn't valid Markdown)? It must degrade to a safe,
  honest fallback (plain text) rather than fail to open or render garbled output.
- What happens when a shared HTML artifact is very large or slow to render? The rest
  of the war room must remain usable — a slow/heavy artifact must not block or freeze
  the surrounding page.
- What happens when two investigators viewing the same sub-investigation at the same
  time see it update live (one of them shares a new artifact while the other is
  looking)? The artifact indicator and cross-referenced view must be capable of
  updating without a manual reload, consistent with how the rest of this product's
  live views already behave.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The artifact viewer MUST render Markdown-classified artifacts with
  Markdown formatting applied, not as raw source text.
- **FR-002**: The artifact viewer MUST continue to render HTML/SVG artifacts visually
  (not as source text) while preserving today's isolation guarantee — no script
  executes with the application's own session or credentials, and no network request
  the viewer wouldn't otherwise make is possible from inside an opened artifact.
- **FR-003**: The artifact viewer MUST continue to render plain-text, CSV, and JSON
  artifacts as plain text, unchanged from today.
- **FR-004**: The artifact viewing surface MUST use substantially more of the
  available screen than today's small centered dialog.
- **FR-005**: A sub-investigation view MUST show whether the investigator shared any
  artifacts as part of its immediately-visible summary, not only within a section
  reachable by scrolling.
- **FR-006**: An artifact-sharing indicator MUST account for every session belonging
  to the same investigating identity, not only the currently selected session, when
  more than one session for the same person/agent is connected at once.
- **FR-007**: A sub-investigation view MUST make findings/artifacts from OTHER
  investigators (human or connected coding agent) in the same room visible or clearly
  reachable from that same view, distinguishable from the focused investigator's own
  contributions.
- **FR-008**: The automated diagnosis agent's own activity MUST NOT be included in
  the "other investigators" cross-reference described in FR-007 — it remains reachable
  through its existing, separate shared-canvas presentation.
- **FR-009**: None of the above MAY weaken the artifact viewer's existing security
  posture (no artifact content is ever trusted with script execution against the
  application's own session; malformed or mismatched-format content degrades to a
  safe fallback rather than a failure).
- **FR-010**: All of the above MUST update live as new activity (a new artifact
  share, a new finding) occurs, consistent with how this product's other war-room
  views already update without a manual reload.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of shared Markdown artifacts render with visible formatting
  (headings/lists/emphasis distinguishable from plain text), verified across a sample
  including at least headings, a list, and inline emphasis.
- **SC-002**: 100% of sub-investigations containing at least one shared artifact show
  a visible indicator of that fact without any scrolling, verified by a viewer
  landing on the sub-investigation for the first time.
- **SC-003**: 0% of sub-investigations with zero shared artifacts show a false or
  misleading indicator.
- **SC-004**: 100% of findings posted by any non-diagnosis-agent investigator are
  reachable from any other investigator's sub-investigation view in the same
  incident, verified with 2+ concurrently active investigators.
- **SC-005**: 0% regression in the existing artifact-viewer safety guarantees (no
  script execution against the app session from opened content), verified by the
  same adversarial cases the existing viewer already defends against.

## Assumptions

- "Markdown formatting" means the standard, common Markdown constructs (headings,
  lists, emphasis, links, code blocks/inline code, blockquotes) — an exhaustive
  CommonMark/GFM compliance audit is not required for this feature to be considered
  complete.
- "Substantially more of the available screen" does not require a specific pixel
  target; the qualitative bar is that a real document (several paragraphs, a chart
  export) is comfortably readable without excessive scrolling inside a cramped box.
- The three user stories are independently shippable and independently valuable;
  User Story 3 (cross-agent visibility) does not block or depend on User Stories 1/2
  (artifact rendering) being complete first, or vice versa.
- This feature does not change WHO can see WHAT (existing scope/permission
  boundaries — incident-scoped vs. org-wide access, member vs. guest visibility)
  — it changes how already-visible information is presented.
