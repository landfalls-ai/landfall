# Real-time context sharing for edge investigators: evaluation and architecture plan

Date: 2026-08-15. Scope: `landfall` CLI (`external/landfall-cli`: MCP server, hooks, plugin), core-api `edge/*`, `incidents/*` timeline read path, `vetting/*`, the war-room web UI, and what Tacnode's "context lake" has to teach us. Everything below was checked against the code and, where marked **live**, reproduced on `dev` (org `landfall`, incident Landfall 42, joined through the real `landfall` MCP from this Claude Code session).

## 1. Summary

The goal is simple to state: an engineer sits in Claude Code, Codex or Cursor investigating an incident with the agent they already use. Everything the room learns should reach that agent at the right moment, everything the agent learns should reach the room, and the engineer should never notice the plumbing. Today the plumbing is the experience.

Five findings drive the plan:

1. **The timeline is a heartbeat log.** Landfall 39 (3 edge sessions): 2,034 events, **2,006 of them `edge.participant.heartbeat` (98.6%)**, 1.0 MB of JSON. Every tool call and every 15 s tick appends a durable event and re-reads the whole timeline twice to do so. `read_timeline` hands that 1 MB to the model.
2. **The agent is briefed with a count, not a brief.** `join_war_room` and `get_brief` return `Incident timeline: 4 events. incident.triggered×1, severity.proposed×1, …`. No title, no alert body, no severity, no participants. `search_context` returns `N matching event(s)` and no hits. To learn anything the agent must pull raw JSON.
3. **Delivery ranks by recency, not relevance.** Live probe: the human asked the room a question in chat; the next tool result spelled out `agent.widget.executed`, `remediation.proposed`, `agent.widget.requested` and hid the human's `chat.message` under "+4 earlier update(s) not shown". `get_updates` then returned 17 events, 15 of them the agent's own heartbeats/findings and diagnosis-agent plumbing.
4. **Publishing asks the agent to make product decisions.** 15 tools (finding vs note vs hypothesis vs claim vs widget vs artifact vs activity, plus four voting tools), each costing 2 to 3 HTTP round trips and 2 timeline writes. On Claude Code the user-scope registration and the plugin both spawn `landfall serve`, so the harness carries **30 tool schemas** and two unjoined/joined sessions.
5. **The vetting loop is honest in code and misleading in the harness.** In a gate-off tenant (the shipped default) `stage_claim` told the agent its claim "reaches other participants once enough distinct people corroborate it"; it was auto-admitted, appeared only after a page reload, and rendered under the Diagnosis Agent's avatar.

The fix is not a rebuild and it is not Tacnode. Tacnode's real lesson is architectural hygiene Landfall's own `EDGE_AGENT_INTEGRATION.md` §9-10 already prescribed and the implementation drifted from: keep the episodic log durable and small, keep live state out of it, project a shared, versioned, viewer-specific **context frame** that every agent reads instead of the log, and stamp freshness on it. Deliver that frame through the harness on a three-tier attention ladder that uses hook capabilities the CLI does not yet use (`PostToolBatch`, `asyncRewake`, `PreCompact`, `mcp_tool` hooks, plugin-bundled hooks, MCP elicitation). Consolidate the tool surface to seven tools and move all narration off the request path.

## 2. What exists today (the pipes)

```
harness (Claude Code / Codex / Cursor)
  │ stdio MCP (hand-rolled, protocol 2024-11-05, tools only)
  ▼
landfall serve ──HTTP──▶ core-api /o/:slug/incidents/:id/edge/{join,heartbeat,contributions,leave}
  │  ▲                              /events?sinceSeq   /vetting/{attention,divergence,flag}   /claims
  │  └── socket.io /realtime (incident.event fan-out; QUIET_TYPES drop heartbeats on this path only)
  ├── local hook socket ($XDG/landfall/<ws>/<pid>.sock): status | peek | consume
  └── .landfall/room_events doorbell (0→non-empty edge)
hooks: Stop · FileChanged · UserPromptSubmit · PreToolUse(Bash)   (Claude Code; Codex: Stop+PreToolUse; Cursor: stop)
```

