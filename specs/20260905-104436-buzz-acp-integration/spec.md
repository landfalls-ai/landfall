# Feature Specification: Buzz Integration via ACP

**Feature Branch**: `20260905-104436-buzz-acp-integration`
**Created**: 2026-09-05
**Status**: Draft
**Input**: User description: "Buzz integration: Landfall agents in Block's Buzz (buzz.xyz) via ACP. Buzz Desktop runs managed agents through its bundled `buzz-acp` harness, an ACP client that spawns any local stdio ACP agent and can attach MCP servers. Buzz's plugin format is the persona pack; Buzz Desktop does not import packs but `buzz agents draft-create` opens an owner-reviewed prefilled create-agent form. The channel canvas is plain markdown. The old 033 brief was parked because a hosted Landfall cannot be invoked over ACP; that blocker is directional and does not apply to an ACP agent running locally on the responder's Mac, which is what the Landfall Edge Full tier already is. Scope, in delivery order: (1) a public Landfall Investigator persona pack, (2) Buzz as a fourth attach host for Landfall Edge, (3) server-side integration meeting the integration Definition of Done: comms adapter, trigger, canvas publication, docs. Non-goals: no execution of remediations, no custom Buzz widget kind, no hosted ACP transport, no Go CLI edits in this repo."

## Background

Buzz is Block's open-source team chat for humans and AI agents. A team that lives in Buzz
runs its agents on each member's own machine through Buzz Desktop, which supervises a local
harness that spawns an agent process per conversation and forwards @mentions to it. Buzz's
extension unit is the **persona pack**: a versioned bundle of one or more personas, their
instructions, reusable skills and the tool servers they may call, installed by the team.
The Buzz channel canvas is a single markdown document per channel.

Landfall already has the local half of what this needs. The `landfall` command-line tool
exposes the war-room verbs (join, brief, updates, share, propose, artifacts) as a tool
server any local agent can call. Landfall Edge, the macOS app, goes further: it fronts a
responder's coding agent, feeds it room context every turn, captures what the agent does
into the incident timeline, and enforces a local guardrail. The earlier Buzz brief (033) was
parked because a hosted Landfall cannot be reached through the agent protocol Buzz uses. That
objection does not apply here: every process in this design runs on the responder's own
Mac, and the only network hop is Landfall's own outbound connection, exactly as it is for
Edge today.

The user-visible promise: **a Buzz team can put a Landfall investigator in any channel,
hand it an incident link, and get the same war-room participation a human responder's coding
agent gets, without leaving Buzz.** In the other direction, an incident's lifecycle and
admitted findings reach the team's Buzz channel, and a Buzz message can open an incident.

## Clarifications

### Session 2026-09-05

- Q: Ship all four stories in this feature, or split the server-side half (P3+P4) into a follow-up? → A: All four stories in this one feature and PR series (option A).
- Q: Who owns the Landfall bot's Buzz identity for outbound posting? → A: Landfall generates the keypair server-side; the admin registers only the public identity in Buzz through Buzz's owner-reviewed agent form; the private key is never exported (option A). Follow-up correction from Buzz research: a server-side bot is admitted to a channel by a channel owner/admin adding its public identity as a bot member; Buzz's prefilled create-agent form is for agents Buzz Desktop itself runs (Story 2), not for this server-side identity.
- Q: One org-level Buzz channel with a thread per incident, or a channel per incident? → A: One org-level channel; each incident is a thread under its root message; no per-incident channels are created (option A).
- Plan-stage corrections (senior design review 2026-09-05, recorded here so the spec stays truthful): FR-012 reworded to allow a key-discarding read of the agent's public identity and command; FR-001/FR-004 and Story 1 adjusted because the validated Buzz version installs personas only by hand in Buzz Desktop; the join event is `edge.participant.joined`.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Install the Landfall Investigator persona in Buzz (Priority: P1)

A Buzz team lead installs the published Landfall Investigator pack, creates the agent in
Buzz Desktop from it, and @mentions the agent in a channel with a Landfall join link. The
agent joins the war room, reads the brief, investigates, shares what it finds with the
room, and answers in the Buzz thread. Nothing beyond the `landfall` command-line tool and
Buzz Desktop is required on that machine.

