# Third-party tools that wrap, instrument, observe or remote-control coding-agent CLIs: mechanisms and evidence (state as of 29 September 2026)

## Q1. What each tool does, and how its integration layer actually works (read from source)

### Takeaway
Read at source level, the roughly 30 tools fall into four families. The first family wraps the terminal and parses the screen (AgentAPI, Omnara v1, ccmanager, VibeTunnel), and both vendors behind the best-known examples have deprecated them. The second drives tmux (Claude Squad, Agent Deck, Claude-Code-Remote). The third re-hosts the agent headless and replaces its UI (stream-json, Agent SDK or ACP: Vibe Kanban, Crystal/Nimbalyst, CUI, opcode, Sculptor, Toad, Emdash, Xum, CloudCLI). The fourth owns the terminal and listens to hooks, leaving the agent untouched (cmux, Superset, Warp). The most-starred Claude remote controllers (Happy at 23.9k stars, HAPI at 5.1k) keep the native TUI only while the user is local. When a remote message arrives they kill it and re-host the session through the Agent SDK. The one Claude exception found is Agent Deck, which delivers into a live native session through Claude Code's own messaging socket.

### Cited Findings

#### Activity and license snapshot (stars from the GitHub search API, tags and commit dates from git, both retrieved 2026-09-29)
| Tool (repo) | Stars | License | Latest tag (date) | Status |
|---|---|---|---|---|
| Happy ([slopus/happy](https://github.com/slopus/happy)) | 23,948 | MIT | cli-1.2.5 (2026-09-22) | Active. The separate [slopus/happy-cli](https://github.com/slopus/happy-cli) (554 stars) is archived: "This repository has been merged to the main one". |
| HAPI ([tiann/hapi](https://github.com/tiann/hapi)) | 5,140 | AGPL-3.0 | v0.30.7 (2026-09-15) | Active |
| Omnara ([omnara-ai/omnara](https://github.com/omnara-ai/omnara)) | 2,877 | Apache-2.0 | cli-v1.0.18 (2026-09-25) | Pivoted. The Claude Code wrapper was deprecated on 2025-11-09 and the repo is now "The open-source alternative to Claude Managed Agents". |
| Coder AgentAPI ([coder/agentapi](https://github.com/coder/agentapi)) | 1,500 | MIT | v0.12.2 (2026-05-27) | **Archived; marked deprecated on 2026-09-13** |
| Claude Squad ([smtg-ai/claude-squad](https://github.com/smtg-ai/claude-squad)) | 8,548 | AGPL-3.0 | v1.0.20 (2026-08-20) | Active, slowing |
| Agent Deck ([asheshgoplani/agent-deck](https://github.com/asheshgoplani/agent-deck)) | 974 | MIT | v1.16.22 (2026-09-28) | Very active |
| ccmanager ([kbwo/ccmanager](https://github.com/kbwo/ccmanager)) | 1,256 | MIT | v4.4.4 (2026-09-27) | Active |
| Crystal ([stravu/crystal](https://github.com/stravu/crystal)), now Nimbalyst ([nimbalyst/nimbalyst](https://github.com/nimbalyst/nimbalyst)) | 3,122 / 1,802 | MIT | Crystal v0.3.5 (2026-02-26) | Crystal is frozen and says "(Crystal is now Nimbalyst)" |
| Vibe Kanban ([BloopAI/vibe-kanban](https://github.com/BloopAI/vibe-kanban)) | 28,220 | Apache-2.0 | v0.1.45-20260919… (2026-09-19) | Active |
| Sculptor ([imbue-ai/sculptor](https://github.com/imbue-ai/sculptor)) | 233 | MIT | sculptor-v0.48.0 (2026-09-21) | Active; now open source; labels itself an "experimental research preview" |
| Toad ([batrachianai/toad](https://github.com/batrachianai/toad)) | 3,459 | AGPL-3.0 (topic `commercial-license`) | v0.6.20 (2026-05-26) | No commits since May 2026 |
| VibeTunnel ([amantus-ai/vibetunnel](https://github.com/amantus-ai/vibetunnel)) | 4,675 | MIT | v1.0.0-beta.18 (2026-07-11) | Last commit 2026-08-05 |
| CUI ([wbopan/cui](https://github.com/wbopan/cui)) | 1,142 | Apache-2.0 | v0.6.2 (2025-08-08) | **Archived** |
| opcode ([getAsterisk/opcode](https://github.com/getAsterisk/opcode)) | not retrievable | AGPL-3.0 | v0.2.0 (2025-08-31) | No release in 13 months (last commit 2026-09-18) |
| Claude Code UI / "CloudCLI" ([siteboon/claudecodeui](https://github.com/siteboon/claudecodeui)) | 13,857 | AGPL-3.0 (LICENSE file) | v1.37.3 (2026-09-08) | Active |
| claude-code-viewer ([d-kimuson/claude-code-viewer](https://github.com/d-kimuson/claude-code-viewer)) | 1,291 | MIT | v0.8.2 (2026-08-18) | Active |
| cmux, Manaflow ([manaflow-ai/cmux](https://github.com/manaflow-ai/cmux)) | 27,500 | GNU GPL-family (per LICENSE text) | continuous | Created 2026-01-28; very active; 3,370 open issues |
| cmux, craigsc ([craigsc/cmux](https://github.com/craigsc/cmux)) | 605 | MIT | v0.1.4 (2026-04-20) | Last commit 2026-06-16 |
| Superset ([superset-sh/superset](https://github.com/superset-sh/superset)) | 14,738 | Elastic License 2.0 | desktop-canary (2026-09-29) | Active; YC-backed |
| Emdash ([generalaction/emdash](https://github.com/generalaction/emdash)) | 5,879 | Apache-2.0 | v1.2.7 (2026-09-27) | Active; YC W26 |
| Xum, formerly Coder Mux ([coder/xum](https://github.com/coder/xum)) | 2,041 | AGPL-3.0 | v0.30.1-nightly.498 (2026-09-29) | Active; renamed after a trademark concern |
| claude-agent-acp ([agentclientprotocol/claude-agent-acp](https://github.com/agentclientprotocol/claude-agent-acp)) | 2,594 | Apache-2.0 | v0.84.0 (2026-09-28) | Active; moved from zed-industries/claude-code-acp |
| disler hooks observability ([disler/claude-code-hooks-multi-agent-observability](https://github.com/disler/claude-code-hooks-multi-agent-observability)) | 1,544 | no LICENSE file | none | Last commit 2026-02-08 |
| ccstatusline ([sirmalloc/ccstatusline](https://github.com/sirmalloc/ccstatusline)) | 13,114 | MIT | v2.2.30 (2026-09-17) | Active |
| claude-powerline ([Owloops/claude-powerline](https://github.com/Owloops/claude-powerline)) | 1,171 | MIT | v1.32.1 (2026-09-26) | Active |
| claude-code-otel ([ColeMurray/claude-code-otel](https://github.com/ColeMurray/claude-code-otel)) | 507 | MIT | none | **Stale**: last commit 2025-06-16 |
| Claude-Code-Remote ([JessyTsui/Claude-Code-Remote](https://github.com/JessyTsui/Claude-Code-Remote)) | 1,286 | MIT | none | **Stale**: last commit 2025-12-06 |
| HumanLayer ([humanlayer/humanlayer](https://github.com/humanlayer/humanlayer)) | 11,621 | Apache-2.0 | — | README: "the code here is pretty much all deprecated" |
| OpenClaw ([openclaw/openclaw](https://github.com/openclaw/openclaw)) | 390,790 | — | — | Chat-first personal agent. Happy ships an `OpenClawBackend` ([src/openclaw](https://github.com/slopus/happy/tree/main/packages/happy-cli/src/openclaw)) and Agent Deck an OpenClaw bridge TUI ([internal/openclaw/bridge.go](https://github.com/asheshgoplani/agent-deck/blob/main/internal/openclaw/bridge.go)). |

#### Happy (slopus/happy): native TUI while local; kills and re-hosts it to inject
- **Two-mode loop.** A `while(true)` loop alternates between `claudeLocalLauncher` and `claudeRemoteLauncher`, and each returns `'switch'` or `'exit'` — [loop.ts](https://github.com/slopus/happy/blob/main/packages/happy-cli/src/claude/loop.ts)
- **Local mode keeps the real TUI and adds no PTY.** Claude is spawned with `stdio: ['inherit', 'inherit', 'inherit', 'pipe']`, so the terminal is inherited directly and fd 3 is a side channel — [claudeLocal.ts](https://github.com/slopus/happy/blob/main/packages/happy-cli/src/claude/claudeLocal.ts)
- **Session identity comes from a hook.** Happy passes `--settings <temp file>` containing a `SessionStart` hook that POSTs to `http://127.0.0.1:<port>/hook/session-start`. The same path covers new, resume, compact and fork — [startHookServer.ts](https://github.com/slopus/happy/blob/main/packages/happy-cli/src/claude/utils/startHookServer.ts), [claudeLocal.ts](https://github.com/slopus/happy/blob/main/packages/happy-cli/src/claude/claudeLocal.ts)
- **Observation tails the transcript.** The session scanner reads `<projectDir>/<sessionId>.jsonl`, and the launcher forwards each message with `sendClaudeSessionMessageFromLocalTranscript` — [sessionScanner.ts](https://github.com/slopus/happy/blob/main/packages/happy-cli/src/claude/utils/sessionScanner.ts), [claudeLocalLauncher.ts](https://github.com/slopus/happy/blob/main/packages/happy-cli/src/claude/claudeLocalLauncher.ts)
- **"Thinking" state comes from monkey-patching.** A launcher script loaded into Claude's Node process overrides `global.fetch` and writes `fetch-start`/`fetch-end` JSON to fd 3 — [claude_local_launcher.cjs](https://github.com/slopus/happy/blob/main/packages/happy-cli/scripts/claude_local_launcher.cjs)
  - The JS path uses `import` "to keep interceptors working". For a "Binary file (e.g., native installer >= 2.1.113, Homebrew)", Happy instead spawns the binary and acts as a "signal trampoline" — [claude_version_utils.cjs](https://github.com/slopus/happy/blob/main/packages/happy-cli/scripts/claude_version_utils.cjs)
  - The same file records an orphan bug: after a mode switch "two claude binaries end up sharing the same stdin/stdout — visibly two cursors and garbled echo" — [claude_version_utils.cjs](https://github.com/slopus/happy/blob/main/packages/happy-cli/scripts/claude_version_utils.cjs)
- **Injection works by mode switch.** An app message in the queue, or an RPC `switch`/`abort`, aborts the local Claude process. Remote mode then runs `query()` from the Agent SDK with `resume: <sessionId>` and a `PushableAsyncIterable` of user messages — [claudeLocalLauncher.ts](https://github.com/slopus/happy/blob/main/packages/happy-cli/src/claude/claudeLocalLauncher.ts), [claudeRemote.ts](https://github.com/slopus/happy/blob/main/packages/happy-cli/src/claude/claudeRemote.ts)
  - Remote mode cannot handle `--resume` without an ID ("SDK doesn't support this") — [claudeRemote.ts](https://github.com/slopus/happy/blob/main/packages/happy-cli/src/claude/claudeRemote.ts)
- **The terminal shows an Ink "remote mode" screen instead of the TUI.** The user returns with double-space or Ctrl-T. Ctrl-T exists because it "avoids the buffered 'space spam' failure mode where extra space presses leak into the next interactive" session — [RemoteModeDisplay.tsx](https://github.com/slopus/happy/blob/main/packages/happy-cli/src/ui/ink/RemoteModeDisplay.tsx)
- **Multi-agent support.** Separate `codex/`, `gemini/`, `agent/acp/runAcp.ts` and `openclaw/` back-ends — [happy-cli/src](https://github.com/slopus/happy/tree/main/packages/happy-cli/src)
  - Codex lacks local/remote switching: "no way to type from PC terminal when mobile is connected" — [issue #1421](https://github.com/slopus/happy/issues/1421)
- **Known problems (open issues):**
  - "App messages queue silently until the local terminal Claude exits (regression from #1332 handoff deferral)" — [#1388](https://github.com/slopus/happy/issues/1388)
  - "Garbled Input Line after coming back from remote state" (8 comments) — [#613](https://github.com/slopus/happy/issues/613)
  - "Remote mode: MCP servers from --mcp-config not registered by Claude Code" — [#934](https://github.com/slopus/happy/issues/934)
  - "Daemon hangs after ESC during idle turn, spawns orphan Claude Code processes" — [#948](https://github.com/slopus/happy/issues/948)
  - "Messages arrive in bursts from Claude Code SDK — upstream batching causes UI lag" — [#988](https://github.com/slopus/happy/issues/988)
  - "Terminal-started session… web shows title but no messages" — [#1111](https://github.com/slopus/happy/issues/1111)
  - "Remote mode first launch fails with empty error {} after local-to-remote switch" — [#1136](https://github.com/slopus/happy/issues/1136)

#### HAPI (tiann/hapi): Happy's model for Claude; a true shared session for Codex
- **What it is.** A "local-first alternative to Happy": each user runs their own hub, with an optional relay over WireGuard and TLS — [README](https://github.com/tiann/hapi/blob/main/README.md), [why-hapi.md](https://github.com/tiann/hapi/blob/main/docs/guide/why-hapi.md)
- **Claude uses a Happy-style handoff.** README: "Seamless Handoff - Work locally, switch to remote when needed, switch back anytime" and "Native First - HAPI wraps your AI agent instead of replacing it" — [README](https://github.com/tiann/hapi/blob/main/README.md)
  - The local spawn strips `CLAUDE_CODE_ENTRYPOINT`, because "If leaked into the local spawn, Claude Code thinks it was SDK-launched and excludes the session from `claude --resume`" — [claudeLocal.ts](https://github.com/tiann/hapi/blob/main/cli/src/claude/claudeLocal.ts)
- **Codex runs as a shared session with no mode switch.** "Codex 0.154.0 or newer: the official terminal UI and HAPI Web / native clients share one app-server. No local/remote ownership switch. Both can send messages, approve tools and answer `request_user_input`" — [codex-shared-sessions.md](https://github.com/tiann/hapi/blob/main/docs/guide/codex-shared-sessions.md)
  - HAPI spawns `codex app-server … --listen unix://…/engine.sock` (or `ws://127.0.0.1:<port>` on Windows) — [runtime.ts](https://github.com/tiann/hapi/blob/main/cli/src/codex/shared/runtime.ts)
  - It launches the native TUI as `codex --remote <endpoint> [--remote-auth-token-env HAPI_CODEX_REMOTE_TOKEN] resume <threadId>` with `stdio: 'inherit'` — [frontend.ts](https://github.com/tiann/hapi/blob/main/cli/src/codex/shared/frontend.ts)
  - HAPI "owns `--remote`" — [launch.ts](https://github.com/tiann/hapi/blob/main/cli/src/codex/shared/launch.ts)
- **Multi-agent support.** "App for Codex / Claude Code / Pi / OpenCode / Kimi Code / Grok Build", with per-agent directories that also cover copilot and cursor — [repo](https://github.com/tiann/hapi), [cli/src](https://github.com/tiann/hapi/tree/main/cli/src)

#### Omnara (omnara-ai/omnara): PTY wrapper abandoned by its maintainers
- **History.** The commits show "Claude code hooks" (2025-07-14), `claude_wrapper_v3.py` (2025-08-08), "Create Copy/Paste STDIN Buffer for PTY" (2025-08-13) and "Headless Claude Code" (2025-08-17) — [commit cce67ff](https://github.com/omnara-ai/omnara/commit/cce67ffd03e91f30944bddef27acd78ad8a0f7f9)
- **Busy detection was a string match, and it broke.** The wrapper matched the literal `"esc to interrupt)"` in cleaned PTY text. A Claude Code change forced the fix to `"esc to interrupt"` ("fix breaking change in claude code status display") — [commit 03c6017](https://github.com/omnara-ai/omnara/commit/03c6017e459fd00796a29ce7ba4878e977590c2a)
- **Deprecation notice (2025-11-09).** "This version was built as a wrapper around the Claude Code CLI, which became unfeasible to maintain with Claude Code's constant updates… built using the Claude Agent SDK… instead of wrapping the Claude Code CLI. This allows us to provide a more reliable and maintainable service." — [commit 70b298d](https://github.com/omnara-ai/omnara/commit/70b298d9130bd8f8458ce1f3e0bfc62a1c3ae6cf)
- **Current state.** In 2026 the repo is a Go managed-agents platform with an API, a dashboard and a Slack connector — [README](https://github.com/omnara-ai/omnara/blob/main/README.md)

#### Coder AgentAPI (coder/agentapi): the reference screen-scraper, now deprecated
- **Deprecation.** "AgentAPI is deprecated and no longer maintained. We recommend using Coder Agents… or the modules in the Coder Registry that no longer use AgentAPI." — [README](https://github.com/coder/agentapi/blob/main/README.md)
- **Mechanism.**
  - A PTY plus a virtual terminal (ActiveState `termtest/xpty`) — [lib/termexec](https://github.com/coder/agentapi/tree/main/lib/termexec)
  - A `PTYConversation` "uses a combination of polling and diffs to detect changes in the screen", with status `changing`/`stable` decided by how many stable snapshots have passed — [pty_conversation.go](https://github.com/coder/agentapi/blob/main/lib/screentracker/pty_conversation.go)
  - Per-agent message formatters for claude, goose, aider, codex, gemini, copilot, amp, cursor, auggie, amazonq, opencode and custom — [msgfmt.go](https://github.com/coder/agentapi/blob/main/lib/msgfmt/msgfmt.go)
- **Injection (`writeStabilize`).**
  - Phase 1 writes the text and waits up to 2 s for echo. A timeout is non-fatal because "Many TUI agents buffer bracketed-paste input without rendering it".
  - Phase 2 sends a carriage return and waits up to 15 s for the screen to change.
  - Source — [pty_conversation.go](https://github.com/coder/agentapi/blob/main/lib/screentracker/pty_conversation.go)
- **Churn trail from per-agent format fixes:**
  - "agent message flickering" — [#12](https://github.com/coder/agentapi/pull/12)
  - "fix resize scrolling issue" — [#113](https://github.com/coder/agentapi/pull/113)
  - "update message box formatting detection for claude" — [#169](https://github.com/coder/agentapi/pull/169)
  - "prevent terminal echo from being captured as agent messages" — [#200](https://github.com/coder/agentapi/pull/200)
  - "make writeStabilize Phase 1 non-fatal when agents don't echo input" — [#208](https://github.com/coder/agentapi/pull/208)
  - "drop x\b workaround for fixed Claude Code 0.2.70 paste-echo bug" — [#224](https://github.com/coder/agentapi/pull/224)

#### Claude Squad (smtg-ai/claude-squad): tmux plus hashing plus prompt strings
- **State detection.**
  - Polls `tmux capture-pane -p -e -J` and compares a sha256 of the content ("HasUpdated") — [tmux.go](https://github.com/smtg-ai/claude-squad/blob/main/session/tmux/tmux.go)
  - Detects permission prompts by literal strings: "No, and tell Claude what to do differently" for Claude, plus "(Y)es/(N)o/(D)on't ask again" and "Yes, allow once" for other programs — [tmux.go](https://github.com/smtg-ai/claude-squad/blob/main/session/tmux/tmux.go)
- **Injection.** tmux keystrokes; auto-yes calls `TapEnter` — [tmux.go](https://github.com/smtg-ai/claude-squad/blob/main/session/tmux/tmux.go)
- **Known issues.**
  - "SendPrompt sends text before CLI (Codex/others) is ready, prompt lost" — [#266](https://github.com/smtg-ai/claude-squad/issues/266)
  - "Claude initial permissions prompt not auto-accepted" — [#180](https://github.com/smtg-ai/claude-squad/issues/180)

#### Agent Deck (asheshgoplani/agent-deck): the most sophisticated injection stack found
- **Status comes from hooks, with a tmux fallback.** The `sessionstatus` package is "the single owner of the hook→status derivation logic", and a tmux pane-title fallback remains downstream — [sessionstatus.go](https://github.com/asheshgoplani/agent-deck/blob/main/internal/sessionstatus/sessionstatus.go)
- **Hook commands are pinned to an absolute binary path.** A bare `agent-deck hook-handler` once resolved to "a stale /usr/local/bin symlink eight releases behind the daemon" — [claude_hooks.go](https://github.com/asheshgoplani/agent-deck/blob/main/internal/session/claude_hooks.go)
- **Injection path 1: tmux send-keys with send-verify.** The code has to avoid submitting Claude's autosuggestion ghost text, which "can materialize in the composer as REAL, normal-coloured (`\e[39m`) unsubmitted input". It also has to cope with Claude collapsing a bulk paste behind a `[Pasted text #N +M lines]` marker, which leaves provenance as the only evidence — [attribution.go](https://github.com/asheshgoplani/agent-deck/blob/main/internal/send/attribution.go)
- **Injection path 2: Claude Code's own messaging socket** (opt-in `send_transport = "auto"`).
  - It is "cutting no-wait send latency roughly 5x with automatic fallback to the tmux path" (v1.16.11, 2026-09-18, PR #2100) — [CHANGELOG](https://github.com/asheshgoplani/agent-deck/blob/main/CHANGELOG.md), [PR #2100](https://github.com/asheshgoplani/agent-deck/pull/2100)
  - Wire format, "verified against 2.1.259": an optional line `{"type":"auth","token":…}`, then `{"msgV":1,"msg_id":…,"type":"user","session_id":…,"message":{"role":"user","content":…},"priority":"next"}`, sent over a Unix socket. "The server NEVER writes anything back on any path" — [claudesocket.go](https://github.com/asheshgoplani/agent-deck/blob/main/internal/send/claudesocket.go)
  - Gated on the exact `peerProtocol`, "not >=… the honest failure mode is falling back to tmux". Ambiguous `sessions/<pid>.json` records are refused rather than guessed — [claudesocket.go](https://github.com/asheshgoplani/agent-deck/blob/main/internal/send/claudesocket.go)
- **Injection path 3: durable inbox drained at turn boundaries.**
  - "A conductor's Stop hook drains the durable outbox and returns {decision:"block",reason} so the completions are injected as the conductor's next turn input, at the moment it is provably free"
  - A loop guard caps consecutive blocks, citing "Agent Teams #47930 token burn"
  - Source — [inbox_stophook.go](https://github.com/asheshgoplani/agent-deck/blob/main/internal/session/inbox_stophook.go)
  - Idle sessions are woken by a debounced (~500 ms) prompt typed into the pane, because "taking ANY turn runs the conductor's Stop-hook drain" — [inbox_nudge_wiring.go](https://github.com/asheshgoplani/agent-deck/blob/main/internal/session/inbox_nudge_wiring.go)
- **Chat to session through Channels.** "Conductor" sessions are launched with `--channels plugin:telegram@…` — [telegram_reliability.go](https://github.com/asheshgoplani/agent-deck/blob/main/internal/session/telegram_reliability.go)
  - The changelog records duplicate `bun telegram` pollers ([#941](https://github.com/asheshgoplani/agent-deck/issues/941)) and a lost persisted `Channels` field that "silently disarmed" delivery ([#1382](https://github.com/asheshgoplani/agent-deck/pull/1382)) — [CHANGELOG](https://github.com/asheshgoplani/agent-deck/blob/main/CHANGELOG.md)
- **Multi-agent support.** "One TUI for Claude, Gemini, OpenCode, Codex, and more" — [repo](https://github.com/asheshgoplani/agent-deck)

#### ccmanager (kbwo/ccmanager): PTY plus headless xterm plus per-agent string detectors
- **Mechanism.** `node-pty`/`bun-pty` with `@xterm/headless`, and per-agent detectors for claude, codex, gemini, cursor, copilot, cline, opencode and kimi — [stateDetector/](https://github.com/kbwo/ccmanager/tree/main/src/services/stateDetector)
- **Claude detector.** Matches "esc to interrupt", "ctrl+c to interrupt", "Do you want"/"Would you like", "esc to cancel", "ctrl+r to toggle" and "⌕ Search…" — [claude.ts](https://github.com/kbwo/ccmanager/blob/main/src/services/stateDetector/claude.ts)

#### Crystal (now Nimbalyst), Vibe Kanban, Sculptor: headless re-hosts (no native TUI)
- **Crystal.** Runs Claude through `node-pty` with `--output-format stream-json` and `--permission-prompt-tool` — [claudeCodeManager.ts](https://github.com/stravu/crystal/blob/main/main/src/services/panels/claude/claudeCodeManager.ts)
  - Now superseded by Nimbalyst — [crystal README](https://github.com/stravu/crystal/blob/main/README.md)
- **Vibe Kanban.** Has one executor per agent:
  - Claude uses `--output-format=stream-json --input-format=stream-json` plus `--permission-prompt-tool` — [claude.rs](https://github.com/BloopAI/vibe-kanban/blob/main/crates/executors/src/executors/claude.rs)
  - Codex uses app-server JSON-RPC — [codex/jsonrpc.rs](https://github.com/BloopAI/vibe-kanban/blob/main/crates/executors/src/executors/codex/jsonrpc.rs)
  - ACP is used elsewhere (`--experimental-acp`) — [executors](https://github.com/BloopAI/vibe-kanban/tree/main/crates/executors/src/executors)
  - Supports "10+ coding agents" — [README](https://github.com/BloopAI/vibe-kanban/blob/main/README.md)
- **Sculptor.** Drives Claude with `--input-format stream-json` and `--output-format=stream-json` — [process_manager_utils.py](https://github.com/imbue-ai/sculptor/blob/main/sculptor/sculptor/agents/default/claude_code_sdk/process_manager_utils.py), [btw_process_manager.py](https://github.com/imbue-ai/sculptor/blob/main/sculptor/sculptor/agents/default/claude_code_sdk/btw_process_manager.py)

#### Toad and the Claude ACP adapter: replace the TUI rather than wrap it
- **Toad** is "A unified interface for AI in your terminal" built as an ACP client — [README](https://github.com/batrachianai/toad/blob/main/README.md), [acp/protocol.py](https://github.com/batrachianai/toad/blob/main/src/toad/acp/protocol.py)
- **The Claude ACP adapter** "implements an ACP agent by using the official Claude Agent SDK". It supports @-mentions, images, tool calls with permission requests, following, edit review and custom slash commands. It is published as `@agentclientprotocol/claude-agent-acp` v0.84.0 — [README](https://github.com/agentclientprotocol/claude-agent-acp/blob/main/README.md)

#### VibeTunnel: PTY forwarded to the browser
- **Mechanism.** A node-pty-based web terminal ("Turn any browser into your terminal & command your agents on the go") — [repo](https://github.com/amantus-ai/vibetunnel)
  - Its chat view re-syncs with terminal state and strips "TUI artifacts" to "prevent drift between chat input and terminal state" — [terminal-chat-view.ts](https://github.com/amantus-ai/vibetunnel/blob/main/web/src/client/components/terminal-chat-view.ts)
- **Issues.**
  - "Text flickers in native terminal when switching to browser during active Claude code execution" — [#91](https://github.com/amantus-ai/vibetunnel/issues/91)
  - "Crashes when pasting too large content" — [#440](https://github.com/amantus-ai/vibetunnel/issues/440)
  - "Terminal freezes when too much text is passed in" — [#167](https://github.com/amantus-ai/vibetunnel/issues/167)
  - "Cyrillic rendering corruption" (open, 2026-09-01) — [#711](https://github.com/amantus-ai/vibetunnel/issues/711)
  - "unusable on the ios browser" — [#496](https://github.com/amantus-ai/vibetunnel/issues/496)

#### CUI, opcode, Claude Code UI / CloudCLI, claude-code-viewer: web and desktop GUIs over headless Claude
- **CUI** spawns Claude with stream-json and `--permission-prompt-tool` — [claude-process-manager.ts](https://github.com/wbopan/cui/blob/main/src/services/claude-process-manager.ts)
- **opcode** (Tauri) spawns `claude` with stream-json and reads `~/.claude/projects` — [commands/claude.rs](https://github.com/getAsterisk/opcode/blob/main/src-tauri/src/commands/claude.rs)
- **CloudCLI** uses the Claude Agent SDK for chat (32 references) and a separate `node-pty` shell tab, which is where a native TUI could run — [shell-websocket.service.ts](https://github.com/siteboon/claudecodeui/blob/main/server/modules/websocket/services/shell-websocket.service.ts)
  - Supports "Claude Code, OpenCode, Cursor CLI, and Codex" — [repo](https://github.com/siteboon/claudecodeui)
- **claude-code-viewer** is a "full-featured web-based Claude Code client" built on the Agent SDK (with `canUseTool`) and the transcripts — [repo](https://github.com/d-kimuson/claude-code-viewer)

#### Terminal owners that keep the native TUI: cmux (Manaflow), Superset, Warp; cmux (craigsc) is only worktree scripting
- **cmux (Manaflow)** is a Ghostty-based macOS terminal with "notifications for AI coding agents" — [README](https://github.com/manaflow-ai/cmux/blob/main/README.md)
  - The sidebar shows "latest notification text" — [README](https://github.com/manaflow-ai/cmux/blob/main/README.md)
  - "CLI and socket API to create workspaces, split panes, send keystrokes, and automate the browser" — [README](https://github.com/manaflow-ai/cmux/blob/main/README.md)
  - `cmux claude-teams` runs teammates "as native splits… No tmux required" — [README](https://github.com/manaflow-ai/cmux/blob/main/README.md)
  - Motivation: "Claude Code's notification body is always just 'Claude is waiting for…'" — [README](https://github.com/manaflow-ai/cmux/blob/main/README.md)
  - Its SSH relay hook "only admits one bounded event… and returns `{}` so a slow or missing relay never blocks the agent". Decision hooks such as PermissionRequest "keep Claude's native behavior" — [claude_hook.go](https://github.com/manaflow-ai/cmux/blob/main/daemon/remote/cmd/cmuxd-remote/claude_hook.go)
- **Superset** "Writes Superset hook definitions directly into ~/.claude/settings.json" and "preserves any user-defined hooks" — [agent-wrappers-claude-codex-opencode.ts](https://github.com/superset-sh/superset/blob/main/packages/agent-setup/src/agent-wrappers-claude-codex-opencode.ts)
  - This includes secondary `CLAUDE_CONFIG_DIR` profiles, and `StopFailure` plus `SubagentStart`/`SubagentStop` feed a per-terminal subagent roster — [same file](https://github.com/superset-sh/superset/blob/main/packages/agent-setup/src/agent-wrappers-claude-codex-opencode.ts)
  - A `notify.sh` hook reports to a local notifications port — [notify-hook.ts](https://github.com/superset-sh/superset/blob/main/packages/agent-setup/src/notify-hook.ts)
  - Terminals are `node-pty` with `@xterm/headless` — [repo](https://github.com/superset-sh/superset)
- **Warp** (from search-result summaries only; warp.dev and docs.warp.dev were blocked by egress policy):
  - Supports "any CLI coding agent — Claude Code, Codex, Gemini CLI, OpenCode and more — with vertical tabs, notifications, native code review, rich input, and remote control" — [Warp blog](https://www.warp.dev/blog/universal-agent-support-level-up-coding-agent-warp)
  - Claude Code notifications come "through a plugin"; Codex notifications through `notification_condition = "always"` under `[tui]` in `~/.codex/config.toml` — [Warp docs: Agent Notifications](https://docs.warp.dev/agents/capabilities/agent-notifications/)
- **craigsc/cmux** ("tmux for Claude Code") is actually a shell script that creates worktrees and runs `claude` directly, with no instrumentation — [cmux.sh](https://github.com/craigsc/cmux/blob/main/cmux.sh)

#### Superset-like ADEs with ACP back-ends: Emdash and Xum
- **Emdash** combines an ACP runtime (`@agentclientprotocol/sdk`), node-pty, per-agent hook scripts and the Agent SDK — [session-router.ts](https://github.com/generalaction/emdash/blob/main/packages/core/src/runtimes/acp/node/runtime/session-router.ts), [repo](https://github.com/generalaction/emdash)
- **Xum** (formerly Mux) is Coder's own multi-model harness with an ACP layer — [acp/agent.ts](https://github.com/coder/xum/blob/main/src/node/acp/agent.ts), [README](https://github.com/coder/xum/blob/main/README.md)

#### Conductor (closed source; search-result summaries only; conductor.build was blocked)
- A Mac app by Melty Labs that "orchestrates parallel Claude Code and Codex agents, each working in an isolated git worktree", free with your own subscription — [CodePick guide](https://codepick.dev/en/guides/conductor-build-intro/), [Conductor site](https://www.conductor.build/)
- The site title is now "Run a team of coding agents in the cloud" — [Conductor site](https://www.conductor.build/)

#### Pure observers: disler hooks observability, statuslines, OTel dashboards
- **disler.** Python hook scripts POST every event to `http://localhost:4000/events` — [send_event.py](https://github.com/disler/claude-code-hooks-multi-agent-observability/blob/main/.claude/hooks/send_event.py)
  - Registered events: PreToolUse, PostToolUse, Notification, Stop, SubagentStop, PreCompact, UserPromptSubmit, SessionStart and SessionEnd — [settings.json](https://github.com/disler/claude-code-hooks-multi-agent-observability/blob/main/.claude/settings.json)
- **ccstatusline and claude-powerline** use the status-line contract.
  - Claude runs a command with JSON on stdin (`session_id`, `transcript_path`, `model`, `workspace`, `cost`, `context_window`, `rate_limits`, `vim`, `agent`, `worktree`…) — [statusline docs](https://code.claude.com/docs/en/statusline)
  - Updates are event-driven and debounced at 300 ms, with an optional `refreshInterval` (minimum 1 s). Output can be multi-line with OSC 8 links — [statusline docs](https://code.claude.com/docs/en/statusline)
- **Observability vendors.** Claude Code natively exports OTel metrics and log events, plus traces in beta (`CLAUDE_CODE_ENHANCED_TELEMETRY_BETA=1`, spans `claude_code.interaction` → `llm_request`/`hook`/`tool`) — [monitoring docs](https://code.claude.com/docs/en/monitoring-usage)
  - SigNoz documents the OTel env-var setup — [SigNoz docs](https://signoz.io/docs/claude-code-monitoring/)
  - Community Langfuse integrations are Stop-hook tracers ("Claude Code Stop hook for Langfuse tracing") — [yutaro0915/claude-code-langfuse-hook](https://github.com/yutaro0915/claude-code-langfuse-hook), [pdhoolia/langfuse-claude-code-plugin](https://github.com/pdhoolia/langfuse-claude-code-plugin)
  - Search summaries say "Claude Code can be traced via lifecycle hooks" in Langfuse and that Arize Phoenix accepts OTLP. These are snippets, not verified pages — [search source](https://futureagi.com/blog/claude-code-observability-openinference-opentelemetry-2026/)

#### Remote bridges from 2025 that went stale: Claude-Code-Remote, HumanLayer
- **Claude-Code-Remote** notifies through hooks and email/Discord/Telegram, then injects replies with `tmux send-keys` — [tmux-injector.js](https://github.com/JessyTsui/Claude-Code-Remote/blob/master/src/relay/tmux-injector.js)
- **HumanLayer** pioneered `--permission-prompt-tool` remote approvals — [claudecode-go/client.go](https://github.com/humanlayer/humanlayer/blob/main/claudecode-go/client.go)
  - Now says its code is deprecated — [README](https://github.com/humanlayer/humanlayer/blob/main/README.md)

#### Comparison point: Anthropic Remote Control
- **Both surfaces stay live.** `claude --remote-control` (`--rc`) gives "a full interactive session in your terminal that you can also control from claude.ai or the Claude app… you can type messages locally while the session is also available remotely" — [Remote Control docs](https://code.claude.com/docs/en/remote-control)
- **Transport.** "Outbound HTTPS requests only… registers with the Anthropic API and polls for work". The transcript is stored on Anthropic servers while connected — [Remote Control docs](https://code.claude.com/docs/en/remote-control)
- **Plans.** Pro, Max, Team and Enterprise; "API keys are not supported"; Team and Enterprise need an Owner to enable it — [Remote Control docs](https://code.claude.com/docs/en/remote-control)

### Inferences
- The two most popular Claude-focused remote tools still cannot inject into a native Claude TUI without killing it (Happy #1388, #613). As of September 2026 the popular solution is a handoff, not coexistence.
- Every tool that kept the native TUI and wanted rich state converged on hooks: Happy (SessionStart), Superset, cmux, Agent Deck and disler. The only ones still parsing screens are PTY/tmux managers that support many agents lacking hooks (ccmanager, Claude Squad), plus the deprecated AgentAPI and Omnara v1.
- Monkey-patching Claude Code's runtime is a dead end. Happy's fetch interceptor cannot reach inside the native binary Claude Code now ships (≥2.1.113). This is inferred from the launcher's JS-versus-binary branch.
- Agent Deck's exact-version gate on the messaging socket (tested against 2.1.259) shows that even the "official" socket's frame schema is being consumed as reverse-engineered, not as a documented contract.
- A custom status line hides the `esc to interrupt` footer hint ([statusline docs](https://code.claude.com/docs/en/statusline)). String detectors that rely on it (Omnara v1, ccmanager's Claude detector) can therefore be broken by the user's own statusline configuration, not only by Claude Code updates.

### Gaps
- **Blocked sources.** Warp docs and blog, conductor.build, langfuse.com, learn.chatgpt.com (the Codex app-server docs), willmcgugan.github.io (Toad's release post) and madewithlove.com were blocked by the session's egress policy. Warp, Conductor, Langfuse, Arize, Datadog and Honeycomb details are search-snippet level or missing.
- **Datadog and Honeycomb** Claude Code integrations: no primary source reached. Presumably they consume the native OTLP export, but that is not verified.
- **Conductor's integration layer** (SDK re-host or embedded CLI) could not be verified; it is closed source and the site was blocked.
- **opcode's current star count** could not be retrieved; the repo does not appear in GitHub search results.
- **Sculptor:** it is unclear whether it exposes any native-TUI mode; only stream-json invocation was found.
- **OpenClaw:** its own mechanism for driving coding agents was not investigated beyond Happy's and Agent Deck's integrations.
- **Method note.** Repos were cloned at HEAD on 2026-09-29. Tags come from treeless clones, so the "latest tag" date is a git tag creator date, not always a GitHub Release object.

## Q2. 2026 tools and first-party features that push team or chat messages into a running session, or summarize a running session for others

### Takeaway
The notable 2026 development is first-party. Claude Code now ships two sanctioned in-session inbound paths: Channels (MCP push, research preview) and cross-session messaging (a per-session inbox socket that scripts may post to). It also ships summarizing surfaces for other sessions: Agent view peek, idle notices with a one-line status, and Remote Control sync. Codex exposes a multi-client app-server that its own TUI attaches to. Third-party tools built on these in 2026 are Agent Deck (Telegram channel plus socket plus Stop-hook inbox), HAPI (Codex shared sessions) and cmux's in-progress "Agent Rooms".

### Cited Findings
- **Channels.** "A channel is an MCP server that pushes events into your running Claude Code session… Channels can be two-way… Events only arrive while the session is open" — [Channels](https://code.claude.com/docs/en/channels)
  - Official plugins exist for Telegram, Discord and iMessage, plus a localhost "fakechat" demo — [Channels](https://code.claude.com/docs/en/channels)
  - Terminal rendering is a one-line `← fakechat · web: …`, and the model receives `<channel source="plugin:fakechat:fakechat">` — [Channels](https://code.claude.com/docs/en/channels)
- **Channels protocol.**
  - The server declares `capabilities.experimental['claude/channel']`, emits `notifications/claude/channel` with `content` and `meta` (meta keys must be identifiers), and must use stdio: "Claude Code spawns it as a subprocess" — [Channels reference](https://code.claude.com/docs/en/channels-reference)
  - Delivery is not acknowledged ("Claude Code doesn't acknowledge notifications") — [Channels reference](https://code.claude.com/docs/en/channels-reference)
  - Busy handling: "If several notifications arrive while Claude is busy, they're delivered together on the next turn" — [Channels reference](https://code.claude.com/docs/en/channels-reference)
- **Channels permission relay.** The server declares `claude/channel/permission` and receives `notifications/claude/channel/permission_request` (`request_id`, `tool_name`, `description`, `input_preview`). It answers with `notifications/claude/channel/permission` (`behavior: allow|deny`). "Both stay live… Claude Code applies whichever answer arrives first" — [Channels reference](https://code.claude.com/docs/en/channels-reference)
- **Channels gating.**
  - Research preview; an Anthropic-maintained plugin allowlist; custom channels need `--dangerously-load-development-channels` (a full-screen warning dialog) or an org `allowedChannelPlugins` list — [Channels](https://code.claude.com/docs/en/channels), [Channels reference](https://code.claude.com/docs/en/channels-reference)
  - Requires "Anthropic authentication through claude.ai or a Console API key, and are not available on Amazon Bedrock, Google Cloud's Agent Platform, or Microsoft Foundry"; Team and Enterprise must set `channelsEnabled` — [Channels](https://code.claude.com/docs/en/channels)
- **Cross-session messaging** (Claude Code v2.1.224+ on macOS/Linux/WSL 2; on by default).
  - "The receiving Claude reads the message between tool calls during an active turn, so a running tool is never interrupted. When the receiving session is idle, Claude Code starts a new turn with the message." — [Cross-session messaging](https://code.claude.com/docs/en/cross-session-messaging)
  - The TUI shows "a dim one-line preview… `› Message from @api-worker: … (ctrl+o to expand)`" — [Cross-session messaging](https://code.claude.com/docs/en/cross-session-messaging)
- **The inbox socket is explicitly scriptable.**
  - The docs section exists for "when you want a script or hook to post into a session" — [Cross-session messaging](https://code.claude.com/docs/en/cross-session-messaging)
  - The path is exported to hooks and Bash as `CLAUDE_CODE_MESSAGING_SOCKET`, with a per-session `CLAUDE_CODE_MESSAGING_TOKEN`; the auth line `{"type":"auth","token":"<token>"}` is optional on macOS and Linux — [Cross-session messaging](https://code.claude.com/docs/en/cross-session-messaging), [env-vars](https://code.claude.com/docs/en/env-vars)
  - Messages verified as coming from the session's "own child processes" are delivered by default — [Cross-session messaging](https://code.claude.com/docs/en/cross-session-messaging)
- **Cross-session safety and limits.** Peer messages "can't approve anything" and "can't change configuration". There are three inbound modes (`crossSessionInbound`: accept, hold, refuse), text only, a queue of at most 50 accepted messages, burst refusal, and roughly a 1M-character cap — [Cross-session messaging](https://code.claude.com/docs/en/cross-session-messaging)
- **Summaries for others (first-party).**
  - `notify_when_idle` returns "the time that session's turn finished and a one-line status from that turn" — [Cross-session messaging](https://code.claude.com/docs/en/cross-session-messaging)
  - Agent view (`claude agents`) shows each background session as "working, waiting on you, or done". A peek panel "shows the session's most recent output, or the question it's waiting on", and you can reply without attaching — [Agent view](https://code.claude.com/docs/en/agent-view)
  - Remote Control keeps "the conversation and the progress of subagents… in sync across all connected devices" — [Remote Control](https://code.claude.com/docs/en/remote-control)
- **Deep links.** `claude-cli://open?repo=…&q=…` opens a new local terminal session with the prompt pre-filled but "not sent until you press Enter"; the docs use an incident-runbook example — [Deep links](https://code.claude.com/docs/en/deep-links)
- **Codex.**
  - The TUI can "Connect… to a remote app server endpoint. Accepted forms: `ws://host:port`, `wss://host:port`, `unix://`, or `unix://PATH`", with `--remote-auth-token-env` — [codex cli main.rs](https://github.com/openai/codex/blob/main/codex-rs/cli/src/main.rs)
  - The app-server serializes some requests "across connections" and broadcasts updates to clients, and it covers "turn start/steer" — [app-server README](https://github.com/openai/codex/blob/main/codex-rs/app-server/README.md)
  - A third-party knowledge base calls WebSocket transport "experimental and unsupported for production workloads as of v0.120.0" — [Codex KB](https://codex.danielvaughan.com/2026/04/12/codex-cli-remote-development-app-server-websocket/)
- **Third-party 2026 builds on these paths:**
  - Agent Deck: a Telegram channel into conductors, a socket transport, and a Stop-hook inbox — [CHANGELOG](https://github.com/asheshgoplani/agent-deck/blob/main/CHANGELOG.md), [inbox_stophook.go](https://github.com/asheshgoplani/agent-deck/blob/main/internal/session/inbox_stophook.go)
  - HAPI: Codex shared sessions — [codex-shared-sessions.md](https://github.com/tiann/hapi/blob/main/docs/guide/codex-shared-sessions.md)
  - cmux Agent Rooms (in progress): "An agent or human can send a typed message to a stable cmux conversation identity… The message is stored before cmux tries to wake the receiving session. A live session receives it through its native adapter or ACP; an offline session keeps it queued." It builds on `agent-chat`, which "normalizes Claude stream-JSON, Codex app-server, pi, and ACP sessions into a common `AgentEvent` stream"; "terminal hooks are wake-up hints" — [DESIGN.md](https://github.com/manaflow-ai/cmux/blob/main/plans/feat-agent-rooms/DESIGN.md)

### Inferences
- For an incident "room", the cross-session inbox is semantically a better fit than Channels, for three reasons:
  - It reads messages mid-turn, between tool calls, while Channels queue to the next turn.
  - It is on by default, with no allowlist or research-preview flag.
  - It works on Bedrock, Vertex and Foundry for same-machine sessions.
  - Channels win on two points: an officially documented message payload schema, and permission relay.
- The docs deliberately frame peer messages as coming "from another session, not from you". A Landfall relay would be presented to the model as a peer's report, not as user instructions. This fits "suggest, never auto-share" and blocks the relay from approving anything.
- cmux's Agent Rooms design (a durable store before wake, hooks as wake hints, ACP for live adapters) is the closest public design to Landfall's relay problem. It is unfinished ("persistence, UI, remote federation… remain proposed").

### Gaps
- The public docs show only the socket's auth line. The message line schema (`msgV`, `type`, `priority`…) comes solely from Agent Deck's reverse engineering, so its stability is unknown.
- It is undocumented whether an MCP stdio server launched by Claude Code counts as an "own child" for socket delivery. The docs name hooks and Bash commands.
- No first-party Gemini CLI equivalent of Channels or the inbox socket was researched.
- The Codex minimum version for shared TUI sessions (0.154.0) comes from HAPI's docs; OpenAI's own docs site was blocked.

## Q3. Which integration techniques proved robust, and which proved fragile

### Takeaway
Techniques that consume a surface the agent vendor publishes and versions have held up: hooks, OTel, transcripts to a degree, the Agent SDK and stream-json, ACP, Codex app-server, and now Channels and the inbox socket. Techniques that infer state from pixels or keystrokes have failed repeatedly, and two vendors (Coder, Omnara) retired products built on them. tmux and terminal ownership keep the native TUI perfectly, but inherit the fragility of keystroke injection.

### Cited Findings
| Technique | Source-verified users | Native TUI kept | Observation | Injection | Evidence on robustness |
|---|---|---|---|---|---|
| PTY + terminal emulator + screen parsing | AgentAPI, Omnara v1, ccmanager, VibeTunnel chat view | Proxied through wrapper | Heuristic text | Typed/pasted bytes | **Fragile.** Both flagship users deprecated it ([AgentAPI README](https://github.com/coder/agentapi/blob/main/README.md); [Omnara 70b298d](https://github.com/omnara-ai/omnara/commit/70b298d9130bd8f8458ce1f3e0bfc62a1c3ae6cf)). A Claude status-text change broke detection ([03c6017](https://github.com/omnara-ai/omnara/commit/03c6017e459fd00796a29ce7ba4878e977590c2a)). Recurring per-agent format fixes ([#169](https://github.com/coder/agentapi/pull/169), [#200](https://github.com/coder/agentapi/pull/200)). |
| tmux capture-pane / send-keys | Claude Squad, Agent Deck (fallback), Claude-Code-Remote | Yes (attach) | Hash plus prompt strings | Keystrokes | **Display robust, injection fragile.** Readiness races ([#266](https://github.com/smtg-ai/claude-squad/issues/266)); ghost autosuggestions and paste-marker collapse ([attribution.go](https://github.com/asheshgoplani/agent-deck/blob/main/internal/send/attribution.go)). |
| Hooks → local server (command or `type: "http"`) | Happy, Superset, cmux, Agent Deck, disler | Yes | Lifecycle, tools, prompts, permission prompts, notifications | Only at event boundaries (see Q4) | **Robust** (documented; 5 hook types incl. `http`) ([hooks](https://code.claude.com/docs/en/hooks)). Install pitfalls: stale binary paths ([claude_hooks.go](https://github.com/asheshgoplani/agent-deck/blob/main/internal/session/claude_hooks.go)); global settings merges and multiple config dirs ([Superset](https://github.com/superset-sh/superset/blob/main/packages/agent-setup/src/agent-wrappers-claude-codex-opencode.ts)). |
| Transcript tailing (`~/.claude/projects/*.jsonl`) | Happy, opcode, claude-code-viewer, Sculptor | Yes | Full message history | None | **Mostly robust, undocumented format.** Occasional misses ([Happy #1111](https://github.com/slopus/happy/issues/1111)). Hooks hand over `transcript_path` officially ([hooks](https://code.claude.com/docs/en/hooks)). |
| OpenTelemetry | SigNoz, Langfuse (OTLP), etc. | Yes | Metrics, events, traces (beta); content opt-in (`OTEL_LOG_USER_PROMPTS`, `OTEL_LOG_TOOL_CONTENT`…) | None | **Robust**, but exporter-oriented; logs export every 5 s by default ([monitoring](https://code.claude.com/docs/en/monitoring-usage)) |
| Runtime monkey-patching | Happy fetch→fd 3 | Yes | "Thinking" | None | **Broken** by native binary distribution ([claude_version_utils.cjs](https://github.com/slopus/happy/blob/main/packages/happy-cli/scripts/claude_version_utils.cjs)) |
| stream-json / Agent SDK re-host | Happy remote mode, CUI, opcode, Crystal, Sculptor, Vibe Kanban, CloudCLI, claude-code-viewer, Omnara v2 | **No** | Full, structured | Full | **Robust control, parity gaps.** MCP config not honored ([Happy #934](https://github.com/slopus/happy/issues/934)); entrypoint leak hides sessions from `--resume` ([HAPI claudeLocal.ts](https://github.com/tiann/hapi/blob/main/cli/src/claude/claudeLocal.ts)); burst delivery ([#988](https://github.com/slopus/happy/issues/988)) |
| ACP client | Toad, Emdash, Xum, cmux agent-chat, Vibe Kanban (some agents) | **No** | Full, normalized across agents | Full | **Robust protocol.** Claude only via the Agent SDK adapter's feature subset ([claude-agent-acp](https://github.com/agentclientprotocol/claude-agent-acp/blob/main/README.md)). |
| MCP push: Claude Channels | Agent Deck (Telegram), official plugins | Yes | — | Queued to next turn; permission relay | **Official but preview-gated** (allowlist, dev flag, org switch, no Bedrock/Vertex/Foundry) ([Channels](https://code.claude.com/docs/en/channels)). Operational drift in practice ([Agent Deck #941, #1382](https://github.com/asheshgoplani/agent-deck/blob/main/CHANGELOG.md)). |
| Claude inbox socket | Agent Deck (opt-in, 2026-09-18) | Yes | — | Between tool calls, or new turn when idle | **Documented surface.** Payload schema reverse-engineered and exact-version-gated ([claudesocket.go](https://github.com/asheshgoplani/agent-deck/blob/main/internal/send/claudesocket.go); [docs](https://code.claude.com/docs/en/cross-session-messaging)) |
| Codex app-server shared thread | HAPI | Yes (TUI as `--remote` client) | Full JSON-RPC events | Full, incl. steer and approvals | **Official, young.** WebSocket transport "experimental" per third-party KB ([KB](https://codex.danielvaughan.com/2026/04/12/codex-cli-remote-development-app-server-websocket/)) |
| Own the terminal emulator | cmux, Superset, Warp | Yes, untouched | Hooks, notifications | Keystrokes via own API | **Robust display.** Injection is still typing ([cmux README](https://github.com/manaflow-ai/cmux/blob/main/README.md)). |

- **Hook limits that shape what hooks can do.**
  - `additionalContext` is honored on SessionStart, SubagentStart, UserPromptSubmit, UserPromptExpansion, the Pre/PostToolUse family, Stop/SubagentStop and PostModelSwitch. Claude Code "wraps the string in a system reminder… Claude reads the reminder on the next model request" — [hooks](https://code.claude.com/docs/en/hooks)
  - The context string is capped at 10,000 characters; longer text becomes a file path plus a 2,000-character preview — [hooks](https://code.claude.com/docs/en/hooks)
- **Stop hooks.** They can return `decision: "block"` with a `reason` to continue the turn, and they receive `stop_hook_active`, `last_assistant_message`, `background_tasks` and `session_crons` — [hooks](https://code.claude.com/docs/en/hooks)
- **`asyncRewake`.** When `true`, the hook "runs in the background and wakes Claude on exit code 2. The hook's stderr… is shown to Claude as a system reminder" — [hooks](https://code.claude.com/docs/en/hooks)
- **Two agents already expose hooks, which makes hook-based observation portable across the big three:**
  - Codex documents "Lifecycle hooks" with admin-managed hook policy — [codex docs/config.md](https://github.com/openai/codex/blob/main/docs/config.md)
  - Gemini CLI has hooks (Superset reads "HookEventName values from gemini-cli's packages/core/src/hooks/types.ts") — [Superset gemini wrapper](https://github.com/superset-sh/superset/blob/main/packages/agent-setup/src/agent-wrappers-gemini.ts)

### Inferences
- The decisive axis is who owns the contract, not how clever the wrapper is. Hooks, OTel, ACP, app-server, Channels and the inbox socket survive agent updates because the vendor versions them. Screen text and runtime internals break silently.
- Hooks and screen parsing are complements, not substitutes. Hooks cannot inject at arbitrary times, and screen parsing cannot inject safely either. That gap is exactly what Channels, the inbox socket and Codex's shared app-server fill.
- Multi-agent abstraction is easiest at the protocol layer (ACP, or cmux's `AgentEvent` normalization), at the cost of the native TUI. Tools that keep native TUIs abstract only coarse state (busy, waiting, idle) and fall back to per-agent string tables for the rest (AgentAPI msgfmt, ccmanager detectors, Claude Squad).

### Gaps
- No longitudinal data on how often Claude Code releases change the transcript JSONL schema; only anecdotal breakage.
- Hacker News and Reddit threads were not fetched. Maintainer statements in repos (Omnara, AgentAPI, Agent Deck and Happy comments) were used instead.

## Q4. Is there a "breakthrough": rich background observation, a way to push into the session, and the native TUI intact? Exactly how?

### Takeaway
Yes, but the breakthrough is not a clever third-party wrapper. The agents themselves shipped sanctioned side doors in 2026. For Claude Code, the combination is hooks (observation), the per-session **cross-session inbox socket** (documented, on by default, delivered between tool calls or as a new turn when idle, shown as a one-line preview in the native TUI) and/or **Channels** (MCP push, research preview). Agent Deck is the one third-party tool found doing this (socket plus Telegram channel plus Stop-hook inbox). For Codex, the equivalent is a **shared app-server with the native TUI attached via `codex --remote`**, which HAPI ships. Anthropic's Remote Control proves the pattern first-party but is closed to third parties.

### Cited Findings
- **Claude Code, the pieces:**
  - Launch the unmodified `claude` with the terminal inherited (Happy local-mode pattern) — [claudeLocal.ts](https://github.com/slopus/happy/blob/main/packages/happy-cli/src/claude/claudeLocal.ts)
  - Add hooks without touching user config through `--settings <temp file>` (Happy), or a global settings merge (Superset) — [claudeLocal.ts](https://github.com/slopus/happy/blob/main/packages/happy-cli/src/claude/claudeLocal.ts), [Superset](https://github.com/superset-sh/superset/blob/main/packages/agent-setup/src/agent-wrappers-claude-codex-opencode.ts)
  - Hooks can be `type: "http"` and POST their JSON straight to a local daemon — [hooks](https://code.claude.com/docs/en/hooks)
  - Observe through hook events (all carry `session_id`, `transcript_path`, `cwd`, `permission_mode`, `hook_event_name`), transcript tailing and optional OTel traces — [hooks](https://code.claude.com/docs/en/hooks), [monitoring](https://code.claude.com/docs/en/monitoring-usage)
- **Push mid-session through the inbox socket.**
  - The session "binds the socket before any hook runs" and exports `CLAUDE_CODE_MESSAGING_SOCKET`/`CLAUDE_CODE_MESSAGING_TOKEN` to hooks — [env-vars](https://code.claude.com/docs/en/env-vars)
  - A poster sends the auth line, then a message line. Delivery happens "between tool calls during an active turn… When the receiving session is idle, Claude Code starts a new turn with the message", shown as `› Message from @…` — [Cross-session messaging](https://code.claude.com/docs/en/cross-session-messaging)
  - Agent Deck's working implementation and frame — [claudesocket.go](https://github.com/asheshgoplani/agent-deck/blob/main/internal/send/claudesocket.go)
  - "Open the connection only when the message you're posting is ready"; idle connections are closed after 30 s — [Cross-session messaging](https://code.claude.com/docs/en/cross-session-messaging)
- **Default delivery policy.** For a session that prompts for permissions, "Claude Code delivers each message"; bypass-mode sessions hold messages unless they are verified own-child. Verification uses process evidence on Linux, and on macOS only while the poster is running; the token is a fallback — [Cross-session messaging](https://code.claude.com/docs/en/cross-session-messaging)
- **Or push through Channels** (when allowlisting is possible): `notifications/claude/channel` becomes a `<channel>` tag in context and a `← source: text` line in the TUI, and permission prompts can be relayed — [Channels reference](https://code.claude.com/docs/en/channels-reference)
- **Or inject at boundaries only (hooks).** Options are UserPromptSubmit/PostToolUse `additionalContext`, Stop `decision:block`+`reason` (Agent Deck's inbox drain) and `asyncRewake` — [hooks](https://code.claude.com/docs/en/hooks), [inbox_stophook.go](https://github.com/asheshgoplani/agent-deck/blob/main/internal/session/inbox_stophook.go)
- **Enrich the native display without touching the PTY:**
  - Status line with `refreshInterval` (≥1 s), multiple lines and OSC 8 links — [statusline](https://code.claude.com/docs/en/statusline)
  - The `MessageDisplay` hook "runs while an assistant message streams to the screen… renders the hook's replacement text in their place"; it is "display-only… Claude never sees the replacement". It also "holds each batch until your hook returns", with a 10 s default timeout — [hooks](https://code.claude.com/docs/en/hooks)
  - A user-visible `systemMessage` and a Notification-hook `terminalSequence` (desktop notification, title, bell) — [hooks](https://code.claude.com/docs/en/hooks)
- **Codex, exactly how (HAPI).**
  1. Spawn `codex app-server --listen unix://…/engine.sock` — [runtime.ts](https://github.com/tiann/hapi/blob/main/cli/src/codex/shared/runtime.ts)
  2. Exec the native TUI as `codex --remote <endpoint> resume <threadId>` with inherited stdio — [frontend.ts](https://github.com/tiann/hapi/blob/main/cli/src/codex/shared/frontend.ts)
  3. Connect HAPI's own JSON-RPC client to the same app-server, so both "can send messages, approve tools and answer `request_user_input`" — [codex-shared-sessions.md](https://github.com/tiann/hapi/blob/main/docs/guide/codex-shared-sessions.md), [codex main.rs](https://github.com/openai/codex/blob/main/codex-rs/cli/src/main.rs)
- **Adoption check across all cloned repos.** Only Agent Deck references `CLAUDE_CODE_MESSAGING_*`/`cc-socks` or wires `--channels` into sessions. cmux only preserves the channel flags when relaunching Claude ([agent_launch_classification.go](https://github.com/manaflow-ai/cmux/blob/main/daemon/remote/cmd/cmuxd-remote/agent_launch_classification.go)). No surveyed tool uses `asyncRewake`. This comes from a grep of the clones on 2026-09-29, covering sources such as [claudesocket.go](https://github.com/asheshgoplani/agent-deck/blob/main/internal/send/claudesocket.go).
- **Remote Control** is the first-party proof that both surfaces can stay live simultaneously. It runs only over Anthropic's relay (outbound polling; transcript stored server-side; no API keys) — [Remote Control](https://code.claude.com/docs/en/remote-control)
- **Landfall context.** Landfall's Go CLI already uses a `UserPromptSubmit` `additionalContext` "doorbell" to deliver room digests on the user's next prompt — [local spec: specs/20260822-golang-cli-rewrite/contracts/hook-protocols.md](/home/user/landfall/specs/20260822-golang-cli-rewrite/contracts/hook-protocols.md)

### Inferences
- The precise recipe for `landfall --agent claude` that no single public tool yet combines:
  1. A picker, then an unwrapped `claude` exec with an inherited TTY. No PTY, so no copy/paste, resize, mouse or flicker cost.
  2. `--settings` with HTTP hooks to a local Landfall daemon for observation.
  3. A SessionStart hook that hands `CLAUDE_CODE_MESSAGING_SOCKET`/`TOKEN` to the daemon.
  4. Room activity posted into the inbox socket as peer messages, rate-limited well under the 50-message queue.
  5. A status line (with `refreshInterval`) for ambient room state.
  6. Share suggestions surfaced as peer messages or status-line cues, never auto-shared.
  7. Optionally, Channels for permission relay once allowlisting is feasible (Team/Enterprise `allowedChannelPlugins`).
- Compared with Landfall's existing doorbell (which only fires when the user types), the inbox socket adds true asynchronous delivery, including waking an idle session. That has a cost: every delivered message starts a turn and spends tokens ("counts toward usage like a prompt you type"). The relay must therefore be selective.
- The inbox socket's payload schema is the main durability risk. Agent Deck's exact-version gate and tmux fallback are a sensible template: probe, deliver via socket, and degrade to a hook-boundary doorbell rather than keystrokes.
- For Codex, HAPI's shared app-server is the equivalent answer and requires no Claude-style workaround. For Gemini CLI and others, hooks plus ACP (a non-native UI) remain the practical options.

### Gaps
- There is no public statement from Anthropic that third-party daemons (not own children) posting to the inbox socket is a supported long-term contract. The docs cover "a script or hook… post into a session", and the default rules deliver same-user messages to permission-prompting sessions.
- It is unknown how the inbox socket behaves under `--bare` mode ("doesn't bind the socket") combined with enterprise `crossSessionInbound: refuse` policies at a given customer, beyond the docs' description — [Cross-session messaging](https://code.claude.com/docs/en/cross-session-messaging)

## Q5. What wrapping costs the user

### Takeaway
The costs sit almost entirely in the PTY/tmux and re-host approaches:
- Rendering and flicker defects, paste truncation and crashes, garbled input after handoffs, and orphan processes sharing a TTY.
- Keystroke-injection hazards (lost prompts, submitting ghost text), and lost native features or configuration in SDK/ACP mode.
- Subscription and auth constraints (Remote Control has no API keys; Channels need claude.ai/Console auth and org enablement).
- Hook-config ownership pitfalls, and breakage on every agent UI update.

An unwrapped exec plus hooks plus sanctioned push paths avoids most of them.

### Cited Findings
- **Rendering and flicker.**
  - VibeTunnel: native terminal flicker when switching to the browser — [#91](https://github.com/amantus-ai/vibetunnel/issues/91)
  - VibeTunnel: glyph width — [#351](https://github.com/amantus-ai/vibetunnel/issues/351)
  - VibeTunnel: Cyrillic corruption — [#711](https://github.com/amantus-ai/vibetunnel/issues/711)
  - VibeTunnel: iOS unusable — [#496](https://github.com/amantus-ai/vibetunnel/issues/496)
  - AgentAPI flicker and resize fixes — [#12](https://github.com/coder/agentapi/pull/12), [#113](https://github.com/coder/agentapi/pull/113)
- **Copy/paste and large input.**
  - Omnara had to build a "Copy/Paste STDIN Buffer for PTY" — [cce67ff](https://github.com/omnara-ai/omnara/commit/cce67ffd03e91f30944bddef27acd78ad8a0f7f9)
  - VibeTunnel "Crashes when pasting too large content" — [#440](https://github.com/amantus-ai/vibetunnel/issues/440)
  - VibeTunnel "freezes when too much text is passed in" — [#167](https://github.com/amantus-ai/vibetunnel/issues/167)
  - Claude collapses bulk pastes behind `[Pasted text #N +M lines]`, which defeats content verification of injected text — [attribution.go](https://github.com/asheshgoplani/agent-deck/blob/main/internal/send/attribution.go)
- **Handoff artifacts.**
  - Garbled input after returning from remote mode — [Happy #613](https://github.com/slopus/happy/issues/613)
  - Messages silently queued until the local Claude exits — [#1388](https://github.com/slopus/happy/issues/1388)
  - Orphaned binaries "sharing the same stdin/stdout — visibly two cursors and garbled echo" — [claude_version_utils.cjs](https://github.com/slopus/happy/blob/main/packages/happy-cli/scripts/claude_version_utils.cjs)
  - Space-key leakage between modes — [RemoteModeDisplay.tsx](https://github.com/slopus/happy/blob/main/packages/happy-cli/src/ui/ink/RemoteModeDisplay.tsx)
  - Orphan processes after ESC — [#948](https://github.com/slopus/happy/issues/948)
- **Keystroke-injection hazards.**
  - Prompts lost when sent before the CLI is ready — [Claude Squad #266](https://github.com/smtg-ai/claude-squad/issues/266)
  - Risk of submitting autosuggestion text "nobody authored" — [attribution.go](https://github.com/asheshgoplani/agent-deck/blob/main/internal/send/attribution.go)
  - Bracketed-paste echo cannot be relied on — [AgentAPI pty_conversation.go](https://github.com/coder/agentapi/blob/main/lib/screentracker/pty_conversation.go)
- **Latency.**
  - Agent Deck measured its socket path at roughly 5x lower no-wait latency than typing into tmux — [CHANGELOG](https://github.com/asheshgoplani/agent-deck/blob/main/CHANGELOG.md)
  - A `MessageDisplay` hook blocks rendering of each batch until it returns — [hooks](https://code.claude.com/docs/en/hooks)
  - SDK remote mode delivers "in bursts" — [Happy #988](https://github.com/slopus/happy/issues/988)
- **Lost native features and configuration in re-host modes.**
  - `--mcp-config` servers not registered in Happy's SDK remote mode — [#934](https://github.com/slopus/happy/issues/934)
  - `--resume` without an ID unsupported in SDK mode — [claudeRemote.ts](https://github.com/slopus/happy/blob/main/packages/happy-cli/src/claude/claudeRemote.ts)
  - SDK-launched sessions disappear from `claude --resume` if `CLAUDE_CODE_ENTRYPOINT` leaks — [HAPI claudeLocal.ts](https://github.com/tiann/hapi/blob/main/cli/src/claude/claudeLocal.ts)
  - ACP exposes the adapter's enumerated feature set rather than the full TUI — [claude-agent-acp README](https://github.com/agentclientprotocol/claude-agent-acp/blob/main/README.md)
- **Permission prompts.**
  - tmux tools string-match and auto-press Enter on prompts — [Claude Squad tmux.go](https://github.com/smtg-ai/claude-squad/blob/main/session/tmux/tmux.go)
  - Channels relay only tool approvals: "Project trust and MCP server consent dialogs don't relay" — [Channels reference](https://code.claude.com/docs/en/channels-reference)
  - Peer messages can never approve prompts — [Cross-session messaging](https://code.claude.com/docs/en/cross-session-messaging)
- **Auth and plan constraints.**
  - Remote Control: "API keys are not supported"; Team and Enterprise need an Owner toggle — [Remote Control](https://code.claude.com/docs/en/remote-control)
  - Channels: claude.ai or Console auth only; no Bedrock, Vertex or Foundry; Team and Enterprise blocked until `channelsEnabled` — [Channels](https://code.claude.com/docs/en/channels)
  - HAPI's shared Codex runtime must reuse the launching `CODEX_HOME` and credentials — [codex-shared-sessions.md](https://github.com/tiann/hapi/blob/main/docs/guide/codex-shared-sessions.md)
- **Updates breaking the wrapper.**
  - Omnara: "unfeasible to maintain with Claude Code's constant updates" — [70b298d](https://github.com/omnara-ai/omnara/commit/70b298d9130bd8f8458ce1f3e0bfc62a1c3ae6cf)
  - AgentAPI's repeated Claude and Codex format fixes, then deprecation — [README](https://github.com/coder/agentapi/blob/main/README.md)
  - Happy's interceptor lost on the native binary — [claude_version_utils.cjs](https://github.com/slopus/happy/blob/main/packages/happy-cli/scripts/claude_version_utils.cjs)
  - Agent Deck pins its socket transport to an exact protocol version — [claudesocket.go](https://github.com/asheshgoplani/agent-deck/blob/main/internal/send/claudesocket.go)
- **Hook-config ownership.**
  - Global `~/.claude/settings.json` merges must preserve user hooks and cover every `CLAUDE_CONFIG_DIR` profile — [Superset](https://github.com/superset-sh/superset/blob/main/packages/agent-setup/src/agent-wrappers-claude-codex-opencode.ts)
  - Hooks pointing at a stale binary on PATH — [Agent Deck claude_hooks.go](https://github.com/asheshgoplani/agent-deck/blob/main/internal/session/claude_hooks.go)
  - Launchers that re-resolve `claude` from PATH can stack a second set of hooks, which cmux prevents with an environment marker — [claude_hook.go](https://github.com/manaflow-ai/cmux/blob/main/daemon/remote/cmd/cmuxd-remote/claude_hook.go)
- **Channel operations.** Duplicate pollers and silently disarmed channels in a production-grade orchestrator — [Agent Deck CHANGELOG](https://github.com/asheshgoplani/agent-deck/blob/main/CHANGELOG.md)
- **Custom status lines.** They remove footer hints such as `esc to interrupt` and can occasionally garble when escape sequences overlap other UI updates — [statusline](https://code.claude.com/docs/en/statusline)

### Inferences
- A launcher that execs the agent unwrapped, with an inherited TTY, pays none of the PTY costs (rendering, paste, resize, mouse, keyboard protocol). The remaining costs are:
  - hook-install hygiene, which a per-session `--settings` file mitigates better than a global merge;
  - token spend for every pushed message that starts a turn;
  - plan and provider constraints if Channels or Remote Control are used.
- The handoff model (Happy/HAPI for Claude) is the costliest path for Landfall's "keep the native session uninterrupted" goal. By design it replaces the TUI whenever remote input arrives.

### Gaps
- No quantitative latency measurements were found for hook round-trips, and no public measurements of PTY-proxy input latency. Agent Deck's "roughly 5x" figure is the only measured comparison found.
- No evidence was found about mouse and keyboard-protocol (kitty keyboard, CSI-u) breakage in specific wrappers beyond general rendering issues. No issue specific to that surfaced in the searched repos.
