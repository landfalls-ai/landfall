> # ⛔ SUPERSEDED BY FEATURE 050 AND THE GO REWRITE — DO NOT IMPLEMENT THIS
>
> **Everything this spec installs, wires and ships no longer exists.** It targets
> `libs/edge-bridge/bin/landfall.mjs`, a Node/TypeScript CLI inside this monorepo.
> That directory is gone, and so is the language it was written in.
>
> **What replaced it, in two steps.**
>
> 1. `specs/050-extract-cli-homebrew/` moved the CLI out of the private monorepo
>    into the public `landfalls-ai/landfall-cli`, because a `brew install`-able
>    artifact cannot live in a repo nobody can read. 050's own text already calls
>    this feature "now-superseded."
> 2. `specs/20260822-golang-cli-rewrite/` rewrote it in **Go** (Cobra + Viper).
>    The TypeScript implementation was deleted outright in `5e698b4`; Go has been
>    the only implementation since `5ac3f55`. Constitution v1.5.0 widened the Go
>    carve-out to cover exactly this case.
>
> **What this means for anyone reading 049 for guidance.** `landfall install`,
> `landfall login` and `landfall uninstall` are real, shipped commands — but they
> are Go source in another repository, reached here through the
> `external/landfall-cli` submodule, and nothing in them is importable from this
> monorepo. Verify their behavior against the submodule at its pinned commit or a
> running binary, never against this document. A change to them is a separate PR
> in `landfalls-ai/landfall-cli`, sequenced after whatever monorepo change it
> depends on lands in `dev`.
>
> The spec below is kept unchanged as a point-in-time record of what was specified
> and built, per the repo's rule that per-feature artifacts are history.

---

# Feature Specification: CLI-Driven MCP Harness Installer

**Feature Branch**: `049-cli-mcp-harness-installer`
**Created**: 2026-08-03
**Status**: Draft
**Input**: User description: "CLI-driven MCP harness installer for the landfall Edge Bridge. Replace the repo-local, checked-in auto-wiring shipped in PR #257 (.claude-plugin/marketplace.json, .claude/settings.json, .cursor/mcp.json, .vscode/mcp.json, .codex/config.toml — currently the only way the landfall MCP server gets registered, and it only works because those files hardcode a path inside one specific monorepo checkout) with a `landfall install` command on the real, globally-installable `landfall` CLI (libs/edge-bridge/bin/landfall.mjs). `landfall install` should require/trigger `landfall login` first, detect which supported MCP-capable coding-agent harnesses (Claude Code, Cursor, VS Code, Codex CLI, Claude Desktop, Windsurf) are installed on the current machine, let the user choose which detected harnesses to wire up, write each harness's native global MCP registration pointing at the installed `landfall` binary (merging non-destructively), be idempotent, and ship a `landfall uninstall` counterpart. The PR #257 repo-local wiring is removed entirely as part of this feature; the README's manual snippet stays as the fallback for unsupported clients."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Zero-touch setup for a detected harness (Priority: P1)

A Landfall member sets up a new machine (or is trying Landfall for the first time), installs the `landfall` CLI, and runs `landfall install`. They sign in when prompted, see which of their coding agents were found on the machine, choose which ones to wire up, and their agent can immediately join a war room — without manually opening or editing any configuration file.

**Why this priority**: This is the entire value proposition of the feature and the direct replacement for the repo-pinned wiring it removes. Without this, there is no working installer at all.

**Independent Test**: On a machine with exactly one supported harness installed and no prior landfall registration, run `landfall install`, select that harness, and verify the harness now has a `landfall` MCP server entry pointing at the installed binary and is able to launch it.

**Acceptance Scenarios**:

1. **Given** a machine with Cursor installed and no existing landfall registration, **When** the user runs `landfall install` and selects Cursor, **Then** Cursor's global configuration gains a `landfall` MCP server entry pointing at the `landfall` executable, and no other Cursor settings change.
2. **Given** a machine with none of the supported harnesses installed, **When** the user runs `landfall install`, **Then** the command reports that no supported harnesses were detected and makes no configuration changes anywhere.
3. **Given** a user who is not currently signed in, **When** they run `landfall install`, **Then** they are guided through sign-in (the existing `landfall login` flow) before any harness is presented for selection.