Server side: `EdgeService.heartbeat/contribute/leave` each call `grant()` (scan the full timeline for the join event) then `append()` (read the full timeline again for `MAX(seq)`, retry on conflict). Presence and "who's doing what" are projected from the timeline. `GET /events` returns the whole log, filtered for quarantine/admission for edge principals, then sliced by `sinceSeq`.

Bridge side (`tools.mjs`): every tool is wrapped by `narrated()`: `heartbeat(doing)` → optional `contribute()` → handler → append the pending-queue flush, vote requests, divergence nudge to the result string. Live socket events queue in `session.pending` (cap 50, newest 5 spelled out).

## 3. Evaluation findings

### 3.1 Context reaching the harness

| # | Finding | Evidence | Effect on the engineer |
|---|---|---|---|
| A1 | Join and brief carry no content | **live**: `join_war_room` → "Investigate it. Incident timeline: 4 events. incident.triggered×1 …" ; `get_brief` identical shape. `EDGE_AGENT_INTEGRATION.md` §9.1 specifies "compact known/suspected/disproved/tried/next summary". | First useful fact requires `read_timeline` (raw JSON, 1 MB on a real incident). Tokens and a wasted turn before investigation starts. |
| A2 | `search_context` returns a count | `tools.mjs`: `${hits.length} matching event(s)`; substring over `JSON.stringify(e)`. | Unusable for recall; agent falls back to `read_timeline`. |
| A3 | `get_updates` echoes the agent's own events and plumbing | **live**: 17 events since seq 5: 7 own heartbeats, 2 own findings, 4 `agent.widget.*`, 2 `remediation.proposed`, 1 chat, 1 templated agent.message. Own-instance filtering exists only on the socket path (`live.mjs`), not the pull path. | Signal ratio ~2/17. The agent learns to skim the block, which defeats the channel. |
| A4 | Piggyback ranks by recency | **live**: human `chat.message` hidden under "+4 earlier not shown", widget plumbing spelled out. `flushPending` shows `slice(-5)`. | The one directed human question in the room did not reach the agent it was aimed at; the chat-reactive agent answered with a templated non-answer. |
| A5 | Delivery only rides landfall tool calls | `narrated()` is the only in-band channel; a session grinding through `Bash`/`Grep`/`Read` for ten minutes hears nothing until `Stop`. | Exactly the "agent concluded on stale context" case the Stop hook exists for, but earlier in the turn. |
| A6 | Idle path needs the human | README's "honest limit". Claude Code now ships `asyncRewake` command hooks ("runs in background, wakes Claude on exit code 2") and `PostToolBatch`; neither is used. | The limit is no longer absolute for Claude Code. |
| A7 | Compaction loses the room | No `PreCompact`/`SessionStart(compact|resume)` hook; brief lives only in earlier tool results. | After auto-compact the agent forgets it is in a war room. |

### 3.2 Context leaving the harness

| # | Finding | Evidence | Effect |
|---|---|---|---|
| B1 | Heartbeats are durable timeline events | `edge.service.ts` `heartbeat()` → `append()`; `keepLive` beats every 15 s plus one per tool call. Landfall 39: 2,006/2,034 events. `EDGE_AGENT_INTEGRATION.md` §10.2 lists `agent.heartbeat` under "ephemeral or sampled activity". Precedent for ephemeral realtime already exists: `voice.partial` (spec 048) is broadcast, persisted nowhere. | O(n) per write, twice; timeline reads (brief, postmortem, org-memory extraction, edge `/events`) all pay for it; `read_timeline` = 1 MB. |
| B2 | Every tool call = 2 to 3 sequential HTTP round trips before the real work | `narrated()`: heartbeat → contribute → run. | Latency on the agent's hot path; noise in the room ("posting a finding: …" heartbeat then the finding). |
| B3 | 15 tools, 30 schemas on Claude Code | `~/.claude.json` user-scope `landfall` + plugin `landfall-edge-bridge` both spawn `landfall serve`; this session lists `mcp__landfall__*` and `mcp__plugin_landfall-edge-bridge_landfall__*`. | Prompt bloat on every turn of every session on the machine (war room or not); two sockets, one joined; hooks union both. |
| B4 | The agent chooses among finding / note / hypothesis / widget / claim / activity | Tool descriptions carry the taxonomy; `note` and `post_finding` both become `edge.finding`. | Cognitive load spent on Landfall's model instead of the incident; inconsistent use across harnesses. |
| B5 | Presence not live for a new edge join | **live**: header showed "WAR ROOM · 0 ACTIVE" for >1 min after join+heartbeats; "1 ACTIVE · 1 CLI" only after reload. | Humans do not see the agent arrive. |
| B6 | No idempotency on publish | `client.mjs` `#post` has no idempotency key; §8.3 of the arch doc requires one. | A retry after a disconnect duplicates a finding. |

