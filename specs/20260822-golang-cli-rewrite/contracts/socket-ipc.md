# Contract: Local hook-socket IPC

Source: inventory.md §3. A hook is a separate short-lived process and cannot read `serve`'s
in-memory session state directly; a state file makes "what has this session consumed" a
snapshot race. The socket gives it one correct, synchronous answer.

## Transport

Unix domain socket (`net.Listen("unix", path)` / `net.Dial("unix", path)`). One
newline-delimited JSON request, one newline-delimited JSON response, **per connection**.
Timeouts: 250ms client-side, 1000ms server-side (`net.Conn.SetDeadline`).

Windows named pipes are explicitly out of scope for this rewrite (spec FR-012) —
no build-tagged `go-winio` path is required.

## Location

`$XDG_RUNTIME_DIR/landfall/<key>/<pid>.sock` (or `~/.local/state/landfall/run/<key>/` if
unset), where `<key> = sha256(realpath(cwd)).hex[:16]`.

**This hash MUST be byte-identical to the current Node implementation's output for the same
input** (spec FR-007) — during the transition, a Go `landfall hooks stop` must find a Node
`landfall serve`'s socket and vice versa. `filepath.EvalSymlinks` is the Go equivalent of
`realpathSync`; on failure, hash the raw input exactly as today (don't "improve" the fallback).

One socket per `serve` process (two agent windows on one repo are two cursors, not one).
Bind resilience: 3 attempts on `EADDRINUSE` — probe the existing node by connecting (alive →
next name `<pid>-<n>.sock`; dead → unlink and rebind). Binding failure is non-fatal — `serve`
must still serve MCP even if the socket can't bind.

## Access control

The **0700 directory is the entire access-control story** — some BSD-derived kernels
(including macOS) ignore permission bits on the socket node itself, and there's no portable
peer-credential check across platforms without extra work. `os.MkdirAll(dir, 0o700)` then an
explicit `os.Chmod(dir, 0o700)` for a pre-existing directory (MkdirAll's mode only applies to
directories it creates). The socket file is also chmod 0600, belt-and-braces. No network
listener, no port, ever.

*Optional improvement, not required for parity*: Go can check `SO_PEERCRED`
(`syscall.GetsockoptUcred` on Linux, `LOCAL_PEERCRED` on macOS) where Node could not — a
strictly-better boundary if added, but a separate decision from this port.

## Verbs (exactly three — no fourth, ever)

| verb | request | response |
|---|---|---|
| `status` | `{op:"status"}` | `{ok, v, pid, incidentId, slug, connected, cursor, pending, dropped, votesAwaited, divergence?}` |
| `peek` | `{op:"peek"}` | `{ok, v, pid, incidentId, count, dropped, cursor, maxSeq, digest: []string, attention}` |
| `consume` | `{op:"consume", upTo:number}` | `{ok, v, pid, cursor}`; non-numeric `upTo` → `{ok:false, error}` |

**There is deliberately no verb that writes to the room, posts a finding, or returns the
session token — this socket must never become a second way to ACT in a war room, only to ask
about one.** Any future feature (including the background bridge) that needs a hook to *act*
follows the existing `pre-tool-use`→`declared-intent` precedent instead: resolve its own
credential, POST directly, never reuse this socket for a write.

`SOCKET_PROTOCOL_VERSION = 1`. Fields have been added additively without a version bump before
(`attention`, `incidentId`, `votesAwaited`, `divergence`) — preserve both the forward and
backward reading behavior for each, don't require every field on every client.
