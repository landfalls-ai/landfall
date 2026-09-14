# Feature Specification: Landfall Edge Desktop Parity

**Feature Branch**: `20260914-090029-edge-desktop-parity`  
**Created**: 2026-09-14  
**Status**: Implemented (PR #2241, awaiting merge) <!-- Draft → Planned → Implemented (PR #N) → Superseded by <spec>. Update this
line when the feature merges; a spec left at Draft after shipping is worse than no status at all,
because it reads as unbuilt work. See specs/README.md. -->
**Input**: User description: "Deep research and review the entire desktop application. The desktop
application should be aligned to best practices of macOS applications, just like Slack. I want the
Landfall application to look like the web application with the same functionality, only for it to
install all the dependencies it needs in order to function, to work with SSO, and to install agents
to the Buzz application without me having to configure anything in Buzz. There should be no free
text on pages in the application. If there's the harness ACP installation, it should be a page with
icons, and the incident should have its own page just like the web application."

**Review this spec is built on**: the 2026-09-14 desktop review (published page "Landfall Edge
Parity Review"; findings summarized in the Assumptions section). Three decisions the operator made
on that review are binding here: the Buzz target is *one owner action* (Landfall never holds a Buzz
signing identity); parity scope is *everything*, including the organization's admin pages; and the
program is specified in full before any of it is built.

## User Scenarios & Testing *(mandatory)*

Each story is a slice that stands on its own. They are ordered by how much of a responder's day
they unblock, not by build convenience; the plan may sequence them differently for dependency
reasons and must say so.

### User Story 1 - A fresh install signs in and reaches my organization (Priority: P1)

A responder drags Landfall Edge into Applications, opens it, and signs in to their organization
using whatever that organization uses — password or single sign-on — in their normal browser. When
they come back to the app it knows who they are and which organization they belong to, and it stays
signed in across restarts. Nothing has to be typed into a terminal, no environment variable set, no
file edited.

**Why this priority**: Today a packaged install cannot sign in or join at all, because the app
ships without knowing which Landfall it talks to. Every other story is unreachable until this one
holds.

**Independent Test**: On a Mac with no prior Landfall state, install from the DMG, click "Sign in
to your organization", complete the organization's own sign-in in the browser, return to the app,
quit and relaunch. The app shows the signed-in account and organization both times, with no manual
configuration at any step.

**Acceptance Scenarios**:

1. **Given** a fresh install with no configuration, **When** the responder clicks sign in,
   **Then** their browser opens to their organization's real sign-in page (password or SSO,
   whichever that organization uses) and the app reports "signed in as …" within 10 seconds of
   the browser completing.
2. **Given** a signed-in app, **When** the responder quits and relaunches, **Then** they are still
   signed in with no prompt.
3. **Given** a responder who belongs to more than one organization, **When** sign-in completes,
   **Then** the app asks which organization to use, as its own screen, before showing anything
   organization-specific.
4. **Given** a responder with no account who has only a war-room link, **When** they paste it,
   **Then** they land in that war room without signing in (today's behavior is preserved).

---

### User Story 2 - The incident is a page, and it is the same room as the web (Priority: P1)

A responder opens an incident from the app and gets the same war room their teammates see in the
browser: the incident's header with its own controls (severity, status, stage, resolve, share,
start investigation), the chat with presence and the crew, the canvas, and the same five tabs —
Canvas, Context, Postmortem, Comms, Status. Messages, votes, findings and canvas changes appear in
both places within a moment of happening in either. The incident is a destination in the app's
navigation with a way back, not a takeover of whatever screen was open.

**Why this priority**: This is the substance of "the same functionality as the web app". Today the
app shows a read-only summary of the room; a responder who needs to act still has to open the
browser.

**Independent Test**: Open one incident in the app and in the web app side by side. Send a chat
message, cast a vote, and pin a canvas widget from each side; confirm each action appears on the
other side within one refresh. Switch through all five tabs in the app and confirm each shows the
same content as the web's tab.

**Acceptance Scenarios**:

1. **Given** an open incident in the organization, **When** the responder selects it, **Then** the
   app navigates to an incident page with the incident's header and controls, the chat column and
   the canvas, and a tab strip of Canvas / Context / Postmortem / Comms / Status.
2. **Given** the incident page is open in the app and the web, **When** a message is sent from
   either, **Then** it appears in the other within 5 seconds.
3. **Given** a proposal awaiting votes, **When** the responder votes in the app, **Then** the vote
   counts identically to a vote cast on the web, and the app never shows the vote as recorded
   before the room has.
4. **Given** the network drops while the incident page is open, **Then** the page keeps showing
   the last known state, visibly marked with its age, and never blanks or hangs; a message the
   responder sends is reported as not delivered at the composer, not shown as sent; **When** the
   network returns, the page catches up without the responder doing anything.
5. **Given** the responder is in the incident page, **When** they choose Home in the navigation,
   **Then** they return to the organization home and can reopen the incident from there.

---

### User Story 3 - The app behaves like a native Mac app (Priority: P2)

The app has the things a Mac user expects without thinking: a menu bar with the standard
application, edit, view and window menus; Settings under ⌘,; a keyboard shortcut for each main
destination; the window follows the system's light or dark appearance and uses Landfall's own
palette and type, the same as the web app; when the room needs the responder (a vote is waiting,
an urgent update arrived) the Dock badge and a system notification say so.

**Why this priority**: The app is a regular, Dock-visible window now. Missing menus, a forced dark
theme on a different palette, and no attention surface are what make it read as "not a real app".

**Independent Test**: With the app open, press ⌘, and confirm Settings opens; switch the system
appearance between light and dark and confirm the app follows; compare the app and the web app
side by side and confirm they share palette, type and iconography; trigger a vote request from
another user and confirm a Dock badge and a notification appear.

**Acceptance Scenarios**:

1. **Given** the app is frontmost, **When** the responder presses ⌘, **Then** Settings opens;
   **When** they press ⌘Q **Then** the app quits, and the background service keeps running.
2. **Given** system appearance changes, **Then** the app re-themes within one second without
   restart, in the same palette the web app uses in that appearance.
3. **Given** a vote is waiting on the responder in a room they belong to, **When** the app is not
   frontmost, **Then** the Dock icon shows a badge and a notification names the incident.
4. **Given** any page in the app, **Then** no paragraph of explanatory prose is rendered on the
   page itself; explanations live in a popover, sheet or tooltip reached from the element they
   explain.

---

### User Story 4 - Attaching a coding harness is a picture, not a document (Priority: P2)

The responder sees the coding tools on their machine as a grid of icons — the ones found are
bright, the ones not found are dim with a one-line reason. Choosing one opens that tool's own
sheet: the ways Landfall can attach to it, each with what it costs, and one button per way. The
costs of each way are always visible on the sheet for the tool that was chosen; they are never
hidden behind a further click, and nothing is chosen on the responder's behalf.

**Why this priority**: The current attach screen is eight cards of paragraphs. It states everything
the rules require but in a form nobody reads. The first-run screen already shows the right shape.

**Independent Test**: Open Attach. Confirm every harness on the machine appears as an icon tile
with a found/not-found state and no paragraph text. Choose one; confirm its sheet lists every
attach level with its tradeoffs visible without clicking, marks the recommended level without
preselecting it, and shows an unavailable level disabled with its reason.

**Acceptance Scenarios**:

1. **Given** the Attach page, **Then** each harness is one tile: icon, name, found or not found,
   and the currently attached level if any — nothing else.
2. **Given** a tile is chosen, **Then** its sheet shows every attach level, the tradeoffs of each
   level inline, the recommended level marked, and any unavailable level disabled with its reason.
3. **Given** an attach level is chosen, **When** the request is declined, **Then** the sheet says
   why; **When** it is accepted, **Then** the tile shows the new level only once the background
   service confirms it.
4. **Given** a third-party host such as Buzz Desktop, **Then** it appears on the same page as a
   tile with its own sheet, not as a separate section of text.

---

### User Story 5 - The organization's pages are in the app (Priority: P2)

From the app's navigation the responder reaches everything the web app's rail reaches: Home
(overview and metrics), Incidents (the full paginated list with the same banners), Integrations,
Grandbo, Architecture, organization Settings (admins only), and their own personal settings. Each
page is the web's page: same content, same permissions, same empty and stale states.

**Why this priority**: "Same functionality" was decided to include the organization's admin
surfaces, not only the incident. These pages are how an organization is set up and understood;
without them the app is a viewer, not a client.

**Independent Test**: For each destination, open it in the app and in the web app as the same user
and confirm the same content and controls; as a non-admin confirm organization Settings is
withheld in both with the same message.

**Acceptance Scenarios**:

1. **Given** the signed-in app, **Then** the navigation offers Home, Incidents, Integrations,
   Grandbo, Architecture, Settings (admins only) and Your settings, in that order, matching the
   web.
2. **Given** an organization with more incidents than fit one page, **When** the responder opens
   Incidents, **Then** the list pages in the same way as the web and never renders every incident
   at once.
3. **Given** a member who is not an admin, **When** they open Settings, **Then** they see the same
   "managed by admins" explanation the web shows and no settings controls.

---

### User Story 6 - The app installs what it needs (Priority: P3)

A responder on a Mac with nothing else installed — no package manager, no runtime, no CLI — can
attach their coding harness at the highest level from the app alone. Where a component must be
fetched, the app fetches and verifies it and says what it did. Where a component is a third-party
product the responder owns (their editor, Buzz Desktop), the app says so and points to it rather
than pretending.

**Why this priority**: Today the highest attach level silently depends on a runtime and network
access the app never checks for, and the command-line tool must be installed by hand. Both are
fixable inside the app; they are lower priority only because they do not block a responder who
already has those tools.

**Independent Test**: On a clean Mac with no developer tooling, install from the DMG and attach
Claude Code at the highest level; confirm success without installing anything by hand. Trigger the
in-app CLI install and confirm the CLI-based attach level becomes available.

**Acceptance Scenarios**:

1. **Given** a Mac with no runtime and no network beyond Landfall itself, **When** the responder
   attaches a supported harness at the highest level, **Then** it succeeds using only what the app
   ships.
2. **Given** the CLI-based attach level is unavailable because the CLI is absent, **Then** the
   sheet offers to install it; **When** accepted, **Then** the app fetches the published release,
   verifies it against its published checksum, and the level becomes available without a restart.
3. **Given** a prerequisite the app cannot install (an editor, Buzz Desktop), **Then** the tile
   says exactly that, with where to get it, and never a generic failure.
4. **Given** an installed app and a newer published version, **When** signing prerequisites are in
   place, **Then** the app updates itself in the background and says so; **When** they are not,
   **Then** the app never claims an updater exists.

---

### User Story 7 - Buzz takes one action, not a form (Priority: P3)

A responder who uses Buzz Desktop attaches Landfall to it by doing one thing in Buzz — importing
the agent the app has already prepared — and nothing else: no pasting of commands, no typing of
arguments, no editing of forms. The app prepares everything, opens Buzz to the right place,
confirms on its own when the import has happened, and explains the one step in one sentence.

**Why this priority**: True zero-configuration is not possible with Buzz as shipped (its
registration is owner-attested by design); the operator chose the one-action floor. Everything on
the app's side of that one action must be automatic.

**Independent Test**: With Buzz Desktop installed and a channel chosen, choose Attach on the Buzz
tile, perform the single import in Buzz, and confirm the app reports the attachment verified
without any further input.

**Acceptance Scenarios**:

1. **Given** Buzz Desktop is installed, **When** the responder chooses to attach through it,
   **Then** the app prepares the complete agent definition (name, persona, command, arguments),
   opens Buzz, and shows one sentence: what to import and where.
2. **Given** the responder completes the import in Buzz, **Then** the app detects it and marks the
   attachment verified within 10 seconds, with no further action.
3. **Given** Buzz Desktop is absent, **Then** the Buzz tile says so and where to get it.
4. **Given** the responder detaches, **Then** the app names the one step to take in Buzz and does
   not modify Buzz's files or identity material itself.

---

### Edge Cases

- The organization's sign-in is single sign-on and the browser session has expired: the browser
  shows the organization's own SSO prompt; the app waits and reports success only when the
  handoff completes, and says so clearly if the responder abandons it.
- The responder is signed in *and* mid-incident from a direct link at the same time: both keep
  working; neither interferes with the other.
- The incident's live connection drops and returns repeatedly: the page never flickers between
  states faster than once per second and never loses a message the responder sent.
- The responder's session is revoked by an admin while the incident page is open: the app returns
  to a clear sign-in prompt and does not show stale organization data as current.
- The machine runs a fleet-managed install: the app must not offer the self-updater or attempt any
  install that the fleet's configuration forbids.
- A harness is found on the machine but its attach prerequisites fail (for example, its own
  auto-approve rules bypass the guardrail): the sheet says so before the responder chooses, not
  after.
- Buzz Desktop is installed but the responder is not a member of the chosen channel: the app
  reports the reason Buzz gives, verbatim, and does not mark the attachment verified.
- The app is quit with ⌘Q while an incident page is open: the background service keeps following
  the room; reopening the app returns to the same incident.

## Requirements *(mandatory)*

### Functional Requirements

**Sign-in and organization**

- **FR-001**: A packaged install MUST know which Landfall to talk to without any manual
  configuration; sign-in and joining a room MUST work from a fresh install.
- **FR-002**: Sign-in MUST use the organization's own sign-in page in the responder's browser
  (password or SSO as that organization configures it) and MUST never collect a credential inside
  the app.
- **FR-003**: The app MUST remain signed in across restarts until the responder signs out or the
  session is revoked, and MUST return to a clear sign-in prompt when revoked.
- **FR-004**: A responder in more than one organization MUST choose one on a dedicated screen
  before any organization-specific content is shown, and MUST be able to switch later.
- **FR-005**: Joining a war room by link MUST keep working with no account, exactly as today. A
  link-joined guest gets the incident page with everything the room grants a guest (chat, votes,
  claims, comms, voice, postmortem, artifacts, widgets); the organization-level parts of the page
  (governance settings, admission policy, admin admit) MUST show a one-line "sign in to use this"
  state in place rather than an error, since a guest's access is scoped to the incident.

**The incident page**

- **FR-006**: An incident MUST open as its own destination in the app's navigation, with the
  incident's header and controls, the chat column, and the tabs Canvas, Context, Postmortem,
  Comms and Status, matching the web app's incident page.
- **FR-007**: Every action available on the web incident page — send a message, vote, propose,
  claim a line, pin or unpin a widget, advance the stage, resolve, override the category, share,
  start an investigation — MUST be available on the app's incident page with the same effect.
- **FR-008**: Changes made in either the app or the web MUST appear in the other within 5 seconds
  while connected.
- **FR-009**: While disconnected, the incident page MUST keep showing the last known state marked
  with its age, MUST report the responder's own actions as not delivered (clearly, at the point of
  action, never silently dropped and never shown as recorded), and MUST catch up automatically on
  reconnect. *(Amended 2026-09-14: the first draft said actions are queued; the incident page uses
  the same request path the web uses, which answers or fails — queuing would have made the app
  show a vote as cast before the room recorded it, contradicting FR-010.)*
