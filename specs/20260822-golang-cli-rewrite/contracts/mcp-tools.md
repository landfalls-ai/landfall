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
| `initialize` | → `{protocolVersion: "2024-11-05", capabilities: {tools: {}}, serverInfo, instructions?}` — `instructions` carries the fixed `EDGE_AGENT_INSTRUCTIONS` text (no incident data), which is how the MCP client folds delivery-timing/room-behavior guidance into the model's context on connect. The key is **omitted entirely** when no instructions are supplied (`...(instructions ? {instructions} : {})`), never emitted as `null`/`""` |
| `notifications/initialized` / `initialized` | no response written |
| `ping` | → `{}` |
| `tools/list` | → `{tools: [{name, description, inputSchema}, ...]}` |
| `tools/call` | dispatch by name; unknown name → JSON-RPC error `-32602`; **a thrown/erroring handler → a successful result `{content:[{type:"text", text:"error: ..."}], isError:true}`, NOT a JSON-RPC error** |
| anything else | `-32601`, or `null` if it's a notification (no `id`) |
| non-`2.0` envelope | `-32600` |

`serverInfo.version` MUST be wired to the real build version (Go: `-ldflags -X`), not a
hardcoded literal — inventory.md §E.5 notes today's literal is already 3 minor versions stale.
**Verified**: `bin/landfall.mjs:487` passes `{name:'landfall', version:'0.2.0'}` while
`package.json` is at `0.5.0`. (`mcp.mjs`'s own fallback default, used only when no `serverInfo`
is supplied at all, is a *different* literal, `0.1.0` — don't port that as the real version
either.) `serverInfo.name` stays `"landfall"`.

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

Verified against `src/tools.mjs`'s `narrated()` (v0.5.0+, commit `a5f8399`), lines 512–540.

0. `requireClient()` — if the session has no client, **throw**
   `not connected — call join_war_room with a Landfall agent share link first`. This is the
   first thing the wrapper does, before the heartbeat; it surfaces to the caller through
   `tools/call`'s `isError:true` result path above, not as a JSON-RPC error.
1. `client.Heartbeat(narrateDoing(name, args))` — best-effort, errors swallowed
2. `contributionFor(name, args)` → if non-nil, `client.Contribute(kind, body)` — best-effort
3. If contribution kind is `query`, mark divergence dirty, fire background refresh
4. Run the actual handler
5. `flushPending()` — local queue non-empty is a **trigger only**; fetch+render the server's
   classified delta, never the raw local events
6. `flushVoteRequests()` — **force-refreshes attention** first: `if attentionDirty ||
   attention == nil { await refreshAttention() }`. Marks each announced key as notified only
   *after* the block is in hand, so a failed read cannot silently consume the announcement.
   Never throws; returns `""` on any error.
7. `flushDivergenceNudge()` — **deliberately does NOT refresh.** It reads whatever the two
   background triggers (step 3, and a claim/context arrival in `enqueueEvent`) last landed.
   This asymmetry with step 6 is intentional: forcing a synchronous divergence fetch on every
   tool call would add latency to the fast path. Do not "make it consistent" with step 6.
8. Compose, in this order: `voteRequests + divergenceNudge + result + delta`.

   Concretely, matching the source's own nesting:
   ```
   body      = delta ? result + "\n\n" + delta : result
   withNudge = nudge ? nudge  + "\n\n" + body  : body
   final     = asked ? asked  + "\n\n" + withNudge : withNudge
   ```
   An "answer this" ask outranks a soft nudge, which outranks the result, which outranks the
   digest. **Note**: the nudge precedes the result — an earlier draft of this contract wrote
   the formula as `voteRequests + result + divergenceNudge + delta`, which contradicted that
   ranking and does not match the source.

## Session concurrency (attention/divergence coalescing)

See data-model.md's Bridge Session entity — a `generation` counter **plus** a shared future,
not a bare `singleflight.Group` and not a bare counter. Four properties, all verified against
the current implementation: (1) only the current in-flight read may write the snapshot;
(2) a concurrent caller joins the in-flight read rather than issuing another; (3) the dirty
flag is cleared on entry, not on success; (4) a read that misses its 150ms budget is abandoned
— re-dirtying at abandon time, but writing nothing when it later lands. The generation counter
must bump on **every** invalidation, including `joinWarRoom`'s room-switch reset, not only on
read starts. Full reasoning and the two corrections in data-model.md.