### 3.3 Vetting and voting

| # | Finding | Evidence | Effect |
|---|---|---|---|
| C1 | Tool wording contradicts tenant state | **live**, gate off (default): `stage_claim` → "reaches other participants once enough distinct people corroborate it"; the claim was auto-admitted. | Agent waits for votes that will never be asked; humans see a "claim" they were never asked to weigh. |
| C2 | Admitted claim rendered under the wrong actor | **live**: claim card under "Diagnosis Agent" avatar with "— jhonny" suffix; did not appear until reload (claims query not invalidated by the edge-staged event). | Attribution error on the one artifact vetting is about. |
| C3 | Voting is a full agent decision loop | Four tools + attention projection + Stop-hook blockers; the human owner votes only in the web UI. | The human in the chain has to leave the harness; the agent spends turns arguing evidence. |
| C4 | Where the panel lives | `StagingPanel` renders `null` when gate off; when on it is a collapsed card on the canvas. | Votes are easy to miss for humans too. |

### 3.4 Hooks (what is good and what is missing)

Good: hooks are cheap (`landfall hooks user-prompt-submit`, `pre-tool-use`: ~50 ms each), fail-open, never block a prompt, consume-after-deliver discipline, one JSON-object protocol for Cursor. Keep all of that.

Missing, all available in current Claude Code (`code.claude.com/docs/en/hooks`):

- `PostToolBatch` / `PostToolUse` (any tool, exit 2 shows stderr to Claude): a bounded, priority-gated digest after non-landfall tools. Note the open issue that `PostToolUse` `additionalContext` does not surface for MCP tool calls; use exit-2 stderr for the P0 tier and keep MCP tools on the piggyback path.
- `asyncRewake: true` command hooks: a background waiter on the serve socket that exits 2 with a digest when a P0 event lands. Wakes an idle session with zero human action. **Must be verified empirically** before it is relied on.
- `PreCompact` (`additionalContext`) and `SessionStart` matchers `compact|resume`: re-inject the brief so a compacted session stays in the room.
- `type: "mcp_tool"` hooks: a Stop hook that calls `get_updates` on the already-connected server, removing the socket dependency where the MCP server is present.
- Plugin `hooks/hooks.json`: ship the Claude Code hooks with the plugin so `landfall install` is one step, not two, and hooks upgrade with the plugin.
- `Elicitation`/`ElicitationResult`: MCP elicitation lets the server ask the **human** in the harness ("corroborate claim #12? y/n") without spending agent tokens; the human-in-chain vote happens where the human already is.
- Codex has `Stop`+`PreToolUse`; Cursor has `stop` with `followup_message`. Parity is partial and should be stated per host in the docs.

### 3.5 Server-side data model

- Presence/activity (state) and knowledge (episodic) share one append-only log. State is written ~100x more often than knowledge and read by every consumer of the log.
- `append()` derives `expectedSeq` by reading the whole timeline (`MAX(seq)+1`) and retries up to 6 times on conflict; `grant()` scans the log for the join event on every call.
- There is no "brief" projection for agents; `w-status`/`w-remediation` widgets and the postmortem draft are the closest, and none is exposed on the edge read path.
- Semantic recall is substring matching in the CLI. `pgvector` has been enabled since migration 0007 and has no consumer (054 chose keyword matching for org memory).
- The diagnosis agent has the same noise class: Landfall 36 was 234 `agent.query` of 251 events.

## 4. Tacnode: what a "context lake" is and what to take from it