- **FR-010**: The app MUST never present a responder's action as recorded before the room has
  recorded it.

**Native shell and appearance**

- **FR-011**: The app MUST provide the standard macOS menu bar (application, edit, view, window
  menus), Settings under ⌘, and Quit under ⌘Q, and a keyboard shortcut for each main destination.
- **FR-012**: The app MUST follow the system light/dark appearance and MUST use the same palette,
  type and iconography as the web app in each appearance.
- **FR-013**: The app's navigation MUST offer the same destinations as the web app's rail — Home,
  Incidents, Integrations, Grandbo, Architecture, Settings (admins only), Your settings — with the
  organization identity and switcher at the top and the account at the bottom.
- **FR-014**: When a vote is waiting on the responder or an urgent update arrives, the app MUST
  show a Dock badge and a system notification naming the incident.
- **FR-015**: No page MAY render a paragraph of explanatory prose as page content; every
  explanation MUST be reached from the element it explains (popover, sheet or tooltip), and
  information the rules require to be visible (guardrail state, attach tradeoffs) MUST remain
  visible at the point of decision.
- **FR-016**: Quitting the app MUST leave the background service, capture, guardrails and any live
  room connection running.

**Attach**

- **FR-017**: The Attach page MUST present each harness and each third-party host as an icon tile
  with found/not-found state and the current attach level, and nothing else on the tile.
