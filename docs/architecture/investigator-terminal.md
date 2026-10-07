# The investigator's terminal: CLI, context delivery, hooks, and the room daemon

**Status:** as built 2026-09-21. CLI v0.7.7 to v0.8.4 (`landfalls-ai/landfall-cli`), monorepo
PRs #2250, #2251, #2254, #2255, #2256; feature spec `specs/20260922-local-room-daemon/`.
Measured by the investigator-terminal harness
(`libs/diagnosis-agent/local-harness/terminal/`, guide
`.specify/local-investigation-harness/TERMINAL-UX-QUICKSTART.md`).

This page is the architecture of the half of Landfall that runs on an investigator's own
machine: the `landfall` CLI, how a war room's context reaches the person's coding agent and the
person, the lifecycle hooks, the status line, and the room daemon. It replaces the "bridge" and
"hooks" sections of `context-sharing-architecture.md` (§5.3, §5.4) as the description of what
is shipped; that document keeps the reasoning that led here.

## 1. The promise, and the measurement behind this page

An investigator keeps using their own agent (Claude Code, Cursor, Codex), in their own terminal,
on their own work, and stays current on the incident without being interrupted. Both halves of
that sentence are measurable, and the harness measures them with a real interactive session:

| what | before (v0.7.6) | after (v0.8.0) |
|---|---|---|
| Stop-hook refusals per five-prompt session, plumbing-only | 3 of 3 | 0 to 1, never plumbing-only |
| prompt digests that were plumbing-only | 4 of 5 | 0 |
| Landfall lines painted on screen per session | 59 to 73 | 9 to 40 |
| background fork spawned on the link | yes, reads the person's repo into the room | no |
| a teammate's item reaching the person while a helper reads the room | never | on their next prompt, and on the status line within 6 s |

Every number is from a run directory under `libs/diagnosis-agent/local-harness/.runs/terminal/`.

## 2. The pieces on the machine

```
 person's terminal ─┐
                    │ types                        ┌───────────────────────────┐
   Claude Code ─────┼── MCP stdio ── landfall serve ┤  (front end: one reader)  │
   (or Cursor,      │                               └────────────┬──────────────┘
    Codex)          │ runs hooks                                  │ unix socket
                    │                               ┌────────────▼──────────────┐
   landfall hooks … ┼── unix socket (protocol 2) ─► │  landfall daemon           │
   landfall status ─┘   as reader terminal:<ws>    │  one per user per machine  │
                                                    │  rooms · readers · cursors │
                                                    └────────────┬──────────────┘
                                                                 │ Socket.IO + HTTPS
                                                          Landfall (core-api)
```

- **`landfall serve`** is the MCP server the agent host starts. It exposes the room tools
  (`join_war_room`, `get_brief`, `get_updates`, `read_timeline`, `search_context`,
  `share_with_room`, `propose_action`, `upload_artifact`, `read_artifact`, `get_signal_catalog`,
  `query_signals`, `describe_widget_types`, …). Since v0.8.0 it is a **front end**: it attaches
  to the daemon as a named reader and answers reads from its own HTTP client, but it does not
  join the room, beat presence or watch the realtime socket itself.
- **`landfall daemon`** owns every room the machine has joined: one Landfall join and one
  presence identity per room, one realtime connection, the event ring, the ranked context frame,
  and a **cursor per reader**. It is spawned on demand by `serve`, single-instance under a lock,
  and exits 60 s after its last agent reader detaches. `LANDFALL_DAEMON=0` runs `serve` the old
  way, one process with one cursor; so does a daemon that does not answer at start-up, which is
  why the probe allows 1.5 s and a freshly spawned daemon 8 s (v0.8.9: a 500 ms probe once missed
  a healthy daemon while an agent host, two teammate agents and an investigation started together).
- **Hooks** are short-lived `landfall hooks <event>` processes the agent host runs at lifecycle
  points. They read the room through a socket and say something to the model only when the
  person is owed something.
- **`landfall status`** is the status-line command. It is the passive channel: it costs the
  person nothing to ignore and is the only thing that changes while they are idle.

## 3. Context delivery: what reaches the model, and when

Nothing can push into an idle agent turn. Every host tested (Claude Code included) runs the
model only on a prompt or a tool result. The design therefore has exactly three moments:

1. **On a tool result.** After any Landfall tool call, the front end asks the daemon for **its
   own reader's delta**: the server's classified `context/delta` since that reader's cursor,
   rendered as "addressed to you" items in full, other substantive items, and a count of routine
   activity. The reader's cursor moves to what was delivered. This is `get_updates` happening
   for free at the boundary the agent already crossed.