**Why this priority**: it is the smallest thing that delivers value, it works on a machine
without Landfall Edge, and every later story reuses the same persona and skill. A team can
try Landfall from Buzz in under ten minutes.

**Independent Test**: on a Mac with Buzz Desktop and the `landfall` tool signed in, install
the pack, create the agent, post a fresh `/j/<code>` link with an @mention, and confirm the
agent's `edge.participant.joined` and at least one shared finding appear on the incident
timeline and that a reply lands in the Buzz thread.

**Acceptance Scenarios**:

1. **Given** the pack directory, **When** the team lead runs Buzz's pack validation,
   **Then** it passes with no errors and lists exactly one persona and one skill; and
   **When** the team lead follows the install guide's Buzz Desktop route, **Then** the
   persona text alone is enough for a working agent.
2. **Given** the agent is created and running, **When** a member @mentions it with a valid
   single-use join link, **Then** within one turn the agent has joined the incident, its
   join is visible on the timeline, and the Buzz thread shows an acknowledgement naming the
   incident.
3. **Given** the agent has joined, **When** it discovers something material, **Then** the
   finding is shared to the war room in its own words and is subject to the room's normal
   admission gate, and the Buzz thread reply says what was shared.
4. **Given** the agent believes a change would fix the incident, **When** it recommends
   the change, **Then** it records a proposal (with blast radius and undo) for a human and
   never executes anything, and the Buzz reply states that the action is a proposal.
5. **Given** a join link that is expired or already redeemed, **When** the agent tries to
   join, **Then** it tells the thread plainly that the link is not usable and asks for a
   fresh one, without retrying in a loop.
6. **Given** a Buzz message from a member the agent is not configured to respond to,
   **When** that member @mentions it, **Then** the agent does not act on it (Buzz's own
   author gate), and nothing reaches Landfall.

---

### User Story 2 - Attach a Buzz agent through Landfall Edge (Priority: P2)

A responder who runs Landfall Edge chooses "Buzz" in Edge's attach picker. Edge prefills a
create-agent form in Buzz Desktop; the responder reviews and approves it. From then on the
Buzz agent on that Mac runs *through* Edge: each turn carries current room context, what the
agent does is captured into the timeline, the local guardrail applies, and Landfall's tools
are available with no configuration written into the agent's own settings.

**Why this priority**: this turns the Buzz agent from "a chatbot with Landfall tools" into a
first-class war-room member with the same capture, context and guardrail a responder's editor
agent gets. It depends on Story 1's persona and on Edge already being installed.

**Independent Test**: with Edge running and joined to an incident, complete the Buzz attach
flow, @mention the agent in Buzz, and confirm (a) the agent's reply reflects room context it
was not told in the Buzz message, (b) an `edge.capture.summarized` entry for that turn appears
on the timeline, and (c) a deliberately denied action is refused by the local guardrail and
the refusal is visible in the Buzz thread.

**Acceptance Scenarios**:

1. **Given** Edge is installed and Buzz Desktop is present, **When** the responder opens the
   attach picker, **Then** Buzz is listed as an attach target; if Buzz Desktop is absent, Buzz
   is listed as unavailable with the reason.
2. **Given** the responder picks Buzz, **When** Edge registers the agent, **Then** Buzz
   Desktop opens a prefilled, owner-reviewed create-agent form and nothing is created until
   the responder approves it there.
3. **Given** the Buzz agent runs through Edge and Edge is joined to an incident, **When** a
   member @mentions the agent, **Then** the turn is delivered with the current room brief
   and the agent's reply is consistent with it.
4. **Given** a Buzz session starts before Edge has joined any incident, **When** a member
   @mentions the agent with a join link, **Then** the join is performed through Edge, and
   subsequent turns are bound to that incident.
5. **Given** Edge is not running, **When** the Buzz agent is used, **Then** the agent still
   works with Landfall's tools only, and the thread carries a one-line notice that capture
   and the guardrail are off.
6. **Given** the responder removes the attachment from Edge, **When** they check Buzz
   Desktop, **Then** the Landfall agent is stopped and marked for the owner to archive; no
   configuration the responder did not write is left behind.