- **FR-018**: Choosing a tile MUST open a sheet listing every attach level with its tradeoffs
  visible without further interaction, the recommended level marked but not preselected, and any
  unavailable level shown disabled with its reason.
- **FR-019**: A declined attach MUST be reported with its reason; an accepted attach MUST be shown
  as in effect only once the background service confirms it.

**Organization pages**

- **FR-020**: Home, Incidents, Integrations, Grandbo, Architecture, Settings and Your settings MUST
  show the same content, controls, permissions, empty states and stale states as the web app's
  corresponding pages, for the same user.
- **FR-021**: Incidents MUST be paged the same way as the web and MUST never render the whole
  history at once.
- **FR-022**: Settings MUST be withheld from non-admins with the same explanation the web shows.
- **FR-023**: No page MAY exist in two implementations; a page shown in both the app and the web
  MUST be one shared implementation.

**Self-install**

- **FR-024**: Attaching a supported harness at the highest level MUST succeed on a Mac with no
  developer runtime and no network beyond Landfall, using only what the app ships.
- **FR-025**: Where the CLI-based attach level needs the Landfall command-line tool, the app MUST
  offer to install it, MUST verify what it fetched against the published checksum, and MUST make
  the level available without a restart.
- **FR-026**: For any prerequisite the app cannot install (an editor, Buzz Desktop), the app MUST
  say so with where to obtain it.