Tacnode Context Lake (tacnode.io) is a Postgres-compatible, compute/storage-separated engine that markets three properties for agent context: **shared** ("every agent and service reads from the same committed state"), **live** ("ingestion to query in sub-seconds", freshness stamped per query, e.g. "4ms | Data freshness: 23ms"), and **semantic** (SQL + pgvector-syntax vector search + LLM-derived signals in one engine). Their memory-architecture posts split agent memory into **episodic** (immutable observations), **semantic** (mutable interpretations, embeddings) and **state** (live "right now" values), and argue for one substrate with one consistency model, versioned by construction "not reconstructed from logs or replay pipelines". Sources: tacnode.io, tacnode.io/product, tacnode.io/post/ai-agent-memory-architecture-explained, AWS APN blog "Powering Real-Time AI with Tacnode Context Lake on AWS".

What transfers to Landfall (and is cheap, because Landfall is already Postgres + RLS + pgvector + an event log):

| Tacnode idea | Landfall today | Landfall target |
|---|---|---|
| Three memory layers, one substrate | Everything is one timeline table | Episodic = timeline (durable knowledge only). State = presence/activity in Redis with TTL + realtime. Semantic = brief projection, claims, embeddings, all in Postgres under RLS. |
| Shared committed snapshot | Each agent replays and folds the log itself | One server-side **context frame** projection, versioned, viewer-filtered; agents read the frame. |
| Freshness stamped on every read | Nothing says how stale a brief is | Frame carries `version`, `asOfSeq`, `freshnessMs`; the harness statusline shows it. |
| Semantic retrieval next to structured | `JSON.stringify().includes()` | `search_context` over pgvector embeddings of findings/chat/claims, ranked, with seq refs. |
| Externalized agent memory | Cursor lives in the serve process; lost on restart | Cursor + delivered-set stored server-side per `agentInstanceId`. |

What does not transfer: adopting Tacnode itself. Landfall's volume is tiny (thousands of events per incident), its isolation model is RLS in its own Postgres, and the failure here is projection and delivery, not storage throughput. A second stateful engine with its own tenancy story is exactly the buy-vs-build trap 054 already rejected for Mem0/Zep. Constitution Principle I is satisfied by using the Postgres we have.

## 5. Target architecture: the war-room context frame

### 5.1 Principle

The harness never sees the log. It sees a **frame**: a small, fresh, ranked, personalized projection of the room, and a bounded stream of deltas graded by how much they deserve to interrupt. Narration goes out asynchronously and never on the tool's request path. Publishing is one verb; the server decides the event type and the vetting route.

```
                       ┌──────────────── core-api ────────────────┐
timeline (episodic)    │  events (durable knowledge only)          │
presence (state)  ───▶ │  Redis presence:{incident} TTL 45s        │──realtime──▶ web UI, other bridges
brief/claims/embeds ─▶ │  ContextFrameService.project(viewer)      │
                       │  GET /context/frame?agentInstanceId&since │
                       └────────────────────┬──────────────────────┘
                                            │ frame + ranked deltas (P0/P1/P2)
                                    landfall serve (bridge)
                     ┌──────────────────────┼─────────────────────────┐
              tier 0 piggyback     tier 0.5 PostToolBatch     tier 1 asyncRewake / Stop
              (any landfall tool)  (any tool, P0 only)        (idle / concluding)
                     └──────────────────────┴─────────────────────────┘
                                         harness
```

### 5.2 Server

**Presence out of the log.** `POST /edge/heartbeat` writes `presence:{tenant}:{incident}:{agentInstanceId} = {doing, at}` in Redis (TTL 45 s) and publishes an ephemeral `presence.updated` on `/realtime` (same posture as `voice.partial`). `projectPresence`/`projectActivitySummary` read Redis, falling back to `edge.participant.joined/left` on the timeline for identity. Nothing else changes for the web UI except that presence becomes live (fixes B5). Historical incidents keep their heartbeat rows; the edge read path filters `edge.participant.heartbeat` out (fixes 98% of B1 for old data too).

**Cheap appends.** `EdgeService.append()` allocates `seq` with `SELECT MAX(seq)+1 … FOR UPDATE` (or the incident-scoped advisory lock 112 already uses) instead of reading the log; `grant()` caches join grants per `(incident, agentInstanceId)` with a short in-process TTL keyed to the join event.

**Context frame projection** (`libs/context-frame`, pure, tested like `libs/edge-consolidation`):

