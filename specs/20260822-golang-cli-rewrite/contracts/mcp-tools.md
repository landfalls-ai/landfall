# Contract: MCP server (stdio JSON-RPC)

Source: inventory.md §2. This is the surface the bridge worker feature
(specs/20260822-092836-warroom-background-bridge/) will later build on — hold it exact.

## Transport

Newline-delimited JSON-RPC 2.0 over stdio. **Not** `Content-Length` framing. Read stdin,
split on `\n`, parse each line (silently skip unparseable lines), write
`json.Marshal(res) + "\n"` to stdout.

## Methods

| Method | Behavior |
|---|---|
| `initialize` | → `{protocolVersion: "2024-11-05", capabilities: {tools: {}}, serverInfo, instructions}` — `instructions` carries the fixed `EDGE_AGENT_INSTRUCTIONS` text (no incident data), which is how the MCP client folds delivery-timing/room-behavior guidance into the model's context on connect |
| `notifications/initialized` / `initialized` | no response written |
| `ping` | → `{}` |
| `tools/list` | → `{tools: [{name, description, inputSchema}, ...]}` |
| `tools/call` | dispatch by name; unknown name → JSON-RPC error `-32602`; **a thrown/erroring handler → a successful result `{content:[{type:"text", text:"error: ..."}], isError:true}`, NOT a JSON-RPC error** |
| anything else | `-32601`, or `null` if it's a notification (no `id`) |
| non-`2.0` envelope | `-32600` |

`serverInfo.version` MUST be wired to the real build version (Go: `-ldflags -X`), not a
hardcoded literal — inventory.md §E.5 notes today's literal is already 3 minor versions stale.

## Tool set (15 names, 14 wrapped in the narration wrapper)

`join_war_room` (unwrapped — session control, not a room-write), `get_updates`, `get_brief`,
`read_timeline`, `search_context`, `post_finding`, `note`, `post_widget`, `upload_artifact`,
`propose_action`, `flag_context`, `corroborate_claim`, `contest_claim`, `stage_claim`,
`record_activity`.

**Per spec FR-013 note carried from the bridge feature's own senior review**: if/when the
bridge-worker feature narrows this surface for the *main investigating agent*, `join_war_room`
stays, `propose_action` must not be silently auto-classifiable from free text (approval-gated),
and `upload_artifact` doesn't fit a text-only hand-off. Not this feature's concern to resolve —
recorded here only so the contract this feature ships is the one that feature builds on.

## The wrapper (per-call order, load-bearing)

1. `client.Heartbeat(narrateDoing(name, args))` — best-effort, errors swallowed
2. `contributionFor(name, args)` → if non-nil, `client.Contribute(kind, body)` — best-effort
3. If contribution kind is `query`, mark divergence dirty, fire background refresh
4. Run the actual handler
5. `flushPending()` — local queue non-empty is a **trigger only**; fetch+render the server's
   classified delta, never the raw local events
6. `flushVoteRequests()`
7. `flushDivergenceNudge()`
8. Compose, in this order: `voteRequests + result + divergenceNudge + delta` (an "answer this"
   ask outranks a soft nudge, which outranks the result, which outranks the digest)

## Session concurrency (attention/divergence coalescing)

See data-model.md's Bridge Session entity — an explicit `generation` counter, not a bare
`singleflight.Group`. Two properties, both tested against the current implementation and both
required here: (1) only the current in-flight read may write the snapshot; (2) an abandoned
150ms-budgeted read must not re-dirty the snapshot its successor now owns.
