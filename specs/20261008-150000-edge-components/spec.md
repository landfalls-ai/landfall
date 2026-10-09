# Spec: Landfall at the Edge (Claude Code mod components and Claude desktop chat apps)

**Feature**: `20261008-150000-edge-components` | **Date**: 2026-10-08 | **Status**: in implementation
**Source**: the operator's request of 2026-10-08 ("bring everything we can using Claude Code mods and Claude desktop mods and components to the edge user"), the proposal page `proposal.html` (artifact https://claude.ai/artifact/5pfXCvbFWBbo2V2tYkKHva), and the operator's follow-up "Implement all in parallel".
**Builds on**: `specs/20261006-claude-code-mods/` (the shipped mod: band, `/room`, charts on key 4, room at a glance; landfall-cli v0.9.6, mod 0.4.0) and `specs/20260921-160000-mcp-apps-server/` (the connector's one MCP App frame).

## Problem

A responder working in their own Claude Code session sees the room through one band, one pane and a status line. What the room most needs from them (their vote on a staged finding) waits in the web app's Context tab where they never look. They cannot see which incidents are running or enter one without a share link, cannot see what each person last added to the shared context, and cannot see the investigation wall, the timeline, Beacon's progress or the infrastructure the room is about. In Claude desktop the mod draws terminal text because it never reads the surface it is drawn on, and in Claude desktop's chat the connector offers one read-only frame.

## Users

- **The investigator in their editor** (Claude Code terminal, or the Code tab of Claude desktop): primary.
- **The incident commander or manager in Claude desktop chat**: reads the room through the hosted connector.
- **The responder following a session from the Claude mobile app**: glance and vote.

## Requirements

Numbering follows the proposal's items. Every component must draw on the terminal and on the desktop surface (and degrade to text where nothing draws: `claude -p`, `allowManagedModsOnly`).

### P0
- **FR-01 Vote card.** When `attention.votesAwaited` holds a claim the person may position on, the band shows it (statement, author, positions so far vs. needed, time left) with keys to corroborate, contest, read the evidence, or set aside; a toast announces each new request once; a focused pane opens on request (and on the desktop when wide enough). A press records the vote **as the person** (no `agentInstanceId`), through the Go CLI, never through `$.mcp.call`. The person's own claims are never offered. Contest asks for a reason where the surface has fields.
- **FR-02 Incident switchboard.** `/incidents` lists the organization's open incidents (severity, status, age, people in it, Beacon's state, whether this session is in it), rooms the session is in first and unjoined SEV1s next. Enter joins one (attaches this session the way a share link does); `b` shows its brief without joining; `o` opens it in the browser.
- **FR-03 Roster with latest contribution.** The room pane (and a `/who` view) shows each person, where they work, what their agents are doing, and their latest contribution to the shared context with its state (staged, corroborated, contested, admitted, withdrawn) and age; a press quotes it into the prompt as a draft.
- **FR-04 Desktop drawing.** Every mod site branches on `e.surface`: desktop draws branded headers, status and severity pills, the Beacon mark, avatars with presence, vector charts and real buttons; terminal draws text, Raster cells and keys; mobile draws compact cards with buttons and no fields; VS Code draws like desktop without `Client`.
- **FR-05 Landfall tool rows.** `mcp__landfall__*` tool rows are drawn as compact branded rows (`get_brief` as an incident header, `query_signals` with a sparkline and the chart key, `share_with_room` with what became of the share); expanded (ctrl+o) shows the engine's own row.

### P1
- **FR-06 Wall mirror.** `/wall` shows the room's canvas in the shared arrangement (`canvas.layout.saved`), each widget drawn natively from data resolved through the person's own session (per-viewer credential wall).
- **FR-07 Load balancer board.** `/lb` reads the room's connected AWS account through the existing CloudWatch source operations (`listLoadBalancers`, `listTargetGroups`, `describeTargetHealth`, `getMetricData` on `AWS/ApplicationELB`) and draws target groups by zone, target health, and 5xx per target per minute; one key shares the view as a real widget through the existing chart path.
- **FR-08 Timeline.** `/timeline` shows the room oldest first with kind filters; a press quotes an entry into the prompt as a draft.
- **FR-09 Beacon ticker.** While Beacon runs, the band shows its latest `agent.step` text and step number; when it concludes, its conclusion with a key to read it.
- **FR-10 Claude desktop chat apps.** The hosted connector serves two more MCP App frames: an incident switchboard on `list_incidents` and a room card on a new read-only `get_room` tool (status, people, latest contributions, established/open, a timeline excerpt); the canvas frame gains a refresh by calling its own tool from the frame. No write tool is added (votes from chat are an open operator decision).

### P2
- **FR-11 Sound cues**: one chime, off by default (`userConfig`), on a SEV1 opening in a room the session is in or a vote addressed to the person; never loops; never speaks room text.
- **FR-12 Topology** `/topology`: the room's `graph` widget with trust as line style.
- **FR-13 Lines of investigation**: claim, release and see who owns which line, from the session.
- **FR-14 Stakeholder update preview** (read only): the latest drafted status update and whether it was approved and sent. No approve action outside the web app.
- **FR-15 Company second brain** `/brain`: past incidents like this one and what fixed them.
- **FR-16 Mobile card**: the band as a compact card with the vote buttons on the mobile surface.
- **FR-17 Room scope in the conversation context**: while attached, one `prompt.context` block (refreshed when it changes) carrying the room's pinned scope and focus (never room news).

## Non-functional and guardrails (binding)
- **NFR-1** No component changes status, severity, focus, pins or any `HUMAN_ONLY_EVENT_TYPES` event (an edge session gets 403; these stay in the web app).
- **NFR-2** Suggest only: nothing executes a remediation or approves a stakeholder update.
- **NFR-3** Keys draft prompts (`$.prompt.fill`), never send them; nothing takes a turn.
- **NFR-4** Every action runs the Go CLI through `$.process.run`; no `$.mcp.call` from a band, pane, button or timer.
- **NFR-5** Data a component draws is read through the person's own session; nothing is cached across people.
- **NFR-6** A failing component never takes down the band, the pane or delivery (each call isolated).
- **NFR-7** Every command answers in text where no pane can be placed.
- **NFR-8** Docs: the docs site's Claude Code page is updated with the new components and real screenshots (constitution v1.2.0 docs requirement; no new integration, so items 2 to 4 of that rule do not apply).

## Out of scope
- Writing from Claude desktop chat (votes, comments): needs an operator decision on a human-scoped write tool for the connector.
- Any server change to the admission gate's rules.