2. **At the start of the person's next prompt.** The `UserPromptSubmit` hook asks the daemon
   what the **person's terminal reader** has not been told, addressed messages first, and
   injects it as additional context. Then it advances the terminal reader's cursor: the person
   has now been told.
3. **When the model tries to conclude.** The `Stop` hook refuses a conclusion once if
   substantive room events arrived that the **model's own reader** has not read, spelling them
   out; a second Stop on the same conclusion is allowed through. It never refuses over room
   machinery.

Two vocabularies make this hold:

- **Substantive vs. machinery.** `internal/realtime/plumbing.go` is a deny-list of event-type
  prefixes that are the room talking to itself: Beacon's telemetry queries (`agent.query`),
  widget build stages (`agent.widget.*`), pull ledger rows (`governance.*`, `edge.query`),
  presence. Nothing on that list counts toward any reader's untold total or is announced by any
  surface. An unknown type is delivered: under-reporting is the failure the whole design exists
  to prevent.
- **Reader kinds and cursor rules.** An `agent` reader's cursor moves only on its own tool
  results. A `terminal` reader's cursor moves only when a hook actually delivers into that
  workspace's session. A `panel` reader (Edge desktop) moves when it renders. No verb moves
  another reader's cursor. This is what lets a helper subagent read the whole room without the
  person's status count dropping to zero (issue #2253).

## 4. The four hooks, exactly

Registered in the host's own config by `landfall hooks install` (Claude Code:
`~/.claude/settings.json`, matcher-group form; Cursor and Codex have their own tables in
`internal/hooks/hosts/`). Every hook exits 0 on any failure of its own: a hook that cannot reach
the room must look like no hook at all.

| event | command | what it does |
|---|---|---|
| `UserPromptSubmit` | `landfall hooks user-prompt-submit` | the delivery half of the idle path: injects the person's untold items (union of the live socket and the staged digest, sliced per session), then consumes |
| `Stop` | `landfall hooks stop` | refuses a conclusion once over unread substantive events or a quarantined citation; consumes what it spelled out |
| `FileChanged` (matcher `room_events`) | `landfall hooks file-changed` | the wake half: watches the doorbell file the daemon writes when a quiet room gets its first untold item; stages a digest for a session that may have exited |
| `PreToolUse` (matcher `Bash`) | `landfall hooks pre-tool-use` | the local production allow-list (`landfall hooks policy`): refuses a shell command the policy names during an active incident and says why |

And the **status line** (`statusLine` in Claude Code): `landfall status`, with
`refreshInterval: 5`. Without the interval Claude Code re-runs the command only on conversation
events and the line froze for three minutes in the first idle measurement; the installer writes
the interval and upgrades an older entry in place.

## 4a. The Claude Code mod (CLI v0.9.0, Claude Code 2.1.287+)

A hook only runs when its host fires an event, so until v0.9.0 an idle session learned of room
news from the status line, refreshed every 5 s, as a count. Claude Code 2.1.287 made **mods**
generally available: JavaScript functions that run inside Claude Code and can draw while the
session is idle. `landfall hooks install` now also installs the Landfall mod
(`landfall@landfall`, `landfall-cli/plugins/claude-code`, served from that repository's plugin
marketplace) when `claude --version` is 2.1.287 or later.

| piece | where | what |
|---|---|---|
| `landfall watch` | `internal/cli/watch.go` | holds the daemon's `subscribe` stream per room and writes one JSON line whenever what the person would see changes: the terminal reader's `peek` plus the status line. It moves no cursor. |
| the mod | `plugins/claude-code/hooks/register.js` | starts `landfall watch` for the session's life and draws: a band above the prompt (room, untold count, newest line in words, keys 1 catch up, 2 show the room, 3 later), a toast for a message that names someone, the status line under the prompt, a dim catch-up suggestion after a turn, and `/room` in a pane |
| delivery | `prompt.submit` | runs `landfall hooks user-prompt-submit --from-mod` on the person's message and attaches its answer as context only Claude reads, so section 3's rules hold unchanged |
| one voice | `internal/cli/hookevents.go` `modOwnsEvent` | the mod sets `LANDFALL_MOD`; Claude Code passes it to every settings hook and status line it starts after that, and Landfall's `stop`, `file-changed` and `user-prompt-submit` hooks and `landfall status` then do nothing unless run with `--from-mod`. `pre-tool-use` is unaffected. |

**Widgets without a turn (v0.9.2 to v0.9.5).** When the agent's `query_signals` call returns a
time series, the band adds `Chart ready: <metric> · 4: add it to the room` (and `/chart`). Pressing
4 runs a hidden `landfall chart --query <json>`: the room daemon makes the same read with the room's
own session (its `query` op), the CLI builds a chart widget from it (`narrate.ChartFromSignalRead`,
the same `readSeries` the summary view uses, so every source the CLI reads can be charted) and
queues it on the workspace spool, where the session's worker publishes it within seconds. Nobody
copies points, and there is nothing more to approve. It is a local command rather than an MCP call
on purpose: Claude Code 2.1.291 puts a plugin's MCP call made from a key press to the permission
dialog without raising `tool.check` (probed live in v0.9.3 and v0.9.4, where an approval through
`tool.check` could not hold). Agents chart through `share_with_room` with `fromQuery` when asked.

