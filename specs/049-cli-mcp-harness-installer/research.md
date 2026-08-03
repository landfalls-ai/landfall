# Research: CLI-Driven MCP Harness Installer

## R1. Per-harness registration mechanism (Aug 2026)

Researched live against each harness's current docs/behavior. Two of the six harnesses expose
their own CLI subcommand for adding a **user-scoped** (global) MCP server; the other four have no
CLI for this and must be configured by directly merging their native config file. Where a harness
provides its own CLI, we shell out to it rather than hand-writing its internal format — that file
format is that harness's implementation detail, not a contract we should couple to.

| Harness | Detect | Install mechanism | Uninstall mechanism | Config shape |
|---|---|---|---|---|
| **Claude Code** | `claude` resolvable on PATH | shell out: `claude mcp add-json landfall '{"type":"stdio","command":"landfall","args":["serve"]}' --scope user` | shell out: `claude mcp remove landfall --scope user` | writes top-level `mcpServers` in `~/.claude.json` (user scope, distinct from the `projects.<path>.mcpServers` nesting used by `local` scope) |
| **Codex CLI** | `codex` resolvable on PATH | shell out: `codex mcp add landfall -- landfall serve` | shell out: `codex mcp remove landfall` (existence **not yet confirmed** — see R3) | `[mcp_servers.landfall]` in `~/.codex/config.toml` |
| **VS Code** (Copilot agent mode) | `code` resolvable on PATH, else app bundle present | prefer shell out: `code --add-mcp '{"name":"landfall","command":"landfall","args":["serve"]}'`; if `code` isn't on PATH, fall back to direct JSON merge | **no CLI remove flag documented** — direct JSON edit of the same file, removing `servers.landfall` only if it still matches what we wrote | `servers` key (not `mcpServers`) in user-profile `mcp.json` — macOS `~/Library/Application Support/Code/User/mcp.json`, Windows `%APPDATA%\Code\User\mcp.json`, Linux `~/.config/Code/User/mcp.json` |
| **Cursor** | app bundle present, else `~/.cursor/` exists | direct JSON merge (no CLI exists) | direct JSON edit, remove-if-matches | `mcpServers` key in global `~/.cursor/mcp.json` (macOS/Linux) or `%USERPROFILE%\.cursor\mcp.json` (Windows) |
| **Claude Desktop** | app bundle present (macOS/Windows only — no official Linux build) | direct JSON merge (no CLI) | direct JSON edit, remove-if-matches | `mcpServers` key in `claude_desktop_config.json` — macOS `~/Library/Application Support/Claude/`, Windows `%APPDATA%\Claude\` |
| **Windsurf** | app bundle present, else `~/.codeium/windsurf/` exists | direct JSON merge (no CLI); file is not auto-created, installer creates it if absent | direct JSON edit, remove-if-matches | `mcpServers` key in `~/.codeium/windsurf/mcp_config.json` (macOS/Linux) or `%USERPROFILE%\.codeium\windsurf\mcp_config.json` (Windows) |

**Decision**: prefer each harness's own CLI where one exists (Claude Code, Codex, and VS Code's
`--add-mcp` for install only); fall back to a direct, non-destructive JSON merge for the rest.
This minimizes the surface area where our code has to understand another tool's private file
format, and stays correct automatically if that harness's own CLI changes its internal format.

**Alternatives considered**: writing every harness's config file directly (uniform code path,
but permanently couples us to internal formats — e.g. Claude Code's `local`/`user`/`project`
scope nesting — that those tools do not treat as a public contract) — rejected in favor of using
the provided CLI wherever one exists.

## R2. JSON merge strategy (Cursor, VS Code fallback, Claude Desktop, Windsurf)

**Decision**: read the existing file (or treat as `{}` if absent), parse as JSON, set exactly one
key path (`mcpServers.landfall` or, for VS Code, `servers.landfall`) to the landfall entry, and
write back with the file's pre-existing key order preserved elsewhere and 2-space indentation
(matching the shape already used in this repo's now-superseded `.cursor/mcp.json` /
`.vscode/mcp.json`). No YAML/TOML library is needed anywhere — every direct-merge harness uses
JSON, and both harnesses that use TOML (Codex; there is no second TOML harness) are handled via
their own CLI instead of a TOML parser (see R1), so this feature adds **zero new npm
dependencies** — consistent with Principle I's "core-only engineering": a config-merge utility
is not infrastructure plumbing, it's a few dozen lines of `JSON.parse`/`JSON.stringify`.

**Idempotency & conflict safety**: before writing, check whether `mcpServers.landfall` (or
`servers.landfall`) already exists.
- Missing → write it, report "configured".
- Present and **byte-identical** to what we would write → report "already installed", no write.
- Present but **different** (e.g. a user's own differently-configured `landfall` entry, or a
  different command) → do **not** overwrite; report a conflict and leave it untouched. Silently
  clobbering a same-named entry a human already customized would violate the non-destructive
  merge requirement (FR-005) just as much as overwriting the whole file would.

**Uninstall safety**: only delete the key if it still matches exactly what `landfall install`
would write (the same conflict check, inverted). If the user has since hand-edited that entry,
uninstall reports "left in place — modified since install" rather than deleting something it no
longer recognizes as its own.

## R3. Open items flagged for verification during implementation

These were surfaced by research but could not be confirmed from documentation alone; each needs a
throwaway manual check against the real installed application before the corresponding adapter
ships, and is called out explicitly rather than assumed:

1. **`codex mcp remove`** — a `codex mcp add`/`codex mcp list` pair is documented; a matching
   `remove` subcommand is expected by convention but its exact name/flags were not confirmed live.
   If it doesn't exist, Codex uninstall falls back to a narrow, comment-preserving line-based
   removal of just the `[mcp_servers.landfall]` TOML block we know we wrote (not a general TOML
   parser) — recorded as a fallback, not the default plan.
2. **`code --add-mcp` idempotency** — documented as adding a server, not confirmed whether a
   second call with the same name overwrites cleanly, errors, or duplicates. Treated defensively:
   detect an existing `servers.landfall` first (R2's check) and skip the CLI call entirely when
   already installed, so this ambiguity never gets exercised in the happy path.
3. **Cursor's config path/schema** — corroborated only by third-party guides, not a fetched
   primary doc. Verified by the contract test in Phase 1 running against a real Cursor install
   before this adapter is trusted in the default (non-`--dry-run`) path.
4. **Windsurf's docs move** — `docs.windsurf.com` now redirects into Devin/Cognition's docs
   post-acquisition; the config path is corroborated there but the product's ownership just
   changed, so this is the adapter most likely to drift and is the one most worth re-checking if
   a bug report ever comes in.

None of these block Phase 1 design — each has a safe, non-destructive default (skip / report /
leave untouched) if the optimistic path turns out to be wrong.

**Verified live during implementation (T041), against the real `claude` CLI (v. installed on the
implementer's machine, 2026-08-03)** — `codex`/`code`/`cursor` were not installed on that machine,
so items 1, 2, and 3 above remain open for whoever next touches those adapters with the real app
available:

- `claude mcp add-json <name> '<json>' --scope user` writes exactly `{type, command, args}` under
  a top-level `mcpServers.<name>` key in `~/.claude.json` — byte-for-byte the shape `research.md`
  R1 assumed and `claude-code.mjs`'s `ENTRY` constant already matches.
- Calling `add-json` a second time with the **same name** (regardless of whether the JSON content
  matches) fails with exit code 1 and `"MCP server <name> already exists in user config"` — Claude
  Code itself refuses to silently overwrite. This never fires in practice for our adapter (it only
  calls `add-json` after its own file-read already found the key absent), but it's a confirmed
  second line of defense if that read-then-write ever raced with something else.
- `claude mcp remove <name> --scope user` cleanly deletes just that key and leaves the rest of
  `~/.claude.json` untouched (confirmed by diffing the file before/after on a real, populated
  50KB config) — exactly the `applyUninstall`/`planUninstall` behavior this feature's `json-merge`
  core already implements independently for the four direct-JSON harnesses.

## R4. Interactive multi-select prompt

**Decision**: hand-roll a minimal `readline`-based checklist prompt in `libs/edge-bridge`, no new
dependency. This is a terminal UI nicety, not infrastructure plumbing (Principle I's buy-over-build
mandate targets identity/messaging/workflow/secrets-shaped capabilities, not a same-process CLI
prompt), and it matches this library's existing convention of a near-zero dependency footprint
(today: only `socket.io-client`) and Node's built-in test runner rather than pulling in a test
framework.

**Alternatives considered**: `@clack/prompts` / `prompts` (both fine, well-maintained libraries)
— rejected only because a ~30-line readline checklist is simpler than adding a dependency for
this one prompt, not because either library is a bad choice; revisit if the CLI grows more
interactive surfaces later.

## R5. Detecting `landfall` itself is resolvable

All six adapters point the registration at bare `landfall` (not an absolute path to
`bin/landfall.mjs`), matching the existing "any other MCP client" documentation and this feature's
premise that it runs from a globally-installed CLI, not a repo checkout. `landfall install` warns
(non-fatally, per harness) if `landfall` is not itself resolvable on PATH at install time, since a
harness registered with a command that later resolves to nothing is a silent dead end otherwise —
this is the FR-002 edge case ("executable not resolvable in the environment that harness will
launch it from") surfaced as early as possible instead of only discovered when the harness first
tries to start the server.
