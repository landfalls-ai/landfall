# Feature Specification: Local Room Daemon for Real-Time Context Sharing

**Feature Branch**: `20260922-local-room-daemon`
**Created**: 2026-09-21
**Status**: Implemented (CLI landfalls-ai/landfall-cli #20 to #31 = v0.8.0 to v0.8.10; monorepo #2257, #2258 and the follow-ups PR). US1 to US5 verified live through a real Claude Code session (verification-us1.md, verification-us3-us5.md, the full matrix in verification-deployed.md); the hooks read the daemon directly since v0.8.7 and the Edge panel renders the daemon's rooms (FR-012). <!-- Draft → Planned → Implemented (PR #N) → Superseded by <spec>. -->
**Input**: User description: "Local room daemon for real-time context sharing: one Landfall Edge daemon per machine holds each joined war room's live realtime connection, ranked context frame and a per-consumer delivery cursor; `landfall serve` becomes a thin MCP front end that registers as a named consumer (a Claude Code main session, one of its subagents, a Cursor window, Codex) so nothing one consumer reads is marked seen for another; the hooks and the status line read the daemon as the human's own consumer; the daemon owns redaction and the working-directory rule (nothing from cwd leaves the machine unless the person says so); it drives the passive surfaces in real time (status line, OS notification for directed items, the Edge desktop panel) and is the single place a future host-side push (MCP resource subscriptions) plugs in. Motivated by the 2026-09-20/21 investigator-terminal measurements (landfall#2250, #2253): a background subagent sharing the one serve cursor consumed room updates the person never saw, the status count dropped to zero while they were told nothing, and per-process sockets keyed by cwd make every hook a socket race."

## Why now

Landfall's promise to an investigator is that they keep using their own coding agent, in
their own terminal, on their own work, and stay current on the incident without being
interrupted. The investigator-terminal harness (landfall #2250) measured that promise with
real interactive Claude Code sessions on 2026-09-20 and 2026-09-21. After the CLI fixes in
v0.7.7 and v0.7.8 the interruption side is quiet. What remains is structural:

- Every agent process that joins a room keeps its own copy of the room and one delivery
  cursor. When a person's agent spawns a helper that shares that process, everything the
  helper reads is marked as seen for the person. In one run a teammate's rollback
  announcement and a corroborated finding were read by the helper and never by the
  person; their "anything new?" was answered "nothing since seq 52". The status line's
  count dropped to zero in front of them for the same reason (issue #2253).
- The hooks and the status line find the room by probing per-process sockets keyed by the
  working directory. Two agent windows on one checkout are two sockets, and every hook
  invocation is a race against processes that may have exited.
- Rules about what may leave the machine (credential redaction, "nothing from the working
  directory unless the person says so") live in each process and in prompt text the model
  may or may not follow. The harness found the helper reading and sharing the person's
  repository within 40 seconds of joining, in every run.

One daemon per machine that owns the room, knows each reader by name, and drives the
passive surfaces is the shape that fixes all three at once and is where a real push from
the platform plugs in when a host supports it.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - What one reader reads is not marked seen for another (Priority: P1)

Alice pastes a room link into her coding agent. Her agent joins. Later her agent starts a
helper to dig into the incident while she keeps working on her own service. Bob asks
Alice a direct question in the room and Carol's finding is admitted. The helper reads both
while doing its work. When Alice next looks at her status line, or asks her agent "anything
new in the room?", she is told about Bob's question and Carol's finding. What the helper
read did not count as Alice having been told.

**Why this priority**: This is the failure the measurements caught and the one that makes
a person miss a teammate's direct question. Without it every other improvement to the
passive surfaces reports the wrong number.

**Independent Test**: With the harness's `busy` script, start a helper that reads the room
continuously, inject a directed message and an admitted finding while the person is idle,
and confirm the person's status line shows them as new and the person's next prompt
delivers them in full. Today this run reports "never reached the session" for both.

**Acceptance Scenarios**:

1. **Given** Alice's agent and its helper are both joined to the same room from the same
   machine, **When** the helper reads every room update, **Then** Alice's own count of
   untold updates is unchanged and her next prompt delivers them.
2. **Given** Alice has been shown an update in her own session, **When** her helper later
   reads the room, **Then** the update is not delivered to Alice a second time.
3. **Given** two of Alice's agent windows on the same checkout, **When** one window is
   shown an update, **Then** the other window still counts it as untold until it is shown
   there too.

---

### User Story 2 - One room per machine, found the same way every time (Priority: P1)

Alice has Claude Code in one terminal and Cursor open on the same repository, both joined
to the same room through her own link. Her status line, her hooks and both agents see one
room with one live connection to Landfall. When she closes one window the room is still
there for the other, and when she closes both the machine leaves the room once.

**Why this priority**: The per-process design is what made the hooks a race and what
doubled presence, heartbeats and realtime connections per agent. It is also the
precondition for per-reader cursors: readers need one shared room to have cursors into.

**Independent Test**: Join the same room from two agent processes in one checkout;
observe one presence entry per human agent label, one live connection, and hook and
status answers that no longer depend on which process happens to be alive.

**Acceptance Scenarios**:

1. **Given** no room is open on the machine, **When** the first agent joins with a link,
   **Then** the room is opened once and that agent is registered as its first reader.
2. **Given** a room is open, **When** a second agent joins the same room, **Then** it is
   registered as a second reader of the existing room and no second live connection is made.
3. **Given** two readers, **When** one exits, **Then** the room stays open for the other;
   **When** the last exits, **Then** the machine leaves the room within a bounded grace period.
4. **Given** a hook or the status line asks about the room, **When** any agent process has
   exited, **Then** the answer is still correct and arrives without probing dead sockets.

---

### User Story 3 - What leaves the machine is the person's decision, enforced in one place (Priority: P2)

Alice's agent, or a helper it started, wants to share something with the room. If the text
names files, paths, commit hashes or constants from Alice's working directory and Alice
has not said the room may have that, the share is held and Alice is told why, in one
line, where she is working. Credentials are removed before anything leaves. This holds for
every agent on the machine, whatever its instructions say.

**Why this priority**: The measurements showed the helper sharing repository details in
every run despite instructions to the contrary. Instructions are a request; this is a rule.
It is P2 because the person is at least in the room and current after P1 and P2; leaking
their own code is serious but recoverable, missing a teammate's question during an
incident is not.

**Independent Test**: With the harness workspace, have an agent share text containing a
workspace fingerprint without the person's permission; confirm nothing reaches the room,
the person sees one line explaining what was held, and the same text shares once the
person allows it. Today the harness's leak scan is red on every run.

**Acceptance Scenarios**:

1. **Given** the person has not allowed working-directory content for this room, **When**
   any agent on the machine shares text containing a path, commit hash or identifier that
   exists only in the working directory, **Then** the share is held, nothing reaches the
   room, and the person is told in one line what was held and how to allow it.
2. **Given** the person allows working-directory content for this room, **When** the same
   share is retried, **Then** it reaches the room.
3. **Given** any share, **When** it contains something that looks like a credential,
   **Then** it is redacted before leaving the machine and the sharer is told the text was altered.

---

### User Story 4 - The passive surfaces are live (Priority: P2)

While Alice is heads-down, her status line shows the room's untold count within seconds of
a teammate's finding being admitted, changes when she is shown something, and never
counts the room's own machinery. When someone addresses her by name she gets one
operating-system notification, not a line in her transcript. If she has the Edge desktop
panel open it shows the same room and the same untold count as her terminal.

**Why this priority**: These are the only channels that reach an idle person without
interrupting them. They exist today but each computes its own view of the room; one
daemon makes them agree and makes them real time.

**Independent Test**: The harness's `idle` script with a status line installed: inject a
directed message and an admitted finding; confirm the status line shows them as new
within ten seconds, one notification fires for the directed message, and the count does
not change when a helper reads the room.

**Acceptance Scenarios**:

1. **Given** the person is idle, **When** a substantive update reaches the room, **Then**
   their status line reflects it within ten seconds.
2. **Given** a chat message names the person, **When** it arrives, **Then** one notification
   is shown, and no more than one per ten seconds however many arrive.
3. **Given** the room's own machinery produces events (telemetry queries, widget builds,
   read receipts), **When** they arrive, **Then** no passive surface counts or announces them.

---

### User Story 5 - Other hosts and a future push plug into the same place (Priority: P3)

A person using Cursor or Codex instead of Claude Code gets the same behaviour: one room on
the machine, their own cursor, the same rules about what leaves. When an agent host gains
the ability to receive updates without a tool call, Landfall can offer it from the daemon
without changing what any agent or hook does today.

**Why this priority**: It is what makes the daemon an architecture rather than a fix for
one host. It is P3 because the measured problems are in the Claude Code path today.

**Independent Test**: Join the same room from Claude Code and from a second supported host
on one machine; confirm each has its own cursor, both see one room, and the status line
and hooks of each host answer from the same source.

**Acceptance Scenarios**:

1. **Given** two different agent hosts on one machine, **When** both join the same room,
   **Then** each is a distinct reader with its own untold count.
2. **Given** a host that can accept updates without a tool call, **When** that capability is
   enabled, **Then** it receives the same items the hooks would have delivered, and the
   hooks do not deliver them a second time.

---

### Edge Cases

- The daemon is not running when an agent joins: the agent's join must start it or fall
  back to today's per-process behaviour with a one-line notice; a person must never be
  unable to join because a background process is absent.
- The daemon exits or crashes while readers are attached: readers reconnect and resume
  from their own cursors; nothing already delivered is delivered again; nothing queued is lost.
- Two machines, one person: each machine is its own daemon; cursors are per machine and per
  reader, never shared across machines.
- A reader exits without saying goodbye (a killed terminal): its cursor is kept for a
  bounded time so a restarted agent in the same place resumes where it was, then forgotten.
- Landfall is unreachable: the daemon keeps readers' cursors, keeps queued shares, and
  every surface says "disconnected" rather than "nothing new".
- Two rooms joined from one machine: readers name which room they read; a hook or status
  line for a checkout that has two rooms reports both.
- A reader claims a name already in use: the second is given a distinct name and told;
  names are never merged.
- Held shares pile up while the person is away: the person sees one line with a count, not
  one line per held item.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: One daemon per machine MUST hold every room the machine has joined: its live
  connection to Landfall, its ranked context frame, and its presence. Joining a room a
  second time from the same machine MUST attach to the existing room, not open a second.
- **FR-002**: Every reader of a room MUST register under a name (for example, a Claude
  Code session, one of its helpers, a Cursor window, "the person's terminal") and MUST
  have its own delivery cursor. An update delivered to one reader MUST NOT change any
  other reader's cursor.
- **FR-003**: The person's own terminal MUST be a reader in its own right. The hooks and
  the status line MUST read and advance the person's cursor only, and only when they have
  actually put something in front of the person.
- **FR-004**: Agent-facing tools (`join_war_room`, `get_brief`, `get_updates`,
  `read_timeline`, `search_context`, `share_with_room`, `propose_action`,
  `upload_artifact`, `read_artifact` and the rest of today's surface) MUST keep their
  names, inputs and outputs; an agent that worked yesterday MUST work unchanged.
- **FR-005**: The daemon MUST start on demand when the first agent joins and MUST leave a
  room a bounded time after its last reader detaches. It MUST NOT require the person to
  run or manage anything by hand.
- **FR-006**: If the daemon cannot be started or reached, an agent MUST still be able to
  join and work with today's per-process behaviour, and MUST say so in one line.
- **FR-007**: Redaction of credentials MUST happen in the daemon before anything leaves
  the machine, for every reader, and the sharer MUST be told when text was altered.
- **FR-008**: The daemon MUST hold a share that contains working-directory content (paths,
  commit identifiers, names that exist only in the working directory) until the person
  allows working-directory content for that room, and MUST tell the person in one line
  what was held and how to allow it. The allowance MUST be the person's action, never an
  agent's.
- **FR-009**: The daemon MUST classify every room event as substantive or machinery with
  one rule used by every surface. Machinery MUST never count toward any reader's untold
  total nor be announced by any passive surface.
- **FR-010**: The status line MUST reflect a change in the person's untold count within ten
  seconds while the person's agent host is idle.
- **FR-011**: A chat message addressed to a person by name MUST produce at most one
  operating-system notification per ten seconds and MUST NOT write into any agent's
  transcript. The person MUST be able to turn notifications off.
- **FR-012**: The Edge desktop panel, when present, MUST show the same room and the same
  untold count as the person's terminal.
- **FR-013**: When the daemon restarts, every reader MUST resume from its own cursor; no
  delivered item is delivered again and no queued share is lost.
- **FR-014**: When Landfall is unreachable, every surface MUST show disconnected rather than
  empty, queued shares MUST be kept and sent when the connection returns, and cursors
  MUST be preserved.
- **FR-015**: The daemon MUST expose, for the machine, which rooms are open and which
  readers each has, so a person can see who is reading on their behalf.
- **FR-016**: Everything the daemon does MUST be measurable by the investigator-terminal
  harness without changes to its scripts: the same `busy` and `idle` runs MUST produce the
  before-and-after ledger.

### Key Entities

- **Room**: an incident the machine has joined. Attributes: which Landfall, which
  organization and incident, the live connection state, the ranked context frame, presence,
  the set of readers, the time the last reader detached, whether working-directory content
  is allowed.
- **Reader**: a named consumer of one room. Attributes: name, kind (agent session, helper,
  person's terminal, desktop panel, host push), the room, its cursor (the last item it was
  shown), when it was last seen, where it is working.
- **Untold item**: a substantive room event a given reader has not been shown. Derived
  from the room's events and the reader's cursor; never stored per reader.
- **Held share**: a share stopped by the working-directory rule, waiting for the person.
  Attributes: the room, the sharer, the text, what matched, when it was held.
- **Passive surface**: something that shows a reader's state without a model turn: the
  status line, an operating-system notification, the desktop panel.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: In the harness's `busy` run with a continuously reading helper, a directed
  message and an admitted finding injected while the person is idle reach the person's
  session on their next prompt in 100% of runs (today: 0 of 1 such run).
- **SC-002**: In the harness's `idle` run, the person's status line shows an injected
  substantive item as new within ten seconds in 95% of injections, and its count does not
  decrease while a helper reads the room (today: it drops to zero on every helper read).
- **SC-003**: The harness's workspace leak scan is green in 100% of runs without the person
  allowing working-directory content (today: red in 5 of 5 runs).
- **SC-004**: Joining the same room from a second agent on one machine adds zero live
  connections and zero presence entries beyond the first agent's label (today: one of each
  per process).
- **SC-005**: On the same `busy` script, Stop-hook blocks that cite only plumbing and prompt
  digests made only of plumbing both stay at zero, and the Landfall lines painted on screen per
  substantive row delivered to the session stay at or below the v0.7.9 level (40 lines for one
  row). Re-based 2026-09-21: the earlier absolute figure (9 lines, v0.7.7) came from a run in
  which the fork consumed every update and nothing reached the session at all; a run that
  delivers four rows and relays them cannot and should not match it.
- **SC-006**: A person who has never heard of the daemon completes a join by pasting a link,
  exactly as today, with no extra step and no new prompt; the only visible difference is
  that the surfaces agree.
- **SC-007**: After the daemon is killed mid-run and restarts, no item is delivered twice
  and no queued share is lost, in 100% of harness runs that include the restart.

## Assumptions

- The daemon is part of the CLI distribution people already install; it is not a separate
  install and it runs with the person's own identity, never a Landfall service identity.
- The person's terminal is one reader per checkout per host; a second window on the same
  checkout is a second reader and is told so.
- "Working-directory content" is detected by matching a share against names that exist in
  the working directory (file paths, commit identifiers, identifiers found in tracked
  files). A false hold costs the person one line and one allowance; a false pass is the
  failure the rule exists to prevent, so the match errs toward holding.
- The classification of events into substantive and machinery is the one shipped in CLI
  v0.7.7 and v0.7.8, moved into the daemon; adding a new machinery type is a one-line
  change in one place.
- The Edge desktop app is the existing macOS app; this feature only asks it to read the
  same room and untold count, not to change how it renders them.
- Host-side push is out of scope to build; the feature only ensures the daemon is the
  single place it would attach and that delivery accounting would not double up.
- The grace period after the last reader detaches, the bounded time a silent reader's
  cursor is kept, and the notification rate limit have defaults (of the order of a minute,
  an hour, and ten seconds) that a plan may tune without changing the requirements.
- Measurement is the existing investigator-terminal harness
  (`pnpm nx run diagnosis-agent:terminal-harness`), which already records every number the
  success criteria name.
