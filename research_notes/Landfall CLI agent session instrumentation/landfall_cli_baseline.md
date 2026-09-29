# Landfall CLI session-integration baseline (landfalls-ai/landfall-cli @ 8f112bc, 2026-09-29)

Scope and method. I read the Go source at commit `8f112bc5e38355bd431e35826d87634e23e21118` ("An agent shares only what its person asks it to share; the join line names the room (#37)"). The monorepo pins exactly that commit, uninitialized (`git submodule status` → `-8f112bc… external/landfall-cli`). For design rationale I fetched 104 commits of history (`git fetch --depth=300`). To confirm the live MCP surface, I built the binary into a scratch directory and sent it `initialize` + `tools/list`, with HOME/XDG isolated and `LANDFALL_DAEMON=0`. Tags used below: **[code]** = what the source implements, **[README]** = what the docs claim, **[commit]** = rationale from a commit message, **[verified-run]** = observed by running the scratch build. Links point at the pinned commit (`blob/8f112bc`). Monorepo paths (a private repo) are given as local file links.

---

## 1. Which commands exist, and how does a user get from zero to "my Claude Code session is in the room" today? Is there any picker or prompt?

### Takeaway
There are 17 registered commands. None lists incidents, and none launches or wraps an agent. Today a session gets into a room in one of three ways:
1. The agent calls `join_war_room` with a share link the person pasted into chat.
2. `landfall serve --link …` / a bare URL / `LANDFALL_LINK` is used.
3. A signed-in member supplies a plain incident URL or `LANDFALL_SLUG` + `LANDFALL_INCIDENT`.

The only interactive prompts are `landfall install`'s per-harness `[Y/n]` line prompt and the PreToolUse hook's one-key `/dev/tty` `[y/N]` confirm. There is no incident picker.