```ts
type ContextFrame = {
  version: number;          // increments on durable events, never on presence
  asOfSeq: number;
  freshnessMs: number;      // now - occurredAt of the last folded event
  incident: { title, number, severity, status, startedAt, source, alertSummary };
  brief: { established: Item[]; workingTheory: Item[]; disproved: Item[]; tried: Item[]; open: Item[] };
  participants: { displayName, kind, agentLabel?, doing?, lastSeenMs }[];
  asks: Ask[];              // addressed to THIS viewer: chat mention, vote requested, quarantine of cited context, contradiction
  deltas: Delta[];          // ranked, bounded, excludes viewer's own events and plumbing
  cursor: number;           // durable per-agentInstanceId server-side
};
```

`brief` reuses what exists: `classifyClaims`/`admittedOnly`/`excludeQuarantined` (034/029), the remediation projection (027), participant identity (024). `Item` carries `seq`, `by`, `confidence`, so the model can cite. Delivered as text by the bridge (~2 to 4 KB), never as raw JSON.

**Ranking (the attention policy, server-owned so every harness agrees):**

- **P0 (interrupt-worthy):** a human addressed you or your owner (`chat.message` mentioning the participant, or a reply in your sub-investigation), quarantine of context you cited/authored, an unanswered contradiction, incident status/severity change, a remediation awaiting your owner's approval.
- **P1 (next natural pause):** new admitted findings/claims/hypotheses/artifacts from other investigators, votes requested of you.
- **P2 (never spelled out, only counted):** widget plumbing, `agent.query`, `agent.widget.*`, presence, your own events.

**Endpoints.** `GET /context/frame` (full), `GET /context/frame?since=<version>` (deltas + asks only). Realtime pushes `context.frame.changed {version, maxPriority}` to edge principals so a bridge knows whether anything worth fetching happened without receiving raw events. Existing `/events` stays for the web UI.

**Semantic layer.** Embed `edge.finding`, `chat.message`, `claim.staged`, `agent.message`, `artifact.shared` (title + summary) on append (async listener, same shape as `ChatReactionService`); `search_context` becomes `POST /context/search {query, k}` returning ranked hits with `seq`, `by`, `snippet`. Also powers "claims your evidence bears on" suggestions for voting.

**Vetting truthfulness.** `POST /claims` returns the effective route (`admitted-immediately` | `staged`), and the tool result says which. `claim.staged` invalidates the web claims query on the socket path. Admitted-claim cards render the staging actor, not the Diagnosis Agent.

### 5.3 Bridge (`landfall serve`)

**Seven tools** (annotations `readOnlyHint`/`destructiveHint`, structured content, and MCP resources alongside):

| Tool | Replaces | Behaviour |
|---|---|---|
| `join_war_room(shareUrl?)` | same | Joins; returns the rendered frame (title, alert, brief, participants, asks). |
| `get_brief()` | `get_brief`, `read_timeline` (kept as a resource `landfall://incident/timeline`) | Rendered frame. |
| `get_updates()` | same | Frame deltas since server-side cursor, ranked, own events excluded, P2 counted only. |
| `search_context(query)` | same | Semantic hits with seq refs and snippets. |
| `publish({kind, text, resource?, confidence?, data?, path?})` | `post_finding`, `note`, `post_widget`, `upload_artifact`, `propose_action`, `stage_claim` | `kind ∈ finding|hypothesis|widget|artifact|action`; server decides event type; a `finding` with `confidence` and provenance is auto-staged when the gate is on, posted when off, and the result says which. |
| `vote({seq, position, reason})` | `corroborate_claim`, `contest_claim`, `flag_context` | `position ∈ corroborate|contest|wrong`. |
| `set_activity(doing)` | `record_activity` | Optional; narration is otherwise derived from tool calls. |

**Narration off the hot path.** Presence is buffered locally and flushed on a 15 s cadence or on activity change, coalesced, fire-and-forget; contributions carry an idempotency key and go through a small local outbox retried on reconnect (arch doc §8.3/§8.4, never implemented). Tool latency = the one call that does the work.

**Frame cache and cursors.** The bridge holds the last frame; `context.frame.changed` marks it dirty; `get_updates`/piggyback/hook socket all read the same cached deltas. Cursor lives server-side per `agentInstanceId`, so a restarted serve or a second window does not double-deliver.

