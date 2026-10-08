# Edge components: the Claude Code mod and the Claude desktop chat apps

Date: 2026-10-09. Status: **as built.** Feature
`specs/20261008-150000-edge-components/` (PR #2348 here, `landfalls-ai/landfall-cli` branch
`edge-console` there). The mod's components, the console (`console.js`, `signin.js` and the nine
tabs), the daemon's person reads and the connector's two new MCP App frames are all in the code
this page describes. The console's design contract is `CONSOLE-SPEC.md` (§2.5, §2.6, §4.10, §8,
§9, with its later amendments); where this page and the code disagree, the code is right and this
page gets corrected.

Sources checked for this page: `plugins/claude-code/hooks/{register,console,core,kit,live,views}.js` and
`components/*.js` (`signin.js`, `context.js`, `wall.js` and `roster.js` for the console flows), `internal/daemon/{ipc,read,readraw,live,person}.go` and
`internal/cli/{watch,brief,artifacts,whoami,login,joinincident,wall,wallperson,vote}.go` in the
CLI at branch `edge-console`; `libs/mcp-gateway`, `apps/core-api/src/mcp-gateway`,
`libs/warroom-ui/src/mcp-app` and `apps/web/scripts/build-mcp-app.mjs` in this repository.

## What this document is

`investigator-terminal.md` describes the machine-side plumbing: the CLI, the room daemon, the
hooks and how context reaches the model. This page describes what sits on top of it for a person:
the **components** the Claude Code mod draws, and the **MCP App frames** the hosted connector
serves into Claude desktop chat. It is the record to read before adding a component, a frame or a
CLI command that either one calls.

## TL;DR

- Two surfaces. **Claude Code** (terminal, and the Code tab of Claude desktop) gets the mod:
  a band above the prompt, the `/landfall` console, tool rows, toasts. **Claude desktop chat** gets MCP Apps: three
  sandboxed frames on the hosted connector (`get_incident_status`, `list_incidents`, `get_room`).
- The mod has **two connections to the room, not one**. The person's agent is in the room through
  `landfall serve` (MCP tools). The mod reads the room through its own stream, `landfall watch`,
  which the room daemon feeds from its realtime socket. The two are joined by the daemon: it is
  how an agent adopts a room the person joined from the mod.
- **Every action runs the Go CLI** through `$.process.run`. No component calls `$.mcp.call`.
  A key drafts a prompt and never sends it; nothing starts a turn.
- The mod is 19 component files plus `register.js`. The engine's validator follows `$` only into
  functions in the same file, so `register.js` owns the lifecycle and hands each component an `io`
  object of closures instead of `$`.
- The console is one command, `/landfall [tab]`, and one pane with nine tabs (Home, Vote, Context,
  Wall, People, Timeline, Load balancers, Incidents, More). It replaced eleven slash commands. It
  also owns the entry flow: sign in, pick an incident, join it, and put the room's shared context
  into the person's conversation without a turn.
- Chat is read-only. The two new frames draw an incident switchboard and a room card; neither adds
  a write tool.
- Measured on a real stack: Beacon's step reaches the band in 0.29 s, a staged finding becomes a
  vote card in 1.6 s, a key press becomes an admitted vote in 0.70 s.

## 1. The two surfaces

```
                        +------------------------- Landfall server --------------------------+
                        |  incident timeline (events)   claims and gate   share links  /mcp   |
                        +--------+---------------------------+---------------------------+----+
                                 | realtime (edge socket)    | HTTPS, person's sign-in   |
                                 v                           v                           v
   person's machine   +------------------+        +----------------------+      hosted connector
                      |   room daemon    |<------>|   landfall CLI       |      /o/<org>/mcp
                      | (one per machine)|  IPC   | serve | watch | vote |            |
                      +--------+---------+        +----------+-----------+            | MCP Apps
                               |                             |                        v
              +----------------+--------------+              |              Claude desktop chat
              v                               v              v              (frames: canvas,
     landfall serve (MCP)             landfall watch    landfall <command>   incidents, room)
     the person's agent               JSON lines         one JSON line
              |                               |
              v                               v
        Claude Code agent              the mod (register.js)
                                       band, panes, tool rows
```

| Surface | Host | What draws | What it reads | What it can do |
|---|---|---|---|---|
| Claude Code terminal | `claude` in a terminal | text, Raster cells, keys | the daemon, through the CLI | draft prompts, vote, claim a line, share a chart |
| Claude Code on desktop | Code tab of Claude desktop | Svg, real buttons, avatars | the same | the same |
| Claude Code on mobile and VS Code | a followed session, the VS Code panel | compact cards (mobile), Svg (VS Code) | the same | vote and glance (mobile) |
| Claude desktop chat | the hosted connector at `/o/<org>/mcp` | three MCP App frames | the connector's read tools | refresh a frame, open a link into the web app |