---

### User Story 2 - Safe to re-run, safe to remove (Priority: P2)

A Landfall member who already ran the installer wants to re-run it later (for example, after installing a new coding agent) without breaking their existing setup, and wants a clean way to fully undo the integration if they no longer want it.

**Why this priority**: The installer mutates configuration outside any single repo, on the user's own machine. Without idempotency and a reliable way back out, people will be reluctant to run it at all, which undermines the "zero-touch" promise of User Story 1.

**Independent Test**: Run `landfall install` twice in a row for the same harness and confirm the configuration is byte-for-byte unchanged after the second run (other than the reported outcome); then run `landfall uninstall` and confirm the harness's configuration returns to its pre-install state.

**Acceptance Scenarios**:

1. **Given** a harness already configured by a prior `landfall install` run, **When** the user runs `landfall install` again and selects that harness, **Then** the command reports it is already installed and makes no further changes to that harness's configuration.
2. **Given** a harness configured by `landfall install`, **When** the user runs `landfall uninstall`, **Then** the landfall entry is removed from that harness's configuration and every other setting in that file is left exactly as it was.
3. **Given** a harness configured by `landfall install` where the user has since added other, unrelated MCP servers to the same configuration, **When** the user runs `landfall uninstall`, **Then** only the landfall entry is removed and the unrelated entries remain untouched.

---

### User Story 3 - Choosing which harnesses to configure (Priority: P3)

A Landfall member with several coding agents installed wants to configure only the ones they actually use for incident response, so unrelated tools on their machine are never modified without explicit say-so.

**Why this priority**: Rounds out user control and trust in the tool. The feature is still valuable for at least one harness without this (P1 covers the core case); this story adds precision for people with multiple agents installed.

**Independent Test**: On a machine with two supported harnesses installed, run `landfall install`, decline one and accept the other, then verify only the accepted harness's configuration changed.

**Acceptance Scenarios**:

1. **Given** two supported harnesses detected on the machine, **When** the user selects only one during `landfall install`, **Then** only the selected harness's configuration is modified.
2. **Given** a detected harness the user does not select, **When** `landfall install` completes, **Then** that harness's configuration is left completely unmodified.

---

### Edge Cases