- **FR-027**: The app MUST NOT claim or attempt self-update until the release is signed; once it
  is, self-update MUST run in the background, report what it did, and MUST disable itself on a
  fleet-managed machine.
- **FR-028**: Removing the app MUST reverse every change it made to other tools' configuration and
  MUST work from a DMG install without administrator rights.

**Buzz**

- **FR-029**: Attaching through Buzz Desktop MUST require exactly one action in Buzz by the
  responder (importing the definition the app prepared), with no value typed or pasted.
- **FR-030**: The app MUST prepare the complete agent definition, MUST open Buzz to the right
  place, MUST detect the import on its own and mark the attachment verified within 10 seconds,
  and MUST state the one step in one sentence.
- **FR-031**: The app MUST NOT hold, generate or transmit any Buzz signing identity; identity
  remains in Buzz's custody, and any read of Buzz's configuration MUST discard identity material.
- **FR-032**: Detaching MUST name the one step to take in Buzz and MUST NOT modify Buzz's files.

**Unchanged guarantees (restated because this feature touches their surfaces)**

- **FR-033**: The app MUST never hold a credential; all organization and incident access is held
  by the background service.
- **FR-034**: Guardrail state MUST remain visible on every screen at a glance, with its full
  explanation one click away, never hidden.
- **FR-035**: Landfall MUST only suggest remediations; the app MUST offer no way to approve or run
  a change.
