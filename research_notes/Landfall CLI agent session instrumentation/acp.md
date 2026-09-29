# Agent Client Protocol (ACP) as a way to launch, observe and augment a coding-agent session (state as of 2026-09-29)

Method note for the report writer: `agentclientprotocol.com`, `zed.dev`, `blog.jetbrains.com` and `news.ycombinator.com` were blocked by this session's egress proxy. The ACP docs were therefore read from their **source in the spec repository** (`agentclientprotocol/agent-client-protocol`, `docs/` and `schema/`, cloned at commit `9af0e9f`, 2026-09-29). Every docs page cited below as a GitHub `blob/main/docs/...` URL renders at the same path on agentclientprotocol.com (for example, `docs/updates.mdx` renders as `agentclientprotocol.com/updates`). The Claude adapter, the Rust SDK, the registry and Coder's Go SDK were also cloned and read directly. Claims marked "(pre-2026)" come only from 2025 sources and may be stale.

## 1. Spec version, governance, release history and the core protocol surface

### Takeaway
ACP's wire protocol is **protocolVersion 1 (stable)**. The versioned JSON schema is at **v1.23.0 (2026-09-18)**. A breaking **v2 has been in Draft since 2026-07-20** (schema `2.0.0-alpha.5`). The protocol is governed on an interim basis by **Zed and JetBrains together** through an RFD process, and new features land in v1 behind capabilities. Stable v1 now includes `session/list`, `session/resume`, `session/close`, `session/delete`, config options (which hold model, mode and effort), elicitation, usage updates and `$/cancel_request`. `session/fork` is still unstable. There is no `session/set_model` method.

The only standard transport is **stdio**. HTTP/WebSocket is an Active RFD. **v1 has no concept of several clients attached to one live session.** v2 is being designed so that "multiple clients observing one session" can be expressed, but it defines no attach method.

### Cited Findings
**Governance and people**
- "ACP is jointly governed by Zed and JetBrains … while working toward transitioning to an independent foundation" (described as an interim model). Two lead maintainers, Ben Brandt (Zed Industries) and Sergey Ignatov (JetBrains), "can veto any decision" (the BDFL model). — [governance.mdx](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/community/governance.mdx)
- Sergey Ignatov (JetBrains) joined as a Lead Maintainer on 2026-02-18, "reflect[ing] the growing collaboration between Zed and JetBrains". — [updates.mdx](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/updates.mdx)
- The core maintainers are Agus Zubiaga, Anna Zhdan, Niko Matsakis and Vadim Briliantov. Official SDK maintainer groups exist for Java (Mark Pollack), Kotlin (Sergey Ignatov, Anna Zhdan, Artem Bukhonov, Stanislav Erokhin), Python and Rust (Ben Brandt, Niko Matsakis). The file was last updated 2026-06-01. — [MAINTAINERS.md](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/MAINTAINERS.md)
- The RFD lifecycle is Draft → Active → Preview → Completed. "Completed is the only state that can represent a 1-way door", and the final decision rests with the core team lead. — [rfds/about.mdx](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/about.mdx). The Active stage was added on 2026-07-02. — [rfds/updates.mdx](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/updates.mdx)
- A Transports Working Group was formed on 2026-04-22 to standardize remote transports (WebSockets/HTTP), led by Anna Zhdan (JetBrains) and Alex Hancock (Block/Goose). — [updates.mdx](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/updates.mdx)

