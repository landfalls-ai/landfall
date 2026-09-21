# Feature Specification: Landfall's tools render as MCP Apps

**Feature Branch**: `20260921-160000-mcp-apps-server`
**Created**: 2026-09-21
**Status**: Draft
**Source**: `specs/20260921-widget-review/review.md` §7. Phase 5 of the widget review, after the card
menu and info view (#2262), brush to zoom (#2263), resource identity (#2264) and the audit-trail and
topology types (#2266).

## Why this exists

A responder who has Landfall connected to Claude, VS Code or Goose can already ask what is
happening in an incident. What comes back is text. The war room has a canvas of validated widget
cards, and none of it crosses into the tool the responder is actually working in, so the picture
they get outside Landfall is strictly worse than the one inside it, and they have to context-switch
to see a chart.

The MCP Apps extension exists for exactly this: a tool declares a UI resource, the host renders it
in a sandboxed iframe, and the two speak JSON-RPC over postMessage. Landfall is well placed to use
it, because the thing it would render is its own closed widget contract, validated by its own
server, drawn by its own renderers. It adds no new trust surface: the data is already what the API
returns and the renderer is already ours.

## The direction that is NOT in scope

Landfall sits on both sides of this protocol and the two directions deserve opposite answers.

**Landfall as a host, rendering third-party MCP Apps on the war-room canvas, is explicitly out of
scope and should stay out.** The canvas's entire guarantee is that a producer cannot smuggle fields
toward the DOM and that no agent renders freeform HTML into the page. A connected vendor's MCP
server can already advertise a `ui://` panel; hosting one would put a vendor-scripted iframe with
its own network allowance beside the incident's shared context. If that is ever wanted it belongs
behind the artifact viewer's isolation rules, as a card type that is visibly not a widget, with its
own security review. Nothing in this feature moves toward it.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A responder sees the incident's real cards inside their own tool (Priority: P1)

A responder is in their editor with Landfall connected. They ask for the status of an open
incident. Alongside the text they already get, they get the incident's actual cards: the charts, the
audit trail, the topology, drawn by Landfall's own renderers from Landfall's own validated widget
data. They read the chart, then click through to open the war room when they need to act.

**What this requires that does not exist**: the connector has no widget surface at all today. Its
reader port returns status, summaries and briefs, and none of them carries a card. So this story
includes a server-side fold of the incident's widget events and a new read on the reader port,
which research R3 identifies as the largest single piece of the work.

**Independent Test**: a tool call returns the incident's widgets plus a UI resource reference; the
resource reads back as one self-contained document; the text content is unchanged.

### User Story 2 - Nothing breaks for a host that has never heard of the extension (Priority: P1)

Someone on an older client, or a host that does not implement the extension, calls the same tool
and gets exactly what they get today. They are not shown a broken frame, an empty panel, or a
raw HTML blob.

### User Story 3 - The rendered view cannot do more than look (Priority: P1)

The UI Landfall ships is read-only. It draws validated widget data and offers one action, opening
the relevant page in Landfall. It reaches no network, calls no tool on its own initiative, and
carries nothing a responder could mistake for a live control.

## Requirements *(mandatory)*

- **FR-001**: Landfall's own MCP tools that describe an incident may return an interactive UI
  resource in addition to their text, using the MCP Apps extension.
- **FR-002**: The UI resource is self-contained: one HTML document with no external origin for
  scripts, styles, fonts, images or network calls, so the host's default restrictive policy is
  sufficient and no allowance has to be requested.
- **FR-003**: The cards are drawn by Landfall's own widget renderers against its own closed widget
  contract. No new rendering path and no second copy of the widget vocabulary.
- **FR-004**: Fallback is **structural, not negotiated**. Every tool result keeps its full text
  content exactly as today, and the UI is additive, so a host that does not implement the extension
  ignores an unknown key and renders the text it already renders. The server never inspects client
  capabilities. Research R2 records why the review's negotiated approach cannot work against this
  transport and why this is the better design anyway. A test asserts the text is byte-identical.
- **FR-005**: The UI is read-only. It may ask the host to open a link into Landfall. It does not
  call tools, does not write, and does not reach the network.
- **FR-006**: Every string it renders is treated as text, exactly as the canvas treats it.
- **FR-007**: The suggest-only guarantee, the comms approval gate and the mutation guard are
  untouched. Nothing rendered here can approve, execute or change anything.

### Out of scope

- Hosting third-party `ui://` resources anywhere in Landfall.
- The whole portable-dashboard vision of the product plan: personal dashboards pushed into an
  incident, mirroring, cloning, promotion to the shared canvas. This feature renders what Landfall
  already has; authoring a dashboard from outside is its own feature.
- **The Go CLI's own local MCP server.** The review calls this a follow-up PR; research R7 shows it
  is a project. That server is hand-rolled and dependency-free, pins protocol `2024-11-05` rather
  than negotiating, has no `_meta` anywhere, a closed `Tool` struct and no resources support at all.
- **Any change to client-capability handling or the transport's statelessness.** FR-004 is satisfied
  structurally instead, which is why none is needed.
- Live updates inside the rendered view beyond what one tool call returns.

## Success Criteria *(mandatory)*

- **SC-001**: A responder in a supporting host sees the incident's real cards rather than a
  description of them.
- **SC-002**: A responder in a non-supporting host sees exactly what they see today.
- **SC-003**: The rendered document requests nothing from any origin. Verified by asserting the
  built artifact contains no absolute URL, no `fetch`, and no external `src` or `href`.
- **SC-004**: The document stays small enough to sit in a chat panel. The bundled typefaces are
  deliberately not shipped (1.6 MB of them); the cards use a system stack and the spec says so
  rather than claiming pixel parity with the canvas.