**The room at a glance (v0.9.6).** The daemon's `peek` carries a `status` per room
(`narrate.RoomStatus`): the incident's status and severity and the newest working theory from the
context frame, the people in it grouped by `humanActorId` (a `web:` instance is a browser tab,
anything else an agent session; the server's `kind` is the person's relationship to the
organization, not where they are), and Beacon's run from the room's own events (`agent.run.*`, or
Beacon's work when the run started before this machine joined). It reads the cached frame and never
waits: a stale frame is refreshed in the background, and an event that changes it (`incident.*`,
`edge.participant.*`, `claim.*`, `agent.run.*`) marks it stale rather than waiting out `FrameTTL`.
The mod draws it in four places: after the room's name in the status line, with the dot yellow once
mitigated and green once resolved; at the end of the hint line under the prompt (who else is here,
and where) while the person is not typing; at the top of the `/room` pane; and as a toast when the
status changes or Beacon ends a run.

"Catch up" only drafts a prompt; the person sends it. The mod never submits a prompt and never
answers a tool call, so the promise in section 1 holds. The settings hooks stay installed: Codex,
Cursor, an older Claude Code and an organization that sets `allowManagedModsOnly` keep using them.
`claude plugin validate` shows the mod's whole reach: it starts `landfall` and draws, and has no
network or file access of its own.

Measured against the hooks on the same Claude Code build (`specs/20261006-claude-code-mods/
verification.md`): room items were on screen 0.0 to 1.0 s after they were posted, against 2.2 to
2.9 s for the status line (33 s once, while a turn ran), with one delivery per message and no turn
started. Channels (`--channels`) were considered and not used: a channel event is something Claude
acts on, which is a turn the person did not ask for.

## 5. Joining, and what the agent is told

A bare `https://<domain>/j/<code>` link is the whole ask. The instructions the server hands the
agent on connect (`internal/tools/instructions.go`) say, since v0.7.9:

- Join in **this** session, read the brief, go back to what the person was doing. Do not hand
  the room to a background subagent unprompted: it shares this session's read cursor (the host
  gives the CLI no way to tell a subagent's tool call from the main session's) and its lifetime
  is nobody's decision. Measured before this rule: the fork read the person's repository into
  the room within 40 s in five of five runs, and in one run lived four minutes and consumed
  every update the person never saw.
- Room tools only; never read, search or share the working directory for the room unless the
  person says so.
- Do not end a turn with a question about the room unless the decision is the person's.
- `share_with_room` takes an optional `kind` (`note`, `finding`, `claim`, `widget`); a reply
  that opens by addressing someone is a note regardless of its words, so an answer to a
  teammate is never staged behind the admission gate away from them.

## 6. The room daemon in detail

`landfalls-ai/landfall-cli/internal/daemon`. Spec: `specs/20260922-local-room-daemon/`
(plan, research R1 to R11 with the design-review record, `contracts/daemon-ipc.md`,
`contracts/person-commands.md`).

- **Rooms.** Keyed by Landfall origin, organization and incident. `attach` opens a room if the
  machine has none, else attaches; one `Join`, one heartbeat goroutine, one Socket.IO watch.
  Events go into a bounded ring; the frame is cached 30 s.
- **Readers.** `<host>:<workspaceKey>:<pid>` for an agent (host from the MCP `initialize`
  `clientInfo`, decoded since v0.8.0), `terminal:<workspaceKey>` for the person, created with
  the agent that runs in that workspace, at the same position. A silent reader keeps its cursor
  for an hour.
- **Verbs** (one JSON line per request over `<runtimeDir>/daemon.sock`, protocol 2): `attach`,
  `detach`, `frame`, `delta`, `peek`, `consume`, `status`, `rooms`, `stop`; `share`, `held`,
  `allow-cwd`, `drop-held` behind the working-directory hold.
- **Hooks read the daemon directly (v0.8.7).** A hook process asks `daemon.sock` `peek` for its
  workspace and gets one answer per room for the terminal reader; a `consume` after delivery
  moves that reader only. The answer carries the room's attention too (quarantined citations,
  awaited positions), which the daemon reads on demand since v0.8.10. The per-pid sockets are
  still asked and merged per incident: a front end's proxy for a room the daemon answered fills
  in attention only when the daemon has none yet, never a second copy of the events; a `serve`
  running without the daemon stands on its own. So one call answers the common case, a hook
  still works while no front end happens to be alive, and nothing depends on which socket a
  hook found first (`internal/hooks/daemonquery.go`).
