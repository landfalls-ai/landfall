# Landfall monorepo baseline: existing agent-integration machinery and server APIs for a local companion

Scope: the repository at `/home/user/landfall`, HEAD `c632894` (2026-09-29, "feat(context): the Context tab as a Ledger timeline (#2302)"), read-only. Every link below points at a repository file (relative to this notes file) with the line number(s) read. Status tags: **[SHIPPED]** = code present at HEAD; **[SPECIFIED]** = decided in a spec, not (fully) built; **[OWED]** = recorded as owed by the operator; **[OPEN]** = recorded as undecided. The Go CLI (`external/landfall-cli`, repo `landfalls-ai/landfall-cli`) is covered by another researcher; it appears here only where monorepo specs record decisions about it.

## Q1. What Landfall Edge does today with ACP and local agents

### Takeaway
Landfall Edge (a macOS Electron app plus a launchd daemon) already has three "attach tiers" for a responder's own coding agent. **Full** is an ACP proxy (`landfall-edge acp`) that an ACP *client* (an editor, or Buzz Desktop) spawns. It fronts pinned third-party adapters: `@agentclientprotocol/claude-agent-acp@0.70.0`, `codex-acp@1.7.0`, and the native ACP modes of Cursor, Gemini CLI and Copilot. **Default** is a pair of Claude Code hooks: `PostToolUse` for capture and `PreToolUse` as a guardrail gate. **Minimum** is the unmodified Go `landfall` CLI. Edge never renders the agent conversation itself; the ACP client does. The Full tier explicitly costs the responder the harness's native terminal UI. The panel is a companion that shows the room, tier and guardrail state, plus an "attention" badge for votes and urgent deliveries.