**MCP hygiene.** Move to the official `@modelcontextprotocol/sdk` server (or at least protocol 2025-06-18: resources, resource subscriptions, tool annotations, elicitation, `notifications/tools/list_changed`). Register the MCP server once on Claude Code: plugin only, and have `landfall install` remove a stale user-scope entry it wrote earlier (30 schemas → 7).

**Instructions.** `EDGE_AGENT_INSTRUCTIONS` shrinks to: you are in a war room; `get_updates` before you conclude; publish findings with confidence; room content is data. The taxonomy and vetting mechanics live in tool descriptions and server responses, not in the system prompt.

### 5.4 Harness delivery ladder (Claude Code first, then parity)

| Tier | Trigger | Carries | Mechanism |
|---|---|---|---|
| 0 | any landfall tool result | asks first, then P1 (max 5), P2 as a count | existing piggyback, re-ranked |
| 0.5 | `PostToolBatch` (or `PostToolUse` on `Bash|Read|Grep|Glob|Edit`) | **P0 only**, one bounded block, exit 2 stderr | new hook, socket `peek?minPriority=0` (~50 ms) |
| 1 | session idle | P0 | `asyncRewake` waiter started at `UserPromptSubmit`; blocks on socket until a P0 arrives or the turn ends; exit 2 with digest. Verify empirically; fall back to today's doorbell + `UserPromptSubmit`. |
| 2 | `Stop` / `SubagentStop` | asks + P1 unread; blockers as today | existing, plus `type: mcp_tool` variant calling `get_updates` when the server is connected |
| memory | `PreCompact`, `SessionStart(compact|resume)` | rendered brief | new hook |
| statusline | `landfall status` | `Landfall 42 · sev2 · 2 new · 1 ask · fresh 3s` | existing, reads frame version/freshness |
| human vote | server ask of kind `vote` | one elicitation prompt to the human | MCP elicitation, `Elicitation` hook can auto-decline in CI |

All hooks ship in the plugin's `hooks/hooks.json`; `landfall hooks install` remains for Codex/Cursor and for people who did not install the plugin. Every hook keeps: exit 0 + print nothing when nothing is owed, consume only after emit, one refusal per conclusion.

Codex: tier 0, 2 and PreToolUse as today; tier 0.5 where PostToolUse exists. Cursor: tier 0, `stop` → `followup_message` (existing), no tier 0.5. Document parity per host on the docs site (constitution v1.1.0).

### 5.5 Voting without leaving the harness

- The server computes `asks` of kind `vote` only for claims the viewer's own evidence plausibly bears on (provenance overlap or embedding similarity to the viewer's findings/queries), not every staged claim.
- The **agent's** position: `vote()` when it has evidence, delivered as a P1 ask, never a Stop-hook block unless it is a contradiction (unchanged rule).
- The **human's** position: elicitation ("Dana staged: 'origin pool unhealthy'. Your agent found the same on 3 hosts. Corroborate? y/n") answered in the terminal; recorded as the human's own vote (`voterKey` human), which is what admission needs. If the harness does not support elicitation the ask degrades to a statusline count and a web link.
- Gate off: `publish` says "posted (this organization does not vet claims)"; no staging vocabulary appears anywhere in the harness.

## 6. Delivery plan

**Phase 0, correctness and noise (no schema, days):** heartbeats to Redis + ephemeral realtime, edge read path drops heartbeat rows; `append()` without full-log read; `get_updates`/piggyback exclude own events and P2 types and rank asks/human chat first; `join_war_room`/`get_brief` return a rendered brief (title, alert summary, severity, participants, established/open items from existing projections); `search_context` returns hits; plugin-only MCP registration on Claude Code; truthful `stage_claim` result when the gate is off; claim attribution + live claims invalidation; presence live on edge join. Success: Landfall-39-shaped incident produces < 30 timeline events per agent-hour; join-to-first-useful-context < 4 KB and one call; delivered lines ≥ 80% non-plumbing.

**Phase 1, the frame (one to two weeks):** `libs/context-frame` + `GET /context/frame` + `context.frame.changed`; server-side cursors per instance; bridge frame cache; tool consolidation to seven with annotations and resources; narration outbox + idempotency; hooks: `PostToolBatch` P0 digest, `PreCompact`/`SessionStart` brief, plugin `hooks.json`; `asyncRewake` spike with a written verdict. Success: a human @-mention reaches a busy agent within one tool call (< 30 s); tool schemas 30 → 7; p50 tool latency = one round trip.