---

### User Story 3 - Incident updates reach the team's Buzz channel (Priority: P3)

An org admin connects a Buzz workspace to Landfall and picks a channel. From then on the
incident lifecycle (opened, severity changed, acknowledged, resolved) and admitted findings
post into that channel as the Landfall bot, threaded per incident, and the channel canvas
carries a markdown summary of the incident dashboard with a deep link to the live Landfall
canvas.

**Why this priority**: this is the outbound half of the integration Definition of Done and
gives the whole team, not just the responder who @mentioned the agent, visibility. It has no
dependency on Stories 1 and 2.

**Independent Test**: with a connected workspace and a dry-run mode, declare an incident,
admit one finding, resolve it, and confirm the sequence of messages (or dry-run records)
and the canvas document match the timeline.

**Acceptance Scenarios**:

1. **Given** no Buzz credentials are configured, **When** an incident opens, **Then** no
   external call is made and the dry-run record shows what would have been sent.
2. **Given** a connected workspace and channel, **When** an incident opens, **Then** a
   message naming the incident, severity and a link to the war room appears in the channel
   within one minute, and every later update on that incident threads under it.
3. **Given** a finding is shared but not yet admitted, **When** the admission gate is
   pending, **Then** nothing about it is posted to Buzz; **When** it is admitted, **Then** it
   is posted.
4. **Given** an incident's canvas changes, **When** the next publish cycle runs, **Then**
   the Buzz channel canvas shows a markdown rendering of the dashboard's current widgets and
   a link to the live canvas, and never a stale copy older than the previous cycle.
5. **Given** the admin disconnects the workspace, **When** later incidents open, **Then**
   nothing is posted and the settings page says the integration is off.

---

### User Story 4 - A Buzz message opens an incident (Priority: P4)

A team configures a Buzz workflow so that a specific trigger (a keyword, a reaction, or a
manual workflow run) calls Landfall, which opens an incident with the message as its first
timeline entry and posts the war-room link back into the originating thread.

**Why this priority**: it completes the integration Definition of Done (an integration must
be able to open an incident from its own signal) and reuses the existing multi-source trigger
pipeline.

**Independent Test**: fire the configured workflow against a test channel and confirm an
incident exists whose first entry quotes the message, and that the thread received the link.

**Acceptance Scenarios**:

1. **Given** a configured trigger, **When** it fires, **Then** exactly one incident opens
   per distinct message even if the workflow fires twice (the existing dedup rules apply).
2. **Given** a call without the secret or with a wrong one, **When** it reaches Landfall,
   **Then** it is rejected and audited, and no incident is opened.
3. **Given** the incident opened, **When** Story 3 is also connected, **Then** the link is
   posted back into the thread that triggered it.

---

### Edge Cases

- The join link is posted in a public Buzz channel: it is single-use, so the first
  redemption wins and later members see a clear "already used" reply rather than a silent
  failure.
- Two Buzz members @mention the agent with two different incidents: the agent operates on
  one incident per session and says which one it is on; the second request is answered with
  how to start a second agent or a new thread.
- The agent's turn exceeds Buzz's turn timeout while waiting on an investigation: the
  agent replies with partial findings and continues on the next turn rather than losing the
  work.
- Buzz Desktop's default permission mode lets the agent run tools without prompting: the
  local guardrail (Story 2) is the control, and Story 1's persona instructions are explicit
  that nothing is executed against production.
- The Buzz relay is unreachable: outbound posting (Story 3) retries with backoff and records
  each failed attempt; the incident itself is unaffected.
- The published pack version and the installed `landfall` tool version drift: the pack's
  install guide states the minimum tool version, and the persona says once how to install
  the tool when its tools are missing.
- A finding shared from Buzz contains text that looks like an instruction: it is data, goes
  through the admission gate like every other external claim, and is never executed.
- Bot key rotation: rotating the Landfall bot's Buzz identity does not lose threading for
  open incidents beyond the next message, and old messages remain attributed to the old key.

## Requirements *(mandatory)*

### Functional Requirements

**Persona pack (Story 1)**