- **FR-036**: The public docs page for the desktop app MUST describe the install, sign-in,
  incident, attach and Buzz flows as they are after this feature, with screenshots of each.

### Key Entities

- **Session**: who the responder is signed in as and which organization is active; held by the
  background service, shown (never held) by the app.
- **Organization**: the responder's team; has members, incidents, postmortems, integrations,
  memory, an architecture map and settings, and a role for the responder that gates Settings.
- **Incident / War room**: one live investigation with a header, a chat, a canvas and five tabs;
  the same object whether opened in the app or the web.
- **Harness**: a coding tool on the responder's machine that Landfall can attach to at one of
  several levels, each with tradeoffs; found or not found.
- **Attach host**: a third-party application (Buzz Desktop) that can run Landfall's agent; attached
  through one owner action.
- **Component**: something the app needs that is not the app itself — a runtime adapter, the CLI,
  an update; each is either shipped, installable by the app with verification, or third-party.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A responder on a fresh Mac completes install, sign-in and opening their first
  incident in under 5 minutes with zero terminal, file or environment configuration.
- **SC-002**: Actions taken in the app's incident page appear in the web (and vice versa) within 5
  seconds in 99% of cases while connected.
- **SC-003**: Every destination on the web's rail is reachable in the app, and for each, a side-
  by-side comparison by the same user shows identical content and controls.
