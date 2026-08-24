# Go Re-grounding: Background War-Room Bridge research vs. landfall-cli v0.6.1

**Status**: senior design review pass (constitution v1.3.0 §4.5), 2026-08-24. The prior
research (`pre-spec-research.md`, `research.md`) was written against the Node CLI
(v0.4.2/v0.5.0). The CLI has since been completely rewritten in Go (Cobra + Viper),
shipped as v0.6.1, and **the entire Node implementation was deleted** (`src/`, `test/`,
`bin/landfall.mjs`). Every `.mjs` citation in both prior documents — ~51 in the memo, ~18
in the review — is dead at HEAD. This document re-verifies every load-bearing mechanism
claim against the live Go source at `external/landfall-cli` (submodule HEAD `5e698b4`,
v0.6.1), which **was actually read for this pass** — every Go `file:line` below was opened.

Where this file disagrees with `research.md`, this file wins.

---

## Verdict table

| Decision | Verdict | One line |
|---|---|---|
| R1 — single hand-off publish tool | **PRESERVED** (mechanism basis re-cited; two behavior changes noted) | `narrated()` survives as `internal/tools/wrapper.go`; but the flush is now a server-classified delta (no `FLUSH_MAX`), and a **third piggyback tier (divergence nudge) exists that the research never saw** |
| R2 — worker inside `landfall serve` | **PRESERVED as decision; its key "correction" is now WRONG** | `serve` at v0.6.1 has **no live realtime watch** — the watcher is a stub (`noopWatcher`); `internal/realtime` exists but is unwired |
| R3 — two identities / quorum inflation | **PRESERVED** | `Join` still mints a server-issued `agentInstanceId`; `voterKey`/`meetsCorroborationQuorum` unchanged in the monorepo |
| R4 — transcript tailing fenced, previewed | **PRESERVED** | Honest limit verbatim in Go; Claude-Code-only concern now sharper because Go hooks are multi-host |
| R5 — classification location UNRESOLVED | **PRESERVED, one option strengthened** | Still no model anywhere in the CLI; but the Go flush path is *already* server-side classification (`GetContextDelta`), a live precedent for option (a) |
| R6 — Stop stays, bridge must not discharge it | **PRESERVED** | peek → block → consume, `stop_hook_active`, `(incident, seq)` dedupe all re-verified in Go; the US1 contradiction stands |
| R7 — `PostToolUse` trigger tier | **PRESERVED, re-scoped** | `HookEvents` is now `internal/hooks/spec.go` (4 events, no PostToolUse); "not zero-setup" holds; a new entry must now also declare **hosts** and an output protocol |
| R8 — durable encrypted queue, nothing implements it | **PRESERVED** | Confirmed: no spool/queue/idempotency-key code anywhere in the Go tree; the doorbell explicitly rejected being a spool |
| R9 — presence continuity | **PRESERVED, refined** | A 15s background heartbeat (`beat()`) already keeps the tile *alive* independent of tool calls; what R1 loses is the descriptive per-action "doing" line, not liveness |
| R10 — two-PR repo split | **PRESERVED** | All CLI-side work is now Go work; the module map below replaces the memo's `.mjs` map |

---

## Per-claim re-verification

Format: old Node citation → live Go citation (opened and read) → verdict.

### 1. The `narrated()` wrapper

- Node `src/tools.mjs:432-450` → **`internal/tools/wrapper.go:44-110`** (`(*bridge).narrated`) — **SAME shape, one addition**. Per call, in order: fail-closed client check (`:48-51`), presence heartbeat via `narrate.NarrateDoing` (`:53-55`), optional durable `Contribute` (`:59-71`), handler (`:74`), **append** `flushPending` (`:83, :98-100`), **prepend** `flushVoteRequests` (`:89, :105-107`).
- **CHANGED — new third tier**: a **divergence nudge** (`wrapper.go:91-94, :101-103, :141-152`), prepended after a vote request but before the result — "an invitation to reconsider, not 'answer this'". Backed by a second coalesced snapshot on the session (`internal/session/session.go:104, :420-447`) refreshed on claim/context-event arrival and on the agent's own `query` contribution (`wrapper.go:67-70`, `session.go:250-258`). The prior research never saw this tier. FR-002's "no room events, digests, or vote requests" must be extended to enumerate divergence nudges too, and R1's worker inherits divergence participation along with vetting.
- Incidental: the Go port's own comment (`wrapper.go:3-4`) says the final Node `narrated()` lived at `tools.mjs:512-544`, i.e. the research's `:432-450` was already line-skewed against the last Node release. Moot now, recorded for honesty.