Every mod site branches on `e.surface` (`terminal`, `desktop`, `vscode`, `mobile`), through
`kit.js`, which draws Landfall's pieces (mark, pills, header, button, avatar, card, table,
sparkline) once per surface. Where nothing draws (`claude -p`, `allowManagedModsOnly`), every
command answers in text.

## 2. The dual connection

A person in a room through Claude Code has two things in it, and they are different processes.

| Connection | Process | Carries | Direction |
|---|---|---|---|
| **The agent** | `landfall serve`, the MCP server Claude Code starts on demand | the twelve MCP tools: `join_war_room`, `get_brief`, `get_updates`, `share_with_room`, `query_signals` and the rest | the agent reads and writes the room as an agent seat |
| **The mod** | `landfall watch`, one child process for the session's life | one JSON line per change, for the band, panes, toasts and status | the room to the person; the person's CLI actions go back through separate commands |

Both reach the room through **the room daemon**, one per machine
(`investigator-terminal.md` §6). The daemon holds the realtime socket to the server, keeps a ring
of recent events, and serves a small set of ops over a Unix socket. The ops the edge components
use:

| Op | Who calls it | What it answers |
|---|---|---|
| `peek` | `landfall watch`, hooks, the status line | the room for one workspace: untold digest, status, the person's votes, `widgetSeq`, `newestWidget`, `lastEventAgoMs`, `agent`. Answers from cache, never waits on the network |
| `subscribe` | `landfall watch` | a long-lived stream. With `all` set, it pushes every change (type and seq only, no payload), widget events included |
| `read` | `landfall timeline`, `wall`, `comms`, `brain`, `brief`, `artifacts` | one allow-listed GET of a room route, made with the room's own session and **no** `agentInstanceId`, so it records no context pull and moves no seat's cursor |
| `read-raw` | `landfall artifact` | one shared file's bytes (base64 inside JSON), same rules |
| `session` | `landfall vote`, `landfall lines` | the room's session config, so a command can act as the person when that session **is** the person |
| `adoptable` | `landfall serve`, before a tool call | the room on offer to this workspace and harness, or none |
| `await-room` | `landfall serve`, while it is in no room | a long-lived connection answered the moment a person joins a room from the mod |

### How the live path runs

```mermaid
flowchart LR
  S["Server timeline<br/>(append)"] -->|"realtime push<br/>edge socket"| D["Room daemon<br/>ring + frame cache"]
  D -->|"subscribe all<br/>type + seq"| W["landfall watch"]
  D -. "person reads<br/>attention every 1.5 s<br/>claims, lines on events" .-> S
  W -->|"peek: one JSON line<br/>only when changed"| R["register.js<br/>applySnapshot"]
  R -->|"onSnapshot(io, snap, prev)"| C["components<br/>toasts, sounds, state"]
  R -->|"ui.invalidate"| B["band, panes,<br/>status line"]
  T["5 s session clock"] -->|"tick(io, nowMs)"| C
  C -->|"io.run(args)"| CLI["landfall command<br/>one JSON line"]
  CLI -->|"read op, person's sign-in"| D
```

What each hop guarantees:

1. **Server to daemon is push.** The daemon holds a realtime socket to the incident and stores
   what it pushes in its ring. There is no polling of events.
2. **Daemon to watch is push.** `landfall watch` subscribes with `all`, so a widget landing, a
   status change or the agent arriving wakes it at once. A slow 2 s tick picks up a room joined
   after start or a daemon that restarted. A line is written only when the snapshot differs from
   the last one, with the self-growing ages (`lastEventAgoMs`, `agent.sinceMs`) left out of the
   comparison.
3. **Watch to mod is a pipe.** `register.js` spawns `landfall watch --host claude-code` once, reads
   stdout line by line, and restarts it 3 s after it ends. Each line is parsed, handed to every
   component's `onSnapshot`, and the band is redrawn with `$.ui.invalidate('ui.render')`.
4. **Panes that need more fetch while open.** The wall, load balancers, timeline, incidents,
   comms and brain are commands (`io.run`), not fields of the stream. Each pane reads on its own
   cadence from `tick`, only while it is open (section 5).
5. **Mod to room is a command.** A vote, a line claim or a chart runs the CLI, which calls the
   server as the person. The web war room sees it through the server's own realtime push.

The stream's cost on the network is small: the daemon reads the person's view (votes, claims,
lines) when an event changes it or after `PersonTTL` (30 s), and, only while a watch is attached,
the person's attention every `PersonWatchedPoll` (1.5 s). That is about 7 requests per 10 s per
watched room, against the edge's limit of 60 per 10 s per address.

