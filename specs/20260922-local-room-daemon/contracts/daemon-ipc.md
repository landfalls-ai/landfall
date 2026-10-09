# Contract: `landfall daemon` local IPC

**Feature**: `20260922-local-room-daemon`. Applies to FR-001 to FR-006, FR-009 to FR-011, FR-013 to
FR-015.

## Transport

Unix domain socket at `<runtimeDir>/daemon.sock`, where `runtimeDir` is
`hooks.runtimeDir` today (`$XDG_RUNTIME_DIR/landfall`, else `~/.local/state/landfall/run`). One
socket per user per machine. Mode 0600, directory 0700. Length-checked at construction against
`maxSocketPathLen` as the hook sockets are.

Framing is the existing hook socket framing: one JSON object per line, request then response,
one request per connection for the short verbs; the `subscribe` verb keeps the connection open and
streams one JSON object per line. Every response carries `ok` and `v`.

`v` is `SocketProtocolVersion` 2 on the daemon socket. Requests carry no version today
(`SocketRequest`, `socket.go:217-220`) and a hook process only ever scans
`<runtimeDir>/<workspaceKey>/*.sock`, so the compatibility rule is not a version check but a
**second socket**: `serve` in daemon mode still binds its per-pid v1 socket and answers
`status`/`peek`/`consume` there by proxying to the daemon for the workspace's terminal reader. A
hook or `landfall status` from the same binary uses the daemon socket directly (since v0.8.7,
`internal/hooks/daemonquery.go`: the daemon's answer per room, merged per incident with any
per-pid answer, which contributes attention only, or stands alone for a `serve` running without
the daemon); one from an older binary (mid-upgrade, unsupported but harmless) still gets a correct
answer from the per-pid socket.

## Verbs

| verb | who calls it | request | response |
|---|---|---|---|
| `attach` | `landfall serve` after redeeming a link, the panel, a push host | `{room:{baseUrl,slug,incidentId,token,humanActorId}, reader:{name,kind,host,workspaceKey}, fingerprints?}` | `{roomKey, reader:{name,cursor}, frame, connection}`; opens the room if absent, else attaches |
| `detach` | reader on exit | `{roomKey, reader}` | `{ok}`; starts the idle clock when it was the last |
| `frame` | agent reader (`get_brief`) | `{roomKey}` | `{frame}` (cached, refreshed if older than 30 s) |
| `delta` | agent reader (tool-result flush, `get_updates`) | `{roomKey, reader}` | `{items:[…untold, addressed first], toSeq}`; advances that reader's cursor to `toSeq` |
| `peek` | hook process, status line, panel | `{workspaceKey}` or `{roomKey, reader}` | `{rooms:[{roomKey, incidentId, count, dropped, held, digest:[…], attention, connection}]}`; never advances anything |
| `consume` | hook process after it delivered | `{roomKey, reader:"terminal:<workspaceKey>", upTo}` | `{cursor}`; advances only that terminal reader |
| `status` | `landfall status`, panel | `{workspaceKey}` | `{line, rooms:[{incidentId, untold, held, votesAwaited, connection}]}` |
| `share` | agent reader (`share_with_room`) | `{roomKey, reader, text, refs, widget, kind, sourceQueryFailed}` | `{id, redacted, held:false}` or `{id, held:true, matched:[…]}` |
| `held` | person command, panel | `{roomKey?}` | `{items:[HeldShare]}` |
| `allow-cwd` | person command only | `{roomKey}` | `{released:n}`; refused with `error` if the caller is an agent reader (the verb is not registered on the MCP surface at all) |
| `rooms` | person command, harness, panel | `{}` | `{rooms:[{roomKey, incidentId, connection, readers:[{name,kind,host,cursor,connected}]}]}` (FR-015) |
| `subscribe` | panel, push host | `{roomKey, reader}` | stream of `{seq, event}` for substantive events; the reader's cursor is advanced only by an explicit `consume`/`delta` from that reader. This is the one long-lived connection the protocol has; `serveConn`'s one-request-per-connection rule stays for every other verb (research R10) |
| `doorbell` | internal | — | the daemon writes `<cwd>/…/room_events` for every workspace with a terminal reader, as `hooks.Doorbell` does today |

## Who may advance which cursor

| caller kind | may advance |
|---|---|
| agent | its own reader only (`delta`, `consume` with its own name) |
| terminal (hook process) | `terminal:<workspaceKey>` only |
| panel | `panel` only |
| person command | none (reads and releases holds) |

A `consume` naming a reader of a different kind than the caller's socket credentials imply is
refused. Caller kind is taken from the `reader.kind` presented at `attach` and bound to the
connection; hook processes present `kind:"terminal"` and are not attached, they only `peek`/`consume`.

## Errors

`{ok:false, v, error:"<one line>"}`. Every error is a sentence a person can read in a status line.
A room the daemon cannot reach answers `connection:"disconnected"` with the last known counts,
never an empty list (FR-014).

## What does not change

The MCP tool surface `landfall serve` presents (`join_war_room`, `get_brief`, `get_updates`,
`read_timeline`, `search_context`, `share_with_room`, `propose_action`, `upload_artifact`,
`read_artifact`, `get_signal_catalog`, `query_signals`, `describe_widget_types`, …) keeps every name,
input and output (FR-004). The Edge Minimum-tier fixture
(`apps/edge/test/fixtures/minimum-tier-tool-surface.json`) must still match at the new pin.