- **Compatibility.** A `serve` in daemon mode still binds its per-pid protocol-1 socket and
  answers `peek`/`consume`/`status` there from the daemon's terminal reader, so hooks and the
  status line from an older binary keep working.
- **State.** `<runtimeDir>/daemon/state.json`, 0600 in a 0700 directory: rooms **including the
  redeemed room token** (it lives nowhere else; a short link cannot be re-redeemed), readers and
  cursors, `cwdAllowed`. A `stop` or a signal keeps rooms for the next daemon to rejoin; an idle
  exit forgets them, because rejoining a room nobody reads would put a phantom presence in it.
  On restore the event ring is backfilled from the server with raw events since the lowest
  reader cursor, quietly, so an item that arrived just before the stop or during the gap is
  still in every reader's untold set (v0.8.4; measured: a message posted one second before
  `landfall daemon stop` reached the person after the restart). A running front end that finds
  its daemon gone respawns it and re-attaches under its own name (v0.8.2).
- **Fallback.** No daemon (cannot spawn, socket path too long, `LANDFALL_DAEMON=0`): `serve`
  logs one line and runs as before.

### The working-directory hold (v0.8.1)

At attach the front end sends the daemon fingerprints of the working directory: tracked paths
(`git ls-files`, capped at 5,000), the last 50 commit hashes short and long, the directory's
name and the manifest's package name. A share is spooled as always, then the front end asks the
daemon `match`; when the text names a path longer than eight characters, a commit hash, or a
name as a whole word, and the person has not allowed working-directory content for that room,
the entry is marked `Held` in the spool. The worker never publishes a held entry. The agent's
tool result says the share was held and how the person releases it, and the status line shows
`· N held`. `landfall held` lists them with what matched; `landfall allow-cwd` records the
allowance on the room (it survives a daemon restart) and requeues this checkout's held shares;
`landfall held drop <id>` abandons one. None of these is an MCP tool. The daemon decides, the
workspace's own spool holds: the daemon never opens a spool.

### The stream and the Edge panel (v0.8.1)

`subscribe` is the one long-lived connection: a reader (the Edge panel, a future push host)
receives a room's substantive events as JSON lines as they arrive; it moves no cursor, the
reader still says what it has shown with `consume` or `delta`. The Edge desktop daemon polls
the CLI daemon's `rooms` every five seconds and answers the panel's `cliRooms` read from that
cache (`apps/edge/src/daemon/cli-daemon.ts`, contract `panel-daemon-ipc.md`). The panel's status
bar renders it as a pill, "Terminal: #<incident> · N new", where N is the terminal reader's own
untold count, the same number the person's status line prints; its popover lists every reader of
every room with what it has not been shown (`apps/edge/src/panel/ui/CliRoomsIndicator.tsx`,
`cli-rooms-view.ts`). The pill is absent when no daemon answered, the common case on a machine
whose agents have joined no room. That closes FR-012.

## 7. Where the numbers come from

Two instruments. `pnpm nx run diagnosis-agent:terminal-harness-probe` is the small one: no
agent host, one `landfall serve` that joins and is stopped, one chat line, then the real hook
processes run from the workspace with no per-pid socket left, so whatever they print came from
the daemon (`verification-deployed.md`, "The direct hook path"). The large one is below.

`pnpm nx run diagnosis-agent:terminal-harness -- --script=busy|idle [--helper] [--browser]`
puts a real interactive Claude Code session in a tmux pane recorded by asciinema, joins a fresh
scenario room with Beacon investigating and two scripted teammates, plays a scripted afternoon,
and scores the Claude Code transcript: Stop-hook blocks and whether they cited plumbing only,
prompt digests split into substantive and plumbing rows, questions back to the human,
permission prompts, Landfall lines painted, publish-to-session latency per injected item, the
status line's history, the daemon's readers and cursors, and whether anything from the
workspace reached the room. `--helper` adds a second reader of the same person, which is the
spec's US1 measured on purpose.

## 8. What is deliberately not here

- No model in the CLI (bridge spec D5): classification is rules, the hold is a fingerprint
  match, both explainable line by line.
- No approve or execute anywhere: `propose_action` records a proposal for a human.
- No push into the model: the Claude Code mod (section 4a) puts room news on the person's
  screen the moment it happens, but the model still hears it only with the person's next
  message. Pushing into the model (MCP resource subscriptions, `EDGE_AGENT_INTEGRATION.md` §8.2,
  or Claude Code channels) would start turns nobody asked for. The daemon's per-reader accounting
  is what would make adding it a one-line change without double delivery.
