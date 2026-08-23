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
unset), where `<key>` is the **first 16 characters of the lowercase hex digest** of
`sha256(realpath(cwd))` — i.e. 8 bytes rendered as 16 hex chars, *not* 16 raw bytes. In Go:
`hex.EncodeToString(h[:])[:16]`, never `hex.EncodeToString(h[:8])`-by-accident-of-a-different
slice. Verified against `src/hooks/socket.mjs:58-66`
(`createHash('sha256').update(real).digest('hex').slice(0, 16)`).

**This hash MUST be byte-identical to the current Node implementation's output for the same
input** (spec FR-007) — during the transition, a Go `landfall hooks stop` must find a Node
`landfall serve`'s socket and vice versa. `filepath.EvalSymlinks` is the Go equivalent of
`realpathSync`; on failure, hash the raw input exactly as today (don't "improve" the fallback).
Note the Node fallback hashes `String(cwd)` **unmodified** — no cleaning, no `filepath.Clean`,
no trailing-separator normalization. A Go port that calls `filepath.Clean` in the fallback path
will diverge on exactly the inputs the fallback exists for.

One socket per `serve` process (two agent windows on one repo are two cursors, not one).
Bind resilience: 3 attempts on `EADDRINUSE` — probe the existing node by connecting (alive →
next name `<pid>-<n>.sock`; dead → unlink and rebind). Binding failure is non-fatal — `serve`
must still serve MCP even if the socket can't bind.

### `sun_path` length limit (not in the original inventory — found during senior review)

A Unix-domain socket path is capped by `sockaddr_un.sun_path`: **104 bytes on macOS/BSD**, 108
on Linux. This is a real, hit-in-practice limit here, not a theoretical one: running the
current Node suite on macOS with the default `$TMPDIR` (`/var/folders/<…>/T/`) produces test
socket paths of ~112 bytes and **14 of the 358 tests fail** as a result — see plan.md's Testing
section. The same limit applies verbatim to Go's `net.Listen("unix", path)`.

Two consequences the port must handle:

- Over-length bind fails with `EINVAL` (`invalid argument`), **not** `EADDRINUSE`. The
  3-attempt retry above only handles `EADDRINUSE`; every other error takes the
  log-and-return-nil branch, which is correct (binding failure is non-fatal) but means an
  over-long `$XDG_RUNTIME_DIR` silently disables lifecycle hooks. The log line must name the
  real error so it is diagnosable.
- The path budget is fixed by the layout: `<base>/landfall/<16-char key>/<pid>.sock` costs
  ~35 bytes beyond `<base>`, so `$XDG_RUNTIME_DIR` (or `$HOME`) longer than ~69 bytes cannot
  bind on macOS. Do not "fix" this by shortening the key or changing the layout — both are
  pinned by FR-007's cross-implementation discovery requirement.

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
| `consume` | `{op:"consume", upTo:number}` | `{ok, v, pid, cursor}`; non-numeric `upTo` → `{ok:false, v, error:"consume requires a numeric upTo"}` |
| *(anything else, including a malformed/unparseable line)* | — | `{ok:false, v, error:"unknown op: <op or (none)>"}` — the default branch, no `pid` field |

### Three behaviors the verb table alone does not carry

1. **`peek` is not pure.** The socket server's entry point is `answerSocketRequest`, which for
   `op === "peek"` — and only for `peek` — first `await`s `session.settleAttention()`
   (best-effort, errors swallowed) before delegating to the synchronous handler. This is the
   whole point of the #252 fix: without it, a Stop hook concludes against whatever attention
   snapshot the session last happened to hold, and an agent whose last tool call predated a
   quarantine concludes blocker-free — precisely the failure the Stop tier exists to prevent.
   A session that offers no `settleAttention` (a bare client / legacy shape) is answered
   synchronously, exactly as before. **Do not port `handleSocketRequest` alone and call the
   contract satisfied.** The synchronous/async split is deliberate: keeping the handler I/O-free
   is what makes the protocol testable without a socket, a serve process, or a war room — keep
   that seam in Go too.
2. **A handler panic/error becomes a response, not a dropped connection**:
   `{ok:false, v, error:<message>}`.
3. **The client fans out and filters.** `queryHookSockets` sends the *same* request to **every**
   socket in the workspace concurrently, silently drops any that error or time out (a crashed
   session's leftover node far more often than a live one), and keeps only answers where
   `response.ok === true`, each tagged with its `socketPath` so a follow-up `consume` reaches
   the right session. A hook **unions** across sockets: over-reporting a sibling window is
   recoverable, under-reporting is the bug this feature exists to prevent.

**There is deliberately no verb that writes to the room, posts a finding, or returns the
session token — this socket must never become a second way to ACT in a war room, only to ask
about one.** Any future feature (including the background bridge) that needs a hook to *act*
follows the existing `pre-tool-use`→`declared-intent` precedent instead: resolve its own
credential, POST directly, never reuse this socket for a write.

`SOCKET_PROTOCOL_VERSION = 1`. Fields have been added additively without a version bump before
(`attention`, `incidentId`, `votesAwaited`, `divergence`) — preserve both the forward and
backward reading behavior for each, don't require every field on every client.