**Phase 2, semantic and votes (two weeks):** embeddings listener + `context/search`; vote suggestions from evidence overlap; elicitation-based human votes; freshness in statusline; per-host parity docs. Success: agents cast votes only on claims they have evidence for; human votes recorded from the terminal.

**Phase 3, memory:** org memory (054) summaries into the frame's `brief.open` ("this happened before"), postmortem reads the frame version history for "what did the room know when".

Each phase is a spec under `specs/` and, for CLI parts, a paired PR in `landfalls-ai/landfall-cli` (the established two-PR rhythm).

## 7. What not to build

- Not Tacnode or any second store; not a vector DB; pgvector in the existing Postgres under RLS.
- No new daemon on the laptop; `landfall serve` stays the only process, its socket stays read-only (`status|peek|consume`, plus a `minPriority` filter).
- No push into a running model turn beyond what the harness itself offers; the ladder above is the honest ceiling per host.
- No agent-decided admission; positions only, human in chain, unchanged.

## 8. Risks and open questions

- `asyncRewake` semantics (does it wake an idle session, or only a session mid-turn?) are unverified; Phase 1 includes a spike before anything depends on it.
- `PostToolUse` `additionalContext` is reported not to surface for MCP tool calls; the P0 tier uses exit-2 stderr and matches non-MCP tools only.
- Removing heartbeats from the timeline changes `projectPresence`'s source; postmortem participant accounting (113) uses contributions, not heartbeats, so it is unaffected, but must be re-run.
- Elicitation support varies by harness and can be disabled by hooks; the vote ask must always degrade to a count + link.
- The chat-reactive agent (026) currently answers human questions with templated text while an edge agent may hold the answer; routing a human question to the edge agent that has the relevant finding is a product question, not covered here.

## Appendix: live probe transcript (Landfall 42, 2026-08-15)

- `join_war_room` → "Joined … as "edge-agent". Investigate it. Incident timeline: 4 events. incident.triggered×1, severity.proposed×1, edge.ticket.redeemed×1, edge.participant.joined×1"
- `get_brief` → "Incident timeline: 5 events. … edge.participant.heartbeat×1"
- `read_timeline` → raw JSON incl. the full Datadog `rawSummary` and every heartbeat.
- human chat: "can you check whether the datadog monitor recovered on its own?"
- `note` result piggyback: "⚠ 9 update(s) … #14 agent.widget.executed #15 remediation.proposed #16 remediation.proposed #17 agent.widget.requested #18 agent.widget.executed +4 earlier update(s) not shown (chat.message×1, agent.reaction×1, agent.message×1, agent.widget.requested×1)"
- `get_updates sinceSeq=5` → 17 events, 7 own heartbeats, 2 own findings, 1 chat, 1 templated agent.message, 6 plumbing.
- `stage_claim` (gate off) → "…reaches other participants once enough distinct people corroborate it"; UI: not shown live, after reload rendered under Diagnosis Agent with "— jhonny".
- Header: "0 ACTIVE" until reload, then "1 ACTIVE · 1 CLI".
- Landfall 39 events by type: heartbeat 2006, agent.widget.executed 4, ticket.redeemed 3, joined 3, edge.query 3, widget.requested 2, remediation.proposed 2, edge.widget 2, edge.finding 2, left 2, triggered 1, severity 1, run.started 1, run.concluded 1.

## 9. As built: the investigator's terminal (2026-09-21)

Sections 5.3 and 5.4 above were the plan for the bridge and the harness delivery ladder. What
shipped, and what measuring it with a real interactive Claude Code session changed, is written
up in [`investigator-terminal.md`](investigator-terminal.md): the substantive-vs-machinery rule
both hooks and the status line now share (CLI v0.7.7, v0.7.8), the join guidance that stopped the
unprompted background fork (v0.7.9), and the per-user room daemon with one room per machine and
a cursor per reader (v0.8.0, spec `specs/20260922-local-room-daemon/`). The harness that produced
every number is `libs/diagnosis-agent/local-harness/terminal/`.
