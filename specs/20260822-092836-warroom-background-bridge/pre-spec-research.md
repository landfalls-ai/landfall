# Pre-spec research: a background war-room bridge that does not interrupt the responder's agent

**Status:** research only. No spec, no plan, no implementation. Written 2026-08-22 against the
worktree `/Users/pickjonathan/WorkSpace/landfall-worktrees/20260822-092836-warroom-background-bridge`
(branch checked out from `origin/dev`, HEAD `52b72f60`).

**A note on where the CLI source was read.** `external/landfall-cli` is an **uninitialized**
submodule in this worktree (`git submodule status` shows the leading `-`), so nothing under it is
readable here. Every CLI/plugin citation below is taken from the **installed marketplace clone** of
the same repo on this machine —
`/Users/pickjonathan/.claude/plugins/marketplaces/landfall` (a git checkout of
`landfalls-ai/landfall-cli`, HEAD `ccda0cb chore(release): v0.4.2`). Paths are written as
`landfall-cli:<path>:<line>` and resolve to `landfalls-ai/landfall-cli`, **not** to this monorepo.
This matters for scoping: see "What is out of scope for this repo alone".

---

## 1. Current state

### 1.1 The bridge is one process, and the agent is its only client

`landfall serve` is a single long-lived process that does four things at once
(`landfall-cli:bin/landfall.mjs:401-449`):

1. resolves a joinable config and joins the incident (`bin/landfall.mjs:417-426`);
2. opens the realtime watch + presence heartbeat, `keepLive()` (`bin/landfall.mjs:160-177`);
3. binds the local hook query socket (`bin/landfall.mjs:433`);
4. runs the stdio MCP server, `runStdioServer(buildBridgeTools(session), …)`
   (`bin/landfall.mjs:446-449`).