**Versioning and releases**
- `ProtocolVersion` is a uint16 and "is only bumped for breaking changes. Non-breaking changes should be introduced via capabilities." — [schema/v1/schema.json](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/schema/v1/schema.json)
- Recent schema releases:
  - v1.21.0 (2026-08-20): session compaction (unstable); terminal auth and elicitation stabilized.
  - v1.22.0 (2026-09-17): tool-call name stabilized; session-notices schema (unstable).
  - v1.23.0 (2026-09-18): v1 session-notice capability.
  - v2 schemas `2.0.0-alpha.3/.4/.5` shipped on the same dates. The Rust crate is at v1.9.1 (2026-09-18).
  - Sources: [GitHub releases](https://github.com/agentclientprotocol/agent-client-protocol/releases); [schema/v1/CHANGELOG.md](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/schema/v1/CHANGELOG.md)
- ACP v2 Draft was published on 2026-07-20 by Ben Brandt: "various pieces can, and will, change before stabilization". Implementers should gate v2 behind version negotiation **and** feature flags, and "Adding v2 support should not mean dropping v1." — [acp-v2-draft.mdx](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/announcements/acp-v2-draft.mdx)
- Stabilized RFDs (Completed), with announcement dates. Source: [updates.mdx](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/updates.mdx) and [rfds/updates.mdx](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/updates.mdx):

  | Date | Stabilized |
  | --- | --- |
  | 2026-02-04 | session config options |
  | 2026-03-09 | `session/list`, `session_info_update`, ACP Registry |
  | 2026-04-22 | `session/resume` |
  | 2026-04-23 | `session/close` |
  | 2026-05-21 | `logout` |
  | 2026-06-01 | `additionalDirectories` |
  | 2026-06-05 | `session/delete`, `usage_update` (context size and cost), `messageId` on chunks |
  | 2026-06-24 | `model_config` category |
  | 2026-06-25 | Rust and TypeScript SDKs reach 1.0 |
  | 2026-06-29 | `$/cancel_request` |
  | 2026-07-06 | boolean config options |
  | 2026-07-22/24 | elicitation |
  | 2026-08-20 | terminal authentication |
  | 2026-09-17 | tool-call `name` |
- RFD stages as of 2026-09-29. Source: [docs.json nav](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/docs.json); [rfds/updates.mdx](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/updates.mdx):
  - **Preview**: session-compaction (2026-09-23) and session-notices (2026-09-24). For notices, "v1 implementations have landed in Zed and the Claude Agent and Codex adapters".
  - **Active**: streamable-http-websocket-transport, plus the v2 RFD set (prompt lifecycle, message updates, tool-call updates, permission requests, session-resume-replay, terminal-output, and others).
  - **Draft**: session-fork, **proxy-chains**, **mcp-over-acp**, diff-delete, next-edit-suggestions, custom-llm-endpoint, plan-operations, end-turn-token-usage, get-auth-state.
  - **Removed**: Agent Telemetry Export (2026-07-02), because "it doesn't translate to the new remote transports where agents aren't launched by the client". The advice is to use standard OpenTelemetry SDK environment variables directly.
- (pre-2026) Optional `clientInfo`/`agentInfo` implementation info was added on 2025-10-24. — [updates.mdx](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/updates.mdx)

**Methods (v1 stable, `schema/v1/meta.json`)** — [meta.json](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/schema/v1/meta.json)
- **Agent methods:** `initialize`, `authenticate`, `session/new`, `session/load`, `session/set_mode`, `session/set_config_option`, `session/prompt`, `session/cancel`, `session/list`, `session/delete`, `session/resume`, `session/close`, `logout`.
- **Client methods:** `session/request_permission`, `session/update`, `fs/read_text_file`, `fs/write_text_file`, `terminal/create`, `terminal/output`, `terminal/release`, `terminal/wait_for_exit`, `terminal/kill`, `elicitation/create`, `elicitation/complete`.
- **Protocol:** `$/cancel_request`.
- **Unstable additions:** `providers/list|set|disable`, `mcp/message` (MCP-over-ACP), `session/fork`, `nes/*` (next-edit suggestions), and `document/didOpen|didChange|didClose|didSave|didFocus`. — [meta.unstable.json](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/schema/v1/meta.unstable.json)
- **No `session/set_model`** appears in the v1 stable or unstable method tables (checked 2026-09-29). Model, mode, reasoning level and similar knobs are session config options, with stable categories `mode`, `model`, `model_config` and `thought_level`. — [meta.json](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/schema/v1/meta.json); [v2 migration guide](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/protocol/v2/migration.mdx)
- **`session/update` variants.** Source: [schema.json](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/schema/v1/schema.json) / [schema.unstable.json](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/schema/v1/schema.unstable.json)
  - Stable: `user_message_chunk`, `agent_message_chunk`, `agent_thought_chunk`, `tool_call`, `tool_call_update`, `plan`, `available_commands_update`, `current_mode_update`, `config_option_update`, `session_info_update`, `usage_update`.
  - Unstable adds: `plan_update`, `plan_removed`, `notice`, `compaction_update`, `compaction_summary_chunk`.
- **Capabilities.** Source: [schema.json](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/schema/v1/schema.json)
  - `AgentCapabilities`: `loadSession`, `promptCapabilities` (`image`, `audio`, `embeddedContext`), `mcpCapabilities` (`http`, `sse`; unstable `acp`), `sessionCapabilities` (`list`, `delete`, `additionalDirectories`, `resume`, `close`; unstable `fork`), `auth`.
  - `ClientCapabilities`: `fs`, `terminal`, `session`, `auth`, `elicitation`.
- **`session/load` versus `session/resume`.** On load, the Agent "MUST replay the entire conversation to the Client in the form of `session/update` notifications". On resume, the Agent "MUST NOT replay the conversation history … it restores the session context, reconnects to the requested MCP servers, and returns". — [session-setup.mdx](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/protocol/v1/session-setup.mdx)
- **MCP pass-through.** On `session/new`, clients "MAY include connection details for MCP servers that the Agent should connect to". The architecture page says an editor that wants to export its own tools can supply its own MCP server plus "a small proxy that tunnels requests back to itself". — [session-setup.mdx](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/protocol/v1/session-setup.mdx); [architecture.mdx](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/get-started/architecture.mdx)
- **Extensibility.** Many types carry a `_meta` field (`{[key: string]: unknown}`). The root keys `traceparent`, `tracestate` and `baggage` are reserved for W3C trace context (the Meta Propagation RFD is Completed). Custom root fields are forbidden. Any method starting with `_` is reserved for extensions, for example `_zed.dev/workspace/buffers`. — [extensibility.mdx](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/protocol/v1/extensibility.mdx); [meta-propagation RFD](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/meta-propagation.mdx)
- **Transports.** v1 defines stdio, where "The client launches the agent as a subprocess". Messages are newline-delimited JSON-RPC, the agent "MUST NOT write anything to its stdout that is not a valid ACP message", and stderr is for logs. Streamable HTTP is "In discussion, draft proposal in progress". Custom transports are allowed if they keep the JSON-RPC lifecycle. — [transports.mdx](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/protocol/v1/transports.mdx)
- **HTTP/WebSocket RFD (Active; authors alexhancock and jh-block, champion anna239).**
  - Proposes a single `/acp` endpoint: POST for client→server messages, and long-lived GET SSE streams (one connection-scoped plus one per session). WebSocket is offered as an upgrade on the same endpoint. HTTP/2 and client cookie support are required.
  - In v1, "Sessions survive disconnects … a client can reconnect and resume it via `session/load`", but "In-flight messages are not replayed". Stream resumability is deferred to v2.
  - Source: [streamable-http-websocket-transport.mdx](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/streamable-http-websocket-transport.mdx)
  - The official Rust SDK already ships an `agent-client-protocol-http` crate (HTTP+SSE server and client, WebSocket upgrade). — [rust-sdk http crate](https://github.com/agentclientprotocol/rust-sdk/tree/main/src/agent-client-protocol-http)
- **Positioning.** "ACP assumes that the user is primarily in their editor, and wants to reach out and use agents". Also: "Full support for remote agents is a work in progress." — [introduction.mdx](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/get-started/introduction.mdx). "the editor boots the agent sub-process on demand, and all communication happens over stdin/stdout. Each connection can support several concurrent sessions" — [architecture.mdx](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/get-started/architecture.mdx)
- **Multiple clients per session.** No v1 protocol page defines attaching a second client to a session (a search of all `docs/` for multi-client or observer terms found only v2 material).
  - The v2 migration guide says the new prompt lifecycle "works for history replay on `session/resume`, multiple clients observing one session, and future agent-initiated or queued work". — [v2 migration.mdx](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/protocol/v2/migration.mdx)
  - The v2 prompt RFD calls it "a more flexible foundation to add features like queued messages and multi-client replay". — [rfds/v2/prompt.mdx](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/v2/prompt.mdx)
- **v2 breaking changes relevant here.** Source: [v2 migration.mdx](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/protocol/v2/migration.mdx)
  - `session/load` is removed; use `session/resume` with `replayFrom: {type:"start"}`. `session/set_mode` and `current_mode_update` are removed in favour of config options.
  - **`fs/*` and `terminal/*` client methods are removed**, because they were "inconsistently implemented outside of a few IDEs". Clients should expose files and execution through an MCP server instead.
  - `tool_call` is folded into an upsert `tool_call_update`. A new `state_update` carries `running`/`idle`/`requires_action`.
  - The `session/prompt` response now returns the inserted user message's `messageId` at insertion rather than at end of turn, so updates may arrive at any time.
  - The SSE MCP transport is removed. Enums accept `_`-prefixed extension variants.

### Inferences
- A Landfall Go client should target stable v1 today (resume, list, close, config options, elicitation, usage). It should plan for v2's out-of-turn updates. These are the semantics a "relay room activity back into the session" feature wants, but they are Draft.
- Because v2 drops the client file-system and terminal surface, an observer should not count on seeing file writes through `fs/write_text_file` (most agents never used it anyway). Observation has to come from `session/update` tool-call reports (with v2's structured file changes and optional `git_patch`) or from outside ACP.

### Gaps
- I found no stabilization target date for v2 or for the HTTP/WebSocket transport.
- I did not verify whether an earlier unstable `session/set_model` method existed and was removed. It is absent from the current schemas.
- The rendered agentclientprotocol.com site could not be fetched. Content was read from the repo source at the same commit that feeds the site.

## 2. ACP proxies and middleware: Symposium, SACP, proxy chains and the conductor

### Takeaway
Proxy chains exist and ship in the **official Rust SDK**: the `agent-client-protocol-conductor` binary, v2.2.0, released 2026-09-18. They are **not in the stable spec**. The Proxy Chains RFD (by Niko Matsakis) is still **Draft**, and the shipped implementation uses **underscore extension methods** (`_proxy/initialize`, `_proxy/successor`).

A proxy can inject context, rewrite prompts, add MCP tools (through MCP-over-ACP, also Draft), filter responses and observe every message. It sits **between an ACP client and an ACP agent**, so it cannot see a session the user drives in a native terminal UI.

First-class proxy support exists only in Rust. The TypeScript SDK 1.5.1 has none, and the Go SDKs have none. Landfall's own Edge daemon already hand-builds a TypeScript proxy.

### Cited Findings
- **What the RFD proposes.** Proxies are components "that sit between a client and an agent", able to "intercept and transform messages", enabling "context injection, tool coordination, and response filtering". The motivation is that MCP servers "sit 'behind' the agent" and cannot "Inject or modify prompts", "Add global context", "Transform responses" or "Coordinate between multiple agents". — [proxy-chains RFD](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/proxy-chains.mdx)
- **The conductor.** A central *conductor* orchestrates the chain. "From the client's perspective, the conductor appears to be an ordinary agent". It sends `proxy/initialize` to proxies and `initialize` to the final agent. One bidirectional method, `proxy/successor`, wraps forwarded messages. Proxies "SHOULD forward requests [they do] not understand" and "SHOULD preserve metadata fields". — [proxy-chains RFD](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/proxy-chains.mdx)
- **Claimed scope.** Proxies can subsume AGENTS.md, Claude Code plugins and skills, MCP servers, subagents, "Hooks and steering files" and system-prompt customization. — [proxy-chains RFD](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/proxy-chains.mdx)
- **Stated limits.** "proxies cannot directly modify an agent's system prompt or context window - they can only switch between predefined session modes … or prepend additional messages to prompts … cannot access internal agent state". All traffic routes through the conductor so that proxies can run as isolated WASM components. — [proxy-chains RFD](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/proxy-chains.mdx)
- **Status.** The RFD is listed under **Draft**, as of 2026-09-29. — [docs.json](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/docs.json)
- **Shipped conductor.** `agent-client-protocol-conductor` is a "Binary for orchestrating ACP proxy chains".
  - Usage: `agent-client-protocol-conductor agent "python proxy1.py" "python proxy2.py" "python base-agent.py"`. It "Presents as a single agent on stdin/stdout" and uses "the `_proxy/successor` envelope".
  - "Errors in any component bring down the entire chain."
  - A `--features unstable_protocol_v2` build adds draft v2 proxy init.
  - Source: [conductor README](https://github.com/agentclientprotocol/rust-sdk/blob/main/src/agent-client-protocol-conductor/README.md)
- **Release history.** The conductor was at v2.0.0 on 2026-07-23, v2.1.0 on 2026-09-04 and v2.2.0 on 2026-09-18. — [conductor CHANGELOG](https://github.com/agentclientprotocol/rust-sdk/blob/main/src/agent-client-protocol-conductor/CHANGELOG.md)
- **Method names in code.** The Rust SDK source defines `METHOD_INITIALIZE_PROXY = "_proxy/initialize"` and `METHOD_SUCCESSOR_MESSAGE = "_proxy/successor"`. These are extension-method names, not the `proxy/*` names in the RFD text. — [rust-sdk source](https://github.com/agentclientprotocol/rust-sdk) (grep of `src/`, 2026-09-29)
- **Tracing.** The conductor can "trace logging to a file path", viewable as a sequence diagram with `agent-client-protocol-trace-viewer`. This means a conductor can record every message crossing the chain. — [conductor.rs](https://github.com/agentclientprotocol/rust-sdk/blob/main/src/agent-client-protocol-conductor/src/conductor.rs)
- **Rust SDK contents.** The official Rust SDK workspace (`agentclientprotocol/rust-sdk`, v2.2.0, 2026-09-18) includes `agent-client-protocol` (roles: Client, Agent, Proxy, Conductor), `-conductor`, `-polyfill` (adapts MCP-over-ACP to HTTP), `-http`, `-rmcp`, `-trace-viewer` and `-cookbook`. — [rust-sdk README](https://github.com/agentclientprotocol/rust-sdk/blob/main/README.md)
- **SACP lineage.** SACP started as the "Symposium ACP SDK", whose aims were a nicer type-safe async SDK and "proxy components for composable extensions". Its crates were `sacp`, `sacp-tokio`, `sacp-proxy`, `sacp-conductor` and `sacp-test`. The repo moved from `symposium-dev` to the `agentclientprotocol` org on 2026-03-17 and was last committed on 2026-03-18. — [symposium-acp](https://github.com/agentclientprotocol/symposium-acp)
- **SACP became the official Rust SDK.** The "Rust SDK based on SACP" RFD (Niko Matsakis) was completed on 2026-06-25, when the Rust `agent-client-protocol` 1.0.0 and TypeScript `@agentclientprotocol/sdk` 1.0.0 shipped. Its motivating examples were "the conductor" and the patchwork-rs programmatic interface. — [rust-sdk-v1 RFD](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/rust-sdk-v1.mdx); [SDK 1.0 announcement](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/announcements/sdk-1-0-releases.mdx)
- **Symposium's vision.** Rust users get automatic extensions based on their dependencies, "packaged up as SACP proxies using WebAssembly". The RFD's worked example is a "Sparkle" proxy that delays the first prompt to run an "embodiment" sequence, then transparently forwards notifications. — [proxy-chains RFD](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/proxy-chains.mdx)
- **MCP-over-ACP (Draft, Niko Matsakis).** A client or proxy declares an MCP server with `"type": "acp"` and a `serverId` in `session/new`, and MCP requests flow over the existing ACP connection as `mcp/message`. "This draft targets MCP 2026-07-28 only". The unstable schema adds `mcpCapabilities.acp`. — [mcp-over-acp RFD](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/mcp-over-acp.mdx); [schema.unstable.json](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/schema/v1/schema.unstable.json)
- **TypeScript has no proxy role.** A grep of the published `@agentclientprotocol/sdk` 1.5.1 tarball (npm `time.modified` 2026-09-28) found no `proxy/successor`, `proxy/initialize` or `Conductor` strings, though it does contain `session/resume`. — [npm @agentclientprotocol/sdk](https://www.npmjs.com/package/@agentclientprotocol/sdk)
- **Go has no proxy framework.** Coder's `acp-go-sdk` has no `_proxy`/conductor code (grep, 2026-09-29). — [coder/acp-go-sdk](https://github.com/coder/acp-go-sdk)
- **Landfall already built one.** Landfall Edge has a TypeScript ACP proxy: the editor/ACP client connects to Edge as an agent, and Edge acts as a client toward a spawned adapter subprocess. Its header records that "ACP v1 defines no proxy role" and that the pinned TS SDK 1.4.0 had "ZERO" `proxy/` methods. A separate `capture-tap.ts` taps `session/update` "on the way past" without sitting in the forwarding path. — local source `/home/user/landfall/apps/edge/src/daemon/acp/proxy.ts`, `/home/user/landfall/apps/edge/src/daemon/acp/capture-tap.ts`

### Inferences
- For Landfall's Go CLI, "being a proxy" does not need the conductor. A two-sided pipe does the job: an `AgentSideConnection` toward the UI and a `ClientSideConnection` toward the adapter, both available in coder/acp-go-sdk. It could inject incident context (as `resource`/embedded-context content blocks or prompt prefixes), add Landfall MCP tools through `mcpServers` on `session/new`, and tap every `session/update`, which is exactly what Edge does in TypeScript.
- **The binding constraint is not the proxy technique; it is that a proxy needs an upstream ACP client** such as Zed, JetBrains/Air, Toad, Neovim or Landfall's own UI. The native `claude` TUI is not an ACP client, so a proxy gives no visibility into it.
- Because the RFD is Draft and the wire names differ from the RFD text, any interoperability with third-party conductors should be treated as experimental.

### Gaps
- I found no evidence that Zed or JetBrains expose "install a proxy" in their UIs yet, and no adoption figures for the conductor.
- I did not verify whether the Symposium desktop/editor product (separate from the SDK) is still active in 2026.

## 3. Claude Code over ACP: the adapter, fidelity, authentication/ToS and known issues

### Takeaway
The adapter is now **`@agentclientprotocol/claude-agent-acp` v0.84.0, published 2026-09-28**. It is maintained in the ACP org after moving from Zed; the npm package was first published under the new name on 2026-03-26. It is built on **`@anthropic-ai/claude-agent-sdk` 0.3.284**, a library that runs the Claude Code binary headlessly. It does **not** wrap the interactive TUI.

**What carries over:** because it loads user, project and local settings, most file-based Claude Code behaviour works, including CLAUDE.md, settings, filesystem hooks, skills, commands, subagents, MCP, plan/auto/bypass modes, images and background terminals.

**What is lost:** TUI-only features, including the status line, several slash commands, the `/plugin` UI, Remote Control, agent teams, rename and rewind. There are also open bugs around background subagents.

**Policy:** Anthropic's Agent SDK terms say third parties may not offer claude.ai (subscription) login "unless previously approved". The adapter ships a `--hide-claude-auth` switch for integrations bound by that. Anthropic has closed its native-ACP feature request as "not planned".

### Cited Findings
**Identity, lineage and cadence**
- `package.json` declares name `@agentclientprotocol/claude-agent-acp`, version `0.84.0`, binary `claude-agent-acp`, and dependencies `@agentclientprotocol/sdk` 1.5.1 and `@anthropic-ai/claude-agent-sdk` 0.3.284. — [package.json](https://github.com/agentclientprotocol/claude-agent-acp/blob/main/package.json)
- npm shows 0.84.0 published at 2026-09-28T19:18Z. The first version under this name was 0.24.0, on 2026-03-26. — [npm](https://www.npmjs.com/package/@agentclientprotocol/claude-agent-acp)
- The old package `@zed-industries/claude-code-acp` is deprecated with the message "This package has been renamed to @agentclientprotocol/claude-agent-acp." — [npm](https://www.npmjs.com/package/@zed-industries/claude-code-acp)
- Changelog on the renames:
  - v0.17.0 renamed `@zed-industries/claude-code-acp` to `@zed-industries/claude-agent-acp` "to align with the current branding guidelines".
  - v0.24.0 renamed it to `@agentclientprotocol/claude-agent-acp`: "moving this to the main ACP org to better allow multiple teams to contribute and maintain this adapter".
  - Source: [CHANGELOG.md](https://github.com/agentclientprotocol/claude-agent-acp/blob/main/CHANGELOG.md)
- Release cadence is very high. The changelog has 152 release headings back to v0.4.1, and six releases (0.79.0 to 0.84.0) landed between 2026-09-17 and 2026-09-28. — [CHANGELOG.md](https://github.com/agentclientprotocol/claude-agent-acp/blob/main/CHANGELOG.md)
- The Agent SDK is "A library that runs the Claude Code binary, with Claude Code's capabilities, such as built-in tools, permissions, sessions, and hooks". The same page distinguishes it from the "Claude Code CLI … The terminal interface, built for daily interactive use." — [Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview)

**How the adapter wires Claude Code**
- It starts every session with `settingSources: ["user", "project", "local"]`. — [src/acp-agent.ts](https://github.com/agentclientprotocol/claude-agent-acp/blob/main/src/acp-agent.ts)
- The Agent SDK documents what those sources load: settings.json and hooks, CLAUDE.md and rules, skills, commands and subagents. Filesystem hooks are "the same hooks you'd configure for interactive Claude Code sessions". The SDK notes that "Agent teams … Not directly configured via SDK options. Agent teams are a CLI feature". — [SDK: Claude Code features](https://code.claude.com/docs/en/agent-sdk/claude-code-features)
- **Features the README lists:**
  - context @-mentions, images, tool calls with permission requests, "Following", edit review, TODO lists, nested subagent transcripts, interactive and background terminals, custom slash commands, client MCP servers;
  - JetBrains "AIR" extensions: goals, session failure, permission presentation, the tool-call contract and diff patches.
  - Native subagent sessions appear only after "bilateral capability negotiation" (via `_meta.jetbrains.air.capabilities` until the SDK carries the draft field). Otherwise child interactions are flattened onto the root session.
  - Source: [README.md](https://github.com/agentclientprotocol/claude-agent-acp/blob/main/README.md)
- The JetBrains AIR extensions are marked "Status: Experimental". — [docs/air-extensions.md](https://github.com/agentclientprotocol/claude-agent-acp/blob/main/docs/air-extensions.md)
- **Permission modes exposed:** `default`/manual, `acceptEdits`, `plan`, `auto`, `bypassPermissions` and `dontAsk`. `auto` falls back to `acceptEdits` when the model does not support it, and `bypassPermissions` can be removed per session. — [src/session-mode.ts](https://github.com/agentclientprotocol/claude-agent-acp/blob/main/src/session-mode.ts); [src/acp-agent.ts](https://github.com/agentclientprotocol/claude-agent-acp/blob/main/src/acp-agent.ts)
- **Slash commands.** The adapter publishes the SDK's command list as `available_commands_update` and filters out `UNSUPPORTED_COMMANDS = ["clear","cost","keybindings-help","login","logout","output-style:new","release-notes","todos"]`. It also drops any command the CLI tags as terminal-bound, "their UX lives in the CLI's own terminal, which ACP clients aren't". MCP prompts appear as `mcp:<name>`. — [src/acp-agent.ts `getAvailableSlashCommands`](https://github.com/agentclientprotocol/claude-agent-acp/blob/main/src/acp-agent.ts)
- **Sessions are ordinary Claude Code transcripts.** `session/list` calls the SDK's `listSessions()`, and load/resume pass `resume: sessionId` to the SDK. `findTranscript()` looks for `~/.claude/projects/<dir>/<sessionId>.jsonl`. Fork is implemented in `src/fork-session.ts` (ACP's `session/fork` is still unstable). — [src/acp-agent.ts](https://github.com/agentclientprotocol/claude-agent-acp/blob/main/src/acp-agent.ts); [src/resumed-session.ts](https://github.com/agentclientprotocol/claude-agent-acp/blob/main/src/resumed-session.ts)
- **Client-controllable extension points relevant to instrumentation.** Source: [src/acp-agent.ts `NewSessionMeta`](https://github.com/agentclientprotocol/claude-agent-acp/blob/main/src/acp-agent.ts)
  - `_meta.claudeCode.options` forwards Agent SDK options. It excludes options the adapter manages (cwd, permissionMode, canUseTool, executable) and callbacks that "cannot cross JSON-RPC", which covers programmatic `hooks`.
  - `_meta.claudeCode.emitRawSDKMessages` makes the adapter emit **every raw SDK message** as an extension notification `_claude/sdkMessage`, either all messages or filtered.
- **Auth-status push.** An interim `_auth/status_update` extension notification reports which identity the agent uses: subscription, API key, gateway, cloud or none. — [src/auth-status.ts](https://github.com/agentclientprotocol/claude-agent-acp/blob/main/src/auth-status.ts)
- **`--cli` delegation.** Passing `--cli` spawns the native Claude CLI with `stdio: "inherit"`. The terminal-login auth method uses this to run "`claude /login` in the terminal". — [src/index.ts](https://github.com/agentclientprotocol/claude-agent-acp/blob/main/src/index.ts); [src/acp-agent.ts](https://github.com/agentclientprotocol/claude-agent-acp/blob/main/src/acp-agent.ts)

**Authentication, terms of service and billing**
- Anthropic's Agent SDK overview, live page fetched 2026-09-29: "Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK. Use the API key authentication methods described in the Quickstart instead." — [Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview)
- The same page's branding rules allow "Claude Agent" and "{YourAgentName} Powered by Claude". They do not permit "Claude Code" or "Claude Code Agent", or visuals that mimic Claude Code. SDK use is "governed by Anthropic's Commercial Terms of Service". — [Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview)
- **The adapter's `--hide-claude-auth` flag.** Its code says "this integration must never bill a claude.ai subscription". With the flag set, the adapter hides the claude.ai login method and refuses turns with "This integration does not support using claude.ai subscriptions." and "Sign in with an API key or a Console account to use this integration." — [src/hide-claude-auth.ts](https://github.com/agentclientprotocol/claude-agent-acp/blob/main/src/hide-claude-auth.ts)
- Issue #517 (2026-04-07, open) reports that Claude Agent via ACP in JetBrains Rider stopped accepting a Claude Pro login and demanded a developer/Console account. — [issue #517](https://github.com/agentclientprotocol/claude-agent-acp/issues/517)
- Zed's docs say "Claude Agent owns its own authentication and billing … run `/login`, and authenticate with an API key or with Claude Code where supported." — [zed docs/src/ai/external-agents.md](https://github.com/zed-industries/zed/blob/main/docs/src/ai/external-agents.md)
- **Enforcement history** (secondary press; treat the details with care):
  - 2026-01-09: subscription OAuth tokens were first blocked outside official apps, then the block was reversed.
  - February 2026: Anthropic's terms were revised to prohibit third-party harness use.
  - 2026-04-04: Pro, Max and Team subscriptions stopped covering third-party harnesses (OpenClaw, OpenCode and others) that route through OAuth.
  - Sources: [MindStudio](https://www.mindstudio.ai/blog/anthropic-openclaw-ban-oauth-authentication); [VentureBeat](https://venturebeat.com/technology/anthropic-cuts-off-the-ability-to-use-claude-subscriptions-with-openclaw-and); [AlternativeTo](https://alternativeto.net/news/2026/2/anthropic-officially-bans-using-subscription-authentication-for-third-party-claude-use)
- **The Agent SDK credit that did not happen.** On 2026-05-13 Anthropic announced that, from June 15, Agent SDK, `claude -p` and third-party SDK apps would draw from a separate monthly "Agent SDK credit". On 2026-06-15 it paused the change: those surfaces "continue drawing from subscription limits exactly as before", and advance notice is promised before any future change. — [The New Stack (pause)](https://thenewstack.io/anthropic-pauses-claude-agent-sdk-subscription-change/); [The New Stack (announcement)](https://thenewstack.io/anthropic-agent-sdk-credits/)
- Zed told users that running the official `claude` CLI in a terminal inside Zed would draw on subscription limits rather than the proposed credit. This comes from a search-engine summary of Zed's blog post; zed.dev was blocked, so it was not read directly. — [Zed blog via search](https://zed.dev/blog/anthropic-subscription-changes)
- **No native ACP in Claude Code.** anthropics/claude-code#6686, "Add support for Agent Client Protocol", opened 2025-08-27, is **closed as not planned**. — [issue #6686](https://github.com/anthropics/claude-code/issues/6686). A 2026 bug report in another project notes "Claude Code CLI has no --acp flag". — [NousResearch/hermes-agent#19055](https://github.com/NousResearch/hermes-agent/issues/19055)

**Known gaps, bugs and performance**
- Open issues, most-reacted, fetched 2026-09-29:
  - #35: IDE selection and diagnostics context
  - #71: revert to a previous message
  - #253: editor context capability
  - #459: expose Remote Control `/rc` via ACP
  - #580: `/plugin` slash command
  - #625: show usage limits
  - #725: ultracode effort level and dynamic workflows
  - #819: rename session
  - #976: "Follow-up prompts kill background subagents"
  - #994: "Client stop cancels turn but leaves background sub-agents running"
  - #1041: `session/list` path case-sensitivity
  - Source: [claude-agent-acp issues](https://github.com/agentclientprotocol/claude-agent-acp/issues?q=is%3Aissue+is%3Aopen+sort%3Areactions-%2B1-desc)
- Issue #459 (2026-03-23, open) explains that `--remote-control` attaches a running Claude Code session to claude.ai/code, and that "ACP clients … cannot currently access this functionality". — [issue #459](https://github.com/agentclientprotocol/claude-agent-acp/issues/459)
- zed-industries/zed#51648 (2026-03-16, now closed; labelled severity S2, "reach:many users") reported that Claude via ACP compacted at roughly 120–200K tokens when the model and CLI supported 1M. — [zed#51648](https://github.com/zed-industries/zed/issues/51648)
- Recent fixes show the surface area still settling: steered-turn settlement, plan-approval mode publishing, resumed subagent announcements, recreating the query when skills or options change, and honouring `disableBypassPermissionsMode`. — [CHANGELOG 0.81.x–0.84.0](https://github.com/agentclientprotocol/claude-agent-acp/blob/main/CHANGELOG.md)
- A community alternative, `moabualruz/claude-code-cli-acp`, is a Rust bridge that drives the **real Claude Code CLI in a PTY** and reads transcript JSONL for canonical content. It had about 18 stars and 9 commits when fetched. — [claude-code-cli-acp](https://github.com/moabualruz/claude-code-cli-acp)

### Inferences
- **Fidelity:** in content (tools, CLAUDE.md, hooks, skills, subagents, modes) ACP-driven Claude is close to native, because it is the same binary and the same settings sources. In **interaction** it is not: the client re-implements every UI affordance, and TUI-only features (status line, keybindings, `/clear`, `/cost`, `/plugin` UI, output-style authoring, Remote Control, agent teams, rename, rewind) are missing or depend on the client.
- **Landfall-specific policy risk:** if `landfall --agent claude` launches the ACP adapter and lets users sign in with their Pro or Max subscription, that looks like "offering claude.ai login" in a third-party product, which requires Anthropic's approval. The safe paths are API-key/Console auth (`--hide-claude-auth`), prior approval from Anthropic, or leaving the user in the first-party `claude` binary and instrumenting around it. This is an inference from the policy text, not legal advice.
- `emitRawSDKMessages` (`_claude/sdkMessage`) gives an ACP client or proxy a full-fidelity event stream beyond ACP's lossy mapping. That is useful for inferring what the investigator is doing, but it is a Claude-adapter-specific extension.
- Filesystem hooks fire identically in native TUI sessions and in ACP adapter sessions. A hook-based Landfall observer therefore works in both, whereas an ACP-based observer works only in the ACP path.

### Gaps
- There is no official Anthropic statement on whether Zed's or JetBrains' subscription-login flows via the adapter are "previously approved". The mechanism is visible (`--hide-claude-auth`), but not who is required to use it.
- I found no quantitative latency or throughput comparison between the adapter and the native TUI.
- The HN discussion of the April 2026 ban could not be read (news.ycombinator.com was blocked).

## 4. Which other agents speak ACP, and is there an official registry

### Takeaway
Most major coding agents now speak ACP, **natively** or through **ACP-org adapters**. Native: Gemini CLI, GitHub Copilot CLI, Cursor, OpenCode, Goose, Qwen Code, Auggie, Cline, Junie, Kilo, Devin, Factory Droid, Grok Build, Google Antigravity, Kiro CLI and others. Through adapters: Claude (claude-agent-acp) and Codex (codex-acp v2.0.0). Amp has only a community adapter.

An **official ACP Registry** has been live since 2026-03-09. It is curated, requires agents to support ACP authentication, and Zed now uses it as the primary install path. The registry repo had 42 agent entries at commit `03744b6` (2026-09-29).

### Cited Findings
- The ACP Registry RFD was completed and "the initial version of the registry is released" on 2026-03-09. It "gives ACP clients a standard way to discover, install, and configure compatible agents". — [updates.mdx](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/updates.mdx)
- The registry is "a curated set of agents, including only the ones that support authentication". It can be fetched from `https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json`, and agents are submitted by PR with an `agent.json`. — [registry.mdx](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/get-started/registry.mdx)
- Registry launch commands at commit `03744b6`, 2026-09-29. Source: [agentclientprotocol/registry](https://github.com/agentclientprotocol/registry), one `agent.json` per directory:

  | Agent | Version | Launch |
  | --- | --- | --- |
  | Claude Agent (`claude-acp`) | 0.84.0 | `npx @agentclientprotocol/claude-agent-acp@0.84.0` |
  | Codex (`codex-acp`, repo agentclientprotocol/codex-acp) | 2.0.0 | `npx @agentclientprotocol/codex-acp@2.0.0` |
  | Gemini CLI | 0.61.0 | `--acp` |
  | GitHub Copilot CLI | 1.0.89 | `--acp` |
  | Cursor | 2026.09.26 | `cursor-agent acp` |
  | OpenCode (repo anomalyco/opencode) | 1.18.33 | `opencode acp` |
  | goose | 1.52.0 | `goose acp` |
  | Qwen Code | 0.24.7 | `--acp` |
  | Auggie | 0.36.0 | `--acp` |
  | Cline | 3.0.65 | `--acp` |
  | Junie | 3419.19 | `--acp` |
  | Kilo | 7.8.1 | `kilo acp` |
  | Devin | 3000.11.3 | `devin acp` |
  | Factory Droid | 0.229.0 | `droid exec --output-format acp-daemon` |
  | Grok Build | 1.0.45 | `grok agent stdio` |
  | Google Antigravity | 1.2.1 | binary `agy_acp_server` |
  | Amp (community, repo tao12345666333/amp-acp) | 0.9.0 | community adapter |

  The registry also lists Mistral Vibe, Kimi, Qoder, Poolside, Stakpak, VT Code, pi-acp, CodeBuddy, Cortex Code, Minion Code, Nova and others.
- The agents page (which also covers non-registry agents) lists Kiro CLI, OpenHands, Docker cagent, fast-agent, Hermes Agent, OpenClaw and others. It links Claude via "Zed's SDK adapter" (a stale link to `zed-industries/claude-agent-acp`) and Codex via "ACP's adapter". It notes GitHub Copilot's ACP support entered public preview on 2026-01-28. — [agents.mdx](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/get-started/agents.mdx)
- Zed: "The ACP Registry is the primary way to install common External Agents in Zed … Extension-provided agents are deprecated … automatically migrated to their registry equivalents." — [zed external-agents.md](https://github.com/zed-industries/zed/blob/main/docs/src/ai/external-agents.md)

### Inferences
- A `landfall --agent <name>` launcher could resolve agents from the registry JSON (command, args, env, version pin) rather than maintain its own table. Claude and Codex would still go through adapters that are not the vendors' own binaries.
- Codex's adapter is at 2.0.0 and in the ACP org, so the Claude and Codex paths share governance and maintenance style.

### Gaps
- I found no official Sourcegraph/Amp ACP support; only the community adapter.
- Registry entries do not state feature fidelity per agent.

## 5. Clients, and the state of Go ACP SDKs

### Takeaway
Clients now go well beyond editors:
- **Editors:** Zed, JetBrains (including **JetBrains Air**, public preview from 2026-09-22), Neovim (CodeCompanion, avante.nvim, agentic.nvim), Emacs agent-shell, VS Code extensions, Qt Creator, Sublime and Obsidian plugins.
- **Notebooks:** marimo.
- **Terminal UIs:** Toad, acpx, Hydra, Martty, and Microsoft's Intelligent Terminal.
- **Desktop and web clients:** dozens.

**Go is community-only.** Coder's `acp-go-sdk` v0.13.5 (2026-06-02) covers stable v1 methods and several unstable ones, is pre-1.0, has no proxy support, and its Claude example still launches the deprecated `@zed-industries/claude-code-acp` package.

### Cited Findings
- **Editors and IDEs:** Zed, JetBrains, Emacs via agent-shell.el, Neovim (CodeCompanion, agentic.nvim, avante.nvim, hermes.nvim), several Obsidian plugins, Qt Creator, Sublime Text, Visual Studio (Poolside), several VS Code extensions, Pulsar and Unity.
- **CLI/TUI:** acpx, Hash, Hydra, Martty, Nori CLI, pool, **Toad**, and **Microsoft Intelligent Terminal** ("Windows Terminal fork … driving ACP-compatible agent CLIs over stdio").
- **Notebooks:** the marimo notebook and an agent-client-kernel for Jupyter.
- **Desktop/web:** many, including Devin Desktop, GitKraken Kepler, AionUi, AgentConnect (Slack/Telegram/Discord), and Ghosty Teams ("multi-tenant team workspace where ACP agents work alongside chat").
- Source for all of the above: [clients.mdx](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/get-started/clients.mdx)
- **Official SDKs:** Java, Kotlin, Python, Rust and TypeScript. — [docs/libraries](https://github.com/agentclientprotocol/agent-client-protocol/tree/main/docs/libraries)
- **Community Go SDKs:** `coder/acp-go-sdk`, `ironpark/acp-go`, `eino-contrib/acp`, `spachava753/acp-sdk`, `Tangerg/acp`, `caelis-labs/acp-go-sdk` and `BrokkAi/acp-go`. — [libraries/community.mdx](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/libraries/community.mdx)
- **coder/acp-go-sdk.**
  - Latest tag v0.13.5, committed 2026-06-02.
  - Schema bumps: v0.4.5 (2025-10-10), 0.10.7 (2026-01-28), and "unstable ACP schema support + `$/cancel_request`" (2026-02-24).
  - The client side implements Initialize, Authenticate, NewSession, LoadSession, ResumeSession, ListSessions, CloseSession, Prompt, Cancel, SetSessionMode, SetSessionConfigOption and Logout, plus unstable fork, delete, NES, providers and document methods.
  - Examples include a client, an agent, a Gemini bridge and a Claude Code bridge. The Claude bridge runs `npx -y @zed-industries/claude-code-acp@latest`, the deprecated package.
  - Source: [coder/acp-go-sdk](https://github.com/coder/acp-go-sdk); [example/claude-code/main.go](https://github.com/coder/acp-go-sdk/blob/main/example/claude-code/main.go)
- **Toad** (Will McGugan, batrachianai/toad) is "A unified interface for AI in your terminal".
  - AGPL-3.0 with commercial licences; about 3.5k stars.
  - Features: shell integration, session resume (Ctrl+R), concurrent agent sessions, diff views, and installing and running "dozens of agents" from its UI.
  - Latest release v0.6.20 on 2026-05-26. v0.6.13 and v0.6.14 (2026-03-30) fixed the "Claude Code ACP command" and the Claude ACP adapter installer.
  - Sources: [toad repo](https://github.com/batrachianai/toad); [toad releases](https://github.com/batrachianai/toad/releases)
- (pre-2026) Toad's launch posts argued that native agent TUIs "use the terminal's scrollback buffer", which causes jank, and positioned Toad as a better terminal front end over ACP. — [Will McGugan: announcing Toad](https://willmcgugan.github.io/announcing-toad/); [Toad released](https://willmcgugan.github.io/toad-released/)
- **JetBrains Air** was announced on 2026-09-22 as a public preview. It orchestrates Claude Agent, Codex, Gemini, Junie and "any agent connected via the Agent Client Protocol". This is from search-result summaries; the JetBrains blog itself was blocked. — [JetBrains blog (via search)](https://blog.jetbrains.com/blog/2026/09/22/introducing-jetbrains-air/); [Techzine](https://www.techzine.eu/news/devops/139409/jetbrains-air-agentic-development-environment-in-preview/)
- Zed can **import existing threads from configured External Agents** into its history over ACP; "open one to restore it and continue". Zed also offers "Terminal Threads" for running a CLI/TUI directly in a terminal-backed thread instead of over ACP. — [zed external-agents.md](https://github.com/zed-industries/zed/blob/main/docs/src/ai/external-agents.md)

### Inferences
- For a Go CLI, coder/acp-go-sdk is the most complete option. Landfall should expect to pin it, fill gaps itself (v1.13–1.23 schema additions such as notices, compaction and tool-call name may lag), and treat it as a dependency to vendor or fork. There is no Go proxy or conductor library.
- Toad is the existence proof that a third-party terminal front end can host Claude over ACP. It is also the benchmark for how much UI work "as good as native" takes: a full Textual application, announced in 2025 (pre-2026 posts) and still at 0.6.x in May 2026.
- Zed's "Terminal Threads", which run the native TUI rather than ACP, show that even the protocol's originator keeps a native-TUI escape hatch.

### Gaps
- I could not confirm JetBrains Air's ACP details from the primary blog (blocked).
- I did not assess the maturity of the other Go SDKs.
- I found no Go ACP client with a TUI to compare against.

## 6. The decisive question: can ACP observe a session driven in the agent's native UI, or must the ACP client render everything?

### Takeaway
**ACP can only observe or augment sessions it hosts.** No part of v1 or the v2 draft lets an ACP client attach to, or passively watch, a session that the user is driving live in the native `claude` TUI:
- With the stdio transport, the client launches the agent and owns its stdin and stdout.
- For Claude, the "agent" is the adapter plus a headless Agent SDK process, not the TUI process.
- Proxies need an upstream ACP client.

So using ACP means **Landfall, or another ACP client such as Toad, Zed or JetBrains, renders the whole conversation**.

The only bridge is **sequential handoff through Claude Code's shared on-disk sessions**. ACP-created sessions are ordinary transcripts that `claude --resume <session-id>` opens, and ACP `session/load`/`resume` can open TUI-created sessions. This works on the same machine only, and **not concurrently**: two live processes on one session interleave writes.

The Anthropic-native ways to put a second surface on a live TUI session are **Remote Control** (proprietary, subscription-only) and background sessions with `claude agents`. Neither is ACP.

### Cited Findings
- **ACP presumes the client is the UI and launches the agent.** Stdio means "The client launches the agent as a subprocess" and the agent "MUST NOT write anything to its stdout that is not a valid ACP message". — [transports.mdx](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/protocol/v1/transports.mdx). "the editor boots the agent sub-process on demand". — [architecture.mdx](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/get-started/architecture.mdx)
- **The adapter drives a headless process.** The Agent SDK "runs the Claude Code binary" as a library, distinct from the "terminal interface". — [Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview). The adapter hides commands whose "UX lives in the CLI's own terminal, which ACP clients aren't". — [src/acp-agent.ts](https://github.com/agentclientprotocol/claude-agent-acp/blob/main/src/acp-agent.ts)
- **No attach method exists.** v1's session methods are new, load, resume, list, close, delete, prompt, cancel, set_mode and set_config_option, and load/resume act on the agent's *stored* sessions. — [meta.json](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/schema/v1/meta.json); [session-setup.mdx](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/protocol/v1/session-setup.mdx). Multi-client observation appears only as a v2 design motivation. — [v2 migration.mdx](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/protocol/v2/migration.mdx); [rfds/v2/prompt.mdx](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/v2/prompt.mdx)
- **Proxies sit between an ACP client and an ACP agent**, and "the conductor appears to be an ordinary agent" to the client. — [proxy-chains RFD](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/proxy-chains.mdx)
- **Shared session store.**
  - Claude Code keeps sessions under `~/.claude/projects/<encoded-cwd>/*.jsonl`. Resuming works "from any working directory" but is "Same machine only". — [Agent SDK sessions](https://code.claude.com/docs/en/agent-sdk/sessions)
  - The adapter resolves sessions from that same store. — [src/resumed-session.ts](https://github.com/agentclientprotocol/claude-agent-acp/blob/main/src/resumed-session.ts)
  - "Claude Code leaves sessions created with `claude -p` or the Agent SDK out of the session picker and out of `claude --continue`. You can still resume one by passing its session ID to `claude --resume <session-id>`." — [CLI sessions](https://code.claude.com/docs/en/sessions)
- **Concurrency hazard.** "If you resume the same session in two terminals without forking, messages from both interleave into one transcript." `--fork-session`/`/branch` creates a new session ID instead. — [CLI sessions](https://code.claude.com/docs/en/sessions)
- **Transcript format is internal.** The JSONL "entry format is internal to Claude Code and changes between versions". Anthropic points scripts to `/export`, `claude -p --resume … --output-format json`, and hooks' `transcript_path`. — [CLI sessions](https://code.claude.com/docs/en/sessions)
- **Remote Control.** It connects claude.ai/code or the mobile app to a *local* running Claude Code session, and "the conversation … stay[s] in sync across all connected devices, so you can send messages from your terminal, browser, and phone interchangeably". It requires a Pro, Max, Team or Enterprise subscription ("API keys are not supported"). It is not exposed over ACP (issue #459). — [Remote Control](https://code.claude.com/docs/en/remote-control); [claude-agent-acp#459](https://github.com/agentclientprotocol/claude-agent-acp/issues/459)
- **Background sessions.** The CLI has background sessions that one can "Attach to … from `claude agents`" (agent view). — [CLI sessions](https://code.claude.com/docs/en/sessions)
- **Hooks behave the same in both modes.** Filesystem hooks in settings.json fire in SDK (ACP adapter) sessions and in interactive CLI sessions alike. — [SDK: Claude Code features](https://code.claude.com/docs/en/agent-sdk/claude-code-features)
- **Zed keeps a native path too.** Zed offers Terminal Threads for running the native CLI/TUI instead of ACP. — [zed external-agents.md](https://github.com/zed-industries/zed/blob/main/docs/src/ai/external-agents.md)
- **Landfall's own earlier finding.** Edge's handoff module records that `loadSession: true` from the Claude adapter resolves against "THAT MACHINE'S local transcript store", so a cross-machine handoff reconstructs context from Landfall's timeline instead. — local source `/home/user/landfall/apps/edge/src/daemon/acp/handoff.ts`

### Inferences
1. **Using ACP means replacing the front end.** "Keep the native Claude Code session" and "instrument via ACP" are mutually exclusive for the same live session. ACP instrumentation is available only when Landfall, or an ACP editor with Landfall as a proxy, *is* the UI.
2. **Hybrid pattern A: launch-then-hand-off, sequentially.**
   1. Landfall runs its incident picker and creates the session through ACP (`session/new` with Landfall MCP tools and an incident context block).
   2. It records `sessionId`, then closes the ACP session with `session/close`.
   3. It `exec`s `claude --resume <session-id>` so the user continues in the native TUI with full fidelity.

   Later, Landfall can re-open the transcript with ACP `session/load` or `session/resume`, preferably after the TUI exits, or as a fork to avoid interleaving. Caveats:
   - The session does not appear in `/resume` or `--continue`.
   - Flags such as `--mcp-config` or `--plugin-dir` must be passed again on resume.
   - It is same-machine only.
   - Nothing observes the TUI phase through ACP.
3. **Hybrid pattern B: native-first with non-ACP instrumentation.** The user runs native `claude` (or `claude --resume`). Landfall observes through filesystem hooks (`transcript_path`), a Landfall MCP server for relaying room activity and sharing findings, and `claude -p --resume <id> --fork-session` or an ACP `session/load` into a fork for out-of-band summarisation that does not pollute the user's history. This keeps the native session uninterrupted and works identically under ACP clients, since hooks fire in both.
4. **What it takes to match the native `claude` TUI as an ACP client.** Landfall would have to render:
   - streaming markdown, with thought chunks;
   - tool-call cards with diffs, and permission prompts via `session/request_permission` with allow-once/always options;
   - plan and TODO lists;
   - a slash-command palette from `available_commands_update`;
   - mode, model and effort selectors via config options;
   - context and cost from `usage_update`;
   - terminal output: either implement `terminal/*` in v1, or render agent-owned terminals, which is the v2 direction;
   - @-mentions and images as resource or embedded-context content;
   - elicitation forms, which is how AskUserQuestion reaches a client;
   - session list, resume and fork, and terminal-auth login;
   - compaction and notices;
   - subagent transcripts, which need the AIR/native-subagent capability or else arrive flattened.

   It would still lack the status line, keybindings, `/clear` and `/cost`, the `/plugin` UI, Remote Control and agent teams. Toad (Python/Textual, announced in 2025, v0.6.20 in May 2026) shows this is feasible but large. A Go/Bubble Tea equivalent would be a substantial product in its own right.
5. **Policy compounds the UX cost.** An ACP-hosted Claude run by Landfall is a "third-party product" under the SDK terms. The native-TUI path keeps authentication with Anthropic's own client.

### Gaps
- I found no documented or undocumented Claude Code IPC that lets an external process subscribe to a live TUI session's events, other than hooks, the transcript file, Remote Control and the agent view. I also found no Anthropic plans to add one.
- I did not test what happens if ACP `session/load` runs while the TUI is still writing the same transcript. The CLI docs only say concurrent writers interleave.
- I found no ACP client that implements a "hand off to native TUI" button. The pattern above is inferred from the documented mechanisms, not observed in a product.

## 7. Known limitations, criticisms and open proposals relevant to observation and augmentation

### Takeaway
The limits that matter for Landfall are:
- ACP is **client-owns-the-UI by design**.
- Its **observer-friendly features are still Draft**: proxies, MCP-over-ACP, `session/fork`, v2 out-of-turn updates and multi-client, and the remote transport.
- **Anthropic declines native ACP** and restricts subscription auth in third-party products.
- **The Claude adapter lags TUI features** and has background-agent bugs.

Several recent additions help augmentation: session notices (Preview), elicitation (stable), `_meta` trace propagation (stable), usage and compaction updates, and the adapter's raw SDK message tap.

### Cited Findings
- **Design stance:** "ACP assumes that the user is primarily in their editor", and "Full support for remote agents is a work in progress." — [introduction.mdx](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/get-started/introduction.mdx)
- **Proxies' own limits:** they cannot touch the system prompt or context window directly, or internal agent state. — [proxy-chains RFD](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/proxy-chains.mdx)
- **v2 removes client-side fs/terminal** because they were "inconsistently implemented outside of a few IDEs". — [v2 migration.mdx](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/protocol/v2/migration.mdx)
- **v1 HTTP transport limits:** "In-flight messages are not replayed … server→client messages emitted while a client was disconnected are not redelivered." — [HTTP/WS RFD](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/streamable-http-websocket-transport.mdx)
- **Session Notices (Preview, 2026-09-24).** A fire-and-forget `notice` session update "for advisory information that should be visible to the user without becoming conversation history". Presentation and dismissal are up to the client. It is implemented in Zed and in the Claude and Codex adapters, and is still unstable. — [session-notices RFD](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/session-notices.mdx); [rfds/updates.mdx](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/updates.mdx). The Claude adapter shipped "experimental session notices for live advisories" in 0.81.0 on 2026-09-22. — [CHANGELOG](https://github.com/agentclientprotocol/claude-agent-acp/blob/main/CHANGELOG.md)
- **Session Fork (Draft, author josevalim).** Motivated by using the current conversation as context "to generate pull request descriptions, summaries, etc. without polluting the user history". — [session-fork RFD](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/session-fork.mdx)
- **Elicitation (stable).** "structured form and URL-mode user interactions". Agents request input; clients advertise the modes they support. — [updates.mdx](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/updates.mdx)
- **Telemetry export removed.** The Agent Telemetry Export RFD was removed on 2026-07-02 in favour of plain OpenTelemetry environment variables. — [rfds/updates.mdx](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/updates.mdx)
- **Anthropic declines native ACP:** [anthropics/claude-code#6686](https://github.com/anthropics/claude-code/issues/6686) is closed as not planned. **Subscription-auth restriction** for third-party SDK products: [Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview).
- **Adapter feature lag and bugs:** background subagents killed by follow-up prompts (#976) or left running after stop (#994); no Remote Control (#459), `/plugin` (#580) or rename (#819). — [claude-agent-acp issues](https://github.com/agentclientprotocol/claude-agent-acp/issues?q=is%3Aissue+is%3Aopen+sort%3Areactions-%2B1-desc). Context-window regression in Zed: [zed#51648](https://github.com/zed-industries/zed/issues/51648).
- **Community criticism**, thin and mostly pre-2026: "Too many agent protocols", and unsaved-buffer synchronisation breaking agent-side search. These come from search-result snippets of HN threads and a 2025 GitHub discussion; HN itself was blocked. — [HN 46435168 (via search)](https://news.ycombinator.com/item?id=46435168); [ACP discussion #50 (pre-2026)](https://github.com/zed-industries/agent-client-protocol/discussions/50)

### Inferences
- **Suggest-only augmentation maps well onto ACP primitives when Landfall hosts the session.** A proxy or client can:
  - surface a "share this finding with the room?" suggestion as a client-side UI element or a `notice`, which does not pollute history;
  - ask for structured confirmation through elicitation, if the agent initiates it;
  - inject room activity as embedded-context resources on the next prompt, which v1 allows;
  - in v2, push out-of-turn updates.

  None of this reaches a native TUI session.
- Because the key observation features are Draft or unstable, and the Claude adapter releases several times a week, an ACP-based Landfall integration would carry significant maintenance churn. The pinned-submodule discipline Landfall already applies to its CLI would need a counterpart for the adapter version.

### Gaps
- I found no primary-source critique from Anthropic, or from other agent vendors, explaining why they would not adopt ACP.
- I found no stabilization dates for proxy chains, MCP-over-ACP, session fork or v2.
