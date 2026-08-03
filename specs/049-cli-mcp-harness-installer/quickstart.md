# Quickstart: CLI-Driven MCP Harness Installer

## For a Landfall member setting up a new machine

```
npm install -g @landfall/edge-bridge      # or however the CLI is distributed once published
landfall login                            # OAuth 2.1 + PKCE, caches your session
landfall install                          # detects installed coding agents, lets you pick which to wire up
```

Expected output shape (example — actual detection depends on what's installed):

```
Claude Code: configured (~/.claude.json)
Cursor: configured (~/.cursor/mcp.json)
VS Code: not-detected
Codex CLI: configured (~/.codex/config.toml)
Claude Desktop: not-detected
Windsurf: not-detected
```

Open any of the configured harnesses — `landfall` is already available as an MCP server with no
further edits. Join a war room with a share link, or `landfall login` + a plain incident URL if
you're an org member (see `libs/edge-bridge/README.md`).

## Re-running safely

```
landfall install
```

Harnesses already configured report `already-installed` and are left untouched. Newly-installed
harnesses (e.g. you just installed Cursor since the last run) are offered for selection as usual.

## Removing the integration

```
landfall uninstall
```

Only removes the `landfall` entry landfall itself added, from harnesses where it still matches
what was written; every other setting in each file is left exactly as it was found.

## Non-interactive / scripted setup

```
landfall install --yes
```

Configures every detected harness without prompting — useful for a scripted onboarding step, not
the default interactive path.

## Validating this feature (for whoever implements/reviews it)

1. Unit tests point `HOME`/`APPDATA`/`XDG_CONFIG_HOME` at a temp directory per test and seed
   fixture "already has other stuff in it" config files for each direct-JSON harness (Cursor,
   Claude Desktop, Windsurf, and the VS Code fallback path) — assert the landfall entry appears
   and every other key is byte-identical before/after (SC-003).
2. Idempotency test: run `install()` twice against the same fixture, assert the second run reports
   `already-installed` and the file is unchanged (SC-002).
3. Conflict test: seed a fixture where `mcpServers.landfall` already exists with a *different*
   command, assert `install()` reports `conflict` and does not overwrite it.
4. Uninstall test: install, hand-edit the entry to something else, uninstall, assert
   `left-in-place` and the hand-edit survives.
5. Claude Code / Codex adapters: since these shell out to `claude`/`codex`, tests use a fake
   `PATH` entry providing a stub `claude`/`codex` script recording its invocation, rather than
   requiring the real applications in CI.
6. Detection tests for each harness run against a temp `HOME` with/without the relevant
   marker (config dir, or a stub executable on `PATH`) to prove `detect()` doesn't false-positive
   on an unrelated empty temp directory.