### 2. `FLUSH_MAX = 5`

- Node `tools.mjs:349` → **GONE. There is no flush cap constant in Go, because the flush content changed.** `flushPending` no longer renders up to 5 raw locally-queued events; the local queue is now **trigger only** and the content is the **server's own classified delta**: `session.go:308-341` (`FlushPending` → `cl.GetContextDelta(ctx, cursor)`), rendered by `narrate.RenderDelta` (`wrapper.go:115-121`). `PendingMax = 50` survives (`session.go:22-25`) with a visible `pendingDropped` overflow counter (`session.go:198-205`).
- Design consequence: the research's context-cost table ("`FLUSH_MAX = 5` per result") is stale. The cost per tool result is now whatever the server's delta renders — the server already decides "addressed to this viewer vs routine plumbing" (`session.go:313-315`). See R5 below: this is a shipped precedent for server-side classification.

### 3. Vote-request prepending

- Node `tools.mjs:400-411, 447-449` → **`wrapper.go:86-89, :105-107`** (prepend) + **`wrapper.go:134-139`** (`flushVoteRequests` force-refreshes only when a room event dirtied the projection — a quiet room costs zero requests) + announced-once registry `session.go:459-477` — **SAME semantics**, now implemented over the generic `snapshot[T]` coalesced read (see New findings).

### 4. Standing-instructions room-sync burden

