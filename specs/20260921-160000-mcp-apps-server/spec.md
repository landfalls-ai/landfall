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
- **FR-005**: The UI is read-only. It calls no tool, writes nothing, and makes no network request
  of its own.
- **FR-005a**: **The card offers no outward link, and the reason is a guardrail.** To be precise
  about what that means in the code, because "removed" would overstate it: the frame's link
  machinery is still present and still enforced, it is simply never given inputs. The server sends
  no origin and no identifier, so `landfallUrl` can never return a URL and the link element never
  renders. It is starved, not deleted, and it is kept that way on purpose so the rule it encodes
  stays under test. The first draft had the card offer "Open in Landfall". Building that link needs the incident's id, and `incidentId` is on
  this connector's raw-identifier drop list by name: `redact.ts` records that exempting it was a
  real identity-guardrail violation, and states that a result carrying it is a bug. The web app
  resolves an incident only by that id; no route takes the human-readable reference the connector
  does expose. So the honest answer was to drop the link, not to weaken the rule. Restoring it
  needs a display-id route or an opaque deep-link token, and that is its own feature.
  The rule the link would have had to satisfy is kept and still enforced: a URL carried inside
  widget data never becomes a URL the frame asks the host to open. It renders as inert text.
  This matters because asking the host to open a link IS egress performed on the frame's behalf,
  and widget data is agent-derived from telemetry and repository integrations, so a payload URL is
  attacker-influenceable. Inside the war room such a link is an ordinary anchor on Landfall's own
  page; inside somebody else's chat client it would be a way to exfiltrate incident text or phish a
  responder. The design review caught that the first draft of FR-005 claimed "reaches no network"
  while the plan itself added exactly this channel.
- **FR-005b**: The UI resource itself carries **no tenant data**. It is a static document; the
  incident's widgets arrive at render time in the tool result. The resource read is nonetheless
  gated on the same read scope every tool requires, so that embedding data later cannot silently
  become an ungated path.
- **FR-006**: Every string it renders is treated as text, exactly as the canvas treats it.
- **FR-007**: The suggest-only guarantee, the comms approval gate and the mutation guard are
  untouched. Nothing rendered here can approve, execute or change anything.
- **FR-008**: The server **declares** the UI extension in its capabilities, unconditionally and
  identically on every request. It never inspects the client's. Declaring is what makes a host look
  at the UI metadata at all: a conforming host that sees no server declaration treats every tool as
  text-only and ignores the metadata entirely. This is safe against the per-request transport
  because capabilities are fixed when the server object is constructed.
- **FR-009**: Widget data returned to a host passes the same redaction the connector applies to
  every other result. No payload leaves by a path that skips it.
- **FR-010**: A widget that Landfall re-reads live is resolved **per viewer** at request time,
  through the existing credential wall, rather than served from whatever was last written to the
  timeline. A responder without entitlement to a source sees what they would see in the war room.

### Stated plainly, because it is a real consequence

**What Landfall renders into somebody else's client is then held in somebody else's transcript.**
Today the connector returns bounded prose. Widget payloads add chart series, table rows and log
lines, and the host persists that in a chat history outside Landfall's tenancy and outside its
retention. Tenant isolation at the point of request is unchanged and per-viewer resolution is
preserved, but the frozen result afterwards is not Landfall's to govern. Anyone enabling this for an
organisation should know that.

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
- **SC-005**: A chart renders with its actual series, not an empty frame. This is called out because
  the obvious implementation produces exactly that empty frame: a query-backed widget carries no
  data on the timeline at all.
- **SC-004**: The built document is under 400 KB. That is an asserted number, not a sentiment. The bundled typefaces are
  deliberately not shipped (1.6 MB of them); the cards use a system stack and the spec says so
  rather than claiming pixel parity with the canvas.
  *Revised 2026-10-18 by specs/20261018-ui-overhaul: the bound is 450 KB. Every card's tips and
  menus now use the shared overlay layer (Radix tooltip and popover), reachable by keyboard and
  touch, which took the canvas frame to 410 KB. The typefaces still stay out.*