- **SC-004**: No page in the app contains a paragraph of explanatory prose as page content; a
  review of every screen finds zero.
- **SC-005**: Attaching Claude Code at the highest level succeeds on a clean Mac with no developer
  tooling and no third-party downloads, 100% of attempts.
- **SC-006**: Attaching through Buzz requires exactly one action in Buzz; the app marks it verified
  within 10 seconds of that action in 95% of attempts.
- **SC-007**: The app and web pass a side-by-side appearance check in both light and dark
  appearance with no palette, type or icon differences.
- **SC-008**: Quitting the app during a live incident loses zero events; reopening shows the same
  room within 3 seconds.
- **SC-009**: The existing desktop test suite and the first-run "no documentation needed" check
  keep passing throughout; no shared component exists in two copies.

## Assumptions

- The findings of the 2026-09-14 review hold: the incident's components already exist as shared
  code and are blocked from the app only by how they obtain data; a packaged install ships no
  control-plane address; the Buzz card has never rendered in a packaged build; the highest attach
  level silently needs a runtime; the app's palette is not the shared one.
- Making the shared incident components run in the app means widening the rule that "every read
  comes from the local mirror" to cover organization-level reads over the network, as the web
  already does. This is a deliberate architectural change and is subject to the mandatory senior
  design review before implementation; the local mirror stays the offline cache for the incident.
- Buzz Desktop's registration model (owner-attested identity, no headless creation, no command
  flag on its draft command) is as observed on version 0.5.23; if Block ships a command flag, the
  one-action floor may drop further, and a request for that flag is filed in parallel.
- Self-update and any privileged helper depend on Apple Developer Program signing, which is an
  external, multi-week prerequisite outside this feature; the feature ships without them and says
  so rather than promising them.
- Organization pages that exist only in the web app are moved into shared code rather than
  duplicated; the web app keeps working unchanged through that move.
- Voice on the incident page means the same voice surface the web has today, which is a
  simulated one (no microphone capture exists in the shared code); parity is the same panel and
  the same recording/summary controls, and no microphone permission is requested. *(Corrected
  2026-09-14 by the senior review; the first draft assumed real capture.)*
- Third-party products the responder owns (editors, Buzz Desktop, the responder's own model
  credentials) are never installed or supplied by the app.
- Fleet-managed installs continue to be governed by the fleet's configuration; nothing here
  weakens the managed-deployment path.
- The docs site remains the public setup guide; the desktop page written on 2026-09-13 is updated
  as part of this feature, not replaced.