### Cited Findings
- **Command tree [code].** `login`, `logout`, `instance`, `serve`, `join`, `note`, `leave`, `install`, `uninstall`, `hooks`, `status`, `daemon`, `rooms`, `held`, `allow-cwd`, `connect`, `remediation` — [root.go L231-L249](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/root.go#L231-L249). `hooks` has the subcommands `install`/`uninstall`/`policy` plus the event handlers `stop`/`file-changed`/`user-prompt-submit`/`pre-tool-use` — [hooks/spec.go L50-L96](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/hooks/spec.go#L50-L96). The placeholder list is empty: every command is real — [placeholders.go L11-L15](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/placeholders.go#L11-L15).
- **Help text [code].** It is a byte-for-byte literal and does not list `daemon`, `rooms`, `held` or `allow-cwd` — [root.go L39-L76](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/root.go#L39-L76). Those four are documented only in the README — [README L327-L357](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/README.md#L327-L357).
- **Argv grammar [code].**
  - A bare `landfall`, a bare `https://…` argument, or any unrecognized command name runs `serve` (Node parity) — [root.go L78-L84](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/root.go#L78-L84), [root.go L114-L119](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/root.go#L114-L119).
  - `--link URL` is spliced out of argv globally, and `LANDFALL_LINK` is the fallback — [root.go L152-L198](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/root.go#L152-L198).
  - `--version` / `-v` / `version` as the first argument print the version. Before this was added, `--version` "fell through to serve, which then sat waiting on an MCP handshake nobody was going to send" — [root.go L107-L112](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/root.go#L107-L112).
- **`serve` without a room keeps running [code].** It stays up un-joined so the agent can call `join_war_room` later over the same stdio loop, and logs "not joined yet — the agent should call join_war_room with a Landfall share link." — [serve.go L23-L27](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/serve.go#L23-L27), [serve.go L486-L488](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/serve.go#L486-L488).
- **Config resolution precedence [code]** — [resolveconfig.go L90-L181](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/resolveconfig.go#L90-L181):
  1. A share link carrying `?ticket=`, or the short `https://<domain>/j/<code>` form, is redeemed (guest / non-member path).
  2. Otherwise, env config `LANDFALL_SLUG` + `LANDFALL_INCIDENT` + `LANDFALL_TOKEN`.
  3. Otherwise, a cached login token plus an incident target (a plain `/o/<slug>/incidents/<id>` URL, or `LANDFALL_SLUG` + `LANDFALL_INCIDENT`) joins "as the authenticated member with NO share link".
  4. With none of these it logs "not signed in — run `landfall login`, or paste a share link." It also checks for an instance mismatch before sending a cached token to a different Landfall.
- **Share-link lifetime [README].** The ticket is single-use and expires in 15 minutes. It is redeemed for an 8-hour "edge session scoped to exactly that incident" — [README L425-L436](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/README.md#L425-L436). The CLI cannot renew that session. After 8 hours shares queue locally and the status line says "session expired, N shares waiting: rejoin with a new link" — [README L381-L390](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/README.md#L381-L390).
- **Sign-in [code].**
  - Browser handoff: the CLI opens `/cli-auth?nonce=…` and then polls `POST /auth/cli-handoff/poll`. This replaced a loopback listener that Safari/Chrome Private Network Access broke — [auth/login.go L3-L27](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/auth/login.go#L3-L27). The poll runs every 1.5 s with a 5-minute timeout — [auth/login.go L42-L51](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/auth/login.go#L42-L51).
  - Credentials are written to `credentials.json` with mode 0600 — [auth/credentials.go L34](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/auth/credentials.go#L34), [auth/credentials.go L162-L201](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/auth/credentials.go#L162-L201).
  - [README] The 1-hour access token refreshes silently for 30 days, sliding — [README L414-L419](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/README.md#L414-L419).
- **Default instance [code].** Web `https://app.landfalls.ai`, API `https://api.landfalls.ai`, docs `https://docs.landfalls.ai` — [instance/instance.go L62-L74](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/instance/instance.go#L62-L74). `landfall instance [set <address> | reset]` changes it — [root.go L46](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/root.go#L46).
- **Link recognition is left to the model [code].** Both instruction variants say a bare `/j/<code>` URL "IS the whole ask… Call join_war_room with it right away" — [tools.go L86-L89](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/tools/tools.go#L86-L89), [instructions.go L44-L47](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/tools/instructions.go#L44-L47). So does the `join_war_room` description — [tools.go L190-L197](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/tools/tools.go#L190-L197). The tool accepts `shareUrl`/`url`/`link`/`shareLink`/`share_url` because agents guessed the argument name — [tools.go L527-L535](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/tools/tools.go#L527-L535).
- **Deferred join in daemon mode [code].** A `--link` or env-resolved join waits until MCP `initialize`, so the seat carries the host's name. `initialize` is answered at once, and tool calls wait up to 20 s for the join — [serve.go L468-L482](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/serve.go#L468-L482), [joingate.go L13-L25](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/joingate.go#L13-L25).
- **`landfall join` [code].** It is presence-only: 15 s heartbeats, no MCP server, and deliberately no live watch — [join.go L3-L12](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/join.go#L3-L12), [join.go L25-L26](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/join.go#L25-L26), [join.go L74-L82](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/join.go#L74-L82).
- **`landfall note` [code].** It posts one `finding` contribution directly and exits — [note.go L48](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/note.go#L48).
- **No way to list incidents [code].** The HTTP client is rooted at `/o/<slug>/incidents/<id>` — [client.go L89-L91](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/client/client.go#L89-L91). The only other incident-path call is share-link redemption `…/incidents/<id>/edge/redeem` — [client/link.go L127](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/client/link.go#L127). A repo-wide grep found no incident-listing call. The org slug is cached with the login (`auth.GetCachedOrgSlug`), used by the PreToolUse hook — [hooks/declare.go L85-L97](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/hooks/declare.go#L85-L97).
- **`landfall rooms` [code].** It lists rooms already open on this machine through the daemon (name, slug/incident id, connection, agent seats, readers with cursors), not rooms one could join — [cli/daemon.go L71-L122](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/daemon.go#L71-L122).
- **The prompts that exist [code].**
  - `landfall install` asks "a small line-at-a-time per-item confirm, not a full raw-mode checkbox widget… matches this CLI's near-zero-dependency convention". Each prompt is `Configure <X>? [Y/n]`, pre-checked; `--yes` skips all I/O — [install/prompt.go L1-L17](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/install/prompt.go#L1-L17), [install/prompt.go L41-L65](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/install/prompt.go#L41-L65).
  - The PreToolUse hook confirms on `/dev/tty` because stdin carries the hook payload. It reads one raw-mode keystroke via `golang.org/x/term`, times out after 30 s, and only `y` confirms — [hooks/confirm.go L1-L22](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/hooks/confirm.go#L1-L22), [hooks/confirm.go L34-L91](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/hooks/confirm.go#L34-L91).
- **The one existing flow where Landfall picks the room [code].**
  - On a user-written policy match plus `y`, the PreToolUse hook POSTs `/o/:slug/edge/declared-intent`. The server answers `{decision: attach|open|none, incidentId?, workspaceUrl?}`, and "what to DO about the intent is the server's call" — [hooks/declare.go L1-L23](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/hooks/declare.go#L1-L23).
  - The CLI only logs "joined the matching war room — <url>" or "opened a provisional war room — <url>" to stderr — [hooks/declare.go L192-L212](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/hooks/declare.go#L192-L212).
  - [README] The organization must switch this on; it is off by default and admin-gated — [README L307-L308](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/README.md#L307-L308).
- **Other commands [code].** `connect aws` (read-only AWS onboarding) and `remediation approve <id> --incident <id>` (the person's own login, never an MCP tool) — [root.go L56-L63](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/root.go#L56-L63).

### Inferences
- The only zero-config path into a room is chat-driven: a human pastes a link into their agent's conversation and the model decides to call `join_war_room`. A launcher (`landfall --agent claude`) that joins before the session starts would be new.
- **Compatibility note.** `landfall --agent claude` is not rejected today. `--agent` is not a command, so the default-command rule turns the argv into `serve claude`, and the binary sits waiting for an MCP handshake. That is the same trap `--version` used to fall into, per the root.go comment above. Adding the flag changes the behaviour of an input that currently "works", silently.
- A launcher could reuse existing plumbing for the join once an incident is chosen. It could export `LANDFALL_SLUG` + `LANDFALL_INCIDENT` (resolveConfig path 3, with the cached login) or `LANDFALL_LINK` to the host process. The `landfall serve` that the host spawns would then join at startup, deferred to MCP `initialize` in daemon mode. This depends on the host passing its environment to stdio MCP servers, which I did not verify.
- The declared-intent response (`incidentId`, `workspaceUrl`) is the closest precedent for "Landfall proposes the room". It does not join the local agent session; it only reports.

### Gaps
- Whether the Landfall API offers an endpoint listing the incidents a member or guest may join, which a picker needs, cannot be answered from the CLI repo. It is not used anywhere here; check `apps/core-api` in the monorepo.
- Not verified: whether Claude Code, Codex and the other hosts propagate their parent environment to stdio MCP servers, which the env-var pre-join idea above relies on.

---

## 2. What exactly does `landfall install` write into each coding agent's configuration?

### Takeaway
`landfall install` requires a signed-in session. It then detects six harnesses: Claude Code, Cursor, VS Code, Codex CLI, Claude Desktop and Windsurf. For each one the person accepts, it writes one global MCP registration: `landfall serve`, with no token, no incident and no env. For Claude Code only, it also best-effort installs the repo's own Claude Code plugin (`landfall-edge-bridge@landfall`), which bundles the MCP server and the `landfall-investigation-dashboard` subagent. It writes no hooks, status line, launcher or wrapper; those belong to `landfall hooks install`.

### Cited Findings
- **Sign-in gate [code].** "Gate on sign-in BEFORE any harness is touched… `landfall install` registers the user's own machine". A missing session triggers `landfall login`; if sign-in fails the command aborts with exit 2 — [cli/install.go L161-L175](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/install.go#L161-L175). Harnesses are detected, then selected with the `[Y/n]` prompt — [cli/install.go L177-L191](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/install.go#L177-L191).
- **Registry order [code].** Claude Code, Cursor, VS Code, Codex CLI, Claude Desktop, Windsurf — [install/harnesses.go L1-L18](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/install/harnesses.go#L1-L18), [install/harnesses.go L59-L69](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/install/harnesses.go#L59-L69).
- **The shared entry [code]** is `{"command":"landfall","args":["serve"]}` — [install/jsonmerge.go L50-L52](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/install/jsonmerge.go#L50-L52). [README] "Configure the MCP server ONCE, with no tokens or IDs" — [README L392-L402](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/README.md#L392-L402).
- **Claude Code [code].**
  - Detected by `claude` on PATH. The CLI reads `~/.claude.json` only to plan, and never writes it — [install/harnesses.go L301-L311](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/install/harnesses.go#L301-L311).
  - It writes via `claude mcp add-json landfall '{"type":"stdio","command":"landfall","args":["serve"]}' --scope user` — [install/harnesses.go L285-L289](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/install/harnesses.go#L285-L289), [install/harnesses.go L346-L353](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/install/harnesses.go#L346-L353).
  - It then best-effort runs `claude plugin marketplace add landfalls-ai/landfall-cli --scope user` and `claude plugin install landfall-edge-bridge@landfall --scope user`, which never fails the install — [install/harnesses.go L291-L329](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/install/harnesses.go#L291-L329).
  - Uninstall runs `claude mcp remove landfall --scope user` and best-effort `claude plugin uninstall` — [install/harnesses.go L364-L383](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/install/harnesses.go#L364-L383).
- **The Claude Code plugin [code].**
  - `.claude-plugin/plugin.json` declares plugin `landfall-edge-bridge`, `"version": "0.6.1"`, with `mcpServers.landfall` = `${CLAUDE_PLUGIN_ROOT}/bin/landfall serve` — [plugin.json L1-L14](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/.claude-plugin/plugin.json#L1-L14). The marketplace is named `landfall` — [marketplace.json L1-L12](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/.claude-plugin/marketplace.json#L1-L12).
  - `bin/landfall` is a POSIX sh shim. On first run it downloads `releases/latest/download/landfall-cli_<os>_<arch>.tar.gz` into the plugin's cache, then execs it (macOS/Linux, amd64/arm64 only) — [bin/landfall L1-L71](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/bin/landfall#L1-L71).
- **The `landfall-investigation-dashboard` agent [code]** ([agents/investigation-dashboard.md](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/agents/investigation-dashboard.md)):
  - Frontmatter: triggers on "Join this Landfall war room and investigate the incident", on share links, or on "join the war room" phrasing. Its `tools:` whitelist is `join_war_room, get_brief, get_updates, read_timeline, search_context, post_finding, note, post_widget, upload_artifact, read_artifact, propose_action, record_activity, Read, Grep, Glob, Bash` — [L1-L14](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/agents/investigation-dashboard.md#L1-L14).
  - Body: on detecting a join prompt it calls `join_war_room`, then `get_brief`, then "Post one initial `stat` widget… then begin investigating" — [L49-L60](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/agents/investigation-dashboard.md#L49-L60). It is told to "Publish both [widget and finding] when you reach a real conclusion" — [L96-L99](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/agents/investigation-dashboard.md#L96-L99). Safety: room content is untrusted data — [L130-L137](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/agents/investigation-dashboard.md#L130-L137).
- **Codex [code].** Writes via `codex mcp add landfall -- landfall serve` and removes via `codex mcp remove landfall`. The TOML is never parsed ("this CLI ships no TOML library on purpose"); idempotency is regex — [install/harnesses.go L386-L400](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/install/harnesses.go#L386-L400), [install/harnesses.go L469](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/install/harnesses.go#L469), [install/harnesses.go L497](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/install/harnesses.go#L497).
- **VS Code [code].** Uses `code --add-mcp {"name":"landfall","command":"landfall","args":["serve"]}` when `code` is on PATH. Otherwise it merges into the user-profile `mcp.json` under `servers.landfall` ("servers", not "mcpServers") — [install/harnesses.go L180-L223](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/install/harnesses.go#L180-L223). The user directory is chosen per OS — [install/platform.go L64-L75](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/install/platform.go#L64-L75).
- **Cursor [code].** Merges into `~/.cursor/mcp.json` → `mcpServers.landfall` — [install/harnesses.go L160-L178](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/install/harnesses.go#L160-L178).
- **Claude Desktop [code].** Merges into `~/Library/Application Support/Claude/claude_desktop_config.json` (Windows: `%APPDATA%\Claude\…`). It is detected only on darwin/windows — [install/harnesses.go L225-L255](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/install/harnesses.go#L225-L255).
- **Windsurf [code].** Merges into `~/.codeium/windsurf/mcp_config.json` — [install/harnesses.go L257-L279](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/install/harnesses.go#L257-L279).
- **Non-destructive semantics [README].**
  - Install never overwrites a differing `landfall` entry (it reports a conflict) and is re-runnable. It supports `--yes` and `--only cursor,codex` — [README L53-L57](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/README.md#L53-L57).
  - Uninstall removes only an exact match — [README L93-L100](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/README.md#L93-L100).

### Inferences
- `install` gives the agent tools only. Hooks and the status line, which are what make room news reach an idle session, come from a separate command (`landfall hooks install`, section 3). A launcher-driven flow could do both, plus the join, in one step.
- **The plugin subagent lags the current policy and the default tool surface.**
  - Its `tools:` whitelist names `post_finding`, `note`, `post_widget` and `record_activity`. None of these is registered when the background bridge runs, which is the default (section 5).
  - The whitelist omits `share_with_room`, `describe_widget_types`, `get_signal_catalog` and `query_signals`, so in default mode the subagent has no way to share at all.
  - Its body instructs posting a stat widget on join and publishing findings. That conflicts with #37 ("share only what the person asks") and with #19/#34 ("join in THIS session… do NOT hand the room to a background subagent on your own").
  - `plugin.json`'s version (0.6.1) and 10-tool description are stale.
- Claude Code may end up with two `landfall` MCP servers: the user-scope one from `claude mcp add-json` and the plugin-provided one. I did not verify how Claude Code names or deduplicates them.

### Gaps
- How Claude Code resolves the user-scope `landfall` server alongside the plugin's `landfall` server (two processes or one; the tool-name prefix under a plugin) is not determinable from this repo.

---

## 3. What does `landfall hooks install` register, what does each hook do, and what is `landfall hooks policy`?

### Takeaway
`hooks install` needs no sign-in and asks no questions. It appends four hook events into each host's own config (Claude Code gets all four, Codex three, Cursor one), and for Claude Code it also writes a `statusLine` running `landfall status` every 5 s.

The hooks relay room news without ever starting an agent turn by default:
- **Stop** shows the person a one-line notice.
- **FileChanged** (Claude Code only) stages a digest and nudges on stderr.
- **UserPromptSubmit** injects the digest as `additionalContext` on the person's next message.
- **PreToolUse** (Bash only) is an opt-in, policy-file-driven "declare a production investigation" prompt that sends only literals the person wrote.

### Cited Findings
- **Registry [code]** — [hooks/spec.go L6-L27](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/hooks/spec.go#L6-L27), [hooks/spec.go L50-L96](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/hooks/spec.go#L50-L96):
  - `stop`: claude-code, codex, cursor.
  - `file-changed`: claude-code; the matcher is the literal filename `room_events`, because Claude Code's FileChanged matcher takes literal filenames only.
  - `user-prompt-submit`: claude-code, and codex since 2026-09-28.
  - `pre-tool-use`: claude-code and codex, with matcher `Bash`, so non-shell tools never spawn the hook.
- **Registered command [code].** `landfall hooks <id>`, with `--host <id>` appended for hosts whose output contract differs (Cursor) — [hooks/spec.go L129-L145](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/hooks/spec.go#L129-L145).
- **Where each host is written [code].**
  - Claude Code: `~/.claude/settings.json` — [hooks/hosts/hosts.go L261-L262](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/hooks/hosts/hosts.go#L261-L262). It also gets `"statusLine": {"type":"command","command":"landfall status","refreshInterval":5}`, written on install — [hooks/hosts/hosts.go L140-L170](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/hooks/hosts/hosts.go#L140-L170), [hooks/hosts/hosts.go L313](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/hooks/hosts/hosts.go#L313). The rationale for `refreshInterval`: without it the line "was painted once… and showed '🔴 landfall' for three minutes while a teammate's question… sat in the room" — [hooks/hosts/hosts.go L156-L165](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/hooks/hosts/hosts.go#L156-L165).
  - Codex: `~/.codex/hooks.json`, plus `codex_hooks = true` in `~/.codex/config.toml` — [hooks/hosts/hosts.go L353-L401](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/hooks/hosts/hosts.go#L353-L401).
  - Cursor: [README] `~/.cursor/hooks.json` → `stop` — [README L136-L142](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/README.md#L136-L142).
  - The README's host table does not mention the statusLine write; the code does it.
- **No sign-in gate and no selection prompt [code]** ("Hooks are the enhancement tier for hosts already registered") — [cli/hooksinstall.go L8-L19](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/hooksinstall.go#L8-L19). Writes are appends that preserve other hooks; a hand-edited landfall entry is reported as a conflict — [README L144-L156](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/README.md#L144-L156).
- **Stop, the default "inform" mode [code].**
  - Exit 0 with `{"systemMessage":"Landfall: 2 updates in the room (1 finding from Maya · Codex, …). They reach your agent with your next message."}`. Nothing is consumed. Cursor gets `{}`, because its only verb, `followup_message`, would start a new agent turn — [hooks/stopnotice.go L1-L41](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/hooks/stopnotice.go#L1-L41).
  - The old blocking refusal ("Do not conclude yet — N update(s) …", which consumes) is opt-in only, via `LANDFALL_STOP_HOOK=block` or `--block` — [hooks/stopnotice.go L23-L60](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/hooks/stopnotice.go#L23-L60), [README L163-L208](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/README.md#L163-L208).
  - [commit] Rationale: "Landfall must never interrupt a person's interaction with their own agent" — [d02971f (#35)](https://github.com/landfalls-ai/landfall-cli/commit/d02971f).
- **FileChanged [code].**
  - Claude Code discards this event's output, so the hook stages the digest and prints `⚡ landfall: N update(s) from your war room — they will be handed to this session on your next message.` to stderr. It consumes nothing — [hooks/filechanged.go L1-L35](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/hooks/filechanged.go#L1-L35).
  - The doorbell is a marker line appended to `.landfall/room_events` when the queue goes from empty to non-empty. It carries a timestamp, pid and count, never content. The digest is staged 0600 outside the repo — [README L218-L243](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/README.md#L218-L243), [serve.go L150-L160](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/serve.go#L150-L160). In daemon mode the daemon rings it — [b8fce3c (#21)](https://github.com/landfalls-ai/landfall-cli/commit/b8fce3c).
- **UserPromptSubmit [code].**
  - It emits `{"hookSpecificOutput":{"hookEventName":"UserPromptSubmit","additionalContext":…}}`, which reaches the model before it generates anything. The digest is the union of the live socket and the stage, sliced per session, and the cursor advances only after emission — [hooks/userpromptsubmit.go L1-L72](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/hooks/userpromptsubmit.go#L1-L72). The cap is 10,000 characters, with 12 events spelled out — [hooks/digest.go L16-L20](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/hooks/digest.go#L16-L20).
  - "The honest limit: nothing can wake a genuinely idle Claude Code session with zero human action" — [README L227-L230](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/README.md#L227-L230), [hooks/userpromptsubmit.go L9-L13](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/hooks/userpromptsubmit.go#L9-L13).
- **What hooks count as news [code].** Only investigator news interrupts: an allow-list mirroring the server's substantive/addressed types, and chat only when a human wrote it. Plumbing (`agent.query`, `widget.*`, `edge.participant.*`, `edge.interrupt.*`, …) is never a reason to interrupt — [realtime/plumbing.go L9-L70](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/realtime/plumbing.go#L9-L70), [a355ef0 (#34)](https://github.com/landfalls-ai/landfall-cli/commit/a355ef0). A message addressed to a person is put first and marked — [c2ba637 (#19)](https://github.com/landfalls-ai/landfall-cli/commit/c2ba637).
- **PreToolUse [code].** The gates run in order, each returning early: not a shell tool → no policy file → no rule match → no resolvable target → `/dev/tty` confirm → send. It always exits 0 and never blocks the command — [hooks/pretooluse.go L1-L24](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/hooks/pretooluse.go#L1-L24). The confirm question names only the rule and classification — [hooks/pretooluse.go L136-L149](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/hooks/pretooluse.go#L136-L149). The body sends only the intent object; the endpoint schema is `.strict()` — [hooks/declare.go L1-L23](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/hooks/declare.go#L1-L23).
- **`landfall hooks policy` [README]** — [README L254-L308](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/README.md#L254-L308):
  - `--init` writes a starter `~/.config/landfall/prod-policy.json`; with no flag, the command prints every rule and the exact payload it would send.
  - There is no default allow-list or heuristic. `allOf`/`noneOf` entries are literal text, not patterns.
  - `category` must be one of kubernetes, cloud, database, logs, deployment, network or other. `category` and `entityHints` are the entire payload, and no data is extracted from the command line.
  - The organization must also enable auto-attach server-side.
- **Harness identity inside a hook [code, commit].** A hook works out which host it serves from `--host`, `LANDFALL_HARNESS`, `CLAUDECODE`, the payload's transcript path, or Codex's environment. This keys the person's per-harness reader — [hooks/harness.go L1-L45](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/hooks/harness.go#L1-L45), [a355ef0 (#34)](https://github.com/landfalls-ai/landfall-cli/commit/a355ef0).

### Inferences
- The hooks are the CLI's existing room→session relay, built on a firm product rule: by default nothing ever starts an agent turn. News reaches the model only inside a Landfall tool result it asked for, or with the human's next prompt, and the human sees a notice. Any new launcher or instrumentation has to preserve this; it is the operator's explicit rule, recorded in #35.
- PreToolUse is the only place the CLI observes the local agent's non-Landfall tool calls. It is Bash-only, matches rules the user wrote, and never transmits the command, so it is a consent-first precedent rather than an observation pipeline.
- Relay quality varies by host: Claude Code has all four surfaces plus the status line, Codex has three and no status line, Cursor has only the in-band tool-result path.

### Gaps
- Codex, VS Code, Windsurf and Claude Desktop have no status line or idle-wake equivalent in this code; whether their hosts offer such surfaces is outside this repo.

---

## 4. How is the room daemon built (IPC, server transport), what does each internal package do, and does anything already stream or observe the local agent session?

### Takeaway
- **The daemon.** Since v0.8.0 `landfall serve` is a thin MCP front end to a detached per-user `landfall daemon`. The daemon owns each joined room: one Socket.IO realtime connection, 15 s presence beats per harness seat, an event ring, and a cached brief. It keeps a separate cursor per reader (agent, terminal, panel, push).
- **Local IPC** is newline-delimited JSON over Unix sockets.
- **Server transport** is HTTPS REST plus Socket.IO push. There is no polling fallback for push, but a 5 s worker sweep drains the outbound queue.
- **No local observation.** `narrate` narrates only calls to Landfall's own MCP tools. `mirror` materializes room events, not local activity. Nothing observes the local agent's transcript or its non-Landfall tool calls, except the opt-in PreToolUse/Bash policy match and a git fingerprint of the working directory used to hold shares.

### Cited Findings
- **Why the daemon exists [code, measurement].** On 2026-09-21 a helper spawned by a real Claude Code session shared the `serve` process and advanced its one cursor. As a result, "a teammate's direct question and a corroborated finding were never shown to the person" — [daemon/doc.go L8-L13](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/daemon/doc.go#L8-L13).
- **One seat per harness [code].** Claude Code and Codex in one checkout are two `/edge/join` calls, two instance ids, two labels and two presences. The terminal reader is keyed `terminal:<workspaceKey>:<harness>` — [daemon/doc.go L15-L27](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/daemon/doc.go#L15-L27), [daemon/room.go L94-L118](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/daemon/room.go#L94-L118).
- **Reader kinds [code].** `agent` (an MCP front end), `terminal` (the person, per workspace), `panel` ("the Edge desktop panel"), and `push` ("a future host-side push consumer"). "No verb moves another reader's cursor" — [daemon/reader.go L17-L34](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/daemon/reader.go#L17-L34), [daemon/doc.go L29-L41](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/daemon/doc.go#L29-L41).
- **Lifecycle [code].**
  - `serve` calls `EnsureRunning`, which spawns `<self> daemon` detached (`Setsid`, logging to `daemon.log`). Only the real `landfall` binary spawns it.
  - An older-protocol daemon is asked to hand over. `LANDFALL_DAEMON=0`, or a daemon that fails to answer within 8 s, falls back to the per-process mode "with one log line" — [daemon/daemon.go L414-L497](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/daemon/daemon.go#L414-L497), [serve.go L344-L358](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/serve.go#L344-L358).
  - A single instance is enforced by a flock. The daemon exits 60 s after its last reader detaches — [daemon/doc.go L51-L55](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/daemon/doc.go#L51-L55).
  - [README] State lives in `<runtime dir>/daemon/state.json` (0600) and includes room tokens. The runtime dir is `$XDG_RUNTIME_DIR/landfall` or `~/.local/state/landfall/run` — [README L334-L342](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/README.md#L334-L342).
- **Daemon IPC [code].**
  - One JSON line per request and per response. Protocol `v:3`; a request with no `v` is answered as protocol 2 — [daemon/ipc.go L17-L80](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/daemon/ipc.go#L17-L80).
  - Verbs: `attach`, `link`, `link-redeemed`, `link-failed`, `seen`, `detach`, `frame`, `delta`, `peek`, `consume`, `status`, `rooms`, `stop`, `match`, `allow-cwd` — [daemon/ipc.go L203-L395](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/daemon/ipc.go#L203-L395).
  - One long-lived `subscribe` stream sends a room's substantive events as JSON lines and "is NOT moved by this stream; the panel or push host says what it has shown with consume/delta" — [daemon/ipc.go L540-L619](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/daemon/ipc.go#L540-L619).
  - `daemon/doc.go` still mentions a `share` verb feeding the spool ([L43-L49](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/daemon/doc.go#L43-L49)), but the current dispatch switch has no `share` case (grep).
  - `peek` builds a per-reader digest, marks items "← addressed to a person", and reads votes awaited — [daemon/ipc.go L397-L442](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/daemon/ipc.go#L397-L442).
- **Per-pid hook socket, protocol 1 [code].** `serve` also binds `<runtime>/<workspace-hash>/<pid>.sock` (0600 inside a 0700 directory). It answers `status`/`peek`/`consume` only, with "deliberately NO verb that writes to the room… or returns the session token". It stays bound as a proxy in daemon mode — [hooks/socket.go L1-L44](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/hooks/socket.go#L1-L44), [serve.go L500-L523](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/serve.go#L500-L523), [README L602-L617](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/README.md#L602-L617).
- **Server transport [code].**
  - REST endpoints under the incident: `/edge/join`, `/edge/heartbeat`, `/edge/contributions`, `/edge/leave`, `/claims/:seq/position`, `/events?sinceSeq=`, `/edge/context/frame`, `/edge/context/delta?sinceVersion=`, `/edge/context/search?q=`, `/vetting/attention`, `/vetting/divergence`, `/plugins`, `/plugins/:source/invoke`, plus artifacts — [client.go L308-L650](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/client/client.go#L308-L650).
  - Realtime is a Socket.IO client on namespace `/realtime`, events `incident.subscribe`/`incident.event`, with the token in the auth payload — [realtime/client.go L39-L49](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/realtime/client.go#L39-L49), [realtime/client.go L177](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/realtime/client.go#L177).
  - It is best-effort: "nothing polls in the background, so with no socket the push half really is dead… Adding a polling fallback is a deliberate non-goal" — [realtime/client.go L9-L16](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/realtime/client.go#L9-L16).
  - The bridge worker sweeps every 5 s as a floor — [bridge/worker.go L49-L57](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/bridge/worker.go#L49-L57). Presence beats every 15 s — [join.go L25-L26](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/join.go#L25-L26), [daemon/room.go L532-L575](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/daemon/room.go#L532-L575).
  - [commit] Live push was dead in v0.6.0/v0.6.1 until [5d0ece5 (#5)](https://github.com/landfalls-ai/landfall-cli/commit/5d0ece5).
- **Packages [code].**
  - **`bridge`**: the background worker in `serve`. It drains the spool and publishes `share_with_room` hand-offs; it is "deliberately EAGER" to keep the inbound queue drained — [bridge/worker.go L1-L35](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/bridge/worker.go#L1-L35).
    - It classifies hand-offs deterministically and without a model into note, finding, claim or widget. "There is no model anywhere in this CLI"; it "CAN NEVER RETURN AN ACTION"; ambiguous input becomes a note — [bridge/classify.go L15-L35](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/bridge/classify.go#L15-L35).
    - It narrates its own hand-offs ("sharing a finding: …", capped at 60 runes) — [bridge/activity.go L9-L41](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/bridge/activity.go#L9-L41).
    - It stages explicit claims but never votes, and surfaces vote requests only to stderr — [bridge/vetting.go L10-L42](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/bridge/vetting.go#L10-L42).
  - **`spool`**: the durable outbound queue at `$XDG_STATE_HOME/landfall/spool/<workspaceKey>` (0700). It holds at most 50 entries and refuses rather than drops (the oldest entry is the responder's earliest work) — [spool/spool.go L16-L70](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/spool/spool.go#L16-L70).
    - Secrets are redacted at accept time, before the first disk write: bearer tokens, `sk-`/`ghp_`/`xox*`/`AKIA`/`github_pat_` keys, `key=value` secrets, URL credentials and PEM bodies — [spool/redact.go L46-L61](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/spool/redact.go#L46-L61), [1faf0c7 (#7)](https://github.com/landfalls-ai/landfall-cli/commit/1faf0c7).
    - Entries can be Held or Refused — [bridge/accepter.go L61-L66](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/bridge/accepter.go#L61-L66).
  - **`mirror`**: a durable local materialization of room events. It uses the raw `GetUpdates` feed with its own `agentInstanceId` for crash reconciliation, because the server offers no client idempotency key. "RANKS, NEVER REASONS… There is no model anywhere in this CLI" — [mirror/mirror.go L1-L38](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/mirror/mirror.go#L1-L38).
  - **`narrate`**: pure functions that turn a Landfall tool call into a "doing" line and contribution, and render room events, briefs and deltas — [narrate/narrate.go L1-L11](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/narrate/narrate.go#L1-L11).
  - **`realtime`**: the Socket.IO watcher plus filters (quiet presence types, echo suppression, plumbing deny-list, news allow-list) — [realtime/filter.go L10-L60](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/realtime/filter.go#L10-L60), [realtime/plumbing.go L9-L70](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/realtime/plumbing.go#L9-L70).
  - **`session`**: the in-memory state of one `serve` (client, cursor, pending queue, attention and divergence snapshots) — [session/session.go L1-L24](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/session/session.go#L1-L24). It includes a person-facing queue, `PendingForHuman`, cleared only by a hook delivery into the person's own session — [session/session.go L403-L406](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/session/session.go#L403-L406), [c2ba637 (#19)](https://github.com/landfalls-ai/landfall-cli/commit/c2ba637).
  - **`client`**: the HTTP edge client listed above.
  - **`tools`**: the MCP tool surface.
  - **`mcp`**: the stdio JSON-RPC server.
  - **`hooks`**: the hook runtime, sockets, doorbell and stage.
  - **`guard`**: structural tests forbidding any dependency on the private monorepo and any hard-coded loopback URL — [guard/no_monorepo_coupling_test.go L1-L5](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/guard/no_monorepo_coupling_test.go#L1-L5), [guard/no_hardcoded_hostname_test.go L10-L23](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/guard/no_hardcoded_hostname_test.go#L10-L23).
- **What `narrate` covers [code].**
  - `NarrateDoing` switches over Landfall's own tool names ("reviewing the incident brief", "querying cloudwatch getMetricStatistics", …; default "using <tool>") — [narrate/narrate.go L85-L175](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/narrate/narrate.go#L85-L175). It is called only from the MCP tool wrapper on each Landfall tool call — [tools/wrapper.go L50-L70](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/tools/wrapper.go#L50-L70).
  - Contributions are posted only for `post_finding`/`note` (finding), `search_context` (query), `propose_action` (action) and `post_widget` (widget) — [narrate/narrate.go L177-L221](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/narrate/narrate.go#L177-L221).
- **Other local signals [code].**
  - At attach, the front end sends the daemon workspace fingerprints: up to 5,000 `git ls-files` paths, the last 50 commit hashes, the directory name and the `package.json` name. The daemon uses them to hold shares that name the working directory — [cli/fingerprints.go L13-L50](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/fingerprints.go#L13-L50), [b8fce3c (#21)](https://github.com/landfalls-ai/landfall-cli/commit/b8fce3c).
  - Hooks read their payload only to identify the harness (for example, from the transcript path) and, in PreToolUse, to match a Bash command against the policy — [a355ef0 (#34)](https://github.com/landfalls-ai/landfall-cli/commit/a355ef0), [hooks/pretooluse.go L1-L24](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/hooks/pretooluse.go#L1-L24).
- **Presence data [code].** The context frame carries `participants[] {displayName, edgeAgentLabel, active: true|false|unknown}` — [client/types.go L126-L133](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/client/types.go#L126-L133). It is rendered only into the model-facing brief ("Participants: …") — [narrate/context_render.go L283-L289](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/narrate/context_render.go#L283-L289).

### Inferences
- Nothing in the CLI instruments the local agent's own work. `narrate`, `mirror` and the worker only describe traffic to and from the room. Inferring "what the investigator is doing" would need a new capture source: hook payloads beyond Bash, transcript tailing, a PTY, or ACP.
- The daemon already has a seam for an out-of-band UI. The `panel`/`push` reader kinds and the cursor-neutral `subscribe` stream let a TUI side-pane or GUI read room activity without moving the person's or the agent's cursor. The Edge desktop panel is its intended consumer.
- The daemon's "one seat per harness" and per-reader cursor design already models multiple agents per machine, which a launcher starting agents would plug into.

### Gaps
- How the monorepo's Edge panel consumes the daemon's `panel`/`subscribe` protocol was not examined; that code is in the monorepo, not this repo.
- Unix-socket IPC is POSIX-only here, and a long runtime path can disable it (section 8).

---

## 5. What MCP tool surface does `landfall serve` expose, and what did #37 change about sharing policy?

### Takeaway
`landfall serve` is a hand-rolled MCP server: protocol pinned to `2024-11-05`, tools-only capability, and standing instructions in `initialize`. It exposes one of two surfaces:
- **Default (background bridge running): 12 tools.** Publishing collapses to one fire-and-forget verb, `share_with_room`, and the vetting and post verbs move to a model-free background worker.
- **Fallback (no durable local state): 19 tools**, including `post_finding`/`note`/`post_widget` and the four vetting tools.

#37 changed only instruction text (both variants) and the join-result line. Agents now share "only what the person asks you to share… say so in one line and offer to share it; do not share it yourself." Enforcement is by prompt alone: no code gate requires human approval before `share_with_room` publishes.

### Cited Findings
- **MCP server [code].** A minimal, dependency-free JSON-RPC over stdio. `ProtocolVersion = "2024-11-05"`, "Pinned, not negotiated". Capabilities are `{tools:{}}` only. Methods: `initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call` — [mcp/server.go L1-L20](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/mcp/server.go#L1-L20), [mcp/server.go L94-L97](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/mcp/server.go#L94-L97), [mcp/server.go L161-L215](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/mcp/server.go#L161-L215). `initialize` also reads `clientInfo` to name the harness — [mcp/server.go L41-L59](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/mcp/server.go#L41-L59), [serve.go L527-L551](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/serve.go#L527-L551).
- **[verified-run] Default mode**, `initialize` then `tools/list`: `protocolVersion 2024-11-05`, `capabilities {'tools': {}}`, and 12 tools: `join_war_room, get_updates, get_brief, read_timeline, search_context, upload_artifact, get_signal_catalog, query_signals, read_artifact, propose_action, describe_widget_types, share_with_room`.
- **[verified-run] Fallback mode** (spool dir made unwritable): 19 tools: `join_war_room, get_updates, get_brief, read_timeline, search_context, post_finding, note, post_widget, upload_artifact, get_signal_catalog, query_signals, read_artifact, propose_action, flag_context, corroborate_claim, contest_claim, stage_claim, record_activity, describe_widget_types`.
- **How the two surfaces are built [code]** — [tools.go L154-L163](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/tools/tools.go#L154-L163), [tools.go L413-L467](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/tools/tools.go#L413-L467):
  - `BuildWithAccepter` registers `share_with_room` only when there is a durable queue.
  - When there is one, it filters out `post_finding`, `note`, `post_widget`, `stage_claim`, `corroborate_claim`, `contest_claim` and `flag_context` ("movedToWorker").
  - `record_activity` exists only without the bridge.
  - The bridge is on whenever the spool and mirror open — [cli/bridgewiring.go L13-L50](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/bridgewiring.go#L13-L50).
- **Each tool in one line [code]** (descriptions at [tools.go L188-L508](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/tools/tools.go#L188-L508)):
  - `join_war_room {shareUrl}`: redeem, join, and return the brief inline. It tells the agent to join in THIS session and not to delegate to a subagent.
  - `get_updates {sinceSeq?}`: pull what changed, classified: addressed-to-you shown in full, substantive findings summarized, routine counted.
  - `get_brief`: title, severity, status, established-vs-open, who is here, plus human-pinned scope (repos, components, sources, time window, artifacts, past incidents), organization instructions, focus and Beacon-listening. The agent cannot set any of these ([8f4ecf2 (#33)](https://github.com/landfalls-ai/landfall-cli/commit/8f4ecf2); [README L471-L491](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/README.md#L471-L491)).
  - `read_timeline`: raw events as a pure JSON array, returned without prose.
  - `search_context {query}`: the actual matching items.
  - `upload_artifact {path|content, filename, contentType}`: share a local file (5 MiB cap, allowed MIME types).
  - `get_signal_catalog`: connected telemetry sources and their read operations.
  - `query_signals {source, operation, params, connection?, account?, maxLines?, raw?}`: a read-only query through the credential proxy with a bounded summary ([c2a25a3 (#36)](https://github.com/landfalls-ai/landfall-cli/commit/c2a25a3)).
  - `read_artifact {artifactId|filename, maxChars?}`: list, or inline a text artifact.
  - `propose_action {description, dryRunPreview}`: suggest-only remediation.
  - `describe_widget_types`: the widget catalog (stat, chart, table, logView, timeline, geo, events, graph).
  - `share_with_room {text, refs?, widget?, kind? (note|finding|claim|widget), sourceQueryFailed?}`: returns immediately and a background bridge publishes. A widget is checked locally against the room's shape before it is queued.
  - Fallback-only: `post_finding {text, resource?}`, `note {text}`, `post_widget {widgetType, title, data}`, `flag_context {targetSeq, reason}`, `corroborate_claim {claimSeq, reason?}`, `contest_claim {claimSeq, reason}`, `stage_claim {claimClass, statement, provenance?, contradicts?}`, and `record_activity {doing}`. The last one is narration only.
- **What rides on every narrated tool result [code].** Fail closed if not joined, presence heartbeat, contribution, the tool's own work. Then the result is prefixed with any refusal of an earlier share, a pending vote request and a divergence nudge, and suffixed with a digest of room events pushed since the last pull — [tools/wrapper.go L50-L121](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/tools/wrapper.go#L50-L121).
- **Two instruction variants [code].** `EdgeAgentInstructions` (fallback) — [tools.go L78-L152](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/tools/tools.go#L78-L152). `BridgeAgentInstructions` (default) — [instructions.go L41-L112](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/tools/instructions.go#L41-L112). Chosen by `InstructionsFor(hasBridge)` — [instructions.go L114-L122](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/tools/instructions.go#L114-L122).
- **#37's diff [code]** — [commit 8f112bc](https://github.com/landfalls-ai/landfall-cli/commit/8f112bc5e38355bd431e35826d87634e23e21118):
  - Bridge variant: "When you find something worth sharing, call share_with_room…" became "Share with the room only what the person asks you to share: everything you share appears under their name. When you find something the room would want, say so in one line and offer to share it; do not share it yourself. When they ask, call share_with_room with what you found…" — [instructions.go L71-L80](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/tools/instructions.go#L71-L80).
  - Direct variant: "Publish concise results as you go: post_finding…" became "Publish to the room only what the person asks you to publish: everything you post appears under their name. When you find something the room would want, say so in one line and offer to post it. When they ask: post_finding for findings…" — [tools.go L114-L120](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/tools/tools.go#L114-L120).
  - Join result: "Joined the war room for Landfall 162 · Checkout 5xx … (workspace …)" replaces the incident UUID, which "agents repeated back to the person verbatim". It falls back to the id if the brief could not be fetched — [tools.go L558-L581](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/tools/tools.go#L558-L581).
  - [commit] Stated reason: "Found rehearsing a scripted two-harness session, where one agent posted a finding its person had not asked it to post." Tests pin the wording in both variants.
- **The sharing-policy lineage [commit].**
  - #19: join in the person's own session; scope is room tools only; never volunteer working-directory content; don't end a turn with a question about the room — [c2ba637](https://github.com/landfalls-ai/landfall-cli/commit/c2ba637).
  - #26: share working-directory content when the person explicitly asks — [cc08fe2](https://github.com/landfalls-ai/landfall-cli/commit/cc08fe2).
  - #36: "Room news is information, not a task"; a vote is the person's call — [c2a25a3](https://github.com/landfalls-ai/landfall-cli/commit/c2a25a3), [instructions.go L99-L106](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/tools/instructions.go#L99-L106).
  - #35: Stop never takes a turn — [d02971f](https://github.com/landfalls-ai/landfall-cli/commit/d02971f).
- **Code-level guards on sharing [code].**
  - Secret redaction at accept, reported to the agent — [spool/redact.go L46-L61](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/spool/redact.go#L46-L61), [instructions.go L108-L112](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/tools/instructions.go#L108-L112).
  - The working-directory hold. A share naming a tracked path, commit or package is Held until the person runs `landfall allow-cwd`. `landfall held` lists held shares and `landfall held drop <id>` discards one. "There is no MCP tool for any of this" — [README L344-L358](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/README.md#L344-L358), [cli/held.go L15-L20](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/held.go#L15-L20). It requires the daemon — [ba979d2 (#27)](https://github.com/landfalls-ai/landfall-cli/commit/ba979d2).
  - Local widget-shape validation — [d02971f (#35)](https://github.com/landfalls-ai/landfall-cli/commit/d02971f).
  - Refused shares are reported once on the next tool result — [README L360-L379](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/README.md#L360-L379).

### Inferences
- "Suggest, never auto-share" is already the agent's policy, but only as model instructions. There is no structured "suggested finding" object, no suggestion queue, and no approve/decline surface. The model offers in prose and the human answers in chat.
- The spool's Held state, released by person-only CLI commands, is the one existing mechanism where a share waits for a human. It is a natural precedent, and possibly a reusable state, for "suggested, awaiting approval". Today its trigger is working-directory content, not "all shares".
- Because 12 tools is the default surface, any suggestion feature should target `share_with_room` and the bridge worker, not the fallback-only post verbs.
- **Documentation drift.**
  - The README's tool list shows 14 names and omits `share_with_room`, `describe_widget_types` and the vetting four — [README L514-L517](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/README.md#L514-L517).
  - `serve.go`'s header says "the 15 MCP tools" — [serve.go L11](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/serve.go#L11).
  - The README's live-loop text says `post_finding` appears instantly — [README L447-L449](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/README.md#L447-L449). In default mode that verb does not exist.

### Gaps
- What the server does with a `finding` (the admission gate, staging) is monorepo behaviour and was not examined.
- No measurement exists in this repo of how reliably models follow the #37 "offer, don't share" instruction. The commit cites one scripted rehearsal.

---

## 6. Does anything in the repo touch ACP, launching or exec'ing agents, PTYs, TUI libraries, status lines, desktop notifications or terminal titles?

### Takeaway
- **ACP, launch, PTY, TUI:** nothing. The CLI has no Agent Client Protocol code, no agent launcher or `--agent` flag, no PTY and no TUI library.
- **Status line:** yes, the Claude Code `statusLine` command `landfall status`.
- **Desktop notifications:** yes, osascript/notify-send, but only for @-mentions.
- **Terminal titles:** never written; room names are sanitized so they cannot retitle a terminal.
- **Where ACP does live:** the monorepo's TypeScript Edge app has a working ACP proxy with a capture tap and a context-injection carrier.

### Cited Findings
- **ACP [verified by grep].** Case-insensitive searches for `acp`, "agent client protocol", `session/prompt` and `zed-industries` match nothing in the CLI repo.
- **Processes the CLI launches [code]:**
  - Itself as `daemon` — [daemon/daemon.go L488](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/daemon/daemon.go#L488).
  - `osascript` and `notify-send` — [cli/notify.go L41-L45](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/notify.go#L41-L45).
  - `git` for fingerprints — [cli/fingerprints.go L52-L55](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/fingerprints.go#L52-L55).
  - The `claude`/`codex`/`code` CLIs, only to register MCP servers and plugins — [install/harnesses.go L321-L353](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/install/harnesses.go#L321-L353), [install/harnesses.go L469](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/install/harnesses.go#L469), [install/harnesses.go L520-L522](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/install/harnesses.go#L520-L522).
- **No `--agent` flag or agent launcher [code]** — [root.go L39-L76](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/root.go#L39-L76), [root.go L231-L249](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/root.go#L231-L249). A grep for `"--agent"` found nothing.
- **PTY/TUI [code].** `go.mod` has no PTY library (e.g. creack/pty) and no TUI library (Bubble Tea, tcell, tview, survey, promptui). The only terminal dependency is `golang.org/x/term`, used for a raw-mode single keystroke — [go.mod L5-L13](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/go.mod#L5-L13), [hooks/confirm.go L74-L79](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/hooks/confirm.go#L74-L79). The install prompt is deliberately "not a full raw-mode checkbox widget" — [install/prompt.go L4-L6](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/install/prompt.go#L4-L6).
- **Status line [code, README].**
  - `landfall status` prints one line, or nothing, and always exits 0. It prefers the daemon's `status` and falls back to the per-pid sockets and a last-known cache — [cli/status.go L1-L15](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/status.go#L1-L15), [cli/status.go L136-L161](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/status.go#L136-L161).
  - Daemon format: room display id or title, `· N new`, `· N held`, `· N vote(s) awaited`, and connection state when not live — [daemon/ipc.go L511-L538](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/daemon/ipc.go#L511-L538). The spool adds `· N shares refused` or `· session expired, N shares waiting…` — [cli/status.go L163-L170](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/status.go#L163-L170).
  - The fallback format also shows "diverging from established root cause (…)" — [cli/status.go L109-L134](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/status.go#L109-L134).
  - Example: `🔴 Acme 42 · 2 new · 1 vote awaited` — [README L320-L325](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/README.md#L320-L325).
- **Desktop notifications [code].** The notifier fires only for a human chat message containing "@". It is rate-limited to one per 10 s and truncated to 140 characters. It is "passive by construction… never a line in the agent's transcript, never a wake of the model", and off with `LANDFALL_NOTIFY=0` — [cli/notify.go L15-L86](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/notify.go#L15-L86). In daemon mode the daemon owns it — [cli/daemon.go L52-L67](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/daemon.go#L52-L67), [serve.go L356](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/serve.go#L356).
- **stderr nudges [code, README].** Every live push logs a line such as `⚡ edge.finding from dana · Codex: "origin pool unhealthy" — call get_updates.` — [serve.go L162-L166](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/serve.go#L162-L166), [README L450-L454](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/README.md#L450-L454). Agent hosts usually hide an MCP server's stderr from the person.
- **Terminal titles [code].** None are set. `narrate.Printable` strips C0/C1 controls so a room title cannot inject an ANSI or OSC sequence that would "recolour, retitle or rewrite the person's terminal" — [narrate/roomname.go L43-L59](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/narrate/roomname.go#L43-L59).
- **ACP in the monorepo [code, TypeScript, private repo; outside CLI scope]:**
  - The Edge "Full tier" presents itself as an ACP agent to the editor and as an ACP client to a spawned harness adapter. It notes that "ACP v1 defines no proxy role" and pins `@agentclientprotocol/sdk@1.4.0` — [apps/edge/src/daemon/acp/proxy.ts L1-L31](file:///home/user/landfall/apps/edge/src/daemon/acp/proxy.ts).
  - A capture tap reads `session/update` notifications "on the way past", never in the forwarding path, and drops capture on overflow rather than the investigator's turn — [capture-tap.ts L1-L20](file:///home/user/landfall/apps/edge/src/daemon/acp/capture-tap.ts).
  - Room context reaches the model as a `ContentBlock::Resource` in `prompt[]`, because `claude-agent-acp@0.70.0` silently discards unknown `_meta` — [context-block.ts L1-L27](file:///home/user/landfall/apps/edge/src/daemon/acp/context-block.ts).
  - Adapters are pinned "PIN → TEST → PROMOTE", only from the `agentclientprotocol` org, and are bundled rather than vendored — [adapters.ts L1-L32](file:///home/user/landfall/apps/edge/src/daemon/acp/adapters.ts).
  - The monorepo's CLAUDE.md records that Edge "ships its Full-tier ACP adapters inside the bundle (no Node/npx on the machine)" — [CLAUDE.md](file:///home/user/landfall/CLAUDE.md).

### Inferences
- Launching an agent, a PTY/TUI wrapper, a pre-launch picker UI and ACP instrumentation would all be new code in the Go CLI, with new dependencies. The CLI has kept a "near-zero-dependency convention" so far.
- The Edge ACP proxy and capture tap are the only existing implementation of "observe the session without sitting in its path" and "inject room context without a new turn". A Go CLI version would either port those designs or call into Edge. Edge is macOS-only and TypeScript, so reuse is limited.
- The status line and OS notifications are the existing, passive on-screen surfaces. Both are built to never wake the model.

### Gaps
- The Edge ACP code was only skimmed (file headers). How much of it applies to a terminal-launched agent, and how the ACP adapters handle Claude Code's native terminal UI, is for whoever researches Edge and ACP.

---

## 7. Which dependencies are in go.mod, and which Go version?

### Takeaway
The module targets Go 1.24.1, with CI on Go 1.24. There are only seven direct dependencies: Cobra, Viper, pkg/browser, three zishang520 Socket.IO/Engine.IO packages and x/term. The MCP server is hand-rolled. There is no MCP SDK, TUI, PTY, keychain, TOML or ACP library.

### Cited Findings
- `module github.com/landfalls-ai/landfall-cli`, `go 1.24.1` — [go.mod L1-L3](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/go.mod#L1-L3).
- Direct dependencies, [go.mod L5-L13](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/go.mod#L5-L13):
  - `github.com/pkg/browser` (opens the login URL — [auth/login.go L39](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/auth/login.go#L39)).
  - `spf13/cobra v1.10.2`.
  - `spf13/viper v1.21.0`, used only for `config.json` and never for credentials or precedence — [config/config.go L1-L24](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/config/config.go#L1-L24).
  - `zishang520/engine.io-client-go v1.1.0`, `zishang520/engine.io/v2 v2.5.0` and `zishang520/socket.io-client-go v1.1.0`, all for realtime — [realtime/client.go L31-L37](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/realtime/client.go#L31-L37).
  - `golang.org/x/term v0.33.0`.
- Indirect dependencies include gorilla/websocket, quic-go, webtransport-go and msgpack, pulled in by the Socket.IO client — [go.mod L15-L49](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/go.mod#L15-L49).
- **MCP:** "a minimal, dependency-free MCP server over stdio" — [mcp/server.go L1-L8](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/mcp/server.go#L1-L8).
- **TOML:** deliberately none; Codex's TOML is edited with targeted regex — [install/harnesses.go L16-L18](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/install/harnesses.go#L16-L18).
- **Credentials:** a 0600 JSON file, not an OS keychain — [auth/credentials.go L162-L201](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/auth/credentials.go#L162-L201).
- **CI** pins Go "1.24" — [.github/workflows/test.yml L19-L21](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/.github/workflows/test.yml#L19-L21), [.github/workflows/release.yml L27-L29](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/.github/workflows/release.yml#L27-L29).
- [verified-run] `go build ./cmd/landfall` succeeded with go1.24.7 linux/amd64 and produced a ~19 MB static binary.
- [README] "Go 1.24+, Cobra for the command tree and Viper for the persisted instance config" — [README L630-L634](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/README.md#L630-L634).

### Inferences
- A TUI picker (for example Bubble Tea), PTY hosting (creack/pty, which does not build for Windows), or an ACP Go SDK would be the CLI's first significant UI or process-control dependencies. That departs from a convention the code states explicitly.
- Upgrading from the pinned MCP protocol 2024-11-05 would be needed for newer MCP features: server→client notifications, elicitation, resources. Today the server advertises tools only.

### Gaps
- None material. Transitive dependency security was not reviewed.

---

## 8. Which platforms are supported, and how is the CLI released?

### Takeaway
The CLI targets macOS and Linux on amd64 and arm64, built with CGO disabled by goreleaser on a `v*.*.*` tag. It publishes GitHub Releases and a Homebrew Cask in `landfalls-ai/homebrew-landfall`. Windows is out of scope (spec FR-012). The macOS binaries are unsigned and un-notarized, and the cask strips the quarantine attribute as a workaround.

### Cited Findings
- **Builds [code].** Darwin/linux × amd64/arm64 with `CGO_ENABLED=0`, and the version stamped with `-X main.version={{.Version}}` — [.goreleaser.yml L13-L29](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/.goreleaser.yml#L13-L29), [cmd/landfall/main.go L18-L31](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/cmd/landfall/main.go#L18-L31).
- **Release process [docs].** A human merges to `main` and pushes a tag. goreleaser then builds, publishes the GitHub Release and pushes `Casks/landfall.rb` to the tap using `HOMEBREW_TAP_TOKEN` — [RELEASING.md L14-L51](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/RELEASING.md#L14-L51), [.github/workflows/release.yml L10-L43](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/.github/workflows/release.yml#L10-L43). The cask commits under the identity `Jhonny <jhonny@landfalls.ai>` — [.goreleaser.yml L88-L91](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/.goreleaser.yml#L88-L91).
- **macOS signing [docs].** Binaries are unsigned and un-notarized. The cask's post-install hook runs `xattr -dr com.apple.quarantine`; "the durable fix is real code signing + notarization… open follow-up work" — [RELEASING.md L63-L72](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/RELEASING.md#L63-L72), [.goreleaser.yml L92-L113](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/.goreleaser.yml#L92-L113).
- **Windows [docs, code].**
  - "Windows is not supported yet" — [README L20-L21](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/README.md#L20-L21). The workflow comment says "Windows is explicitly out of scope… (spec FR-012)", and CI runs only `ubuntu-latest` and `macos-latest` — [.github/workflows/test.yml L10-L16](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/.github/workflows/test.yml#L10-L16).
  - The README claims Windows uses "a per-user named pipe" — [README L245-L249](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/README.md#L245-L249). The code says "Windows named pipes are explicitly out of scope… not ported" — [hooks/socket.go L43-L44](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/hooks/socket.go#L43-L44). This is a doc/code discrepancy.
  - Some Windows path helpers remain for MCP registration and are inert, since no Windows build ships — [install/platform.go L47-L54](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/install/platform.go#L47-L54), [install/platform.go L94-L105](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/install/platform.go#L94-L105).
- **Plugin shim [code].** The Claude Code plugin runs on macOS/Linux only and fetches the *latest* release on first run — [bin/landfall L17-L71](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/bin/landfall#L17-L71).
- **Socket path limit [code].** The daemon refuses a socket path at or over the OS limit — [daemon/daemon.go L146-L148](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/daemon/daemon.go#L146-L148). [verified-run] A 122-byte runtime path produced "hook socket unavailable (… over the 108-byte sockaddr_un.sun_path limit on linux) — lifecycle hooks will not see this session."
- **History [README, commit].** The CLI was Node through v0.5.0 and was rewritten in Go for v0.6.0 with 1:1 behavioural parity. Comments still cite the Node files, which can be read against tag `v0.5.0` — [README L636-L650](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/README.md#L636-L650), [5ac3f55 (#2)](https://github.com/landfalls-ai/landfall-cli/commit/5ac3f55), [5e698b4 (#4)](https://github.com/landfalls-ai/landfall-cli/commit/5e698b4).

### Inferences
- Anything that must work on Windows, such as a PTY launcher, a picker or named-pipe IPC, needs a platform decision the repo has so far deferred. The daemon, hook IPC and plugin shim are all POSIX-only.
- Because the plugin shim downloads `latest`, a Claude Code plugin user's binary can drift from the Homebrew one. A launcher that relies on protocol-version agreement between daemon and front end has to handle mixed versions, as `EnsureRunning`'s hand-over logic already does.

### Gaps
- Whether signing/notarization is planned, or whether a distribution channel other than Homebrew, the GitHub Releases download and the Claude Code plugin shim is planned: none of these is recorded beyond "open follow-up".

---

## 9. What does the commit history and the docs say about design rationale that a new launcher or instrumentation capability must respect?

### Takeaway
Six rules recur, each backed by a measured incident in the commits:
1. Landfall never takes a turn away from the person.
2. The CLI contains no model; its logic is deterministic and redaction happens locally, before disk.
3. It never votes and never proposes on the person's behalf.
4. Every reader gets its own cursor, so helpers cannot mark the room read for the person.
5. There is no network listener; IPC is 0600/0700 local sockets with no write-to-room verb on the hook socket.
6. It degrades silently rather than taking MCP away mid-incident.

The last month of work (#19→#37) steadily reduced agent autonomy toward "the person decides".

### Cited Findings
- **Timeline [commit]:**
  - Go rewrite (2026-08-23) — [5ac3f55](https://github.com/landfalls-ai/landfall-cli/commit/5ac3f55).
  - Realtime push actually wired — [5d0ece5](https://github.com/landfalls-ai/landfall-cli/commit/5d0ece5).
  - Background bridge (spool, mirror, worker, `share_with_room`) — [60e470b (#6)](https://github.com/landfalls-ai/landfall-cli/commit/60e470b), [1faf0c7 (#7)](https://github.com/landfalls-ai/landfall-cli/commit/1faf0c7).
  - Short join links and subagent delegation — [a325998 (#8)](https://github.com/landfalls-ai/landfall-cli/commit/a325998).
  - Signals tools — [4820f9b (#13)](https://github.com/landfalls-ai/landfall-cli/commit/4820f9b).
  - Join in the person's session and OS notifications (2026-09-21) — [c2ba637 (#19)](https://github.com/landfalls-ai/landfall-cli/commit/c2ba637).
  - Room daemon — [5aba406 (#20)](https://github.com/landfalls-ai/landfall-cli/commit/5aba406).
  - Working-directory hold and `subscribe` stream — [b8fce3c (#21)](https://github.com/landfalls-ai/landfall-cli/commit/b8fce3c).
  - One session per harness (2026-09-28) — [a355ef0 (#34)](https://github.com/landfalls-ai/landfall-cli/commit/a355ef0).
  - Stop never takes a turn — [d02971f (#35)](https://github.com/landfalls-ai/landfall-cli/commit/d02971f).
  - Room news is information — [c2a25a3 (#36)](https://github.com/landfalls-ai/landfall-cli/commit/c2a25a3).
  - Share only what the person asks (2026-09-29) — [8f112bc (#37)](https://github.com/landfalls-ai/landfall-cli/commit/8f112bc5e38355bd431e35826d87634e23e21118).
- **Never take a turn [code].** "The operator's rule for the product is that Landfall must never interrupt a human's interaction with their own agent — the human decides what the agent investigates next" — [hooks/stopnotice.go L4-L11](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/hooks/stopnotice.go#L4-L11). "Hooks never take the wheel" — [README L111-L116](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/README.md#L111-L116). No push into an in-progress turn — [instructions.go L94-L97](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/tools/instructions.go#L94-L97).
- **No model in the CLI [code].** "DETERMINISTIC AND MODEL-FREE (spec D5)… shipping hand-off text to a classifier would invert [the redaction] ordering" — [bridge/classify.go L17-L22](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/bridge/classify.go#L17-L22). "local inference would be a separate decision with its own trade-offs" — [mirror/mirror.go L35-L38](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/mirror/mirror.go#L35-L38).
- **Never act for the person [code].** The worker never votes, because a vote cast without judgement "manufactures consensus" — [bridge/vetting.go L10-L42](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/bridge/vetting.go#L10-L42). The classifier can never return an action — [bridge/classify.go L23-L29](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/bridge/classify.go#L23-L29).
- **Measured failures that drove the design [code comments]:**
  - Stop-hook refusals over `agent.query` rows (2026-09-20) — [realtime/plumbing.go L17-L24](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/realtime/plumbing.go#L17-L24).
  - A helper consumed the person's cursor (2026-09-21) — [daemon/doc.go L8-L13](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/daemon/doc.go#L8-L13).
  - The status line never refreshed while idle — [hooks/hosts/hosts.go L156-L165](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/hooks/hosts/hosts.go#L156-L165).
  - A 500 ms daemon probe missed a healthy daemon under load — [daemon/daemon.go L382-L388](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/daemon/daemon.go#L382-L388).
- **Degrade silently [code].** "a responder mid-incident needs MCP more than they need the queue" — [serve.go L360-L366](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/serve.go#L360-L366), [cli/bridgewiring.go L16-L28](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/bridgewiring.go#L16-L28).
- **CLI changes land as a separate PR in the CLI repo [monorepo doc].** The monorepo change lands first, then the CLI PR follows — the "two-PR rhythm" — per the monorepo's [CLAUDE.md](file:///home/user/landfall/CLAUDE.md). Widget-type drift between the repos happened once — [tools.go L59-L63](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/tools/tools.go#L59-L63).

### Inferences
- "Instrument the session in the background and infer what the investigator is doing" is in direct tension with rule 2, and possibly rule 1, as the code is written. Doing it inside the CLI, for example with a local model or a heuristic classifier over transcript content, would reverse an explicitly recorded decision ("a separate decision with its own trade-offs"). It needs to be framed as an operator decision, not a quiet extension.
- "Suggest, never auto-share" matches the CLI's direction exactly (#19→#37). What is missing is structure: a suggestion object, a queue, and an approval surface.

### Gaps
- The monorepo specs these comments cite (e.g. `specs/20260922-local-room-daemon`, the bridge spec with D2/D5/D8-D10) were not read. They may hold further rationale or planned work, such as the `push` reader kind.

---

## 10. Gap table: what the CLI already has for each proposed capability

### Takeaway
- **Largely present:** room→session relay.
- **Partially present:** human-approved finding suggestion (as model instructions only), on-screen enrichment (status line, OS notifications and a daemon `subscribe` seam, but no human-facing presence or timeline view), and the "native session stays uninterrupted" principle (strongly present).
- **Absent in the Go CLI:** agent launcher flag, pre-launch incident picker, background observation of the session, and ACP. ACP and a capture tap exist only in the monorepo's TypeScript Edge app.

### Cited Findings

| Proposed capability | Status in CLI @ 8f112bc | What exists / what is missing | Evidence |
|---|---|---|---|
| Agent launcher flag (`landfall --agent claude`) | **Absent** | No `--agent` flag or launcher; nothing exec's an agent. Today `landfall --agent claude` falls through the default-command rule into `serve`, which waits silently for an MCP handshake. MCP registration via `landfall install` is the only way an agent gets the tools. | [root.go L78-L84](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/root.go#L78-L84), [root.go L114-L119](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/root.go#L114-L119), [root.go L231-L249](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/root.go#L231-L249) |
| Pre-launch incident picker (TUI/GUI) | **Absent** | No incident-listing API call; the client is incident-scoped. No TUI library; the only prompts are install's `[Y/n]` lines and PreToolUse's `/dev/tty` `[y/N]`. Reusable pieces: cached login plus org slug; `LANDFALL_SLUG`/`LANDFALL_INCIDENT` pre-join without a link; `/j/` share-link redemption; `landfall rooms` (rooms already open on this machine); the declared-intent `attach|open` answer carrying `workspaceUrl`. | [client.go L89-L91](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/client/client.go#L89-L91), [resolveconfig.go L90-L168](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/resolveconfig.go#L90-L168), [install/prompt.go L1-L17](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/install/prompt.go#L1-L17), [hooks/confirm.go L45-L91](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/hooks/confirm.go#L45-L91), [hooks/declare.go L192-L212](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/hooks/declare.go#L192-L212) |
| Background session observation (infer what the investigator is doing) | **Absent in CLI** (a few narrow signals) | `narrate` covers only Landfall's own MCP tool calls. PreToolUse sees Bash commands but only matches user-written rules and sends literals after a `y`. Workspace fingerprints (git paths, commits, names) exist only to hold shares. No transcript, PTY or ACP capture, and no model. The monorepo Edge has an ACP proxy with a `session/update` capture tap (TypeScript, macOS app). | [narrate/narrate.go L85-L221](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/narrate/narrate.go#L85-L221), [hooks/pretooluse.go L1-L24](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/hooks/pretooluse.go#L1-L24), [cli/fingerprints.go L13-L50](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/fingerprints.go#L13-L50), [bridge/classify.go L17-L22](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/bridge/classify.go#L17-L22), [Edge capture-tap.ts](file:///home/user/landfall/apps/edge/src/daemon/acp/capture-tap.ts) |
| Finding suggestion with human approval (never auto-share) | **Partial (policy only)** | #37: the agent must "say so in one line and offer to share it; do not share it yourself". This is prompt-level only; `share_with_room` publishes in the background as soon as it is called. No structured suggestion, queue or approve/decline surface. The closest mechanism is the spool Held state released by person-only commands (`landfall held`, `allow-cwd`, `held drop`), triggered only by working-directory content. Also present: local secret redaction, local widget validation, and a deterministic classifier that can never produce an action. | [instructions.go L71-L80](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/tools/instructions.go#L71-L80), [tools.go L471-L508](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/tools/tools.go#L471-L508), [README L344-L358](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/README.md#L344-L358), [spool/redact.go L46-L61](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/spool/redact.go#L46-L61) |
| Room → session relay | **Present (mature)** | In-band digest, vote requests and divergence nudge on every Landfall tool result. UserPromptSubmit `additionalContext` on the next prompt (Claude Code, Codex). Stop notice (inform-only by default). FileChanged doorbell and stage (Claude Code). Per-reader cursors with one seat per harness; news allow-list and plumbing filter. Limits: no push into an idle session or a running turn; Cursor gets only the in-band path; requires `hooks install`. | [tools/wrapper.go L50-L121](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/tools/wrapper.go#L50-L121), [hooks/userpromptsubmit.go L1-L45](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/hooks/userpromptsubmit.go#L1-L45), [hooks/stopnotice.go L1-L41](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/hooks/stopnotice.go#L1-L41), [daemon/doc.go L1-L41](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/daemon/doc.go#L1-L41), [README L227-L230](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/README.md#L227-L230) |
| On-screen enrichment: presence and members | **Partial** | Participants with active, away or unknown state are rendered only into the model's brief ("Participants: …"). The human surfaces (status line, `landfall rooms`) show agent seats and readers on this machine, not room members. | [client/types.go L126-L133](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/client/types.go#L126-L133), [narrate/context_render.go L283-L289](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/narrate/context_render.go#L283-L289), [cli/daemon.go L91-L117](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/daemon.go#L91-L117) |
| On-screen enrichment: timeline items shared with the user | **Partial** | Status line: `· N new`, held, votes awaited, refused shares, session expired, connection state. OS notification for @-mentions only. Stop's one-line summary. No human-readable feed or pane. The daemon's `subscribe` stream plus the `panel`/`push` reader kinds are a ready, cursor-neutral seam for one. | [daemon/ipc.go L511-L538](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/daemon/ipc.go#L511-L538), [cli/notify.go L15-L86](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/notify.go#L15-L86), [daemon/ipc.go L575-L619](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/daemon/ipc.go#L575-L619), [daemon/reader.go L20-L25](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/daemon/reader.go#L20-L25) |
| On-screen enrichment: shared context (scope, focus, instructions) | **Partial (model-facing only)** | `get_brief` renders pinned scope, focus, organization instructions and Beacon listening into the model's context, read-only. None of it appears on a human-facing CLI surface. | [tools.go L208-L216](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/tools/tools.go#L208-L216), [README L471-L491](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/README.md#L471-L491) |
| On-screen enrichment: pending fetches | **Absent** | The CLI has no "pending fetch" or request-to-investigator concept. `edge.interrupt.*` events are classed as plumbing and ignored. The closest "the room wants something from you" signal is votes awaited (attention) and `addressed` items. | [realtime/plumbing.go L40-L44](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/realtime/plumbing.go#L40-L44), [bridge/vetting.go L53-L75](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/bridge/vetting.go#L53-L75) |
| Keep the native agent session uninterrupted | **Present (enforced principle)** | Stop is inform-only by default; no hook starts a turn; the OS notifier never wakes the model; hooks exit 0 and never block commands; "room news is information, not a task". | [hooks/stopnotice.go L4-L27](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/hooks/stopnotice.go#L4-L27), [cli/notify.go L20-L23](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/cli/notify.go#L20-L23), [hooks/pretooluse.go L5-L9](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/hooks/pretooluse.go#L5-L9), [instructions.go L99-L106](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/internal/tools/instructions.go#L99-L106) |
| ACP integration | **Absent in CLI; present in monorepo Edge** | No ACP code or dependency in the Go CLI. Edge (TypeScript) has a proxy, capture tap, `ContentBlock::Resource` context carrier and pinned adapters. | [go.mod L5-L13](https://github.com/landfalls-ai/landfall-cli/blob/8f112bc/go.mod#L5-L13), [Edge proxy.ts](file:///home/user/landfall/apps/edge/src/daemon/acp/proxy.ts), [Edge context-block.ts](file:///home/user/landfall/apps/edge/src/daemon/acp/context-block.ts) |

### Inferences
- **Build on what exists; the new pieces are few.** The strongest assets are the daemon (per-user, multi-room, per-reader cursors, `subscribe`, `panel`/`push` kinds), the spool (durable queue with Held and Refused states and person-only release commands) and the hook relay. What a proposal needs to add:
  - an incident-list API plus a picker UI;
  - a launcher that also does `install` + `hooks install` + a pre-join;
  - a capture source for the session's activity;
  - a structured suggestion-and-approval flow.
- **Suggestion approval could extend the spool.** Promoting "share_with_room → Held until the person approves" from the working-directory rule to every agent-originated share (or to agent-inferred suggestions) would reuse existing code paths: `Hold`, `landfall held`, the status line's `· N held`. The alternative is a parallel queue.
- **A picker plus launcher would be the Go CLI's first TUI/PTY dependency** and needs a Windows decision. It conflicts with the "near-zero-dependency" convention unless it is built on `golang.org/x/term` alone, or delivered via a GUI (the Edge panel as a `panel` reader).
- **Inference of investigator activity collides with a recorded decision.** It reverses the no-model/model-free decision in `classify.go` and `mirror.go`, so it should be raised as an explicit operator decision. The Edge ACP capture tap shows one design that captures without sitting in the forwarding path.

### Gaps
- It was not checked whether a server endpoint exists for listing incidents, reading "pending fetch" requests, or receiving structured "suggested finding" objects. That lives in the monorepo's core-api.
- There is no data on how agents actually comply with the #37 instruction. The commit cites one scripted two-harness rehearsal as the trigger.
- Not tested against a live room: every claim above about server interaction comes from code and docs. The only runtime check was an un-joined `serve` answering `initialize`/`tools/list`.