- Node `tools.mjs:53-80` → **`internal/tools/tools.go:45-80`** (`EdgeAgentInstructions`), delivered through MCP `initialize` `instructions` (`internal/mcp/server.go:45-48, :79-80, :148`; wired at `internal/cli/serve.go:360-364`) — **SAME**, including verbatim the "never mid-turn, unprompted… There is no push into an in-progress turn" paragraph (`tools.go:72-76`) whose citation was version-skewed in the memo. The burden R1 removes (get_updates cadence, publish-verb choice, vetting participation, data minimization) is all still in this text, plus `agents/investigation-dashboard.md` (present at HEAD; frontmatter still omits the four vetting tools — research.md's correction #2 still accurate).

### 5. `contributionFor` returning null for `upload_artifact`

- Node `narrate.mjs` → **`internal/narrate/narrate.go:168-199`** (`ContributionFor`) — **SAME**: `upload_artifact` returns nil (`:192-193`) because its endpoint appends its own `artifact.shared` event. **Sharpened**: all four vetting tools also return nil (`:194-195`) — their endpoints append their own durable events, and a generic contribution "would put an unvetted restatement of a staged claim straight into the feed the staging area exists to keep it out of" (`:160-167`). R1 correction 3 stands: `upload_artifact` carries bytes plus a client-side precheck (5 MiB cap + MIME allow-list, `tools.go:26-43, :374-429`) that a `refs`-riding bridge would have to replicate locally. The fork (explicit tool vs `refs`) is unchanged and still must be decided in the spec.

### 6. `join_war_room` on the main agent surface

- `apps/core-api/src/edge/edge-share.service.ts` `instructionBlock()` → **re-verified in this monorepo at `edge-share.service.ts:43-52`** — still tells the agent to `Call the "landfall" MCP tool join_war_room`, used at `:91`. CLI-side, `join_war_room` is deliberately the one **unwrapped** tool ("session control, not a room-write" — `tools.go:82-84, :112-117`; `session.go:503-552` resets all per-room state and abandons in-flight reads on re-join). **SAME**: R1 correction 1 stands — the surface is `join_war_room` + `share_with_room` + R6's read fork, never literally one tool.

### 7. `landfall serve` process model, hook socket, no-network-listener

- Node `bin/landfall.mjs:401-449` → **`internal/cli/serve.go:284-397`** (`runServe`) — **SAME four roles** (resolve/join, presence+live `liveSession`, hook query socket, stdio MCP), same shutdown order (`serve.go:377-397`), explicitly "NOT a new daemon: nothing to supervise, no PID file, no start/stop command" (`internal/hooks/socket.go:14-17`). §6.1.1 (`EDGE_AGENT_INTEGRATION.md:381`) and the no-network-listener property (`socket.go:31-35`; `EDGE_AGENT_INTEGRATION.md:412`) — **both hold**.
- Socket verb boundary: `status`/`peek`/`consume` only, "deliberately NO verb that writes to the room, posts a finding, or returns the session token" (`socket.go:37-41`, dispatch `:464-508`) — **SAME**. Additive since the Node-era read: `status` now also serves a statusline consumer, and `peek` settles the attention snapshot within `SettleBudget = 150ms` before answering (`socket.go:526-546`, `session.go:27-34, :390-399`).
- The hook-that-acts precedent: `PreToolUse` → declared-intent still resolves its **own** cached credential and POSTs directly, never via the socket, with the rationale written in the file header (`internal/hooks/declare.go:16-23`) — **SAME**. This remains the model for any hook-side write.
- **CHANGED — the biggest finding of this pass**: **the realtime push watch is NOT wired in at v0.6.1.** `serve`'s watcher seam defaults to `noopWatcher` — "no live push, so a joined session finds out what happened at its next `get_updates`" (`serve.go:91-103`, `:219-220`, `:256-258`). The full Socket.IO client exists as `internal/realtime/client.go` (a complete port of `live.mjs`, `/realtime` namespace, `incident.subscribe`/`incident.event`) but a repo-wide grep finds **zero production references** — it lands "with tasks.md T057-T058" of the CLI's own rewrite plan. Until then: the pending queue never fills from push, the doorbell never rings, `FileChanged`/`UserPromptSubmit` staging never triggers from live events, and `flushPending` never fires. **research.md R2's correction ("serve already holds a realtime push watch — the worker's primary inbound feed is that existing watch/queue") is FALSE at HEAD.** See decision forks.

### 8. Other settled-mechanism claims, spot-checked

| Claim | Go citation | Verdict |
|---|---|---|
| Stop hook: peek → block → consume ordering | `internal/hooks/stop.go:13-16` (header), `RunStopHook` `:372-423` (Emit before consume, `:369-371`) | SAME |
| `stop_hook_active` loop guard | `stop.go:296-316` (both spellings + Cursor's `loop_count`) | SAME (multi-host aware) |
| Multi-session dedupe on `(incidentId, seq)` | `stop.go:194-247` (`mergeBlockers`; scope = incident, socket-path fallback) | SAME, hardened (cross-incident collision fixed) |
| #252 second refusal reason (quarantine/contradiction) | `stop.go:28-36, :91-97` | SAME |
| Doorbell: content-free marker, 0→non-empty edge only | `internal/hooks/doorbell.go:4-20` (explicitly rejected being a spool), `serve.go:133-149`, matcher = literal filename `room_events` (`spec.go:55-63`) | SAME |
| `user-prompt-submit` union-of-sources delivery + honest limit ("nothing server-side can push into an idle session") | `internal/hooks/userpromptsubmit.go:9-13` (verbatim), `:15-42` (per-session union) | SAME |
| `HOOK_EVENTS` = 4 events, no PostToolUse; matched registration rationale | `internal/hooks/spec.go:45-86` (`stop`, `file-changed`, `user-prompt-submit`, `pre-tool-use` with `Matcher: "Bash"` — "the cheapest way to add none at all is for the host never to spawn us", `:79-85`) | SAME |
| `supersededHookCommands` upgrade machinery | `spec.go:145-173` (`SupersededHookCommands`) | SAME |
| Plugin manifest registers only the MCP server, no hooks key | `.claude-plugin/plugin.json` (v0.6.1: `mcpServers.landfall` = `${CLAUDE_PLUGIN_ROOT}/bin/landfall serve`; no `hooks`) | SAME — R7's "not zero-setup" holds |
| `join` mints `agentInstanceId` per call, server-issued | `internal/client/client.go:60-63, :196-205` | SAME |
| `GET /events?sinceSeq=` catch-up read | `client.go:321-325` (`GetUpdates`) | SAME |
| `voterKey` distinctness (agents key on `agentInstanceId`) | monorepo `libs/vetting/src/types.ts:584-592` | SAME |
| `meetsCorroborationQuorum` (`supporters >= min && humanSupporters >= 1`) | monorepo `libs/vetting/src/quorum.ts:113-114` | SAME — R3's inflation math unchanged |
| `mcp-investigator.ts` multi-identity precedent | monorepo `libs/diagnosis-agent/local-harness/mcp-investigator.ts` (still spawns the installed `landfall serve`) | SAME |
| No model invoked anywhere in the CLI | repo-wide read of `internal/` — no inference, no LLM client | SAME — R5 constraint holds |
| No durable outbound queue / idempotency keys implemented | grep for spool/queue/idempot across `internal/` — only the doorbell's "NOT a spool" note and install-merge idempotency | SAME — R8 holds |
| Measured Stop-hook ~72-78 ms | UNVERIFIED in Go — those were Node process-spawn numbers; a Go binary spawn is cheaper. Treat as a stale upper-bound estimate | ESTIMATE, stale |

---

## New findings the Node-era research could not have known

1. ~~**The inbound feed does not exist yet (newly hard).**~~ **FIXED 2026-08-24 — this
   finding caused the fix.** It was true and correct at the time of writing: `noopWatcher`
   was the shipped default, so `internal/realtime` — complete and tested — was imported by
   nothing and never ran in v0.6.0 or v0.6.1. `tasks.md` T058 had been marked complete
   anyway, and the CLI's 350+ test suite stayed green because every `serve` test injects its
   own stub watcher and so never observes the default.

   The operator chose to wire it rather than design around it. Done and merged as
   `landfalls-ai/landfall-cli#5`, released as **v0.6.2**: `realtimeWatcher` adapts
   `internal/realtime` to the existing `liveWatcher` seam, the default flips to it, and the
   built binary now links 25 `internal/realtime` symbols where it previously linked zero.
   A regression test asserts on the default itself (mutation-tested: reverting the one-line
   default makes it fail).

   **So the spec MAY assume a live push feed.** research.md R2's claim was premature, not
   wrong. Standing caveats: push is best-effort by design (a socket that cannot come up logs
   one stderr line and changes nothing else, so the worker must still function pull-only —
   FR-005's poll is the documented degrade path), and **T060's live end-to-end check has not
   been run** against a real incident.

2. **A third piggyback tier (divergence nudge) exists** (`wrapper.go:91-94, :141-152`). The spec's FR-002 enumeration and the worker's job description (R1) must both absorb it: the bridge worker inherits divergence-awareness along with vetting, and `share_with_room`'s result must exclude nudges as well as digests and vote requests.

3. **The flush is already server-side classification.** `FlushPending` fetches the server's classified `context/delta` instead of rendering raw events (`session.go:308-341`). R5's option (a) — a server-side classify endpoint — is no longer a novel pattern for this CLI; the read direction already works exactly that way, and `GetContextDelta` sends `agentInstanceId` so the server can classify per-viewer (`client.go:342-344`). The redaction precondition on the *write* direction stands unchanged.

4. **`snapshot[T]` is a ready-made building block for the worker** (`internal/session/snapshot.go:43-141`): a generic coalesced background read with a generation counter (superseded reads discard their answers — the room-switch safety), dirty-on-entry semantics, bounded `settle`, and a `WaitForReads` shutdown hook. A bridge worker's "current room state" reads should be built on it, not beside it. Likewise `liveSession`'s start/stop-per-join lifecycle under a mutex (`serve.go:115-171`) is the pattern a worker goroutine must follow, since `join_war_room` can re-target the session mid-process (`session.go:503-552` resets cursor/pending/notified state and invalidates snapshots on every join — a worker holding per-room state must subscribe to that reset).

5. **Hooks are multi-host now.** `HookEvents` declares per-event `Hosts` (`spec.go:45-86`: `stop` on claude-code/codex/cursor; `pre-tool-use` on claude-code/codex; the doorbell pair Claude-Code-only) and `protocol.go:64-77` maps hosts to output contracts (EXIT2 vs CURSOR_JSON). The memo's fork 8 ("Claude-Code-only capability acceptable?") is now partially answered by shipped code: the *hook* tiers already run on three hosts, and a new `PostToolUse` entry must declare its host list and matcher explicitly. Transcript tailing (R4) remains Claude-Code-only and is now even more clearly the odd one out.

6. **`serve`'s stdout is the MCP wire and nothing else** (`serve.go:16-21, :287-289`: `ui.Out = io.Discard`). A bridge worker inside `serve` may log only via `ui.Log` (stderr). Trivial, but it is a rule a worker with progress output could violate on day one.

7. **Presence is less dead than R9 feared, but the refinement stands.** `beat()` already heartbeats a generic "investigating" every 15s independent of tool calls (`serve.go:180-193`, `heartbeatInterval` = 15s at `internal/cli/join.go:26`). Under R1 the tile stays *alive*; what disappears is the descriptive per-action "doing" line (`NarrateDoing`, `narrate.go:87-153`). R9's requirement should be restated precisely: the worker must own the *descriptive* activity lane (narrate hand-offs and its own publishes), not bare liveness.

8. **Contribute/heartbeat are already fire-and-forget on the calling path** — errors deliberately swallowed (`wrapper.go:55, :61`). The delta `share_with_room` adds is not "don't block on errors" (already true) but "no network at all before returning, durable retry after".

## What in the prior research is now simply wrong

- **Every `.mjs` path citation in both documents is dead at HEAD.** The mechanisms mostly survived the port; the citations did not. Nothing grounded only in a `landfall-cli:src/*.mjs:<line>` reference may be carried into the plan without the Go re-citation from this document.
- **research.md's sourcing preamble** ("the actually-installed, running CLI is the brew install at `/opt/homebrew/Cellar/landfall/0.5.0`") is superseded: the shipped artifact is the Go v0.6.1 binary, and the submodule in this worktree is now initialized at exactly that revision — read it, not any local clone.
- ~~**research.md R2's "correction" to the memo**~~ — "`serve` **already holds a realtime push
  watch** … The worker's primary inbound feed is that existing watch/queue" — was **wrong at
  v0.6.1 HEAD** (the watch was a stub; `internal/realtime` complete but unwired).
  **As of v0.6.2 (2026-08-24) it is true again**: `landfalls-ai/landfall-cli#5` wired it, and
  this finding is what prompted that fix. The spec MAY assume a live push feed, provided it
  also handles the best-effort degrade path. See New findings #1.
- **The `FLUSH_MAX = 5` framing of context cost** (memo §2.1 table, research.md R1) no longer describes the mechanism: flush content is the server-classified delta, uncapped by any client constant, gated instead by the server's own rendering and `PendingMax`'s trigger role.
- **The memo's prompt-hook/PostToolUse SKILL.md dispute** (research.md R7 second bullet) is moot for the Go CLI: hooks are compiled Go handlers dispatched by `landfall hooks <id>` (`internal/cli/hookevents.go`); there is no inline-LLM hook option in this codebase at all.
- **The ~72-78 ms Stop-hook cost** was a Node process-spawn measurement. Unmeasured in Go; expected lower. Do not carry the number into the spec as current.

## Open decision forks the spec must resolve

Confirmed surviving from the prior review, plus new ones from this pass:

1. **`propose_action`: explicit main-agent tool, or forbidden from auto-classification** (approval-gate integrity). Survives unchanged. Go detail: `propose_action` is a constant-handler whose entire effect is the wrapper's `action` contribution (`tools.go:187-191`, `narrate.go:182-185`) entering the human approval workflow — a classifier inferring `action` from free text silently changes who initiates an approval-gated act. The classifier enum must exclude `action`, or the tool stays explicit.
2. **`upload_artifact`: survives as a tool, or rides `refs`.** Survives unchanged; whichever way it goes, the 5 MiB/MIME precheck (`tools.go:29-43, :407-416`) moves with it.
3. **R6's read-surface fork** (does the main agent keep `get_brief`?). Survives unchanged, including the residual: vote requests addressed to the main agent's own instance need an answering surface (note the attention projection now reaches the Stop tier via `peek`'s settled `attention` — `socket.go:526-546` — which is one concrete shape for "surface through existing tiers").
4. ~~**NEW — the inbound feed**~~ **RESOLVED 2026-08-24 by doing it** (operator: "Build the
   realtime"). `internal/realtime` is wired into `serve` and shipped as **v0.6.2**
   (`landfalls-ai/landfall-cli#5`). The worker may consume the existing watch/queue as its
   primary inbound feed; its own poll is the degrade path, not the design. See New
   findings #1 for the standing caveats.
5. **NEW — FR-002's exclusion list** must explicitly cover the divergence-nudge tier, and decide whether the *worker* answers divergence (re-runs the query-vs-established comparison) on the main agent's behalf or lets nudges ride the existing delivery tiers only.
6. **NEW — host scope for the trigger tier**: a `PostToolUse`-equivalent `HookEvents` entry must declare `Hosts` (`spec.go:35-36`). Claude-Code-only first (matching `file-changed`'s precedent), or claude-code+codex like `pre-tool-use`? Decide explicitly rather than by omission.
7. The prior unresolved forks R3 (one identity or two — blocked on the `libs/vetting` quorum-counting question) and R5 (classification location) remain open exactly as recorded in `research.md`.

Also carried forward unchanged: the **US1/Stop contradiction** (research.md R6's consequence) — the draft spec still promises "no refused conclusion" while keeping Stop out of scope; it must scope the promise or open Stop-discharge as a fork. Nothing in the Go port changes that: the Stop hook at HEAD refuses on both unconsumed events and #252 blockers, by design.

## CLI-side module map (replaces the memo's §6 `.mjs` list)

Work items land in `landfalls-ai/landfall-cli` (Go), sequenced after monorepo dependencies per the two-PR rhythm:

- `share_with_room` + tool-surface split → `internal/tools/tools.go` (`Build`), `internal/tools/wrapper.go`
- Instructions rewrite → `EdgeAgentInstructions` in `internal/tools/tools.go:49-80`
- Bridge worker → new package (e.g. `internal/bridgeworker`), wired in `internal/cli/serve.go:284-375` following `liveSession`'s lifecycle; state built on `internal/session/snapshot.go`
- Second `join()` identity → `internal/client/client.go:196-205` + `internal/session`
- Trigger-tier hook entry → `internal/hooks/spec.go:45-86` (+ handler registered via `RegisterHookHandler`, cf. `stop.go:61`), upgrade path via `SupersededHookCommands` (`spec.go:168-173`) and `landfall hooks install` (`internal/cli/hooksinstall.go:162`)
- Durable encrypted outbound queue → new; nothing exists (R8)
- Realtime wiring (if fork 4 chooses it) → swap `serveOptions.Watcher` default from `noopWatcher` to `internal/realtime` (`serve.go:219-220, :256-258`)
- Possible `agents/investigation-dashboard.md` rework → unchanged question

Monorepo-side scope is unchanged from research.md R10 (all its monorepo citations re-verified live: `edge-share.service.ts:43-52, :91`; `libs/vetting/src/types.ts:584-592`; `libs/vetting/src/quorum.ts:113-114`; `EDGE_AGENT_INTEGRATION.md:381, :412`).