### Why the CLI polls attention every 1.5 s

A teammate's **staged** claim is never pushed to an edge socket. The server's realtime vetting
filter (`apps/core-api/src/realtime/realtime-vetting.filter.ts`) treats an ownerless edge viewer
as "admitted context only" and withholds every claim the admission gate has not admitted. The
daemon's socket is an edge socket. So the vote the person is asked for arrives with **no event at
all**. The first live run measured the cost of waiting for the 30 s re-read: 10.3 s from
`claim.staged` to the vote card. The daemon now polls attention while a watch is attached, and
reads the claims projection only when attention names a claim the projection does not hold yet.
The result is 1.6 s. A server-side nudge for staged claims would remove the poll (section 11).

### How the agent ends up in the room

There are two ways to join, and both must end with the agent and the mod in the same room.

- **A pasted link.** The person gives the link to their agent, which calls `join_war_room`. The
  daemon attaches the folder's terminal reader beside the agent seat. The mod lights up from the
  next watch line, and the band shows `agent ✓`.
- **From the mod.** `landfall join --incident <id>` mints a share link with the person's sign-in,
  redeems it through the daemon's link book (the way `landfall join <link>` does), and attaches the
  folder as the person's terminal reader, marked `PersonJoined`. The room is then **on offer** to
  any `landfall serve` of the same workspace and harness that is in no room. That `serve` holds
  `await-room`, is answered at once, and adopts the room with no second redeem and no paste. A
  terminal reader created beside an agent's own attach is not marked, so an agent session started
  later in a folder whose agent once joined by link does not silently join again. That stays the
  person's call.

The band header carries `agent ✓` or `agent not in the room`, from `rooms[].agent.inRoom`.

### When two rooms are attached

A daemon keeps an older, resolved room for a while. Panes and commands act on the room the session
is in **now**: the room its own agent is in, then an open incident before one that is over, then
the newest activity. `core.js orderRooms` and the CLI's `currentRooms` order the stream the same
way, and every call the mod makes passes `--room <roomKey>`, so the CLI never falls back to a room
of its own choosing.

## 3. Why every action runs the CLI

Every key, button and timer in the mod runs `landfall <args>` through `io.run`, which calls
`$.process.run([bin, ...args])` and reads the **last stdout line as JSON** (`core.js parseAnswer`).
No component calls `$.mcp.call`. Two reasons, both about what the person experiences:

1. **Permission dialogs.** Claude Code sends a plugin's MCP call made outside a typed command to
   its permission dialog. A mod cannot answer that dialog, so a vote pressed on a card would stall
   behind a prompt the person did not expect.
2. **Turns.** An MCP call is a tool use inside a model turn. The rule the mod keeps is that
   Landfall never takes a turn the person did not ask for. A process run starts none.

Running the CLI also puts the **identity decision in one place**. `landfall vote` builds a fresh
client from the person's own sign-in with no agent instance id, so the server records the
position under the person. The room's own client names the agent's instance on every write, so a
vote sent through it would count as the agent's. If the person is not signed in, the command
answers "Sign in to vote as yourself: run landfall login." A guest's vote counts as a person's but
not as a member's, and the answer carries a `note` that says so.

Every command prints **one JSON object on its last stdout line and exits 0 even on failure**
(`{"ok":false,"error":"<sentence>"}`), so the mod reads `ok` instead of an exit code, and an error
is a sentence a person can act on. The contract is
`specs/20261008-150000-edge-components/contracts/cli-json.md`, which records the JSON the Go code
really prints.

## 4. How the mod is built

### The validator, and what it forces

The plugin engine checks a module's `$` usage statically. Two behaviours shape the layout, and
neither is documented by the engine; both are observed, and `claude plugin test` stays the proof:

- **`$` follows only into functions declared in the same file.** It refuses `$` passed across an
  import, a callback or a registry.
- **One unmatched `session.start` hook per module graph.**

So `register.js` is the only file that owns lifecycle. It holds the single `session.start`, the
`landfall watch` stream, the single `AbovePrompt` band hook, and one call into every component,
each written out by name. It does not use a registry or loop over a list of callbacks, because the
validator would not follow it.

### The `io` facade

Components never hold `$`. `register.js makeIo($, surface)` builds an object of closures, each of
which spells its own `$.noun.event`:

| `io` member | Does |
|---|---|
| `io.surface` | where the band draws |
| `io.fill(text)`, `io.suggest(text)` | draft the prompt, or show a dim suggestion Tab takes. Never send |
| `io.toast(text, ms?)`, `io.status(text)` | a toast, the status line |
| `io.open(id, title, opts?)`, `io.close(id)` | place or close a pane |
| `io.invalidate()`, `io.invalidateContext()` | redraw every hooked site, or refresh `prompt.context` |
| `io.run(args, opts?)` | run `landfall <args>`, answer the last stdout line as JSON, or `{ok:false,error}` |
| `io.append(text)` | add a user-role row to the conversation (section 6); answers the deny reason or `null` |
| `io.play(asset)`, `io.copy(text)` | a sound file, the clipboard |
| `io.storeGet`, `io.storeSet`, `io.now` | values kept across sessions, the clock |

Inside a component's own hooks (`install`), `$` is the hook's parameter and is used directly, but
passed only to functions in that file. `kit.js` takes the element table (`$.ui.resolve(e)`), never
`$`.

### The component contract

Each file in `components/` exports the same functions. `register.js` calls each one by name,
inside its own `try`, so a failing component never takes down the band, the pane or delivery:

| Export | Called | Does |
|---|---|---|
| `install(on)` | at module load | declares its commands (`addCommand`), pane hooks, tool rows |
| `band(io, e, k)` | on each band render | rows for the band above the prompt, or `null` |
| `onSnapshot(io, snap, prev)` | after each watch line | toasts, sounds, per-component state |
| `start(io)` | once, at session start | one-time setup, after commands register |
| `tick(io, nowMs)` | every 5 s, from `$.clock.every` | live panes refresh here |
| `tab(k, io, nowMs, args)`, `badge()`, `warm(io)` | by the console | the component's tab body, its count, and its first read |

The last row is the **console contract** (`core.js`, `CONSOLE`, `TABS`, `consoleState`). Every
component that owns a tab exports `tab`, `badge` and `warm`, and `console.js` calls them by name
the way `register.js` calls the others. A tab may also export `keys`, `footer`, `refresh` and
`text` (the tab as plain text, for a session where no pane can be placed).

The components, and what they own:

| Group | Files | Items |
|---|---|---|
| Asks | `vote.js`, `beacon.js` | vote card, Beacon's step and conclusion |
| Room | `room.js`, `roster.js`, `lines.js`, `scope.js`, `incidents.js` | band, people and their latest contribution, lines of investigation, the room's scope in `prompt.context`, the switchboard |
| Views | `wall.js`, `lb.js`, `topology.js`, `timeline.js`, `comms.js`, `brain.js` | the canvas, load balancers, topology, the timeline, the stakeholder-update preview, the company second brain |
| Surfaces | `chart.js`, `toolrows.js`, `sound.js`, `delivery.js` | share a chart, `mcp__landfall__*` rows, the opt-in chime, delivery to the agent |
| Console | `context.js`, `more.js`, `signin.js`, `tabparts.js` | the Context and More tabs, the sign-in state, shared tab pieces |

`views.js` holds the pure drawing helpers (Svg builders, time and number formatting) and `live.js`
the shared live-pane bookkeeping (section 5).

### Delivery to the agent is unchanged

The mod does not talk to the agent. On the person's next message, `delivery.js` runs the same
`landfall hooks user-prompt-submit --from-mod` the settings hook ran and attaches what it returns
as context. At start the mod sets `LANDFALL_MOD`, and the settings hooks then stay quiet, so room
news reaches the model once. `scope.js` adds one `prompt.context` block with the room's focus and
scope, refreshed only when its text changes, because a change re-sends the conversation uncached.

## 5. The console

The mod's separate commands (`/vote`, `/who`, `/wall`, `/lb`, `/timeline`, `/topology`, `/lines`,
`/comms`, `/brain`, `/incidents`, `/room`) were replaced by **one command, `/landfall [tab]`, and
one pane, id `landfall`** (`REMOVED` in `console.js` lists what `register.js` no longer
registers). `/landfall lines <label>`, `/landfall chart` and `/landfall sound` act without
opening a tab.

- **A segmented switcher**, pinned at the top through a `ui.scroll` hook: Home, Vote, Context,
  Wall, People, Timeline, Load balancers, Incidents, More. The console takes the scroll itself,
  keeps its own offset into the body and draws the switcher first, so only the body moves. Vote
  is second because it is the room's one ask of the person. Comms and Brain are chips inside More;
  topology is a widget on the Wall; lines of investigation live in People. The active segment
  carries a fill and a marker, and a tab not in view keeps its count.
- **The label set follows the width, not the counts.** Wider than about 64 cells the full words
  show. Below that a ladder of rungs shortens them in a fixed order, never inventing a word:
  `Load balancers` to `LB`, `Context` to `Ctx`, `Timeline` to `Time`, `Incidents` to `Inc`, `People`
  to `Ppl`. The real desktop dock is about 50 cells and lands on `Home Vote Ctx Wall Ppl Time LB
  Inc More`. The pane's title always names the full tab (`Landfall · People`) and is re-set on
  every tab change.
