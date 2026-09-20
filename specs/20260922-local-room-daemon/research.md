# Research: Local Room Daemon for Real-Time Context Sharing

**Feature**: `20260922-local-room-daemon` | **Date**: 2026-09-21

Every decision below was checked against the live source named beside it, not against prose in
`CLAUDE.md` or `EDGE_AGENT_INTEGRATION.md`. Where a claim is about behaviour, the measurement that
produced it is named (the investigator-terminal harness, landfall #2250, runs of 2026-09-20/21).

## R1. Where the daemon lives: the Go CLI, as `landfall daemon`

**Decision**: the room daemon is a subcommand of the existing `landfall` binary
(`landfalls-ai/landfall-cli`, Go), started on demand by `landfall serve` and exiting on its own a
bounded time after its last reader detaches. It is not a new install and not a LaunchAgent.

**Rationale**:
- The measured problems are in the Minimum tier: a person who `brew install`ed the CLI and pasted a
  link into Claude Code. That person has no Electron, no `.pkg`, no MDM. A fix that only reaches
  `apps/edge` users (macOS, signed pkg, launchd) misses the population the harness measured.
- Everything the daemon needs already exists in the CLI as packages with tests: the Socket.IO room
  connection (`internal/realtime/client.go`, zishang520 engine.io/socket.io clients), the
  per-room queue and cursor (`internal/session/session.go`: `EnqueueEvent`, `AdvanceCursor`,
  `ConsumeUpTo`, and since v0.7.9 `PendingForHuman`), the local Unix-socket request/response
  protocol with a version field (`internal/hooks/socket.go`: `SocketProtocolVersion`,
  `HandleSocketRequest`, `SendToSocket`, `QueryHookSockets`), the durable outbound spool with
  redaction (`internal/spool`), the bridge worker that publishes and classifies (`internal/bridge`),
  presence heartbeat (`internal/cli/serve.go` `beat`), and the plumbing/substantive rule
  (`internal/realtime/plumbing.go`, v0.7.7). The daemon is a re-homing of these into one long-lived
  process, not new plumbing.
- Constitution VI's distribution exception already covers the CLI repository (feature 050); a
  subcommand in the same binary is the same artifact. No new repository, no service extracted.
- `apps/edge`'s daemon (`apps/edge/src/daemon/main.ts`) is one launchd-supervised process per user
  session with its own control-plane connection (`control-plane/live-room.ts`, `socket-io.ts`) and
  its own IPC (`ipc/server.ts`, contract `panel-daemon-ipc.md`). It is the Default/Full tier's home
  and must keep working unchanged (Edge spec FR-032, `contracts/minimum-tier-mcp.md`: the Minimum
  tier is the CLI, unmodified in *surface*). It becomes a **reader** of the CLI daemon's room in
  Phase 3 (US5), so the panel shows the same untold count (FR-012) without a second room owner.

**Alternatives considered**:
- *Make `apps/edge`'s daemon the room owner and have `landfall serve` connect to it.* Rejected:
  macOS-only, requires the pkg install, and inverts the tier model (the Minimum tier would depend on
  the Default tier's process). Also Node-on-Electron for a brew user is exactly what feature 050
  extracted the CLI to avoid.
- *Keep per-process serve and fix the cursor inside it (v0.7.9's `PendingForHuman`).* Shipped as a
  stopgap; it fixes the status count but cannot give a helper its own cursor (the CLI cannot tell a
  subagent's tool call from the main session's: same MCP client, same stdio), cannot dedupe presence
  or realtime connections across windows, and leaves hooks probing per-pid sockets.
- *A LaunchAgent-supervised daemon like `apps/edge`.* Rejected for the CLI: `brew` users have no
  installer step to register one, and a daemon that must be "started" is a new thing to manage
  (spec FR-005). On-demand spawn with idle exit needs no supervisor; a crash is recovered by the
  next `serve` respawning it (FR-013's resume-from-cursor makes that safe).
- *OSS daemon/IPC frameworks* (gRPC over UDS, NATS embedded, D-Bus): evaluated for Principle I. The
  existing protocol is one JSON object per line over a Unix socket with a version field, already
  spoken by three hosts' hook processes and by `landfall status`; a framework would add a dependency
  to a static binary and a second wire format for the same messages. Reuse wins. (gRPC stays the
  documented path if the protocol ever needs streaming beyond the doorbell.)

## R2. Consumer identity: how the daemon tells readers apart

**Decision**: a reader registers with a `name` (stable, human-readable, unique per room per
machine) and a `kind`. `landfall serve` derives its name from its host and workspace:
`<host>:<workspaceKey>:<pid>` for an agent session (host from the MCP `initialize` clientInfo when
present, else `LANDFALL_AGENT_LABEL`, else `agent`), `terminal:<workspaceKey>` for the person's own
terminal (the reader the hooks and status line advance), `panel` for the Edge desktop panel. A
helper (a Claude Code fork) that shares its parent's MCP connection is **not** a separate reader,
and the daemon cannot make it one: it is the same stdio client. The spec's US1 is met differently,
see R3.

**Rationale**: `internal/hooks/socket.go` already keys sockets by `WorkspaceKey(cwd)` and names them
by pid; the MCP `initialize` handshake already carries `clientInfo.name` (`internal/mcp`). Nothing
new has to be invented to name a reader; the names only have to be stable across a daemon restart,
which `<host>:<workspaceKey>` is and a pid is not (hence the pid is a suffix for uniqueness, and the
cursor is kept under the stable prefix, R6).

**Alternatives considered**: a UUID per reader (stable across nothing; a restarted `serve` would
start from zero); the MCP session id (not exposed to a stdio server by every host).

## R3. Two cursors per room, not one per process: what "told" means

**Decision**: the daemon keeps, per room, (a) one **model cursor per agent reader** (what that MCP
connection has been handed in a tool result or a hook injection), and (b) one **person cursor per
terminal reader** (what has been put in front of the person: a hook injection into *that
terminal's* session, or the person asking and being answered). A tool call made by a helper that
shares its parent's connection advances the parent's model cursor (unavoidable, same client) but
**never** the person cursor, because the person cursor moves only on hook delivery or on the
`landfall status`/panel surfaces confirming a render. This is v0.7.9's `PendingForHuman`
generalised: it lives in the daemon, survives `serve` restarts, and is shared by every surface.

**Rationale**: the harness showed the shared model cursor emptying while the person was told
nothing (run `terminal-1789938488667`). The person cursor is the fix the spec asks for in US1; it
is what the status line, the OS notification and the prompt hook read. The Stop hook keeps reading
the *model* cursor of the session it runs in: it protects the conclusion the model is making, and
re-blocking on items that model already read would be the interruption the v0.7.7 filter removed.

**Alternatives considered**: making the fork a distinct reader (impossible from the CLI's side, R2);
advancing the person cursor when the model *narrates* an item to the person (not observable by the
CLI without reading the host's transcript, which is host-specific and off-limits).

## R4. Working-directory rule: hold, tell, allow

**Decision**: the daemon holds any share whose text matches a **workspace fingerprint set** the
`serve` front end computes at join from its cwd: relative paths of tracked files (`git ls-files`,
capped), the short and long hashes of the last 50 commits, and the repository's directory name.
A held share is kept in the spool in a new `held` state; the person is told once per room in one
line through the same channels the hooks use (`landfall status` shows `1 held`, the next prompt
digest carries one line with the count and the allow command); `landfall allow-cwd [--room <id>]`
(a person command, never an MCP tool) releases the hold for that room and republishes. Redaction
(`internal/spool.Redact`) stays exactly where it is: before the entry touches disk.

**Rationale**: instructions did not stop the helper from reading and sharing the repository in any
of five runs. The fingerprint match is cheap, local and explainable (the held line names what
matched). A false hold costs one line and one command; a false pass is the failure. Erring toward
holding is the spec's stated assumption.

**Alternatives considered**: a model-based classifier (no model in the CLI, spec D5 of the bridge
feature; also the wrong trust direction); blocking the agent's `Read`/`Bash` on cwd via the
`PreToolUse` hook (that is the Edge Default tier's gate, host-specific, and it would stop the person's
own work, not the share).

## R5. Passive surfaces from one source

**Decision**: the daemon owns the three passive surfaces. `landfall status` asks the daemon for the
terminal reader's untold count (one socket call, no per-pid probing); the daemon emits the OS
notification for an addressed message (v0.7.9's `notifier`, moved); the Edge panel reads the same
`status` verb (Phase 3). The doorbell file the `FileChanged` hook watches is written by the daemon,
one per workspace that has a terminal reader.

**Rationale**: three surfaces computing three views is what let them disagree. One verb, one
number.

## R6. Persistence and restart

**Decision**: reader cursors and held shares are written to `<runtimeDir>/daemon/state.json`
(0600) on every change; the spool keeps its existing on-disk format. On start the daemon reloads
cursors and, for each room with a persisted reader, rejoins and replays from the lowest cursor via
the existing `GET …/edge/context/delta` (`session.FlushPending` path). A silent reader's cursor is
kept for one hour, then forgotten.

**Rationale**: spec FR-013/FR-014 and SC-007. The delta endpoint is idempotent by cursor, so a
replay after a crash delivers nothing twice as long as the cursor was written before the delivery
was handed over, which is the existing "consume after deliver" discipline (`stop.go` header).

## R7. Lifecycle: on demand, idle exit, single instance

**Decision**: `landfall serve` connects to `<runtimeDir>/daemon.sock`; if absent it spawns
`landfall daemon` detached (setsid, stdio to `<runtimeDir>/daemon.log`) and retries for two seconds;
if still absent it runs today's in-process path and logs one line (FR-006). The daemon takes a
`flock` on `daemon.lock` so two racing spawns yield one daemon. It exits 60 s after its last reader
detaches and its spool is empty.

**Rationale**: no supervisor to install (R1), no orphan when nobody is in a room, and the person
never runs anything. `apps/edge/src/daemon/single-instance.ts` does the same lock for its own
daemon; the pattern is proven here.

## R8. What the person's host can and cannot do (measured)

- Claude Code re-runs a `statusLine` command only on conversation events unless
  `refreshInterval` is set (docs; measured 2026-09-21: frozen for three minutes without it, live with
  it). v0.7.8 writes the interval. The daemon's status verb must answer in well under that interval.
- Nothing can push into an idle Claude Code session; the prompt hook is the earliest moment. The
  daemon changes what that moment delivers (the person's untold items, addressed first), not when.
- MCP resource subscriptions (`notifications/resources/updated`) exist in the protocol and are the
  documented push path (`EDGE_AGENT_INTEGRATION.md` §8.2); no host tested turns them into a model
  turn today. The daemon exposes the same untold set as a resource so a host that does can consume
  it, and the delivery accounting (R3) already prevents a double delivery.

## R9. Measurement

The investigator-terminal harness (`libs/diagnosis-agent/local-harness/terminal/`) already records
every number in the spec's success criteria from the Claude Code transcript and the pane. Two
additions are needed for this feature and are in scope: the `busy` script gains an optional step
that starts a continuously reading helper (so SC-001 can be measured on purpose rather than by
luck), and the ledger reads the daemon's `rooms` verb to record reader names and cursors per run.