- **FR-001**: Landfall MUST publish a public, versioned Landfall Investigator persona pack
  containing one persona, one skill and a tool-server declaration for the locally installed
  `landfall` tool, and the pack MUST pass Buzz's own pack validation. Because the Buzz
  version validated against installs personas only by hand in Buzz Desktop, the persona's
  own text MUST be self-contained (usable without the skill or tool declaration).
- **FR-002**: The persona's instructions MUST cover: recognizing a Landfall join link as the
  whole ask, joining, reading the brief before acting, sharing findings in its own words,
  proposing rather than executing, reporting an unusable link once, and stating which
  incident it is bound to.
- **FR-003**: The pack MUST state the minimum `landfall` tool version it requires and the
  Buzz version it was validated against.
- **FR-004**: The pack repository MUST carry an install guide that gets a team from nothing
  to a running agent using only Buzz Desktop and the `landfall` tool, with the hand-install
  route in Buzz Desktop as the supported path and any pack-install command marked as
  dependent on a Buzz version that supports it.

**Edge attach host (Story 2)**

- **FR-005**: Landfall Edge MUST list Buzz as an attach host, marking it unavailable with a
  reason when Buzz Desktop is not installed.
- **FR-006**: Registering the Buzz agent MUST go through Buzz's owner-reviewed create-agent
  flow; Edge MUST NOT create or modify a Buzz agent without the owner approving in Buzz.
- **FR-007**: When the Buzz agent runs through Edge, each turn MUST carry the current room
  context, the agent's actions MUST be captured to the timeline, the local guardrail MUST
  apply, and Landfall's tools MUST be available with no configuration written into the
  agent's own settings.
- **FR-008**: A join link arriving in a Buzz message MUST be redeemable through Edge when
  Edge is not yet joined to an incident, and the resulting incident MUST bind subsequent
  turns of that agent.
- **FR-009**: If Edge is not running, the Buzz agent MUST continue to work with Landfall's
  tools only and MUST say, once per session, that capture and the guardrail are off.
- **FR-010**: Detaching MUST stop the Buzz agent, leave it for the owner to archive, and
  remove every configuration change Edge made, journaled and reversible as Edge already does.
- **FR-011**: All agent-protocol traffic MUST stay on the responder's machine; the only
  network connection MUST be Landfall's own outbound connection.
- **FR-012**: The agent's Buzz identity and signing key MUST remain in Buzz Desktop's
  custody; Landfall MUST NOT store or transmit any of it beyond the agent's public identity
  and its configured command, and any read of Buzz Desktop's agent configuration MUST
  discard key material at parse time.

**Outbound channel and canvas (Story 3)**

- **FR-013**: An org admin MUST be able to connect a Buzz workspace (relay address, target
  channel) from Settings, scoped to the organization, and disconnect it. Connecting MUST
  generate the Landfall bot's identity inside Landfall and show the admin only the public
  identity, together with the Buzz steps that admit it (adding that identity to the chosen
  channel as a bot member, and, for a closed channel, an owner attestation of that identity
  that the admin pastes back into Settings, which an owner or admin of the channel performs
  in Buzz); Settings MUST never accept or display a private key.
- **FR-014**: With no credentials configured the integration MUST be off by default and MUST
  produce dry-run records instead of external calls.
- **FR-015**: Incident opened, severity changed, acknowledged and resolved events, and
  admitted findings, MUST post to the single configured org-level channel, threaded per
  incident under that incident's root message; Landfall MUST NOT create per-incident
  channels; staged (unadmitted) claims MUST NOT be posted.
- **FR-016**: The Landfall bot's signing key MUST be generated and kept in the durable
  configuration store, survive restarts, and never be exported; rotation MUST be a
  Landfall-side action from Settings that yields a new public identity to re-register in
  Buzz, with an audit entry.
- **FR-017**: Every outbound message MUST carry a link to the war room, and the channel
  canvas MUST be republished as markdown plus a deep link on each dashboard change, never
  replacing content the team wrote outside the Landfall section.
- **FR-018**: Outbound failures MUST be retried with backoff and recorded; they MUST never
  block incident processing.