### Cited Findings
**Process topology and the ACP proxy [SHIPPED]**
- Full tier = a third process. In ACP the client spawns the agent, so the investigator's editor spawns `landfall-edge acp`. That process holds stdio toward the editor (`AgentSideConnection`), stdio toward a spawned adapter (`ClientSideConnection`), and a Unix socket toward the daemon — [apps/edge/src/acp-agent/main.ts:1-16](../../apps/edge/src/acp-agent/main.ts#L1)
- "Every ACP frame stays on this machine." The only network hop is the daemon's own outbound control-plane connection. A "just proxy ACP to the server" shortcut is forbidden because it would reintroduce `specs/OPEN-WORK.md` gap #7 (the reason feature 033 was killed) — [apps/edge/src/acp-agent/main.ts:18-23](../../apps/edge/src/acp-agent/main.ts#L18); a test asserts the proxy opens no socket, imports no HTTP/WS transport, and uses no `./experimental/` SDK entrypoint — [apps/edge/src/daemon/acp/proxy.ts:32-38](../../apps/edge/src/daemon/acp/proxy.ts#L32)
- Roles: Edge presents itself as an ACP **agent** to the editor and acts as an ACP **client** to the adapter. "ACP v1 defines no proxy role" (zero `proxy/` methods in `@agentclientprotocol/sdk@1.4.0`), so the forwarding layer is a build, not a standard role — [apps/edge/src/daemon/acp/proxy.ts:4-30](../../apps/edge/src/daemon/acp/proxy.ts#L4); spec correction at [specs/20260831-105509-landfall-edge/spec.md:431-433](../../specs/20260831-105509-landfall-edge/spec.md#L431)
- The proxy intervenes at exactly four points: `initialize` (records adapter capabilities, advertises `subagent-transcript`), `session/new` (appends Landfall's MCP server plus a standing frame), `session/prompt` (splices the context block and marks the turn boundary), and `session/request_permission` (asks the local policy decision point, PDP). Everything else passes through *by reference*, because FR-035 forbids modifying the investigator's prompt or the agent's output — [apps/edge/src/daemon/acp/proxy.ts:42-56](../../apps/edge/src/daemon/acp/proxy.ts#L42)
- If the daemon is absent, the proxy degrades rather than failing: the agent still works, capture goes nowhere, and stderr says "GUARDRAILS ARE OFF" — [apps/edge/src/acp-agent/main.ts:25-30](../../apps/edge/src/acp-agent/main.ts#L25), [:400-404](../../apps/edge/src/acp-agent/main.ts#L400). Hosts that show no stderr (Buzz) get the same notice in-band, once per session — [apps/edge/src/daemon/acp/notices.ts:5-22](../../apps/edge/src/daemon/acp/notices.ts#L5)
- Never on the turn path: rules are re-read every 60 s, never per tool call — [apps/edge/src/acp-agent/main.ts:104-119](../../apps/edge/src/acp-agent/main.ts#L104). Capture and decision pushes are fire-and-forget with at most 32 in flight; past that a record is dropped and counted rather than delaying the agent — [apps/edge/src/acp-agent/main.ts:132-143](../../apps/edge/src/acp-agent/main.ts#L132), [:186-235](../../apps/edge/src/acp-agent/main.ts#L186)
- The incident binding is re-read on every `session/new` and every `session/prompt`, so a `/j/` link pasted inside a prompt binds the *next* turn — [apps/edge/src/acp-agent/main.ts:319-326](../../apps/edge/src/acp-agent/main.ts#L319); [specs/20260905-104436-buzz-acp-integration/research.md:186-190](../../specs/20260905-104436-buzz-acp-integration/research.md#L186). Contribution freezes when the server frame's status is `resolved`/`closed` — [apps/edge/src/acp-agent/main.ts:145-154](../../apps/edge/src/acp-agent/main.ts#L145)

**Which agents and adapters [SHIPPED]**
- `ADAPTER_PINS`:
  - claude-code → `@agentclientprotocol/claude-agent-acp@0.70.0`, run with `CLAUDE_CODE_EXECUTABLE` set to the installed `claude`
  - codex → `@agentclientprotocol/codex-acp@1.7.0` (`CODEX_PATH`)
  - cursor → native `cursor agent acp` (2026.08.11)
  - gemini-cli → `gemini --experimental-acp` (0.57.0)
  - copilot → `copilot --acp` (1.0.82)
  - Source: [apps/edge/src/daemon/acp/adapters.ts:94-142](../../apps/edge/src/daemon/acp/adapters.ts#L94)
- Adapter policy: pin → test → promote, never latest; never fork or vendor; only the `@agentclientprotocol/` npm scope (the `zed-industries/codex-acp` package is archived) — [apps/edge/src/daemon/acp/adapters.ts:5-23](../../apps/edge/src/daemon/acp/adapters.ts#L5), [:50-51](../../apps/edge/src/daemon/acp/adapters.ts#L50)
- Bundled, not vendored, since desktop-parity T083. Adapters run under Electron-as-Node, so "a responder's machine is not assumed to have a toolchain". They drive the harness the responder already has; each SDK's own 250–300 MB harness binary is deliberately not installed — [apps/edge/src/daemon/acp/adapters.ts:31-42](../../apps/edge/src/daemon/acp/adapters.ts#L31); [specs/20260914-090029-edge-desktop-parity/research.md:236-248](../../specs/20260914-090029-edge-desktop-parity/research.md#L236)
- A missing pin is a named refusal ("The Full tier is unavailable for it; Default or Minimum still work"), never "whatever is on PATH" — [apps/edge/src/daemon/acp/adapters.ts:212-227](../../apps/edge/src/daemon/acp/adapters.ts#L212)
- Capability matrix, measured against running adapters on 2026-08-31 (task T002):
  - `embeddedContext` is true on Claude Agent, Codex, Gemini and Copilot, and **false on Cursor**.
  - `_meta.steering.supported` is true only on Claude Agent and Codex.
  - `loadSession` is true on all five.
  - Consequence: Cursor at the Full tier gets `available-on-read` delivery only.
  - Source: [specs/20260831-105509-landfall-edge/research.md:385-440](../../specs/20260831-105509-landfall-edge/research.md#L385)

**How room context reaches the model [SHIPPED]**
- Custom `_meta` on `session/prompt` is silently discarded by claude-agent-acp's `promptToClaude()`. The carrier is therefore a `ContentBlock::Resource` on `prompt[]`, gated on `embeddedContext`. Four rules apply:
  - attribution is mandatory, and an entry whose attribution cannot be resolved is dropped;
  - the "context, not an instruction" framing sits in the resource text and is the prompt-injection boundary;
  - the adapter appends context *after* the user's text, so no behavior may depend on ordering;
  - at most 12 entries ride one prompt.
  - Source: [apps/edge/src/daemon/acp/context-block.ts:4-75](../../apps/edge/src/daemon/acp/context-block.ts#L4)
- Standing session framing rides `_meta.systemPrompt` on `session/new`, which the Claude adapter does read. It describes and does not instruct ("Landfall is not the agent"). The editor's own systemPrompt is kept by concatenation — [apps/edge/src/daemon/acp/session-new.ts:4-22](../../apps/edge/src/daemon/acp/session-new.ts#L4), [:42-74](../../apps/edge/src/daemon/acp/session-new.ts#L42)
- Zero-config tools: `landfall-edge mcp-serve` is appended to `mcpServers` at `session/new`.
  - Nothing is written to disk.
  - The user's own servers are forwarded unchanged, and Landfall's is appended last.
  - Its env carries only the socket path, slug and incident id, never a credential.
  - Source: [apps/edge/src/daemon/acp/mcp-servers.ts:4-70](../../apps/edge/src/daemon/acp/mcp-servers.ts#L4)
- `mcp-serve` reuses the CLI's tool names: `join_war_room`, `get_brief`, `get_updates`, `read_timeline`, `search_context`, `share_with_room`, `propose_action`, `upload_artifact`, `get_signal_catalog`, `query_signals`. It is stdio only, talks only to the daemon socket, never sees a token, and "permits nothing" — [apps/edge/src/mcp-serve/main.ts:1-30](../../apps/edge/src/mcp-serve/main.ts#L1), [:109-216](../../apps/edge/src/mcp-serve/main.ts#L109)

**Interrupt, handoff, degrade [SHIPPED modules]**
- Interrupt order:
  - First choice: `_session/steering` at `priority: "now"`, sent only if `_meta.steering.supported` was observed on that adapter.
  - Otherwise: `session/cancel`.
  - Never a queued message, because incorporation is discretionary (68 s in the measured run).
  - A self-cancel is marked so it is not read as a crash, and queued messages are drained.
  - Source: [apps/edge/src/daemon/acp/interrupt.ts:4-41](../../apps/edge/src/daemon/acp/interrupt.ts#L4)
- Handoff: on the same machine it uses `session/load`. Across machines it reconstructs context from the timeline into a new session, because there is no wire format to move a session. Claim ownership transfers only on explicit human confirmation — [apps/edge/src/daemon/acp/handoff.ts:4-34](../../apps/edge/src/daemon/acp/handoff.ts#L4)
- Tier ladder full → default → minimum → detached, monotone downward within one attach attempt; "detached" is still a working state — [apps/edge/src/daemon/acp/degrade.ts:18-28](../../apps/edge/src/daemon/acp/degrade.ts#L18), [:64-68](../../apps/edge/src/daemon/acp/degrade.ts#L64)

**Capture (the "instrumentation") [SHIPPED]**
- Full-tier capture taps `session/update` (every tool call, its result and the agent's message chunks) off the forwarding path.
  - TUI chrome such as "Please run /login" is dropped.
  - Nested subagent transcripts are flattened unless the draft `subagent-transcript` capability is negotiated.
  - Source: [apps/edge/src/daemon/acp/capture-tap.ts:4-39](../../apps/edge/src/daemon/acp/capture-tap.ts#L4)
- Pipeline order:
  1. classify (data minimization: a closed set of structured fields; raw output is never carried forward);
  2. retain the raw event locally, encrypted, for 7 days;
  3. summarize to one sentence per step;
  4. redact and assert (`serializeCapture`);
  5. meaningfulness gate (drop the entry rather than publish a stub);
  6. durable spool.
  - Capture never blocks the agent: the in-memory channel is bounded at 256 and overflow drops are counted.
  - Sources: [apps/edge/src/daemon/capture/pipeline.ts:1-52](../../apps/edge/src/daemon/capture/pipeline.ts#L1); [classify.ts:4-22](../../apps/edge/src/daemon/capture/classify.ts#L4); [summarize.ts:4-9](../../apps/edge/src/daemon/capture/summarize.ts#L4); [meaningfulness.ts:4-51](../../apps/edge/src/daemon/capture/meaningfulness.ts#L4)
- Deliberate agent contributions go through the same chokepoint and spool:
  - `share_with_room` → `finding` {text, confidence low/medium/high, resource, provenance};
  - a note → `note`;
  - `propose_action` → `action` (propose-only by construction).
  - "Everything shared from an agent is staged server-side."
  - Sources: [apps/edge/src/daemon/capture/finding.ts:4-33](../../apps/edge/src/daemon/capture/finding.ts#L4); [apps/edge/src/daemon/capture/contribute.ts:5-39](../../apps/edge/src/daemon/capture/contribute.ts#L5)

**Default tier = Claude Code hooks [SHIPPED, Claude Code only]**
- `hook-bridge.ts` is the tiny process Claude Code runs on its hooks. It has two modes:
  - `--mode=capture` (PostToolUse): fire-and-forget.
  - `--mode=gate` (PreToolUse): returns a verdict. A refusal emits both exit code 2 and `permissionDecision: "deny"`, read from the shipped Claude Code 2.1.246 bundle. It never emits "allow"; advisory text rides `additionalContext`.
  - Source: [apps/edge/src/daemon/capture/hook-bridge.ts:1-55](../../apps/edge/src/daemon/capture/hook-bridge.ts#L1)
- `install-hooks.ts` writes two journaled, reversible entries into the Claude Code settings file, gate first. Codex and Cursor are refused by name — [apps/edge/src/daemon/harness/install-hooks.ts:1-50](../../apps/edge/src/daemon/harness/install-hooks.ts#L1). The batch event's real name is `PostToolBatch` — [apps/edge/src/daemon/capture/hooks/claude-code.ts:25-31](../../apps/edge/src/daemon/capture/hooks/claude-code.ts#L25)
- The daemon's `attach` verb accepts only claude-code at the Default tier. Any other tier is rejected with "attaching at the "full" tier is not available yet"; the separate host branch handles Buzz — [apps/edge/src/daemon/ipc/write-verbs.ts:485-519](../../apps/edge/src/daemon/ipc/write-verbs.ts#L485)
- Verified live: a real `claude -p` tool call fired the hook and a real `edge.capture.summarized` event reached the war room — [EDGE_AGENT_INTEGRATION.md:1866-1873](../../EDGE_AGENT_INTEGRATION.md#L1866)

**How the user interacts with the running agent**
- The Full-tier process "has no panel"; stderr is its only surface — [apps/edge/src/acp-agent/main.ts:513-520](../../apps/edge/src/acp-agent/main.ts#L513). Buzz Desktop's `buzz-acp` shows the agent's reply in a chat thread — [apps/edge/src/daemon/acp/notices.ts:5-11](../../apps/edge/src/daemon/acp/notices.ts#L5)
- The picker states the Full-tier cost first: "You work in Landfall's interface, not your harness's own. That is the real price of this tier" — [apps/edge/src/panel/ui/attach-modes.ts:9-19](../../apps/edge/src/panel/ui/attach-modes.ts#L9), [:154-160](../../apps/edge/src/panel/ui/attach-modes.ts#L154). The research correction says the precise cost is "the *terminal TUI specifically*; they gain their editor's ACP rendering" — [specs/20260831-105509-landfall-edge/research.md:368-371](../../specs/20260831-105509-landfall-edge/research.md#L368)
- A one-click install cannot attach Full, because "the investigator's OWN EDITOR has to spawn" the ACP session. First run therefore auto-installs Default — [apps/edge/src/panel/ui/attach-modes.ts:366-392](../../apps/edge/src/panel/ui/attach-modes.ts#L366)
- Spec A5: the panel ships first; "An embedded agent session is a later mode, not the entry point" — [specs/20260831-105509-landfall-edge/spec.md:447](../../specs/20260831-105509-landfall-edge/spec.md#L447)
- The productized Full-tier spawner is Buzz Desktop. Edge writes nothing into Buzz; the owner imports a snapshot, and Buzz runs `landfall-edge acp` — [apps/edge/src/panel/ui/attach-modes.ts:249-312](../../apps/edge/src/panel/ui/attach-modes.ts#L249); [specs/20260905-104436-buzz-acp-integration/research.md:192-222](../../specs/20260905-104436-buzz-acp-integration/research.md#L192)

**Attention surface [SHIPPED]**
- The daemon's `attention` verb folds the local mirror into two counts:
  - `votesWaiting`: open proposals this human has not voted on (humans only, latest position wins, via the shared `@landfall/vetting` projection);
  - `urgentDeliveries`: `next-turn` and `interrupt` deliveries not yet shown.
  - Source: [apps/edge/src/daemon/attention.ts:1-60](../../apps/edge/src/daemon/attention.ts#L1)
- The panel polls every few seconds. The Dock badge shows the count, and one OS notification fires per new vote ("<displayId> — your vote is needed", with the statement as the body) — [apps/edge/src/panel/attention-surface.ts:1-71](../../apps/edge/src/panel/attention-surface.ts#L1)

**Daemon IPC and control-plane client [SHIPPED]**
- Panel⇄daemon uses newline-delimited JSON-RPC.
  - Reads are served from the local mirror: `status`, `frame`, `timeline`, `deliveries`, `harnesses`, `guardrails`, `health`, `hosts`, `icons`, the `room.events` long-poll, `attention`, `components`, `cliRooms`.
  - Writes are enqueued with idempotency keys and never carry identity: `vote`, `proposeOpen`/`proposeWithdraw`, `lineClaim`/`lineRelease`/`lineTransferConfirm`, `attach`, `detach`, `installComponent`.
  - ACP verbs: `captureEvent`, `guardrailDecision`. Proxy verb: `api.request`.
  - `FORBIDDEN_VERBS` include `token`, `session`, `exec`, `spawn`, `run`, `writeConfig`, `installHook`, `approve`, `permit`, `allowAction`.
  - Sources: [apps/edge/src/daemon/ipc/protocol.ts:1-39](../../apps/edge/src/daemon/ipc/protocol.ts#L1), [:64-160](../../apps/edge/src/daemon/ipc/protocol.ts#L64), [:261-271](../../apps/edge/src/daemon/ipc/protocol.ts#L261), [:414](../../apps/edge/src/daemon/ipc/protocol.ts#L414), [:555-567](../../apps/edge/src/daemon/ipc/protocol.ts#L555)
- The realtime loop copies four behaviors from the web app's `useLiveRoom`: resync from `lastSeq`, dedupe by `seq`, treat a gateway `error` as a disconnect, and refetch on every connect. The socket.io client is WebSocket-only and carries the edge session in `auth.token` plus the slug — [apps/edge/src/daemon/control-plane/live-room.ts:4-35](../../apps/edge/src/daemon/control-plane/live-room.ts#L4), [:212-278](../../apps/edge/src/daemon/control-plane/live-room.ts#L212); [socket-io.ts:11-58](../../apps/edge/src/daemon/control-plane/socket-io.ts#L11)
- Edge also reads the Go CLI's room daemon socket (`cliRooms`: rooms, per-reader cursors), so the panel shows the same "untold" count as the terminal — [apps/edge/src/daemon/cli-daemon.ts:1-22](../../apps/edge/src/daemon/cli-daemon.ts#L1)

### Inferences
- The only existing "instrument a live agent session over ACP" machinery (the Full tier) inverts the proposed UX. The responder must drive the agent from an ACP client (an editor or Buzz), not from Claude Code's own TUI. So "`landfall --agent claude`, native session uninterrupted" cannot reuse the Full tier unchanged. Keeping the TUI would need Landfall to *be* the ACP client, which is a new UI surface — and exactly the cost R2 recorded.
- The shipped mechanism that keeps the native Claude Code TUI *and* captures automatically is the Default tier: `PostToolUse`/`PostToolBatch` for capture and `PreToolUse` for the gate. It is the closest existing analogue of "background instrumentation".
- All of `apps/edge` is TypeScript/Electron and macOS-only. A Go CLI companion can reuse its contracts and lessons (carrier choice, framing, drop-not-delay, capability gating), but not its code.

### Gaps
- No file read records a live end-to-end Full-tier run through a third-party *editor* (Zed/JetBrains). The documented live Full-tier path is Buzz Desktop. No code in `apps/edge/src` writes an editor's ACP agent configuration: a grep for `agent_servers`/`zed` found only the adapter-scope comments at [apps/edge/src/daemon/acp/adapters.ts:19-23](../../apps/edge/src/daemon/acp/adapters.ts#L19).
- `git log` on the ACP paths shows only one commit in this checkout, so ship dates rest on the spec records.

## Q2. Which past specs decided what about ACP, hooks, MCP, PTY wrapping, background observation and auto-share vs approval (and what they rejected)

### Takeaway
The record is consistent across specs:
- MCP (the stdio `landfall` CLI) is the portable primary.
- Vendor hooks are optional add-ons.
- ACP is adopted only as a *local*, opt-in Full tier that costs the TUI.
- OS/shell/network instrumentation is rejected.
- The Claude Agent SDK streaming lane lost: push is a tie with ACP, it owns a subprocess plus the whole UX, and it is Claude-only.
- Transcript tailing was rejected as the default and fenced behind per-session opt-in, a local preview/confirm step, and staging.
- Classification is deterministic and model-free; the background worker never votes.
- Measured fact: nothing can push into an *idle* Claude Code session.
- There is **no** product decision about wrapping the Claude Code TUI in a PTY. tmux appears only in a test harness.

### Cited Findings
**EDGE_AGENT_INTEGRATION.md (architecture record)**
- MCP is "the portable compatibility layer". Hooks may improve capture, "but the core product must not depend on them". Landfall "cannot guarantee that every agent host will inject an unsolicited update into an active model turn" — [EDGE_AGENT_INTEGRATION.md:47-50](../../EDGE_AGENT_INTEGRATION.md#L47)
- Non-goals: streaming raw terminal output without redaction and policy; depending on "one model vendor's private protocol or lifecycle hooks"; guaranteeing mid-turn injection — [EDGE_AGENT_INTEGRATION.md:78-89](../../EDGE_AGENT_INTEGRATION.md#L78)
- The alternatives and their decisions:

  | Alternative | Decision | Source |
  |---|---|---|
  | §5.3 vendor plugins and hooks | "Build optional adapters over the edge bridge after the portable MCP path works"; implemented for Claude Code only, as Edge's Default tier | [EDGE_AGENT_INTEGRATION.md:231-259](../../EDGE_AGENT_INTEGRATION.md#L231) |
  | §5.4 CLI-only explicit publication | Fallback only | [:261-276](../../EDGE_AGENT_INTEGRATION.md#L261) |
  | §5.5 hosted agents | A possible future enterprise mode | [:278-293](../../EDGE_AGENT_INTEGRATION.md#L278) |
  | §5.6 filesystem/shell/network instrumentation | "**Reject**" (intrusive, captures unrelated work and secrets, endpoint-security burden) | [:295-309](../../EDGE_AGENT_INTEGRATION.md#L295) |

- §8.2: MCP resource notifications leave it to the host whether to read; so expose both resources (`landfall://incident/...`) and tools, and call `get_updates` at task boundaries — [EDGE_AGENT_INTEGRATION.md:699-724](../../EDGE_AGENT_INTEGRATION.md#L699). §16: if a host ignores notifications, keep `get_updates`, notify the human in the terminal or editor, mark freshness, and use optional vendor hooks at safe boundaries — [:1129-1134](../../EDGE_AGENT_INTEGRATION.md#L1129)
- §11 and §20 (ratified): "finding-first" publication.
  - Presence is automatic.
  - "Sanitized command and file activity is not streamed unless an organization or incident explicitly enables it."
  - "source code, raw commands, raw output, and agent transcripts local by default."
  - "Require explicit structured publication for durable room knowledge."
  - Claude Code is the first native reference adapter.
  - Push to the bridge, cursor-based pull into agent context.
  - Local agents propose, never execute.
  - Sources: [EDGE_AGENT_INTEGRATION.md:858-877](../../EDGE_AGENT_INTEGRATION.md#L858), [:1284-1306](../../EDGE_AGENT_INTEGRATION.md#L1284)
- §21 [OPEN]: "Should an Incident Commander be able to request a context refresh from attached agents, or only send a notification that the local user chooses to apply?" — [EDGE_AGENT_INTEGRATION.md:1308-1311](../../EDGE_AGENT_INTEGRATION.md#L1308)
- Auto-attach "monitoring posture" (story #192), described as a **workplace-monitoring boundary**. The operator decided on 2026-08-06:
  - arm "Only during a declared incident" (this overrides the shipped always-armed-but-inert behavior);
  - rules may send only `{category, entityHints, startedAt}` from a per-person policy file;
  - "Nothing is extracted or inferred from the command line";
  - retention of declared intents is **STILL OPEN and a rollout blocker**.
  - Source: [EDGE_AGENT_INTEGRATION.md:1658-1758](../../EDGE_AGENT_INTEGRATION.md#L1658)

**Landfall Edge (`specs/20260831-105509-landfall-edge`)**
- Revision note: the CLI is kept as-is and becomes the Minimum tier, unmodified; Edge is additive — [spec.md:8-17](../../specs/20260831-105509-landfall-edge/spec.md#L8). Appendix A1 tier table: the Full tier's cost is "Investigator loses their harness's native interface" — [spec.md:421-429](../../specs/20260831-105509-landfall-edge/spec.md#L421)
- Binding FRs:

  | FR | Rule | Source |
  |---|---|---|
  | FR-008 | Capture without reporting | [spec.md:248](../../specs/20260831-105509-landfall-edge/spec.md#L248) |
  | FR-013 | Capture never blocks the investigator | [:253](../../specs/20260831-105509-landfall-edge/spec.md#L253) |
  | FR-034 | "MUST NOT hold the investigator's model credentials or sit in the path of model API traffic" | [:288](../../specs/20260831-105509-landfall-edge/spec.md#L288) |
  | FR-035 | Must not modify prompts or output; may prepend context and may interrupt | [:289](../../specs/20260831-105509-landfall-edge/spec.md#L289) |
  | FR-036 | Pre-existing config is untouched; own additions are marked and reversible | [:290](../../specs/20260831-105509-landfall-edge/spec.md#L290) |

- Out of scope: "Voting inside the AI harness's own terminal interface"; "Building or hosting an AI agent"; "Sitting in the path of model API traffic" — [spec.md:406-413](../../specs/20260831-105509-landfall-edge/spec.md#L406)
- R2 decision: build the Full tier. The gap #7 blocker is directional (a hosted Landfall *invoked through* ACP), and every frame stays local. Wording correction: "no *stable* network transport" — [research.md:196-226](../../specs/20260831-105509-landfall-edge/research.md#L196)
- R2 on the Claude adapter: it wraps the Claude Agent SDK, but "spawns the real Claude Code CLI" and reads the real user/project/local/MDM settings, skills, hooks and MCP servers — [research.md:228-245](../../specs/20260831-105509-landfall-edge/research.md#L228)
- R2 rejected alternatives:
  - defer the Full tier until ACP HTTP/WS transport stabilizes;
  - **revive the Claude Agent SDK streaming-input lane** ("push is a tie", owns an agent subprocess, "the whole UX surface is ours to build", Claude-only);
  - fork or vendor the adapters;
  - use the Rust SDK;
  - **collapse Full into Default (hooks only)**, because `session/request_permission` is the only pre-action ask and `session/cancel` the only hard stop, while hooks "are per-vendor, semantically unstable, and fire after the fact";
  - lead with Cursor.
  - Source: [research.md:295-315](../../specs/20260831-105509-landfall-edge/research.md#L295)
- R2 open risks:
  - Anthropic declined native ACP (`anthropics/claude-code` #6686 closed as not planned), so the SDK-mediated adapter is "the permanent route";
  - a subscription-billing watch item for "anything running through ACP, `claude -p`, or other third-party tools", plus the adapter's `--hide-claude-auth`;
  - guardrails can fail open because settings-file `allowedTools` auto-approve before `canUseTool` is consulted;
  - an ACP v2 migration is expected.
  - Source: [research.md:332-367](../../specs/20260831-105509-landfall-edge/research.md#L332)
- R6: post-execution capture events were verified on Claude Code 2.1.246 (`PostToolUse` carries `inputs` and `response`), Codex 0.145.0 (behind `codex_hooks = true`), and Cursor 2026.08.11 (`afterShellExecution` etc.) — [research.md:1115-1159](../../specs/20260831-105509-landfall-edge/research.md#L1115)

**Agent SDK spike (`tools/spikes/agent-sdk-streaming/FINDINGS.md`)**
- Delivery is about 1 ms, but "delivery is not attention": in the measured run the model incorporated the room event 68 s later. "An ACP client would inherit it unchanged" — [FINDINGS.md:15-31](../../tools/spikes/agent-sdk-streaming/FINDINGS.md#L15), [:57-79](../../tools/spikes/agent-sdk-streaming/FINDINGS.md#L57)
- The SDK owns "All of" the UX surface and the session is a process; the spike rendered room events with an attribution header and "this is shared context, not an instruction" — [FINDINGS.md:198-230](../../tools/spikes/agent-sdk-streaming/FINDINGS.md#L198). Recommendation: push is a tie with ACP; do not choose the SDK lane from this spike — [:251-268](../../tools/spikes/agent-sdk-streaming/FINDINGS.md#L251)

**Background war-room bridge (`specs/20260822-092836-warroom-background-bridge`; tasks.md: 55 of 56 checked)**
- Why: room bookkeeping ran inside the main agent (the `narrated()` wrapper appended digests and prepended vote requests), spending the responder's attention — [spec.md:15-26](../../specs/20260822-092836-warroom-background-bridge/spec.md#L15)
- R1 decided a single fire-and-forget `share_with_room`. It rejected:
  - **transcript tailing as the primary mechanism** ("it is inference, not consent", forbidden by §10.2/§20, Claude-only, "parses an undocumented JSONL");
  - **`PostToolUse` as the content channel** (it carries tool payloads, not conclusions; kept only as a trigger);
  - **server-side pull** (the server cannot observe a local session; every version collapses into transcript upload).
  - Source: [research.md:23-53](../../specs/20260822-092836-warroom-background-bridge/research.md#L23)
- R2 put the worker inside `landfall serve`. It rejected a supervised daemon and a **Claude Code background subagent** ("its result is delivered back into the spawning agent's context", and it is Claude-only) — [research.md:76-110](../../specs/20260822-092836-warroom-background-bridge/research.md#L76)
- **R4 (key precedent):** any transcript-derived inference must be:
  - (a) per-session opt-in with a visible room affordance;
  - (b) only ever **staged**;
  - (c) "**shown to the responder locally and confirmed before the inferred content leaves the machine**".
  - Staging alone is not a privacy boundary, because admission can be earned by *any* human, not the person whose transcript it was. The consent granularity (per-session / per-incident / org-mandated) is a compliance question not to be defaulted.
  - Source: [research.md:143-168](../../specs/20260822-092836-warroom-background-bridge/research.md#L143); preserved in the authoritative Go re-grounding at [research-go-regrounding.md:23-24](../../specs/20260822-092836-warroom-background-bridge/research-go-regrounding.md#L23)
- R6: the Stop gate stays, and the bridge must never discharge it — [research.md:186-209](../../specs/20260822-092836-warroom-background-bridge/research.md#L186). R7: `PostToolUse` is a trigger, not content, and "not zero-setup" — [:211-230](../../specs/20260822-092836-warroom-background-bridge/research.md#L211)
- Spec decisions:
  - D1: one room identity with per-item provenance, because a second identity would inflate quorum.
  - D2: `propose_action` stays explicit; the classifier must never emit `action`.
  - D4: keep agent-initiated pull; remove only involuntary push.
  - D5: classification is bridge-local, deterministic, with no model.
  - D6: the trigger hook is Claude-Code-only.
  - D8: reduce inbound noise using the server's per-viewer delta classes (`addressed`/`substantive`/`routine`); only `addressed` reaches the main agent in-band.
  - D9: keep a local mirror; "local inference" explicitly out of scope ("its own decision").
  - D10: the worker "NEVER casts a vote".
  - Source: [spec.md:124-261](../../specs/20260822-092836-warroom-background-bridge/spec.md#L124)
- FR-007: activates by default on join. **FR-009: "Content inferred without an explicit hand-off (e.g. from transcript data) MUST NOT be published directly; it MAY only be staged as a proposal requiring separate confirmation."** — [spec.md:300-304](../../specs/20260822-092836-warroom-background-bridge/spec.md#L300)

**Local room daemon (`specs/20260922-local-room-daemon`, Implemented: CLI v0.8.0–v0.8.10, monorepo #2257/#2258)**
- Status: [spec.md:5](../../specs/20260922-local-room-daemon/spec.md#L5). Motivation, measured with real interactive Claude Code sessions:
  - a helper's reads marked items as seen for the person;
  - the person's "anything new?" was answered "nothing since seq 52";
  - "the helper reading and sharing the person's repository within 40 seconds of joining, in every run".
  - Source: [spec.md:8-32](../../specs/20260922-local-room-daemon/spec.md#L8)
- Requirements:

  | FR | Rule |
  |---|---|
  | FR-002/003 | A cursor per named reader; the person's terminal is its own reader |
  | FR-008 | Hold any share containing working-directory content until "the person allows"; "The allowance MUST be the person's action, never an agent's" |
  | FR-009 | Substantive vs machinery classification |
  | FR-010 | The status line reflects the untold count within 10 s |
  | FR-011 | Addressed chat → at most one OS notification per 10 s, never written into a transcript |
  | FR-012 | The Edge panel shows the same numbers |

  Source: [spec.md:203-248](../../specs/20260922-local-room-daemon/spec.md#L203)
- R1: the daemon lives in the Go CLI (`landfall daemon`, on demand). Rejected: making Edge's daemon the room owner (macOS-only, needs the pkg, "inverts the tier model"), a LaunchAgent, and OSS IPC frameworks — [research.md:9-55](../../specs/20260922-local-room-daemon/research.md#L9)
- R4: hold/tell/allow using a workspace fingerprint (`git ls-files`, the last 50 commit hashes, the repo directory name). `landfall allow-cwd` is "a person command, never an MCP tool". Rejected: a model classifier, and blocking cwd reads via `PreToolUse` — [research.md:105-124](../../specs/20260922-local-room-daemon/research.md#L105)
- **R8 (measured 2026-09-21):**
  - Claude Code re-runs `statusLine` only on conversation events unless `refreshInterval` is set ("frozen for three minutes without it").
  - "**Nothing can push into an idle Claude Code session; the prompt hook is the earliest moment.**"
  - MCP resource notifications: "no host tested turns them into a model turn today".
  - Source: [research.md:178-188](../../specs/20260922-local-room-daemon/research.md#L178)
- Host-side push was out of scope to build; the daemon is designed as the single attach point for it — [spec.md:155-175](../../specs/20260922-local-room-daemon/spec.md#L155), [:308-309](../../specs/20260922-local-room-daemon/spec.md#L308). Verified live: the status line showed "· 6 new"; a held finding showed "1 held" and "nothing reached the room" — [verification-us1.md:14-22](../../specs/20260922-local-room-daemon/verification-us1.md#L14); [tasks.md:64](../../specs/20260922-local-room-daemon/tasks.md#L64)

**Incident harness / edge investigator (`specs/20260812-010632-...`)**
- D6: the approval override is a human-typed CLI subcommand plus REST, "**not** a new MCP tool". An MCP tool "is, by construction, something an LLM agent can call on its own initiative", and "MCP has no host-enforced mechanism to guarantee a human, not an agent, decided to invoke a given tool call" — [research.md:50-58](../../specs/20260812-010632-incident-harness-edge-investigator/research.md#L50)
- D8: divergence is computed server-side, piggybacks on the next tool result, and never escalates to a Stop block — [research.md:68-74](../../specs/20260812-010632-incident-harness-edge-investigator/research.md#L68). D10: `landfall status` is registered as Claude Code's `statusLine` over the hook socket; a long-lived pusher was rejected — [research.md:84-90](../../specs/20260812-010632-incident-harness-edge-investigator/research.md#L84)

**Other specs**
- Buzz (`20260905-104436`): `buzz-acp` is an ACP *client*. It spawns an agent per channel, with `--permission-mode` defaulting to `bypass-permissions`, and its persona prompt is only a `[System]` prefix. Edge is modeled as a *host* supporting the Full tier only, and never writes Buzz config — [research.md:11-24](../../specs/20260905-104436-buzz-acp-integration/research.md#L11), [:192-228](../../specs/20260905-104436-buzz-acp-integration/research.md#L192)
- Desktop parity (`20260914-090029`): adapters bundled so no Node/npx is needed; the attach UI became an icon grid (a recorded rule reversal) — [research.md:197-208](../../specs/20260914-090029-edge-desktop-parity/research.md#L197), [:236-248](../../specs/20260914-090029-edge-desktop-parity/research.md#L236)
- MCP Apps (`20260921-160000`, 20/20 tasks):
  - The server declares `io.modelcontextprotocol/ui` unconditionally and never reads client capabilities (its per-request server is stateless); text fallback is structural — [research.md:45-80](../../specs/20260921-160000-mcp-apps-server/research.md#L45).
  - The Go CLI's MCP server is hand-rolled, pinned to protocol `"2024-11-05"`, with no `_meta` and no resources, so adding UI there "is a project" — [research.md:227-240](../../specs/20260921-160000-mcp-apps-server/research.md#L227).
  - [OWED] No test can tell whether a real host renders the frame — [verification.md:1-25](../../specs/20260921-160000-mcp-apps-server/verification.md#L1)
- Agent corroboration gate (`20260920-132909`, 32 of 35 tasks checked): agents alone can admit **only** when a human explicitly turns on "autonomous mode" for the room, not inferred from human silence — [spec.md:19-34](../../specs/20260920-132909-agent-corroboration-toolerror-gate/spec.md#L19)
- Earlier features:
  - 012: `warroom serve`, stdio MCP, "every tool call narrates", propose-only, "stdio only (never a public listener)" — [specs/012-edge-bridge/spec.md](../../specs/012-edge-bridge/spec.md)
  - 021: magic link plus `get_updates` cursor plus push — [specs/021-edge-live-investigation/spec.md](../../specs/021-edge-live-investigation/spec.md)
  - 006 D3: the edge grant is an incident-scoped session capability — [specs/006-edge-agent-consolidation/research.md:20-28](../../specs/006-edge-agent-consolidation/research.md#L20)
  - 030 D4: mobile is "a pure lens, not a participant" (read-only, no presence side effect) — [specs/030-mobile-mcp-access/research.md:28](../../specs/030-mobile-mcp-access/research.md#L28)
  - 049 R1: register through each harness's own CLI — [specs/049-cli-mcp-harness-installer/research.md:20](../../specs/049-cli-mcp-harness-installer/research.md#L20)

### Inferences
- "Suggest, never auto-share" is already the recorded rule for **inferred** content (background-bridge FR-009 and R4; local-room-daemon FR-008). The monorepo, however, draws a line between **activity capture** (summarized tool steps) and **findings** (conclusions).
  - Edge's Default and Full tiers publish activity capture automatically once the investigator opts into the tier.
  - The ratified §20 rule says activity is not streamed "unless an organization or incident explicitly enables it".
  - A grep for "finding-first" returns only the two EDGE_AGENT_INTEGRATION.md hits, so the Edge spec never reconciles the two.
- Approval of anything the agent (or a Landfall inference) proposes has consistently been placed **outside the agent's tool surface**: `landfall allow-cwd`, the declare-on-confirm key press, the override CLI subcommand, and web/panel clicks. An "approve suggested finding" action should follow the same rule.
- An ACP-based "launch and instrument" design meets three recorded problems:
  - the native-TUI cost (research.md:368-371);
  - Anthropic declined native ACP, so the Claude path is Agent-SDK-mediated;
  - a recorded subscription-billing watch item.
  A hooks-plus-daemon design is the path the organization has actually shipped for the native TUI.

### Gaps
- `specs/OPEN-WORK.md` (gap #7) and the killed feature 033 were not read directly; their content is known here only as quoted in Edge's R2.
- The background-bridge pre-spec memo's options other than A, B and D were not read.

## Q3. Server-side surface a background companion could consume or produce

### Takeaway
Everything a local companion needs already exists as authenticated REST plus a socket.io stream:
- redeem a `/j/` link for an 8-hour incident-scoped edge session;
- `edge/join` to obtain an `agentInstanceId`;
- heartbeat presence with a free-text `doing`;
- read the per-viewer `context/frame`, `context/delta` and `context/search`;
- subscribe to `/realtime` for `incident.event`, per-participant `incident.delivery` and `presence.updated`;
- post `edge/contributions` (a finding or hypothesis is auto-gated and staged into the admission gate);
- let humans stage, corroborate or admit through `claims`.
Human-only event types (`context.attached`, `steer.recorded`, `beacon.listening.changed` and 14 others) and the server-only types cannot be produced by an agent principal.

### Cited Findings
**Realtime transport [SHIPPED]**
- Namespace `/realtime`; the handshake carries a JWT plus the workspace slug. Client → server: `incident.subscribe` (answered with `incident.snapshot`), `incident.unsubscribe`, and `resync {incidentId, sinceSeq}` (answered with `incident.replay`). Rooms are keyed `tenant:<id>:incident:<id>`; an edge-scoped socket may only join its one bound incident — [apps/core-api/src/realtime/realtime.gateway.ts:50-68](../../apps/core-api/src/realtime/realtime.gateway.ts#L50), [:262-371](../../apps/core-api/src/realtime/realtime.gateway.ts#L262), [:385-392](../../apps/core-api/src/realtime/realtime.gateway.ts#L385)
- Server → client: `incident.event` (broadcast); `incident.delivery` (one already-tiered, already-attributed update addressed to one participant's room, an additive sibling channel); `voice.partial` (ephemeral); `presence.updated` — [apps/core-api/src/realtime/realtime.publisher.ts:180](../../apps/core-api/src/realtime/realtime.publisher.ts#L180), [:250-288](../../apps/core-api/src/realtime/realtime.publisher.ts#L250), [:303-310](../../apps/core-api/src/realtime/realtime.publisher.ts#L303), [:337](../../apps/core-api/src/realtime/realtime.publisher.ts#L337)

**Edge REST routes [SHIPPED]**
- Under `/o/:slug/incidents/:incidentId/edge`:
  - session and presence: `share-link`, `join`, `heartbeat {agentInstanceId, doing}`, `leave`, `presence` (GET), `presence/heartbeat` (web tab);
  - writes: `contributions`, `lines` (claim, release, ruled-out), `proposals` (signal, vote, withdraw);
  - reads: `summary`, `context/frame`, `context/delta`, `context/search`.
  - Source: [apps/core-api/src/edge/edge.controller.ts:56-450](../../apps/core-api/src/edge/edge.controller.ts#L56)
- The same prefix also carries `guardrails` GET/PUT and `action-decisions` — [apps/core-api/src/edge/guardrail-decisions.controller.ts:154-235](../../apps/core-api/src/edge/guardrail-decisions.controller.ts#L154)
- Presence `doing` is client-supplied and ephemeral (the presence store, not the timeline) — [edge.controller.ts:82-86](../../apps/core-api/src/edge/edge.controller.ts#L82); [apps/core-api/src/edge/edge.service.ts:132-141](../../apps/core-api/src/edge/edge.service.ts#L132). For a contribution the server derives `doing` itself; a gated share shows only "<kind> shared, waiting for the room", so its words never travel through presence — [edge.service.ts:333-337](../../apps/core-api/src/edge/edge.service.ts#L333)
- The Edge control-plane client lists the same endpoints (frame, delta, events?sinceSeq, search, plugins, invoke, join, contributions, proposals, votes, lines, action-decisions, guardrails) — [apps/edge/src/daemon/control-plane/client.ts:7-26](../../apps/edge/src/daemon/control-plane/client.ts#L7)

**Share links and principals [SHIPPED]**
- `POST /j/:code/redeem` and `GET /j/:code` — [apps/core-api/src/edge/edge-shortlink.controller.ts:32-49](../../apps/core-api/src/edge/edge-shortlink.controller.ts#L32). A single-use, 15-minute ticket (`aud: landfall-edge-ticket`) is redeemed for an 8-hour session (`aud: landfall-edge`, claim `edge:{slug,incidentId}`). The hosted MCP family (`aud: landfall-mcp`: 30-minute, read-only) was rejected for Edge — [apps/edge/src/panel/ui/JoinFlow.tsx:3-13](../../apps/edge/src/panel/ui/JoinFlow.tsx#L3); [client.ts:81-93](../../apps/edge/src/daemon/control-plane/client.ts#L81)
- The bootstrap instruction block interpolates no user text ("so a room name cannot become prompt injection"); the full guidance comes from the MCP server's `initialize` instructions and the `join_war_room` result — [apps/core-api/src/edge/edge-share.service.ts:38-56](../../apps/core-api/src/edge/edge-share.service.ts#L38)
- Agent vs human: an edge contributor is forced to `kind: 'agent'` with vote key `agent:<instance>`, so an agent can never count as its owner in quorum — [edge.service.ts:401-420](../../apps/core-api/src/edge/edge.service.ts#L401)

**Contributions and the admission gate [SHIPPED]**
- `CONTRIBUTION_KINDS`: finding, note, query, hypothesis, action, widget, capture. `capture` is its own `edge.capture.summarized` event type, deliberately not folded into `edge.finding` — [libs/edge-consolidation/src/types.ts:22-56](../../libs/edge-consolidation/src/types.ts#L22)
- `finding` (non-note) and `hypothesis` are "PROPOSALS to the main context": stamped `gated: true` at append, then staged through `AdmissionService`. A finding is classed "observation" and a hypothesis "causal"; "agents do not choose their bar". `capture` is redacted server-side as well and fails closed — [edge.service.ts:240-307](../../apps/core-api/src/edge/edge.service.ts#L240), [:338-351](../../apps/core-api/src/edge/edge.service.ts#L338); [apps/core-api/src/edge/edge-staging.service.ts:1-55](../../apps/core-api/src/edge/edge-staging.service.ts#L1)
- Claims routes: stage, position (corroborate/contest), verify, withdraw (author only), override (human; demote by a member, admit by an admin), admin admit with required reason, `policy/tighten`, `autonomous-mode/enable|disable`, list, explanation. Identity is always the session subject; override is gated by `assertHumanDecision` — [apps/core-api/src/vetting/admission.controller.ts:1-22](../../apps/core-api/src/vetting/admission.controller.ts#L1), [:53-204](../../apps/core-api/src/vetting/admission.controller.ts#L53)
- The gate defaults on (`ADMISSION_GATE_ENABLED` default `'true'`); the effective gate is the product flag AND the tenant flag — [libs/config/src/config.schema.ts:364](../../libs/config/src/config.schema.ts#L364); [apps/core-api/src/vetting/context-filter.ts:161](../../apps/core-api/src/vetting/context-filter.ts#L161). The vetting routes are `flag`, `vote`, `restore`, `override`, `path`, `attention`, `divergence`, `feed` — [apps/core-api/src/vetting/vetting.controller.ts:38-149](../../apps/core-api/src/vetting/vetting.controller.ts#L38)

**Event-type classes [SHIPPED]**
- `HUMAN_ONLY_EVENT_TYPES` are refused from an edge/guest principal and have the acting member's `displayName` stamped on them — [libs/contracts/src/dto/incidents.ts:65-127](../../libs/contracts/src/dto/incidents.ts#L65). They are:
  - status and lifecycle: `status.changed`, `stage.changed`, `category.changed`, `severity.changed`, `incident.opened`;
  - canvas: `widget.pinned`/`widget.unpinned`, `canvas.layout.saved`;
  - remediation: `remediation.applied-externally`;
  - room context and conversation: `context.attached`/`context.detached`, `steer.recorded`, `beacon.listening.changed`, `chat.reaction`;
  - other human decisions: `memory.proposal.decided`, `related.judged`, `repo.mapping.confirmed`.
- CLAUDE.md records the consequence: "No `set_context` tool … an agent principal cannot append them" — [CLAUDE.md:48-49](../../CLAUDE.md#L48)
- `SERVER_ONLY_EVENT_TYPES` = `incident.triggered`, `severity.proposed` — [incidents.ts:133-147](../../libs/contracts/src/dto/incidents.ts#L133). `AGENT_ONLY_EVENT_TYPES` = `agent.step`, which is refused from a plain member session but *not* from an edge/guest principal — [incidents.ts:153-166](../../libs/contracts/src/dto/incidents.ts#L153). Its payload is `{text ≤200, runSeq}`, where `runSeq` is the `agent.run.started` row — [libs/contracts/src/dto/room-events.ts:151-155](../../libs/contracts/src/dto/room-events.ts#L151)

**The frame behind `get_brief` [SHIPPED]**
- `ContextFrame` fields:
  - `version`, `asOfSeq`, `freshnessMs`;
  - `incident` (title, severity, status, alert source/entity);
  - `brief` {`established`, `workingTheory`, `disproved`, `open`, `awaitingDecision`};
  - `participants` [{displayName, kind, edgeAgentLabel, **doing**, active, lastActiveMs}];
  - `widgetCatalog`;
  - `attachments` [{kind, ref, label, by, stale}];
  - `instructions` {version, body, componentSections};
  - `listening`;
  - `focus` {focus, by}.
  - Source: [libs/context-frame/src/types.ts:12-22](../../libs/context-frame/src/types.ts#L12), [:44-108](../../libs/context-frame/src/types.ts#L44), [:130-181](../../libs/context-frame/src/types.ts#L130)
- Delta items are classed `addressed | substantive | routine`; search hits carry seq, type, by, snippet — [types.ts:184-209](../../libs/context-frame/src/types.ts#L184). The investor deck says `get_brief` "carries admitted findings only" — [pitch/text/2026-09-28-investor-deck.md:296](../../pitch/text/2026-09-28-investor-deck.md#L296)

**Routing, declared intent and room context [SHIPPED]**
- Relevance routing is decided server-side: a pure `route.ts` rule ladder, with `EdgeRoutingService` spending the interrupt budget and publishing. Edge decides only *when* to surface — [apps/core-api/src/edge/edge-routing.service.ts:1-30](../../apps/core-api/src/edge/edge-routing.service.ts#L1); [specs/20260831-105509-landfall-edge/research.md:1165-1200](../../specs/20260831-105509-landfall-edge/research.md#L1165). The default ceiling is 4 interrupts per participant per incident — [spec.md:263](../../specs/20260831-105509-landfall-edge/spec.md#L263)
- Declared intent: `POST /o/:slug/edge/declared-intent` (member; strict schema so classified fields only; audited before resolution; a 404 when the org has not enabled it). An admin toggles it with `GET/PUT /o/:slug/edge/auto-attach` — [apps/core-api/src/edge/declared-intent.controller.ts:1-94](../../apps/core-api/src/edge/declared-intent.controller.ts#L1); [declared-intent.service.ts:1-26](../../apps/core-api/src/edge/declared-intent.service.ts#L1)
- The join-before-create resolver tries three steps under Postgres advisory locks:
  1. an exact entity-hint match to an open incident;
  2. otherwise this person's own open provisional room;
  3. otherwise open a provisional incident.
  - Source: [apps/core-api/src/edge/join-before-create.resolver.ts:1-45](../../apps/core-api/src/edge/join-before-create.resolver.ts#L1)
- Room context attachments: `/o/:slug/incidents/:incidentId/context` (sources, attachments POST/DELETE) — [apps/core-api/src/incidents/room-context.controller.ts:32-58](../../apps/core-api/src/incidents/room-context.controller.ts#L32)

**Hosted MCP connector (MCP Apps) [SHIPPED; live host check OWED]**
- Tools include `list_incidents`, `get_incident_status`, `get_investigation_summary`, `read_shared_context`, `get_manager_brief`, `list_open_decisions`, org history and memory tools, `get_signal_catalog`, `query_signals`, `acknowledge_incident`, `search` and `fetch`, plus a `canvas` UI resource — [libs/mcp-gateway/src/tools.ts:47-318](../../libs/mcp-gateway/src/tools.ts#L47); [libs/mcp-gateway/src/ui-resource.ts:52](../../libs/mcp-gateway/src/ui-resource.ts#L52); CLAUDE.md records the live check as owed at [CLAUDE.md:27](../../CLAUDE.md#L27)

### Inferences
- Which existing flow best matches "Landfall suggests a finding, the human approves, it is shared"? It is a composition, not one flow:
  1. The local pre-send confirmation step already exists in two shipped forms:
     - the CLI's declare-on-confirm: one key press with a 30 s timeout, and only classified fields leave — [pitch/text/2026-09-28-investor-deck.md:318](../../pitch/text/2026-09-28-investor-deck.md#L318);
     - the room daemon's hold/tell/`landfall allow-cwd` flow (FR-008).
     Background-bridge R4 specifies exactly this local preview-and-confirm for inferred content.
  2. After confirmation, the existing `share_with_room` → `POST edge/contributions {kind:'finding'}` path auto-gates and stages the item.
  3. Admission then needs distinct human corroboration, an admin direct-admit with a reason, or an explicitly toggled autonomous mode.
  So the human's "approve" in the proposal is approval **to send**. It is not admission, and it must not be conflated with the room's vote.
- A suggested finding from a background companion should post as the person's single edge identity, with provenance marking it as companion-suggested and human-confirmed (background-bridge D1 and FR-004). The companion should never vote (D10).
- Presence `doing` is the cheapest channel for "what the investigator is doing", because it is ephemeral and not on the timeline. But it takes client free text, so any inferred string would need the same local minimization and redaction as capture.
- `agent.step` looks unusable for a local companion: it needs an `agent.run.started` `runSeq`, and that event is appended only in-process by trusted services. This is inferred from the schema plus the comment at incidents.ts:161-164, not tested.

### Gaps
- Not verified: whether `heartbeat.doing` has a server-side length or format bound. The ContextFrame is known from its types; the full `edge/context/delta` query parameters were not read.

## Q4. Reusable libraries (and what is importable from the Go CLI)

### Takeaway
Every relevant library is a TypeScript workspace package (`"main": "src/index.ts"`), so none can be imported by the Go CLI. A Go companion can reuse them only through the server endpoints they back, or as specifications to port — as `libs/edge-redaction` itself did when it ported the CLI's `redact.go`. An Edge-side (Electron) companion could import them directly.

### Cited Findings
- **libs/edge-redaction**: pure TS with no runtime dependencies, run both on the laptop and in core-api ("one ruleset, two enforcement points"). `serializeCapture` is the single way out. Tier 1 is five families ported from the Go CLI's `internal/spool/redact.go` (key-name matching catches shapeless secrets); tier 2 is the gitleaks corpus adopted as data — [libs/edge-redaction/src/index.ts:1-33](../../libs/edge-redaction/src/index.ts#L1); [libs/edge-redaction/src/redactors.ts:1-30](../../libs/edge-redaction/src/redactors.ts#L1)
- **libs/context-frame**: frame and brief types, the per-viewer delta classifier (addressed/substantive/routine), the `route.ts` routing ladder, attachments, interrupt policy — [libs/context-frame/src/types.ts:158-209](../../libs/context-frame/src/types.ts#L158); design at [research.md:1165-1200](../../specs/20260831-105509-landfall-edge/research.md#L1165). The Go CLI already consumes its output via `GET .../edge/context/delta` — [specs/20260822-092836-warroom-background-bridge/spec.md:177-188](../../specs/20260822-092836-warroom-background-bridge/spec.md#L177)
- **libs/mcp-gateway**: the hosted connector's tools, its redaction idiom, confidence ordering, and the `canvas` UI resource — [libs/mcp-gateway/src/tools.ts:47-318](../../libs/mcp-gateway/src/tools.ts#L47)
- **libs/edge-consolidation**: the actor model (`humanActorId` is always the verified session subject; `agentInstanceId` is server-issued), `EDGE_EVENT_TYPES`, `CONTRIBUTION_KINDS`, `PresenceEntry` — [libs/edge-consolidation/src/types.ts:1-110](../../libs/edge-consolidation/src/types.ts#L1)
- **libs/warroom-ui**: the war-room React surface behind a `WarRoomHost` seam (apiBase, getAccessToken, refreshSession, wsBase/wsPath, link handling). The Edge panel renders the same code — [libs/warroom-ui/src/host.ts:1-81](../../libs/warroom-ui/src/host.ts#L1)
- **libs/org-ui**: org pages rendered by both the web app and Edge via `configureOrgUi` — [libs/org-ui/src/index.ts:1-29](../../libs/org-ui/src/index.ts#L1)
- **libs/buzz-bridge**: the pure Nostr protocol layer (signing, NIP-98, templates, canvas markdown) behind a `RelayClient` port — [libs/buzz-bridge/src/index.ts:1-15](../../libs/buzz-bridge/src/index.ts#L1)
- **libs/vetting**: `projectProposals`, the same fold the server tallies with, which Edge's attention uses — [apps/edge/src/daemon/attention.ts:15](../../apps/edge/src/daemon/attention.ts#L15)
- The CLI is "written in Go … nothing in it is importable from this monorepo" — [CLAUDE.md:204](../../CLAUDE.md#L204)
- Test tooling that could measure a new flow: the investigator-terminal harness runs "plain `claude`" in a tmux pane recorded by asciinema, drives a scripted typist, parses `~/.claude/projects/<cwd>/<sessionId>.jsonl`, and writes an interruption ledger. It supports `--agent=claude` only — [libs/diagnosis-agent/local-harness/terminal/tmux.ts:1-6](../../libs/diagnosis-agent/local-harness/terminal/tmux.ts#L1); [terminal/index.ts:1-34](../../libs/diagnosis-agent/local-harness/terminal/index.ts#L1); [terminal/transcript.ts:5](../../libs/diagnosis-agent/local-harness/terminal/transcript.ts#L5); [.specify/local-investigation-harness/TERMINAL-UX-QUICKSTART.md:1-40](../../.specify/local-investigation-harness/TERMINAL-UX-QUICKSTART.md#L1)

### Inferences
- For a CLI-side companion:
  - The reusable pieces are the *server contracts*: the `/j` redeem, `edge/join`, heartbeat `doing`, frame, delta, search, contributions, claims, and `/realtime`.
  - On the CLI side itself, the room daemon's per-reader cursors, the held-share state and the status-line verb are building blocks, per the monorepo spec records.
  - The TS libraries serve as specifications, particularly edge-redaction parity and context-frame's delta classes.
- For an Edge-side companion, the whole of apps/edge plus these libraries is directly reusable, but it is macOS-only and requires the pkg install (local-room-daemon R1).

### Gaps
- Whether any Go ACP SDK is vendored in the CLI is outside this monorepo; not checked.

## Q5. Product constraints any proposal must honor

### Takeaway
Six rules bind any proposal:
- Constitution V: agents suggest, humans apply outside Landfall. The comms gate is the one approval in the product.
- Constitution IV: the timeline is truth, and every claim carries provenance.
- Constitution II: default-deny tenant isolation.
- Constitution I: buy over build.
- Edge's FR-034/035/036: no model credentials and not in the model-API path; never modify prompts or output; never alter the user's pre-existing config.
- The pitch's claim discipline: "shared context layer", never "replaces", suggest only, and "Nobody in the room can send a command to a harness".

Local-activity inference has been explicitly treated as a workplace-monitoring boundary.

### Cited Findings
- Constitution v2.2.1:
  - I, buy over build; plumbing must record the options evaluated — [.specify/memory/constitution.md:360-371](../../.specify/memory/constitution.md#L360)
  - II, security, default-deny, tenant isolation — [:373-384](../../.specify/memory/constitution.md#L373)
  - III, stateless, N-up-safe — [:386-400](../../.specify/memory/constitution.md#L386)
  - IV, event-sourced truth, "Every agent claim MUST carry provenance" — [:402-412](../../.specify/memory/constitution.md#L402)
  - **V, "Agents and automation suggest; humans apply, outside Landfall … The one approval that exists is the comms gate"** — [:414-426](../../.specify/memory/constitution.md#L414)
  - Version line — [:609](../../.specify/memory/constitution.md#L609)
- Pitch rules:
  - "the shared context layer for live incidents";
  - the product's order: harness joins over MCP, attributed → "nothing enters the shared context until it is admitted" → approved updates go out;
  - "Never say 'replaces'";
  - "Suggest only. Landfall never approves or executes a change."
  - Source: [pitch/README.md:24-45](../../pitch/README.md#L24)
- An open decision flagged in the pitch record: Beacon's own findings skip the admission gate while the deck claims every finding is staged — [pitch/README.md:47-51](../../pitch/README.md#L47)
- Security posture ("The laptop"):
  - `landfall install` adds the MCP server to six harnesses;
  - four Claude Code hooks: updates before each prompt, a stale-conclusion Stop check, a file-change doorbell, declare-on-confirm;
  - "No hook can block a tool call";
  - "Nothing naming the working directory leaves until landfall allow-cwd";
  - "Edge … captures a Claude Code session after one join link and redacts on the laptop";
  - "**Nobody in the room can send a command to a harness.**"
  - Source: [pitch/text/2026-09-28-investor-deck.md:318](../../pitch/text/2026-09-28-investor-deck.md#L318). Trust posture: telemetry is read-only behind the credential wall, and "no agent receives" credentials — [:310](../../pitch/text/2026-09-28-investor-deck.md#L310)
- The strategy review rates "Bring your own harness" as "[Shipped] [passive capture partial]": Edge captures Claude Code only; Codex hooks are flagged off; Cursor and others surface only what the agent chooses to share — [pitch/text/2026-09-27-strategy-review.md:111](../../pitch/text/2026-09-27-strategy-review.md#L111). The Q1 2027 roadmap includes "signed Edge … Codex and Cursor capture" and a Windows CLI — [pitch/text/2026-09-28-investor-deck.md:431](../../pitch/text/2026-09-28-investor-deck.md#L431). A competitor, Glen, "captures Claude Code, Codex and Cursor sessions" — [:339](../../pitch/text/2026-09-28-investor-deck.md#L339)
- Edge FR-034/035/036 and the out-of-scope list: no model credentials or model-API path; never modify prompts or output; no voting inside the harness terminal; do not build or host an agent — [specs/20260831-105509-landfall-edge/spec.md:288-290](../../specs/20260831-105509-landfall-edge/spec.md#L288), [:406-413](../../specs/20260831-105509-landfall-edge/spec.md#L406)
- Redaction: data minimization first, redaction as defense in depth; one ruleset at capture and at export; drop over-redacted entries; raw kept locally for 7 days, never transmitted by default — [spec.md:249-254](../../specs/20260831-105509-landfall-edge/spec.md#L249); [apps/edge/src/daemon/capture/classify.ts:4-22](../../apps/edge/src/daemon/capture/classify.ts#L4)
- Monitoring boundary: arm only during a declared incident; no command-line inference; retention of intent records [OPEN] and a rollout blocker — [EDGE_AGENT_INTEGRATION.md:1680-1758](../../EDGE_AGENT_INTEGRATION.md#L1680)
- PRODUCT_PLAN §4.5 — [PRODUCT_PLAN.md:156](../../PRODUCT_PLAN.md#L156), [:167](../../PRODUCT_PLAN.md#L167), [:173-177](../../PRODUCT_PLAN.md#L173):
  - local agents contribute code context (reproduce, bisect, draft fix);
  - an "Agent Activity lane" shows a *safe* streaming feed per CLI participant;
  - local investigation threads are "logged … as that participant's own sub-investigation";
  - CLI participants are read-only by default and propose, never execute;
  - secrets are redacted from any streamed output.

### Inferences
- The proposed "infer what the investigator is doing" falls inside the recorded monitoring boundary. It would likely need:
  - incident-scoped arming;
  - explicit per-session opt-in with a visible room affordance (R4);
  - a decision on what (if anything) of the inference is retained.
- "Relay room activity back" must stay context-with-attribution, never a command, per the deck's security claim and the framing rule in context-block.ts.

### Gaps
- No recorded decision on whether the org admin can mandate companion capture; background-bridge R4 says this "must not be defaulted to 'org admin can mandate'".

## Q6. Recorded decisions, issues or TODOs on launching Claude Code, TUI wrapping, statusLine, channels, hooks, OpenTelemetry, Agent SDK (grep summary)

### Takeaway
The findings by topic:
- **statusLine**: shipped (the CLI's `landfall status`) and measured.
- **Hooks**: shipped extensively (CLI and Edge).
- **Agent SDK**: evaluated and rejected as a lane, though it underlies the claude-agent-acp adapter.
- **ACP adapters**: shipped in Edge.
- **Claude Code "channels"**: zero references anywhere.
- **Claude Code OpenTelemetry export**: no reference (OTel mentions concern only Landfall's own servers).
- **node-pty / PTY wrapping**: no product decision; tmux appears only in a test harness.
- **A `landfall --agent <x>` launcher**: no recorded decision.

### Cited Findings
- statusLine:
  - `landfall status` is registered as Claude Code's `statusLine` (D10) — [specs/20260812-010632-incident-harness-edge-investigator/research.md:84-90](../../specs/20260812-010632-incident-harness-edge-investigator/research.md#L84)
  - `refreshInterval` is needed or the line freezes — [specs/20260922-local-room-daemon/research.md:180-182](../../specs/20260922-local-room-daemon/research.md#L180)
  - live "· N new" and "1 held" — [verification-us1.md:14-22](../../specs/20260922-local-room-daemon/verification-us1.md#L14); [tasks.md:64](../../specs/20260922-local-room-daemon/tasks.md#L64)
  - status lines for non-Claude hosts are out of scope — [specs/20260812-010632-incident-harness-edge-investigator/spec.md:243](../../specs/20260812-010632-incident-harness-edge-investigator/spec.md#L243)
- Hooks:
  - the CLI's registered Claude Code events are `Stop`, `FileChanged`, `UserPromptSubmit`, `PreToolUse` (as read at pin `6d8c3ba`) — [specs/20260831-105509-landfall-edge/research.md:1121-1127](../../specs/20260831-105509-landfall-edge/research.md#L1121)
  - Edge's own `PostToolUse`/`PreToolUse` — [apps/edge/src/daemon/harness/install-hooks.ts:1-50](../../apps/edge/src/daemon/harness/install-hooks.ts#L1)
  - `PostToolUse` as a trigger in the background bridge (R7) — [research.md:211-230](../../specs/20260822-092836-warroom-background-bridge/research.md#L211)
- Agent SDK:
  - the spike findings — [tools/spikes/agent-sdk-streaming/FINDINGS.md:1-31](../../tools/spikes/agent-sdk-streaming/FINDINGS.md#L1)
  - rejected in R2 — [research.md:300-304](../../specs/20260831-105509-landfall-edge/research.md#L300)
  - the adapter is built on the SDK — [:228-245](../../specs/20260831-105509-landfall-edge/research.md#L228)
  - self-install deliberately skips the SDK's 292 MB bundled binary — [specs/20260914-090029-edge-desktop-parity/contracts/self-install.md:40](../../specs/20260914-090029-edge-desktop-parity/contracts/self-install.md#L40)
- ACP adapter names in code: `@agentclientprotocol/claude-agent-acp` (not the older `claude-code-acp` name) — [apps/edge/src/daemon/acp/adapters.ts:94-107](../../apps/edge/src/daemon/acp/adapters.ts#L94)
- PTY / TUI:
  - a real TUI "needs a real pty. tmux provides one" (test harness only) — [libs/diagnosis-agent/local-harness/terminal/tmux.ts:1-6](../../libs/diagnosis-agent/local-harness/terminal/tmux.ts#L1)
  - OS/shell instrumentation is rejected — [EDGE_AGENT_INTEGRATION.md:295-309](../../EDGE_AGENT_INTEGRATION.md#L295)
  - Edge's capture drops "Claude Code TUI-specific" chrome text — [apps/edge/src/daemon/acp/capture-tap.ts:33-39](../../apps/edge/src/daemon/acp/capture-tap.ts#L33)
- Launching Claude Code:
  - Edge's bundled adapter launches the *installed* `claude` via `CLAUDE_CODE_EXECUTABLE`, but only when an ACP client spawns Edge — [adapters.ts:101-106](../../apps/edge/src/daemon/acp/adapters.ts#L101)
  - "Building or hosting an AI agent" is out of Edge's scope — [spec.md:407](../../specs/20260831-105509-landfall-edge/spec.md#L407)
- Push: "Nothing can push into an idle Claude Code session" — [specs/20260922-local-room-daemon/research.md:183-188](../../specs/20260922-local-room-daemon/research.md#L183)

### Inferences
- The idle-push limitation was measured on 2026-09-21 without evaluating Claude Code's channels feature. If channels permit server-pushed messages into a session, that is new ground the monorepo has never assessed against its framing, attribution and consent rules.

### Gaps
- Grep coverage: the search for Claude Code channels (`claude/channel`, `--channels`, `notifications/claude`, "channels feature") and for `node-pty`/`pty`/`tmux` covered `specs/`, `apps/`, `libs/`, `tools/`, `.specify/`, `demos/` (pty/tmux) and root docs. `pitch/` and `external/landfall-cli` were not grepped for channels.
- There are no issues or TODOs about a `landfall --agent` launcher in the files searched; GitHub issues were not queried.

## Q7. Synthesis: reusable building blocks, and open questions recorded decisions leave for this proposal

### Takeaway
Most server plumbing exists (identity, join, presence `doing`, frame/delta/search, realtime deliveries, gated contributions, admission). So do three local patterns: hold/tell/allow, declare-on-confirm, and a status line fed by per-reader cursors. What is missing is a decision about *how to observe a native Claude Code TUI session and infer from it* in a way that fits the recorded consent, monitoring and attribution rules. The recorded forks below are that decision's inputs.

### Cited Findings
**Reusable building blocks (all SHIPPED unless marked)**

Server:
- `/j/:code/redeem` → an 8-hour incident-scoped session — [edge-shortlink.controller.ts:32-49](../../apps/core-api/src/edge/edge-shortlink.controller.ts#L32)
- `edge/join` → `agentInstanceId`; `heartbeat {doing}`; `presence` — [edge.controller.ts:76-117](../../apps/core-api/src/edge/edge.controller.ts#L76)
- `context/frame`, `context/delta` (addressed/substantive/routine), `context/search` — [edge.controller.ts:163-450](../../apps/core-api/src/edge/edge.controller.ts#L163)
- `/realtime` `incident.event`, `incident.delivery` (per-participant, server-tiered) and `presence.updated` — [realtime.publisher.ts:180-337](../../apps/core-api/src/realtime/realtime.publisher.ts#L180)
- gated finding/hypothesis contributions → admission — [edge.service.ts:290-351](../../apps/core-api/src/edge/edge.service.ts#L290)
- claims routes, including admin admit and autonomous mode — [admission.controller.ts:53-204](../../apps/core-api/src/vetting/admission.controller.ts#L53)
- declared-intent plus join-before-create incident matching, which could inform an incident picker's default choice — [join-before-create.resolver.ts:1-45](../../apps/core-api/src/edge/join-before-create.resolver.ts#L1)

Edge (TypeScript, macOS):
- the ACP proxy with capability-gated context blocks, standing framing, steering interrupt, capture tap and `mcpServers` injection — [apps/edge/src/daemon/acp/proxy.ts:42-56](../../apps/edge/src/daemon/acp/proxy.ts#L42)
- the Claude Code hook bridge (capture and gate) — [hook-bridge.ts:1-55](../../apps/edge/src/daemon/capture/hook-bridge.ts#L1)
- the capture pipeline — [pipeline.ts:1-31](../../apps/edge/src/daemon/capture/pipeline.ts#L1)
- the attention fold and badge — [attention.ts:1-60](../../apps/edge/src/daemon/attention.ts#L1)
- the daemon IPC verbs — [protocol.ts:64-160](../../apps/edge/src/daemon/ipc/protocol.ts#L64)

CLI (per monorepo records):
- `landfall daemon` per-reader cursors, held shares, `allow-cwd`, OS notifications and status line — [specs/20260922-local-room-daemon/spec.md:203-248](../../specs/20260922-local-room-daemon/spec.md#L203)
- bridge mode's single `share_with_room`, a background worker, deterministic classification and a local mirror — [specs/20260822-092836-warroom-background-bridge/spec.md:124-261](../../specs/20260822-092836-warroom-background-bridge/spec.md#L124)

Measurement:
- the terminal harness (tmux + asciinema + transcript parsing; interruption ledger) — [TERMINAL-UX-QUICKSTART.md:1-40](../../.specify/local-investigation-harness/TERMINAL-UX-QUICKSTART.md#L1)

**Open or unresolved questions the recorded decisions leave**

1. Consent granularity for inferred content (per-session, per-incident, or org-mandated) was left as a spec clarification that "must not be defaulted" — [background-bridge research.md:161-164](../../specs/20260822-092836-warroom-background-bridge/research.md#L161)
2. "Local inference" (any model-based reading of the session) is explicitly "its own decision", and the CLI has no model — [background-bridge spec.md:233-236](../../specs/20260822-092836-warroom-background-bridge/spec.md#L233); classification location R5 was resolved only for explicit hand-offs (D5) — [spec.md:147-151](../../specs/20260822-092836-warroom-background-bridge/spec.md#L147)
3. Two rules have never been reconciled:
   - "finding-first" (activity not streamed unless the org or incident enables it) — [EDGE_AGENT_INTEGRATION.md:1287-1288](../../EDGE_AGENT_INTEGRATION.md#L1287);
   - Edge's automatic capture on tier opt-in — [spec.md:248](../../specs/20260831-105509-landfall-edge/spec.md#L248).
4. The monitoring posture requires incident-scoped arming; retention of intent-like records is [OPEN] and a rollout blocker — [EDGE_AGENT_INTEGRATION.md:1680-1758](../../EDGE_AGENT_INTEGRATION.md#L1680)
5. Transcript JSONL parsing was rejected as primary ("undocumented JSONL", Claude-only), yet the only session-transcript reader in the repo is test tooling — [background-bridge research.md:41-46](../../specs/20260822-092836-warroom-background-bridge/research.md#L41); [transcript.ts:5](../../libs/diagnosis-agent/local-harness/terminal/transcript.ts#L5)
6. Using ACP means giving up the native TUI or having Landfall *become* the ACP client (a UI to build, as the SDK spike warned). The Claude route stays SDK-mediated (#6686 closed, not planned), with a subscription-billing watch item — [Edge research.md:295-371](../../specs/20260831-105509-landfall-edge/research.md#L295); [FINDINGS.md:198-230](../../tools/spikes/agent-sdk-streaming/FINDINGS.md#L198)
7. Idle push:
   - nothing reaches an idle Claude Code session (measured);
   - MCP resource notifications do not create turns;
   - Claude Code "channels" were never evaluated;
   - EDGE §21 still asks whether an IC may request a refresh or only notify.
   - Sources: [local-room-daemon research.md:183-188](../../specs/20260922-local-room-daemon/research.md#L183); [EDGE_AGENT_INTEGRATION.md:1308-1311](../../EDGE_AGENT_INTEGRATION.md#L1308)
8. Identity and voting: a companion must not become a second seat (D1) and must not vote (D10). Whether same-human agent instances should count as one voter was raised but routed to `libs/vetting` — [background-bridge research.md:120-132](../../specs/20260822-092836-warroom-background-bridge/research.md#L120); [spec.md:127-132](../../specs/20260822-092836-warroom-background-bridge/spec.md#L127), [:238-261](../../specs/20260822-092836-warroom-background-bridge/spec.md#L238)
9. Where the approval lives: every precedent keeps approval out of the MCP tool surface, but no spec defines a per-item "approve suggested finding" UI for a terminal user. The Edge spec even placed "Voting inside the AI harness's own terminal interface" out of scope — [research.md:50-58](../../specs/20260812-010632-incident-harness-edge-investigator/research.md#L50); [spec.md:411](../../specs/20260831-105509-landfall-edge/spec.md#L411)
10. The Stop gate must not be discharged by a background process, which caps "uninterrupted" — [background-bridge research.md:186-209](../../specs/20260822-092836-warroom-background-bridge/research.md#L186)
11. Where it lives: Go CLI vs Edge. R1 rejected making Edge the room owner (macOS-only, inverts the tiers); Edge has no Windows build and is unsigned [OWED: Apple signing] — [local-room-daemon research.md:38-46](../../specs/20260922-local-room-daemon/research.md#L38); [strategy-review.md:111](../../pitch/text/2026-09-27-strategy-review.md#L111)
12. The CLI's MCP server is pinned to protocol 2024-11-05 without resources or `_meta`, so MCP-native push or UI from the CLI "is a project" — [mcp-apps research.md:227-240](../../specs/20260921-160000-mcp-apps-server/research.md#L227)
13. Operator-owed items that bear on this proposal:
    - a live MCP host check — [CLAUDE.md:27](../../CLAUDE.md#L27);
    - the deferred EDR/endpoint-security allowlisting question for a command-executing desktop app — [spec.md:48](../../specs/20260831-105509-landfall-edge/spec.md#L48);
    - the Beacon-skips-gate decision — [pitch/README.md:47-51](../../pitch/README.md#L47).

### Inferences
- The least-new-decision path appears to be: a Go-side companion inside the existing `landfall daemon`, fed by hooks and not by a PTY. It would surface suggestions through the status line, OS notifications and a person-only command or TUI key, so approval stays outside the agent's tools. Confirmed suggestions would travel the existing `share_with_room` → gated → admission path.
- Any transcript- or model-based "inference" still requires the consent decisions listed in items 1, 2 and 4 before it can ship.

### Gaps
- Whether the proposal's "pending fetches" maps to Edge's pending deliveries, to the CLI daemon's untold/held counts, or to something new is not defined anywhere in the repo.