- **Tab state is in `core.js`**, so any component can open the console on a tab without importing
  `console.js`: `openConsole(io, tab, args, opts)`.
- **Home is drawn in `console.js`** from the reads the Wall, Load balancers and Timeline already
  make: the person's vote, Beacon's step, who is here with each person's latest contribution, the
  wall's tiles, the load balancers and the newest events. On a short pane the last blocks give way
  and say where they went. From 150 body cells on the terminal it draws two columns.
- **The band shrinks** to what needs action plus one key (**2**) that opens the console.
- **Unasked opens are quiet.** The console takes the keyboard only when the person asked.
  A new vote opens it on Vote only where the surface docks (`e.viewport.isFullscreen` and enough
  width), and never moves the tab of a console already open.
- **A successful open leaves no row in the transcript.** `/landfall` answers `{}`; the pane
  opening is the answer. Text comes back only where there is something to say: an unknown word,
  a pane that could not be placed (the tab's own text), `lines`, `sound` and a refused `chart`.
- **Closing stops every read.** Esc or the mark clears the warm set and cancels a sign-in in
  flight.

### How tabs stay live

One pane, one 5 s tick, each tab on its own cadence, none faster than the web app's own:

| Tab | Source | Reads |
|---|---|---|
| Home, Vote, People | `landfall watch` stream | every snapshot |
| Wall | `landfall wall` (shared), `landfall wall --person <id>` | every 15 s, and at once when `widgetSeq` moves |
| Context | `landfall brief`, `landfall artifacts`, `landfall artifact <id>` | every 30 s while shown; the artifacts count reads `artifact.shared` rows from the timeline |
| Load balancers | `landfall lb` | every 60 s |
| Timeline | `landfall timeline` | on a `maxSeq` move |
| Incidents, Comms | `landfall incidents`, `landfall comms` | every 30 s |
| Brain | `landfall brain` | on open, on refresh, on a search |

Wall, load balancers and timeline are **warm** from the moment the console opens, because Home
draws from them (`warmShown` in `console.js`). Incidents, Context, Comms and Brain are cold until first viewed, then warm until
the console closes. Closing the console stops every read. Every read keeps `live.js` semantics: a
failed read keeps the last good answer and marks the tab stale, and the next good read clears it.
A pane ends with `live · updated 12s ago`, or `Reconnecting to the room…` when the connection is
not live.

## 6. The entry flow

`/landfall` with no tab reads two
facts before it draws: is this folder in a room (`currentRoom()`, from the watch stream), and is
there a sign-in (`landfall whoami --json`). `whoami` is offline: it reads the credentials file,
makes no network call, and does not refresh an expired token. Three landings, never a fourth:

| In a room | Signed in | Lands on |
|---|---|---|
| yes | either | Home. A room joined by share link holds its own session |
| no | yes | Incidents, drawn as the picker |
| no | no | Incidents, drawn as the sign-in state |

### The sign-in handoff

Pressing `s` runs `landfall login --json --host claude-code` through `$.process.spawn`
(`signin.js` is the state machine: `idle`, `waiting`, `failed`). The mod never opens a browser; the CLI
opens it itself, polls the handoff every 1.5 s, and gives up after 5 minutes. It writes
`{"event":"url","url":…}` first, then one final line, `{"ok":true,"org":…}` or
`{"ok":false,"error":…}`. The mod draws the URL as a link in case no browser opened, and shows the
elapsed time. **x** (cancel) and Esc end the spawn loop, which kills the child. A timeout or a
failure keeps the pane with the reason and `s: try again`. A CLI that does not speak `--json` yet is
read through its stderr (`visit:` and the URL). On success the same pane becomes the picker, with
no second `/landfall`. A command that answers "Sign in to …" later (an expired token) turns the tab
back into the sign-in state with "Your sign-in expired."

### Join, and the shared context

```mermaid
sequenceDiagram
  autonumber
  actor P as Person
  participant M as Console (mod)
  participant C as landfall CLI
  participant D as Room daemon
  participant S as Server
  participant A as landfall serve (agent)

  P->>M: /landfall
  M->>C: whoami --json
  C-->>M: signedIn true, org acme
  M->>C: incidents
  C->>S: GET incidents (person's sign-in)
  S-->>M: open incidents, rooms this machine is in marked joined
  P->>M: Enter on an incident
  M->>C: join --incident id
  C->>S: POST edge/share-link (person's sign-in)
  C->>D: redeem link, attach terminal reader (PersonJoined)
  D-->>A: await-room answered, room on offer
  A->>D: adopt the room (no second redeem)
  C-->>M: ok, roomKey, displayId, title
  M->>C: brief --room k
  C->>D: read frame and claims (room session, no agent id)
  D-->>M: text, counts, established, open
  M->>M: addSharedContext: $.session.append(user row)
  M-->>P: toast "Joined Landfall 171. Shared context added: 2 established, 3 open."
  Note over M,A: No turn starts. The agent reads the row with the person's next message.
```

Three details carry the design.

1. **`join --incident` is the person's act, not an agent's.** It mints the link with the person's
   sign-in and redeems it through the daemon's link book, so the room holds an 8-hour edge session
   exactly as a pasted link would. It does not put the roughly 59-minute login token in the room,
   where nothing would refresh it.
2. **`landfall brief` reads as the person.** `get_brief` is an agent receiving context, so it names
   its instance, which records a context pull and advances the seat's cursor. `brief` calls the
   same frame route through the `read` op with no `agentInstanceId`, so it does neither. Its
   `text` is `narrate.RenderFrame` output byte for byte, which is what an agent would have read.
3. **Adding context is one `$.session.append`.** `io.append` appends a user-role row with text
   blocks only (the engine files it as meta), which the model reads with the person's next message.
   It starts no turn, fills no prompt, and a policy plugin above the mod may refuse it. A refusal
   comes back as a deny reason and the console toasts it. The helper `core.js appendNote` is the one
   door, so the wording of what was refused lives in one place. The appended note says the agent's
   MCP session is in this room and adopts it on its next tool call, and that `get_updates` reports
   what changes after.

If the brief cannot be read, the join still stands and the toast says to add the context from the
Context tab. A join refused with "Sign in to …" turns the tab into the sign-in state with
"Your sign-in expired."

## 7. Artifacts

The Context tab (`context.js`) shows the shared context (`landfall brief`) in one block and the
artifacts under it. **a** adds the shared context to the conversation, with `changed since` when the
room moved after the last add. Terminal rows add with Enter; on desktop each row carries an
**Add to my context** button. The focus ring moving onto a row reads its preview once. A
badge on the tab counts artifacts shared since it was last shown.

- **List.** `landfall artifacts --room k` folds the timeline's `artifact.shared` rows the way the
  web app's `projectArtifacts` does: oldest first by seq, identical bytes (same sha256) collapsed
  to their first sharing, answered newest first, at most 200.
- **Preview.** `landfall artifact <id> --room k --max-chars 4000` goes through the daemon's
  `read-raw` op (`GET …/artifacts/:id/open`, no agent id). A text-like type comes back as text, cut
  at the limit. Any other type is described as binary. `--bytes` adds the file base64 when it is
  256 KB or less, for an image preview on desktop. A PDF is never fetched.
- **Add to my context.** Enter on a row appends the file with the same `io.append` door, headed
  `[Landfall war room] Artifact from Landfall 168: runbook.md …`. A text file goes in whole up to
  20,000 characters (`read_artifact`'s own default), with a final line saying how much was cut
  and how the agent reads the rest. A binary file becomes a description and a link to the web
  viewer. Over 5 MiB (the server's cap) is refused with a toast. Every add is the one `appendNote` door,
so a policy plugin's refusal is toasted the same way for the shared context and for a file.

## 8. Colleagues' investigations and dashboards

The **People** tab (`roster.js`) lists who is here, where each person works, the line each holds and
their latest contribution with where it stands in the gate. Enter on a name opens that person's
investigation in place: their agent's current work, their findings, their dashboard and their
artifacts, with **b** back to the list. The **Wall** tab (`wall.js`) has a dashboard picker built from
the `people[]` every wall answer carries: `Shared wall`, each person with a widget count, and
`mine`; **d** moves to the next one. Both views read like this:

`landfall wall --person <humanActorId|me>` shows one colleague's investigation as the web app's
person view folds it, all from the timeline the wall already reads:

- **Widgets** are the person's `edge.widget` snapshots. They are data-only, so nothing is
  re-executed and nobody's credentials are involved. The same contributor and title supersede, the
  latest is the card and older ones ride along as `versions`.
- **Trail** is their `edge.finding`, `edge.hypothesis`, `edge.query` and `edge.action.proposed`
  rows, newest first, with the claim state where the finding went through the gate.
- **Artifacts** are their `artifact.shared` rows.

Every `wall` answer also carries a `people` row per contributor, so the People tab can offer
"alice's investigation" without a second read. The shared wall is different: a query-backed widget
is re-executed through the credential wall **with the person's own sign-in**, never the room's
session, so per-viewer credentials hold. Nothing is cached across people.

## 9. The Claude desktop chat apps

Claude desktop chat has no mod. It reaches Landfall through the hosted connector at
`/o/<org>/mcp` and renders its results with **MCP Apps** (SEP-1865). Nothing in this half runs on
the person's machine.

### The mechanism

- **A tool points at a frame.** A tool descriptor carries `_meta.ui.resourceUri`
  (`libs/mcp-gateway/src/tools.ts`, `uiResourceUri`). A host that implements the extension
  renders the tool's result in a sandboxed iframe from that `ui://` resource. A host that does not
  ignores the metadata and shows the tool's text, which every result still carries in full. The
  fallback is structural; the server never inspects the client.
- **The server declares support.** The connector declares
  `capabilities.extensions['io.modelcontextprotocol/ui']` with the MCP App media type
  (`text/html;profile=mcp-app`), plus `resources` and `prompts`. Declaring is safe on the
  stateless per-request transport because it is fixed at construction and carries no session state.
- **One self-contained document per URI.** `apps/web/scripts/build-mcp-app.mjs` runs one Vite
  build per frame and folds each into a single HTML file, then writes it as a TypeScript constant
  (`mcp-app-canvas.generated.ts`, `mcp-app-incidents.generated.ts`, `mcp-app-room.generated.ts`),
  because core-api cannot compile TSX or carry a copied asset. The build fails if a document holds
  an external `src`, `href`, `@import`, `fetch`, `XMLHttpRequest`, `WebSocket` or `EventSource`, or
  exceeds 400 KB. `resources/read` serves a frame through a per-URI map (`UI_DOCUMENTS`).

| Frame | URI | Tool | Draws |
|---|---|---|---|
| Canvas | `ui://landfall/canvas.html` | `get_incident_status` | the incident's real widget cards, rendered by the web app's own renderers |
| Incidents | `ui://landfall/incidents.html` | `list_incidents` | open incidents as cards: severity, status, age, people |
| Room | `ui://landfall/room.html` | `get_room` | status and focus, established and open items, people with their latest contribution, a timeline excerpt |

`get_room` is new, read-only (`mcp:read`) and composed from the same bounded timeline read as the
connector's other tools (`libs/mcp-gateway/src/room.ts` is a pure fold). It is bounded: at most 5
established and 5 open items, 12 people, 8 timeline rows, 280 characters of free text.

### What keeps it safe

- **No identifiers in a frame.** A frame draws only what a tool result hands it, and that payload
  passes `serializeToolMeta`, which drops raw identifiers by name and asserts none survives. An
  incident is named by its display id ("Acme 42"). The server puts that display id in the canvas
  metadata, because `get_incident_status` resolves a number, a display id or a phrase, never a UUID.
- **No new reach.** The frame bridge (`libs/warroom-ui/src/mcp-app/bridge.ts`) sends `tools/call`
  for exactly two names, `get_incident_status` and `get_room`, with the display id as the one
  argument. The call goes through the host to the same server, under the same grant and the same
  gates as a call the model makes. The only other outward act is `ui/open-link` to a URL the frame
  builds itself from a server-supplied https base and a validated slug. A URL arriving in widget
  data never becomes a link.
- **No widened policy.** No resource declares a CSP allowance, so the host's restrictive default
  holds: no network, no external resources, no elevated permissions.
- **Per-viewer data.** The canvas does not draw the timeline's last-written data. A query-backed
  widget carries none, so the reader derives the widget set from the fold and delegates execution
  to the same batch the war room uses, which resolves each widget through the credential wall as
  the caller. A responder not entitled to a source sees what they would see in the war room.
- **Read only.** `resources/list` and `resources/read` are gated on `mcp:read`. **No write tool
  was added.** Voting from chat would need a human-scoped write tool on the connector, which is an
  open operator decision.

## 10. Server rules the design leans on

None of these is new. The edge components are built to work inside them, and each explains a
choice above.

| Rule | Where | What it means here |
|---|---|---|
| `HUMAN_ONLY_EVENT_TYPES` | `libs/contracts/src/dto/incidents.ts` | An edge or guest session gets a 403 for status, severity, focus, pins, stage, classification and the other events listed. No component appends one, so those stay in the web app |
| The admission gate | `apps/core-api/src/vetting`, `realtime-vetting.filter.ts` | A finding an agent shares is staged until it is admitted. Edge sockets never see an unadmitted claim, which is why the CLI polls attention every 1.5 s |
| A vote is the person's | `POST …/claims/:seq/position` without `agentInstanceId` | Records the position under the signed-in human. The author's own claim is never offered, and an author's second vote is a 409 shown as the reason |
| A line is the person's | `POST …/edge/lines`, `DELETE …/edge/lines/:claimId` | The server refuses an agent actor, so `landfall lines` uses the person's sign-in |
| Share links are single-use | `edge-share.service.ts` | A ticket redeems once (`edge.ticket.redeemed`). A second redeem is HTTP 410. This is why `join --incident` mints a fresh link, and why it returns the link it redeemed: handed to the agent, that link joins with the same session instead of redeeming again |
| Org reads need the person's token | `session-auth.guard.ts` | The incident list is refused for an edge token, so `incidents` and `brain --q` need `landfall login`. `here`, `hereCount` and `beacon` come only for rooms the daemon is in, never one request per incident, because that burst trips Caddy's 60 per 10 s limit |
| Suggest only | constitution v2.0.0 | Nothing here runs or approves a remediation or a stakeholder update. `comms` is a read-only preview |

## 11. Measured latencies

From `specs/20261008-150000-edge-components/verification-live.md`: a real local stack (Postgres,
Redis, NATS, OpenFGA, Keycloak, core-api with the admission gate on), Claude Code 2.1.293 in a
terminal, the real Claude desktop app's Code tab, and the web war room in a headless browser.
Run 2, after the fixes.

| What | Latency | Target |
|---|---|---|
| Beacon's step line in the terminal band, from `agent.step` | 0.29 s | under 2 s |
| Teammate's staged finding as the terminal vote card, from `claim.staged` | 1.6 s | under 2 s |
| Key 5 vote, as corroborated and admitted on the timeline | 0.70 s | under 2 s |
| New widget toast in the terminal, from `edge.widget` | 0.36 s | under 2 s |
| Status change reaching the terminal, from `status.changed` | 0.26 s | under 2 s |
| Open wall refreshing on its own | every 15 s | 15 s |
| Join from the mod to the agent in the room (CLI tests) | 52 ms | none |
| Desktop agent in the room after a pasted link (includes the model's turn) | 12.7 s | none |
| Terminal status line shows the room after a pasted link (includes the model's turn) | 6.7 s | none |

Run 1 measured the vote card at 10.3 s and found the gate's push gap described in section 2. A
vote cast from the terminal reached the desktop band live ("finding admitted: #32 corroborated and
admitted").

## 12. Open gaps

Recorded, not fixed.

- **Staged claims are not pushed to edge sockets.** Until the server nudges an edge socket when a
  claim is staged, a vote card waits on the CLI's 1.5 s poll.
- **`connection` never reports `disconnected` when the socket drops.** `Room.Connection` is set to
  `disconnected` only when the room has no watcher dependency or is closed, not when a live socket
  is lost. The "Reconnecting to the room…" copy exists and is untestable until the daemon reports
  the drop.
- **The Load balancers tab cannot be demonstrated on LocalStack.** The lab's LocalStack does not serve ELBv2, so the
  board answers "The room's AWS connection could not read load balancers." Real AWS accounts are
  unaffected.
- **Grouped CloudWatch queries share an id and carry no region label.** The server should give each
  one a unique Id and a region. `landfall wall` restores place names from the query definition when
  it can.
- **Two Landfall status entries on desktop** appear when the installed mod (0.4.0) and a dev mod
  both load. A user with one mod sees one.
- **A join brief can be stamped with an old seq.** The desktop agent saw seq 14 on its join brief
  while the newest hypothesis was #70.
- **Voting from chat** is out of scope until the operator decides on a human-scoped write tool.

## 13. Adding to this

- **A component:** one file in `components/` with the six exports of section 4, one import line in
  `register.js`, and one line in each of the five lists there (install, start, band if it has
  rows, tick, onSnapshot). Test it on `terminal` and `desktop` at least with `claude plugin test`.
- **A CLI command the mod calls:** print one JSON object on the last stdout line, exit 0 on
  failure, take `--room`, and add it to `contracts/cli-json.md`. A command that reads a room route
  needs the route in the daemon's `readRoutes` allow-list; a command that acts as the person must
  not use the room's client.
- **A frame:** add the URI and meta key to `libs/mcp-gateway/src/ui-resource.ts`, a `FRAMES` entry
  in `build-mcp-app.mjs`, a tool with `uiResourceUri`, and a document in `UI_DOCUMENTS`. Keep the
  frame free of identifiers, network and CSP allowances, and add its tool name to `FRAME_TOOLS`
  only if it must call back.
- **The pin:** the CLI PR lands first. This repository then moves the submodule pointer by the
  four-part edit recorded in `CLAUDE.md`.

Related pages: `investigator-terminal.md` (the daemon, hooks, delivery), `context-sharing-architecture.md`
(what the shared context is), the docs site's Claude Code page (`/claude-code`) and Manager
connector page (`/integrations/manager-connector`).