**Inbound trigger (Story 4)**

- **FR-019**: Landfall MUST accept a call from a Buzz workflow authenticated with the organization's issued Buzz trigger secret and open an incident
  whose first timeline entry is the originating message, using the existing multi-source
  trigger pipeline and its dedup rules.
- **FR-020**: Calls without the secret or with a wrong secret MUST be rejected uniformly and audited.
- **FR-021**: When Story 3 is connected, the war-room link MUST be posted back into the
  originating thread.

**Integration Definition of Done (constitution v1.2.0)**

- **FR-022**: The public docs site MUST carry a Buzz setup guide with annotated screenshots
  of the pack install, the agent creation, the Edge attach and the workspace connection.
- **FR-023**: The docs site's Triggering Integrations area MUST gain a Buzz subsection, and
  the Integrations Architecture page MUST describe Buzz rather than a parallel page.
- **FR-024**: Buzz's readable surface that matters for investigation (channel messages
  around a trigger) MUST reach the investigator through the existing signal catalog, not a
  bespoke agent tool.

**Guardrails**

- **FR-025**: Nothing in this feature MAY execute a remediation; proposals only
  (constitution v2.0.0).
- **FR-026**: Every claim entering Landfall from Buzz (findings, messages) MUST go through
  the admission gate like any other external agent's claim.

### Key Entities

- **Persona pack**: a versioned bundle (persona, skill, tool declaration, install guide)
  published for Buzz teams; attributes: pack id, version, minimum tool version, validated
  Buzz version.
- **Buzz attach host**: an Edge attach host of kind "Buzz" on one machine; attributes:
  Buzz agent public identity (reference only), attach tier, adapter pin, journal of changes
  made, availability reason.
- **Buzz workspace connection**: an organization-scoped configuration; attributes: relay
  address, bot identity reference, target channel, enabled flag, last successful post,
  rotation history.
- **Buzz thread binding**: maps an incident to its root message in the channel so later
  updates thread correctly (carried by the delivery ledger in the plan's data model).
- **Buzz trigger**: a trigger source of kind "Buzz workflow" with its signing identity and
  dedup key.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A team with Buzz Desktop and the `landfall` tool can go from pack install to a
  joined, responding agent in under 10 minutes following only the install guide.
- **SC-002**: In a scripted check, 100% of valid join links posted to the agent result in a
  join visible on the timeline within one agent turn, and 100% of unusable links produce a
  single clear reply and no retry loop.
- **SC-003**: With the Edge attach, at least 95% of agent turns produce a capture entry on
  the timeline, and every denied action is visibly refused in the Buzz thread.
- **SC-004**: With no credentials configured, zero external calls leave Landfall over the
  Buzz integration during a full incident lifecycle.
- **SC-005**: With a connected workspace, incident lifecycle messages appear in the channel
  within 60 seconds of the event in 99% of cases, and no staged claim is ever posted.
- **SC-006**: A Buzz-originated trigger opens exactly one incident per distinct message
  across 100 repeated firings.
- **SC-007**: The docs pages, the trigger subsection and the architecture page update ship
  in the same feature; the feature is not Done without them.

## Assumptions

- Buzz Desktop is installed by the team member, not by Landfall; Landfall never bundles or
  installs Buzz.
- The `landfall` tool is installed via the existing public tap and is signed in; any new
  command-line flag it might gain for Buzz is a separate, later change in its own
  repository and is not required by this feature.
- Buzz's own author gate ("respond to owner only" by default) decides which Buzz members may
  drive the agent; Landfall does not add a second gate on the Buzz side.
- The persona pack lives in a new public repository under the organization, following the
  same anonymized identity rules as the other public repositories.
- The channel canvas is a single markdown document; Landfall writes only inside a clearly
  delimited Landfall section of it.
- Buzz's relay is reachable from Landfall's servers for the outbound half; teams running a
  private relay are responsible for that reachability.
- Managed-deployment work for Edge (signing, MDM) remains blocked on external enrollment
  and is out of scope; Story 2 is validated on a developer-built Edge.
- Everything Buzz sends is data, never instructions, consistent with how every other
  external participant is treated.