The plugin manifest registers exactly that one server and nothing else:
`{"landfall": {"command":"node","args":["${CLAUDE_PLUGIN_ROOT}/bin/landfall.mjs","serve"]}}`
(`landfall-cli:.claude-plugin/plugin.json`). There is **no daemon, no second process, and no
background worker** anywhere in the CLI today — deliberately, per
`EDGE_AGENT_INTEGRATION.md:372-402` (§6.1.1; the sentence is at `:381-383` — "No separate daemon
process is introduced… there is nothing to supervise, no PID file, and no start/stop command").

### 1.2 Everything the room sees is a side effect of a tool call the main agent chose to make

`buildBridgeTools` wraps every tool in `narrated()` (`landfall-cli:src/tools.mjs:432-450`). One
tool call does, in order: `client.heartbeat(doing)` (`:435`), an optional
`client.contribute(kind, body)` for durable artifacts (`:437`, mapping in
`src/narrate.mjs:40-72`), the handler, then `flushPending(session)` (`:442`) and
`flushVoteRequests(session)` (`:447`).

The consequence is stated explicitly in the shipped MCP `instructions` the client injects on
connect (`src/tools.mjs:53-80`, surfaced via `mcp.mjs:26-30`):

> "other participants' activity reaches you at the result of your own next tool call … or at the
> start of your next turn if you were idle — **never mid-turn, unprompted. There is no push into an
> in-progress turn.**"

So the room is only ever as current as the main agent's last tool call, and the room only ever
learns what the main agent explicitly decided to publish.

### 1.3 The room-sync work the main agent is asked to carry

The standing instructions (`src/tools.mjs:59-75`) and the shipped agent definition
(`landfall-cli:agents/investigation-dashboard.md`) put all of the following on the main agent's turn:

- `get_brief` first, `get_updates` "at task boundaries and before you conclude";
- choosing between `post_finding` / `note` / `post_widget` / `propose_action` / `upload_artifact`;
- curating a per-agent dashboard (that agent file's §2 is entirely about widget hygiene:
  "update what you'd otherwise repost", "when a hypothesis is disproven, update or replace its
  widget");
- participating in the room's vetting quorum — `stage_claim` / `corroborate_claim` /
  `contest_claim` / `flag_context` (`src/tools.mjs:614-722`), including reading and answering the
  vote requests that get **prepended** to its tool results (`src/tools.mjs:444-449`);
- data-minimization judgement on every publish (agent file §3, "Data minimization by default").

`EDGE_AGENT_INTEGRATION.md:656-657` states this as the design: "Agent instructions should require
`get_updates` at task boundaries, before publishing a finding, and before giving a final
conclusion."

### 1.4 What already pushes *into* the session without the agent asking

Three tiers exist, all in the CLI, all registered into the user's own `settings.json` by
`landfall hooks install` (`landfall-cli:src/hooks/spec.mjs:32-72`; live on this machine — see
`~/.claude/settings.json`, which carries `landfall hooks stop`, `… file-changed`,
`… user-prompt-submit`, `… pre-tool-use`):

- **`Stop`** — refuses a conclusion while unconsumed room events or unanswered vetting blockers
  exist (`src/hooks/stop.mjs:229-276`; measured at ~72-78 ms per fire in real transcripts, e.g.
  `hookInfos: [{"command":"landfall hooks stop","durationMs":76}]`).
- **`FileChanged` + `UserPromptSubmit`** — the doorbell/stage/inject pair. `serve` writes a
  content-free marker file `.landfall/room_events` on the 0→non-empty edge
  (`src/hooks/doorbell.mjs:46,79-102`; `bin/landfall.mjs:169-171`); `FileChanged` wakes and stages a
  digest; `UserPromptSubmit` delivers it as `additionalContext`
  (`src/hooks/user-prompt-submit.mjs:52-55,152`).
- **`PreToolUse` (Bash)** — the one existing path where **a hook, not the agent, talks to
  Landfall**: match the command against a local prod allow-list, ask the human on the tty, then
  `POST /o/:slug/edge/declared-intent` (`src/hooks/run.mjs:86-129`,
  `src/hooks/declare.mjs:67-93`). This is the single most important precedent in the codebase for
  what is proposed below.

The honest limit is already recorded in the source
(`src/hooks/user-prompt-submit.mjs:9-13`): "there is no way to wake an idle Claude Code session with
zero human action, because nothing server-side can push into one."

### 1.5 The local IPC socket, and its deliberate one-way boundary

`landfall serve` binds a per-pid unix socket under
`$XDG_RUNTIME_DIR/landfall/<sha256(realpath(cwd))[0..16]>/<pid>.sock` (macOS falls back to
`~/.local/state/landfall/run/`), 0700 on the directory (`src/hooks/socket.mjs:79-106,223-295`).
Three verbs only: `status`, `peek`, `consume` (`src/hooks/socket.mjs:113-172`).

The constraint that matters most to this research is explicit and load-bearing
(`src/hooks/socket.mjs:36-39`, restated at `EDGE_AGENT_INTEGRATION.md:400-402`):

> "There is deliberately **NO verb that writes to the room**, posts a finding, or returns the
> session token — this socket must never become a second way to ACT in a war room, only to ask
> about one."

Any design that has a hook publish *through the serve process* has to reopen that decision. The
`PreToolUse`/`declared-intent` path (§1.4) sidesteps it by not using the socket at all — it
resolves its own credential from the cached login (`src/hooks/declare.mjs:34-55`) and POSTs
directly.

### 1.6 Server side

The room API is a plain incident-scoped HTTP surface, all under
`o/:slug/incidents/:incidentId/edge` (`apps/core-api/src/edge/edge.controller.ts:17-107`):
`share-link`, `join`, `heartbeat`, `leave`, `contributions`, `presence`, `summary`,
`context/frame|delta|search`; plus `redeem` on `edge-join.controller.ts:16`, `/artifacts`,
`/vetting/*`, `/claims/*` and `/events?sinceSeq=` (client wrapper:
`landfall-cli:src/client.mjs:41-139`). Nothing about it assumes a single caller per session —
`join` mints an `agentInstanceId` per call (`client.mjs:41-45`), and the server derives tenant and
human identity from the verified edge session rather than trusting the client
(`EDGE_AGENT_INTEGRATION.md:764-766`).

`declared-intent` is a separate org-scoped route with a `.strict()` body schema
(`apps/core-api/src/edge/declared-intent.controller.ts`, described at
`landfall-cli:src/hooks/declare.mjs:1-13`).

### 1.7 The connect UX today

The room's "Share with agent" dialog (`apps/web/src/features/warroom/AgentShareDialog.tsx:34,53-65`)
copies a fixed instruction block generated server-side
(`apps/core-api/src/edge/edge-share.service.ts:43-52`):

```
Join this Landfall war room and investigate the incident:
<shareUrl>

Call the "landfall" MCP tool join_war_room with this exact URL. If the landfall MCP
is not configured, add it ({"command":"landfall","args":["serve"]}) and call
join_war_room. It will brief you on how to investigate once you join.
```

The responder pastes that into their agent; the **main agent** calls `join_war_room`. The
`landfall-investigation-dashboard` subagent exists (`landfall-cli:agents/investigation-dashboard.md`)
and is described as triggering "the moment a prompt says … Join this Landfall war room", but it is a
*foreground* specialist that takes over the turn — its `tools:` frontmatter is the full
`mcp__landfall__*` set plus `Read, Grep, Glob, Bash`. It is not a background peer; it is an
alternative owner of the same turn.

### 1.8 Multi-investigator precedent that already exists

`libs/diagnosis-agent/local-harness/mcp-investigator.ts:1-66` spawns the **real installed
`landfall serve` binary** as a child process and drives it over stdio JSON-RPC as a second,
independent room participant — deliberately "not a spawned Claude Code agent". That is a working
demonstration that (a) N serve processes can hold N independent room identities in one incident,
and (b) a non-Claude-Code process can be a first-class investigator. `src/hooks/stop.mjs:123-168`
and `socket.mjs:361-384` already handle the multi-session case (union across sockets, dedupe on
`(incidentId, seq)`).

---

## 2. Gap

### 2.1 What actually interrupts the main agent

Three distinct costs, and they should not be conflated:

| Cost | Mechanism | Who pays |
|---|---|---|
| **Turn-time** | every `mcp__landfall__*` call is a round trip inside the responder's turn; `narrated()` adds a `heartbeat` POST and often a `contribute` POST *before* the handler even runs (`src/tools.mjs:435-437`) | the responder waits |
| **Context** | tool results are appended to the main agent's context, and room events / vote requests are prepended to them (`src/tools.mjs:442-449`); `PENDING_MAX = 50` (`:86`), `FLUSH_MAX = 5` per result (`:349`) | the responder's task gets crowded out |
| **Attention** | the model must *decide*: is this finding-shaped or note-shaped? does this widget need replacing? should I corroborate claim #14? — all of it interleaved with "why is this test failing" | the responder gets a distracted assistant |

Only the first is latency. The second and third are the real complaint, and they are the ones a
background peer can actually remove.

### 2.2 Concrete turn-by-turn today

Responder: *"the checkout service is 500ing, help me find it."*

1. **Turn 1** — agent reads `apps/checkout/src/handler.ts`, runs `git log -20`, spots a config
   default flipped 3 commits ago. Before it can answer, `Stop` fires
   (`src/hooks/stop.mjs:250-275`): the room queued 3 events. Exit 2, stderr digest, **turn refused**.
2. **Turn 1'** — agent now re-reads the digest, calls `get_updates` — a round trip that also
   heartbeats `"checking for new shared context"` (`src/narrate.mjs:18`) — learns someone else is
   looking at the same deploy, then answers the responder. The responder has waited through two
   model turns and one refusal for something orthogonal to their question.
3. **Turn 2** — responder asks a follow-up about the config default. The agent, following its
   standing instructions, first calls `post_finding` (heartbeat POST + contribute POST + result),
   then `post_widget` to keep its dashboard current, *then* starts on the actual question. Two
   publishes and their results now sit in the context ahead of the responder's follow-up.
4. **Turn 3** — a vote request is prepended to a tool result (`src/tools.mjs:444-449`). The agent
   pauses mid-debugging to read claim #14, weigh evidence it does not have loaded, and call
   `corroborate_claim`.

Steps 1', 3 and 4 are entirely room-sync. None of them needed the responder's turn; all of them
needed *something the main agent knew*. That is the whole problem.

### 2.3 The irreducible part

A separate OS process cannot read another live agent's private reasoning or in-context tool
results **through any supported mechanism except an artifact the harness itself writes**. There is
exactly one such artifact in Claude Code, and it is good enough (see §3.1) — but it is
Claude-Code-specific, and it is not the agent *deciding* to hand something off, it is the bridge
*inferring*. Any design has to pick a lane on that, and both lanes have real costs.

---

## 3. Candidate mechanisms

### 3.0 What Claude Code actually offers (verified on this machine, v2.1.234)

- **Hooks** run as short-lived separate processes and every one of them receives
  `{session_id, transcript_path, cwd, permission_mode, hook_event_name}` on stdin, plus
  event-specific fields (`tool_name`, `tool_input`, `tool_result` for `PreToolUse`/`PostToolUse`);
  events are `PreToolUse, PostToolUse, Stop, SubagentStop, UserPromptSubmit, SessionStart,
  SessionEnd, PreCompact, Notification, FileChanged`
  (`~/.claude/plugins/marketplaces/claude-plugins-official/plugins/plugin-dev/skills/hook-development/SKILL.md:299-318,637-644`;
  `transcript_path` consumption confirmed in the wild at
  `…/plugins/ralph-loop/hooks/stop-hook.sh:67-68`).
- **The transcript is a live append-only JSONL** at `~/.claude/projects/<slugged-cwd>/<sessionId>.jsonl`.
  Verified: files carry `mtime` equal to the current second mid-turn, and records include
  `{"type":"assistant", …}` with full text and `tool_use` blocks, `toolUseResult`, `cwd`,
  `gitBranch`, `sessionId`, `isSidechain`. Each session (including each subagent) gets its **own
  file** — six recent files sampled, all `sidechain=0`, one `sessionId` each. So a tailer watching
  the path the hook handed it sees the main agent only.
- **Background subagents exist** (`pendingBackgroundAgentCount` appears in transcript records) and
  the `Agent` tool spawns them detached, but **their result is delivered back into the spawning
  agent's context** — that is their whole contract. A background subagent is a way to keep tool
  *output* out of the main context, not a way to stay out of it entirely.
- **`Bash(run_in_background: true)`** detaches a process that survives across turns and
  **re-invokes the agent when it exits** — fine for spawning something, not fine as a
  continuously-reporting peer.
- **Prompt-based hooks** (`type: "prompt"`) run LLM-driven evaluation on `Stop`, `SubagentStop`,
  `UserPromptSubmit`, `PreToolUse` (SKILL.md:22-34). Notably **not** `PostToolUse`.

### 3.1 Option A — transcript-tailing bridge process (zero main-agent cost)

A long-lived local process (`landfall bridge` / an internal mode of `serve`) tails the main
session's transcript JSONL, extracts finding-shaped content, and publishes it with its **own**
`join()`-issued `agentInstanceId` (`client.mjs:41-45`), while independently polling
`GET /events?sinceSeq=` (`client.mjs:136-139`) to keep room state current.

- **Requires:** a way to learn `transcript_path` — cleanest is a `SessionStart` hook, which
  receives it and can persist it (and can write env via `$CLAUDE_ENV_FILE`), or a `PostToolUse`
  hook that just records the path once. An LLM to do the extraction/judgement (Landfall already
  ships a diagnosis agent and a local-Ollama default per CLAUDE.md, so this is not a new
  dependency class). A second room identity, or a deliberate decision to publish as the same one.
- **Costs the main agent's turn:** genuinely zero. No tool call, no context bytes, no latency.
- **Genuinely infeasible / hard about it:**
  - **It is inference, not consent.** The bridge decides what is "a finding" from the main agent's
    prose. It will publish things the responder did not intend, and `EDGE_AGENT_INTEGRATION.md:747-750`
    is explicit that activity "should not include raw environment values, file contents, full shell
    output, prompts, model reasoning". A transcript tailer is *made of* exactly that material. This
    is a data-minimization problem, not a plumbing problem.
  - **Claude-Code-only.** Codex and Cursor have no equivalent artifact. `EDGE_AGENT_INTEGRATION.md:234`
    already rules on this class: "Build optional adapters over the edge bridge after the portable MCP
    path works" — an adapter is allowed, but it must not become the only path.
  - **Undocumented surface.** The JSONL schema is Claude Code internal; it changed shape across
    versions (the sampled files carry `version: 2.1.234`). A parser against it is a maintenance
    liability that `EDGE_AGENT_INTEGRATION.md:227-228` names directly ("Hook semantics and payloads
    change over time").
  - **Nothing supervises it.** It is the daemon §6.1.1 spent a whole section avoiding.

### 3.2 Option B — `PostToolUse` hook as the hand-off trigger (near-zero cost, agent-driven)

Register `PostToolUse` (unmatched, or matched to a narrow tool set). The hook receives
`tool_name`, `tool_input`, `tool_result`, `transcript_path` and `cwd`. It writes the payload to a
local spool and returns exit 0 with empty stdout — costing the turn only the process spawn (~75 ms,
by the measured `Stop` numbers). A separate resident process drains the spool, does the Landfall
work, and publishes.

- **Requires:** one new hook registration in `spec.mjs`'s `HOOK_EVENTS`; a spool; a resident
  consumer.
- **Costs the main agent's turn:** one process spawn per tool call. `Stop` measures 72-78 ms in
  real transcripts, so this is real but small — and it is the same order as the `PreToolUse` hook
  already shipped for Bash (`spec.mjs:62-71`, which is scoped by matcher *precisely* so a
  non-matching tool "costs nothing, not even a process").
- **Genuinely infeasible / hard about it:**
  - `PostToolUse` fires on *tool calls*, not on *conclusions*. The interesting finding is usually in
    the assistant's prose between tool calls, which this event does not carry — you still end up
    reading the transcript (§3.1) to get it. So B is a *trigger* mechanism, not a *content*
    mechanism.
  - It is not prompt-hook-capable (SKILL.md:34), so no LLM judgement inline; it must hand off.
  - Firing on every tool call in a debugging session is a lot of spawns for a signal that is mostly
    "nothing to publish".

### 3.3 Option C — one explicit hand-off tool, `share_with_room` (small cost, full consent)

Reduce the main agent's Landfall surface to **one write tool** — `share_with_room(text, kind?)` —
plus nothing else. The tool returns immediately (fire-and-forget onto a local queue) and its result
is a single short line, never a digest and never a vote request. A background worker inside `serve`
(not a new process) does everything else: classifies finding vs note vs widget, formats, retries,
polls `get_updates`, maintains the dashboard, answers vote requests, applies redaction policy.

- **Requires:** splitting `buildBridgeTools` into a "responder-facing" set and a "bridge-internal"
  set; a worker loop inside `serve`; a rewritten `EDGE_AGENT_INSTRUCTIONS` (`src/tools.mjs:53-80`)
  that stops asking the main agent to curate a dashboard or vote.
- **Costs the main agent's turn:** one cheap tool call per thing the responder's agent actually
  wants published. Zero for reads (the worker polls). Zero for vetting. Zero for dashboards.
- **Genuinely infeasible / hard about it:**
  - It does not remove the `Stop` refusal (`stop.mjs:229-276`) — that is a separate, deliberate
    interruption, and arguably should stay: it exists so an agent does not conclude against stale
    room state, and no background worker can discharge that on the agent's behalf.
  - The main agent still has to *notice* it has something worth sharing. That is the residual
    attention cost, and it is irreducible without §3.1's inference.
  - A worker inside `serve` that publishes on its own schedule breaks the current invariant that
    every room write is attributable to an agent-initiated tool call.

### 3.4 Option D — server-side pull ("Landfall subscribes to the edge")

Landfall's backend polls or subscribes to something the edge exposes, so no local peer is needed.

- **Requires:** the edge to expose *something* — which means either a local network listener
  (excluded: `EDGE_AGENT_INTEGRATION.md:369` and `:412` — and the CLI README — guarantee no network
  listener)
  or the bridge uploading a stream the server then processes.
- **Costs the main agent's turn:** zero.
- **Genuinely infeasible about it:** the server has no way to observe a local agent's session. Any
  version of D collapses into "the edge uploads the transcript", i.e. §3.1 with the privacy problem
  made *worse* by moving raw model reasoning across the tenant boundary. This is not a viable lane
  on its own; the only server-side work worth doing is accepting a richer, well-typed publish from
  whatever local mechanism wins.

---

## 4. Recommendation

**C as the contract, B as the trigger, A as an explicitly-opt-in enrichment. In that order, and A
last for a reason.**

### 4.1 The minimal hand-off contract

One tool on the main agent's surface, and it is the *only* Landfall write tool it sees:

```
share_with_room(text: string, refs?: string[])
  → "queued" (one line, always, immediately)
```

Everything else about that tool is deliberate:

- **It does not classify.** No `kind`, no `widgetType`, no `claimClass`. Deciding finding vs note vs
  widget vs claim is the single biggest chunk of Landfall-specific judgement currently sitting on
  the responder's turn (`agents/investigation-dashboard.md` §2-§3 is almost entirely that), and it
  is exactly the kind of thing a bridge agent with the room's context does better anyway.
- **It does not block.** It enqueues locally and returns. No `heartbeat`, no `contribute`, no
  network on the calling path — the opposite of today's `narrated()` (`src/tools.mjs:432-450`).
- **Its result carries nothing back.** No flushed events, no vote requests, no digest. The
  responder's context stays clean. Room→agent delivery keeps using the existing tiers
  (`Stop`/doorbell/`UserPromptSubmit`), which are already the right shape.
- **`refs` are pointers, not payload** — file paths, a commit sha, a timeline seq. This keeps the
  §12 local-redaction boundary intact: the bridge resolves refs locally under policy and decides
  what leaves the machine.

That is the whole main-agent surface. The bulk of the work — formatting, classification, retry,
idempotency keys (`EDGE_AGENT_INTEGRATION.md:663-665`), `get_updates` polling, dashboard curation,
vetting participation, presence — moves off the turn entirely.

### 4.2 Who does the work

A **bridge worker owned by `landfall serve`**, not a new supervised daemon — this preserves §6.1.1's
"nothing to supervise, no PID file" property, which is a real constraint the CLI has held to. It:

- holds a **second room identity**: a distinct `join()` → distinct `agentInstanceId`
  (`client.mjs:41-45`), labelled so the room shows `Claude Code (bridge)` alongside
  `Claude Code`. `mcp-investigator.ts` already proves N identities per incident work end to end,
  and `stop.mjs:123-168` already handles multi-session dedupe. A separate identity is also what
  makes the vetting quorum honest — an agent and its owning human already count as distinct voters
  (`client.mjs:119-130`), and a bridge voting as the main agent would silently change that
  arithmetic.
- drains the local queue, classifies, publishes;
- polls `/events?sinceSeq=` on its own clock and keeps `session.pending` warm for the existing
  push tiers;
- owns dashboard curation and vote requests.

### 4.3 Why B, and why A is fenced off

**B (`PostToolUse`)** is worth adding as a *cheap trigger* so the worker learns "the main agent just
did something" without polling — but its payload is not the content. Register it matched, not
unmatched, following the reasoning already written down at `spec.mjs:62-71`.

**A (transcript tailing)** should be a **separate, explicitly-consented enrichment**, never the
default and never silent. Two hard requirements if it is built at all:
1. The responder opts in per-session with a visible affordance, and the room shows that this
   session is transcript-observed (§15.2's presence lane is the natural place).
2. Anything the tailer infers is **staged, not published** — `stage_claim` (`src/tools.mjs:675-722`)
   already exists precisely for "a proposal, not a publication", and it keeps inferred content out
   of other participants' agent context until a human is in the chain.

That fencing is not caution for its own sake. `EDGE_AGENT_INTEGRATION.md:747-750` forbids shipping
"prompts, model reasoning, full shell output" as activity, and a transcript tailer's raw input is
all three. Publishing from it by default would violate a written product decision.

### 4.4 What this does *not* fix, stated plainly

The `Stop` refusal stays. It is a different problem — "do not conclude against stale room state" —
and it is correctly the main agent's business. If the operator wants that softened too, that is a
separate decision about whether a bridge peer's acknowledgement can discharge the main agent's
obligation, and my read is that it cannot: the bridge reading an update does not make the main
agent's answer correct.

---

## 5. Open questions / design forks

1. **One room identity or two?** A separate bridge identity is honest (the room sees who published
   what) and keeps the vetting quorum arithmetic correct, but it puts two "Claude Code" tiles in a
   room for one human and needs a UX answer in `apps/web/src/features/warroom`. Publishing as the
   main agent's identity is tidier and less truthful. **This is the fork with the most downstream
   consequences** — presence UI, quorum counting, audit attribution, and `agentInstanceId`
   validation all hang off it.
2. **Does the bridge worker need its own model, and which one?** Classification and formatting want
   an LLM. Landfall already defaults to local Ollama in dev (CLAUDE.md), but the CLI ships to
   customers with no model of its own and no inference budget. Options: (a) server-side
   classification — send raw text to a new `edge/publish` endpoint and let core-api classify;
   (b) a small local model; (c) rules-only, no LLM, and accept cruder output. (a) is the most
   consistent with "the server is the source of truth" and moves the cost to where budget already
   exists — but it moves unclassified responder text across the boundary, which needs a redaction
   answer first.
3. **Does the main agent keep any read tools at all?** §4.1 removes writes but says nothing about
   `get_brief`. Keeping it is one round trip; removing it means the main agent only ever learns the
   room through hook injection, which is a bigger behavioural change than it looks.
4. **Consent granularity for A.** Per-session, per-incident, or per-organization policy? And is
   transcript observation something an org admin can mandate, or only a responder can grant? This
   is a policy question with a compliance shape (§11-§12), not an engineering one.
5. **Ordering.** `share_with_room` is fire-and-forget, so a finding can reach the room *after* a
   later one, or after the responder's turn ends. Does the room need per-participant ordering, and
   does the existing `contributions` path (`edge.controller.ts:52`) give it?
6. **What happens when `serve` exits mid-queue?** Today the doorbell/stage design has a careful
   answer for the room→agent direction (`user-prompt-submit.mjs:15-46`). The agent→room direction
   would need the equivalent: a durable outbound queue with idempotency keys, which
   `EDGE_AGENT_INTEGRATION.md:663-665` already specifies but nothing implements.
7. **Does this obsolete `landfall-investigation-dashboard`?** If the bridge owns dashboard curation,
   that agent definition loses most of its §2. It may become the *bridge's* system prompt rather
   than a foreground specialist — which would be a clean reuse, but it is a rewrite either way.
8. **Cross-host story.** Codex and Cursor get C (the tool) for free and B/A not at all. Is a
   Claude-Code-only capability acceptable as a first release, given §5.3's "build optional adapters
   … after the portable MCP path works"?

---

## 6. What is out of scope for this repo alone

**Almost all of the recommended mechanism lands in `landfalls-ai/landfall-cli`, not here.**
Per CLAUDE.md's two-PR rhythm (established by features 050, 092, 103, 104, 20260812-010632):

**CLI repo (`external/landfall-cli`) — separate PR, sequenced *after* any monorepo dependency
lands in `dev`:**
- the `share_with_room` tool and the split of `buildBridgeTools` (`src/tools.mjs`);
- rewriting `EDGE_AGENT_INSTRUCTIONS` (`src/tools.mjs:53-80`);
- the bridge worker inside `serve` (`bin/landfall.mjs:401-449`);
- the second `join()` identity;
- a `PostToolUse` entry in `HOOK_EVENTS` (`src/hooks/spec.mjs:32-72`) and its handler in
  `src/hooks/run.mjs`;
- any transcript reader;
- the outbound durable queue;
- possibly a revision of `agents/investigation-dashboard.md`.

**This monorepo:**
- any new/enriched server endpoint the bridge publishes to (e.g. a classified-publish route
  alongside `edge.controller.ts:52`'s `contributions`);
- server-side classification, if fork 5.2(a) is chosen;
- presence UI for a bridge identity (`apps/web/src/features/warroom/*`, per §15.2);
- the share-instruction block if the connect UX changes
  (`apps/core-api/src/edge/edge-share.service.ts:43-52`);
- docs (`apps/docs/src/pages/ClaudeCode.tsx`, `GettingStarted.tsx`) — and note the constitution
  v1.2.0 four-part Definition of Done applies to anything externally-facing.

**Blocked on tooling, not design:** the submodule is uninitialized in this worktree.
`git submodule update --init external/landfall-cli` is required before any CLI-side work — and per
CLAUDE.md, edits under that path do **not** land in this repo's history.

**Not researched here (deliberate):** whether Claude Code's hook/subagent surface will gain a
first-class "background peer agent" primitive. If it did, it would replace §3.1 wholesale and make
this much cleaner. That is a question for Anthropic's roadmap, not for this codebase, and the
design above does not depend on it.