- What happens when a detected harness's existing configuration is malformed/unparseable? The system MUST NOT attempt to write to it; it reports the problem for that harness and leaves the file untouched, while still processing other selected harnesses.
- What happens when the user lacks permission to write to a harness's configuration location? The system reports the failure for that harness specifically, without aborting the rest of the run.
- What happens when the user runs `landfall install` while signed in with an expired/stale credential? The existing expired-credential guidance (re-login) is triggered before harness selection, consistent with how `serve`/`join` already handle this.
- What happens when a harness is detected but the `landfall` executable is not resolvable in the environment that harness will actually launch it from (for example, a GUI app with a different PATH than the shell)? This is a known limitation surfaced to the user rather than silently producing a broken registration.
- What happens if a user runs `landfall uninstall` for a harness landfall never configured? It is reported as "not installed" — no error, no changes.
- What happens when a harness has different native configuration locations depending on the operating system? The system uses the correct location for the current OS and reports which location it used.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST provide a `landfall install` command that requires an authenticated session, triggering the existing `landfall login` flow first if the user is not already signed in.
- **FR-002**: System MUST detect, on the local machine, which of the following harnesses are present: Claude Code, Cursor, VS Code (Copilot agent mode), Codex CLI, Claude Desktop, and Windsurf — using each harness's own installation signal, not an assumption that all are present.
- **FR-003**: System MUST present the user with exactly which harnesses were detected and let the user choose which of the detected harnesses to configure; harnesses are never configured without being explicitly selected.
- **FR-004**: For each harness the user selects, system MUST write that harness's native, machine-global MCP server registration for `landfall`, pointing at the installed `landfall` executable with the `serve` command.
- **FR-005**: System MUST merge its registration into each harness's existing configuration non-destructively, preserving every other setting and every other MCP server entry already present.
- **FR-006**: System MUST be idempotent per harness: running `landfall install` again against a harness it already configured MUST recognize the existing registration and report "already installed" rather than creating a duplicate or second entry.
- **FR-007**: System MUST provide a `landfall uninstall` command (or equivalent flag) that removes exactly the registration entries `landfall install` previously added, per harness, without disturbing any other configuration in that harness's file.
- **FR-008**: System MUST report a clear, per-harness outcome for every run: not detected, detected & configured, detected & skipped by user choice, already installed, or failed (with reason).
- **FR-009**: System MUST NOT write any harness configuration before authentication succeeds.
- **FR-010**: The repository's previous checked-in per-repo MCP wiring for these harnesses (the marketplace/plugin/settings files and per-tool config files shipped in PR #257) MUST be removed, since `landfall install` becomes the sole supported path for configuring these harnesses.
- **FR-011**: The manual configuration snippet already documented for "any other MCP client" MUST remain as the fallback for any MCP-capable tool not covered by `landfall install`.
- **FR-012**: When a targeted harness's existing configuration cannot be parsed, system MUST refuse to modify that file and report an explicit, specific error rather than overwriting or corrupting it.
- **FR-013**: System MUST NOT require a user to manually locate or hand-edit any configuration file for a supported harness, for either installing or uninstalling.

### Key Entities

- **Harness**: A supported coding-agent application capable of running MCP servers (Claude Code, Cursor, VS Code, Codex CLI, Claude Desktop, Windsurf). Each has a detection signal, a native global configuration location, and a native registration format.
- **Landfall Registration Entry**: The specific entry `landfall install` writes into a harness's configuration; identifiable as landfall's own, distinct from any other entry the user or another tool added, so the CLI can recognize prior work for idempotency and remove exactly its own entry on uninstall.
- **Installation Report**: The per-run, per-harness summary shown to the user (not detected / configured / skipped / already installed / failed) that lets them understand the outcome without inspecting any configuration file.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A signed-in user with at least one supported coding agent installed can get that agent connected to Landfall in under 2 minutes, without opening or editing any configuration file by hand.
- **SC-002**: Running the installer twice back-to-back for the same harness never produces more than one landfall entry in that harness's configuration.
- **SC-003**: Every unrelated setting in a harness's configuration is unchanged after install and after a subsequent uninstall, verified by comparing the file's other entries before and after each operation.
- **SC-004**: 100% of per-harness installation outcomes are visible directly in the command's own output, with no need to open any configuration file to find out what happened.
- **SC-005**: A user can remove the integration from a harness entirely, in one command, with no manual file editing.

## Assumptions

- The `landfall` CLI is already installed globally (for example, via a package manager) and resolvable before `landfall install` is run; this command does not install the CLI itself.
- Harness detection relies on signals available without elevated privileges (such as the presence of the harness's own configuration directory or a resolvable executable) and may occasionally miss a harness installed in a nonstandard location — acceptable given the manual fallback documented for undetected or unsupported clients.
- The six named harnesses (Claude Code, Cursor, VS Code with Copilot agent mode, Codex CLI, Claude Desktop, Windsurf) are the complete initial scope; any other MCP client continues to rely on the existing manual configuration snippet.
- This feature supports the same operating systems the `landfall` CLI already runs on (macOS, Linux, Windows), with per-OS awareness of each harness's native configuration location.
- Removing the previously-shipped repo-local wiring (PR #257) is in scope and not treated as a breaking change requiring a deprecation window, since the CLI installer is its direct, immediate successor and this is a pre-GA developer-facing surface, not a customer-facing one.
- Authentication reuses the existing `landfall login` OAuth 2.1 + PKCE flow; this feature introduces no new credential type.
