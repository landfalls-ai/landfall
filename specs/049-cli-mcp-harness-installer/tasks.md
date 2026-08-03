---

description: "Task list for CLI-Driven MCP Harness Installer"
---

# Tasks: CLI-Driven MCP Harness Installer

**Input**: Design documents from `/specs/049-cli-mcp-harness-installer/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/cli.md, quickstart.md

**Tests**: Included — Constitution Principle VII requires test-backed delivery, and quickstart.md
specifies the exact test strategy (temp-HOME fixtures, stub `claude`/`codex` on PATH).

**Organization**: Tasks are grouped by user story (spec.md priorities P1/P2/P3) so each story is
independently implementable and testable.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no unmet dependency)
- **[Story]**: US1 / US2 / US3, per spec.md
- File paths are exact and relative to the repo root

---

## Phase 1: Setup

- [X] T001 [P] Create shared test fixtures in `libs/edge-bridge/test/install/helpers.mjs`: a
      temp-directory sandbox that redirects `HOME`/`APPDATA`/`XDG_CONFIG_HOME` for the duration of
      a test, plus a helper that drops fake `claude`/`codex` executables onto a temp `PATH`
      directory and records each invocation's argv (quickstart.md §"Validating this feature").

---

## Phase 2: Foundational (Blocking Prerequisites)

**⚠️ CRITICAL**: No user story task may begin until this phase is complete.

- [X] T002 [P] Implement the non-destructive JSON merge + idempotency/conflict check in
      `libs/edge-bridge/src/install/json-merge.mjs`: given a config file path, a dotted key path
      (e.g. `mcpServers.landfall` or `servers.landfall`), and the landfall entry value, return one
      of `write` (key absent) / `already-installed` (key present, byte-identical) / `conflict`
      (key present, differs) — never write on the latter two (research.md R2). Also export the
      inverse check used by uninstall (data-model.md state transitions).
- [X] T003 [P] Implement the `AdapterOutcome` status vocabulary and Installation Report line
      formatter in `libs/edge-bridge/src/install/report.mjs`, producing exactly the
      `<display-name>: <status>[ — <detail>][ (<config-path>)]` shape and fixed harness order
      defined in `contracts/cli.md`.
- [X] T004 [P] Implement a minimal `readline`-based multi-select checklist prompt in
      `libs/edge-bridge/src/install/prompt.mjs` — all detected harnesses pre-checked, toggle by
      key, confirm to proceed; accepts a `skipPrompt` flag (for `--yes`) that returns "all
      selected" without touching the terminal (research.md R4).
- [X] T005 Define the `HarnessDescriptor` registry shape and an empty registry in
      `libs/edge-bridge/src/install/harnesses.mjs` (six entries: `id`, `displayName`, `detect()`,
      `install()`, `uninstall()` — data-model.md). Depends on T002-T004 existing so per-harness
      adapters (below) have real modules to import against.
- [X] T006 Wire `install` and `uninstall` subcommands into `libs/edge-bridge/bin/landfall.mjs`'s
      existing command dispatch: parse `--yes`, `--only <ids>`, `--dry-run` (install only); run
      the FR-001/FR-009 login gate (reuse `login`/`getCachedAccessToken` from `src/auth.mjs`
      unchanged) before any harness is touched for `install`; leave the handler bodies calling
      into `harnesses.mjs` (T005) and `report.mjs` (T003) as stubs to be filled by each story.
      Depends on T003-T005.

**Checkpoint**: shared merge logic, report formatting, prompt, registry shape, and command
skeleton exist — user story work can begin.

---

## Phase 3: User Story 1 - Zero-touch setup for a detected harness (Priority: P1) 🎯 MVP

**Goal**: `landfall install` works end-to-end for at least one harness: gate on sign-in, detect
what's on the machine, let the user confirm/select, write the native global registration, report
the outcome.

**Independent Test**: on a machine with exactly one supported harness installed and no prior
landfall registration, run `landfall install`, select it, verify a `landfall` MCP entry now exists
pointing at the installed binary.

### Tests for User Story 1

- [X] T007 [P] [US1] Contract test for `landfall install`'s argv/exit-code/output shape (per
      `contracts/cli.md`) in `libs/edge-bridge/test/install/install-cli.test.mjs`.
- [X] T008 [P] [US1] Integration test: one harness (Cursor fixture) present, run install, select
      it, assert `mcpServers.landfall` is written and every other key in the fixture file is
      unchanged, in `libs/edge-bridge/test/install/us1-single-harness.test.mjs`.
- [X] T009 [P] [US1] Integration test: no supported harness detected → report says so, zero files
      touched anywhere, in `libs/edge-bridge/test/install/us1-none-detected.test.mjs`.
- [X] T010 [P] [US1] Integration test: no cached session → the login flow is triggered (mocked)
      before any harness is presented for selection, in
      `libs/edge-bridge/test/install/us1-login-gate.test.mjs`.

### Implementation for User Story 1

- [X] T011 [P] [US1] Implement the Claude Code adapter's `detect()` (`claude` resolvable on PATH)
      and `install()` (shell out to `claude mcp add-json landfall
      '{"type":"stdio","command":"landfall","args":["serve"]}' --scope user`) in
      `libs/edge-bridge/src/install/harnesses/claude-code.mjs`.
- [X] T012 [P] [US1] Implement the Codex CLI adapter's `detect()` (`codex` resolvable on PATH) and
      `install()` (shell out to `codex mcp add landfall -- landfall serve`) in
      `libs/edge-bridge/src/install/harnesses/codex.mjs`.
- [X] T013 [P] [US1] Implement the VS Code adapter's `detect()` (`code` resolvable on PATH, else
      app-bundle presence) and `install()` (prefer `code --add-mcp
      '{"name":"landfall","command":"landfall","args":["serve"]}'`; if `code` isn't on PATH, fall
      back to the T002 JSON merge against the user-profile `mcp.json`'s `servers.landfall` key —
      note the `servers` vs `mcpServers` key-name asymmetry from research.md R1) in
      `libs/edge-bridge/src/install/harnesses/vscode.mjs`.
- [X] T014 [P] [US1] Implement the Cursor adapter's `detect()` (app-bundle presence, else
      `~/.cursor/` exists) and `install()` (T002 JSON merge into the global `~/.cursor/mcp.json`'s
      `mcpServers.landfall` key) in `libs/edge-bridge/src/install/harnesses/cursor.mjs`.
- [X] T015 [P] [US1] Implement the Claude Desktop adapter's `detect()` (app-bundle presence,
      macOS/Windows only) and `install()` (T002 JSON merge into `claude_desktop_config.json`'s
      `mcpServers.landfall` key) in `libs/edge-bridge/src/install/harnesses/claude-desktop.mjs`.
- [X] T016 [P] [US1] Implement the Windsurf adapter's `detect()` (app-bundle presence, else
      `~/.codeium/windsurf/` exists) and `install()` (T002 JSON merge into
      `~/.codeium/windsurf/mcp_config.json`'s `mcpServers.landfall` key, creating the file if
      absent) in `libs/edge-bridge/src/install/harnesses/windsurf.mjs`.
- [X] T017 [US1] Register all six adapters (T011-T016) in
      `libs/edge-bridge/src/install/harnesses.mjs`, in the fixed order from `contracts/cli.md`
      (Claude Code, Cursor, VS Code, Codex CLI, Claude Desktop, Windsurf).
- [X] T018 [US1] Implement the `landfall install` flow body in `libs/edge-bridge/bin/landfall.mjs`
      (the T006 stub): detect via the registry (T017), print the detected set, prompt for
      selection (T004) unless `--yes`, call `install()` on each selected harness, print the report
      (T003), set the exit code per `contracts/cli.md`.
- [X] T019 [US1] Add the FR-002/research.md-R5 non-fatal warning: if `landfall` itself is not
      resolvable on PATH at install time, surface that once in `landfall install`'s output instead
      of silently registering a dead command, in `libs/edge-bridge/bin/landfall.mjs`.

**Checkpoint**: `landfall install` is fully functional and independently testable for US1.

---

## Phase 4: User Story 2 - Safe to re-run, safe to remove (Priority: P2)

**Goal**: re-running `landfall install` never duplicates an entry, and `landfall uninstall`
cleanly removes exactly what was added, per harness.

**Independent Test**: run `landfall install` twice for the same harness (second run reports
`already-installed`, file unchanged); then `landfall uninstall` and confirm the file returns to
its pre-install state.

### Tests for User Story 2

- [X] T020 [P] [US2] Contract test for `landfall uninstall`'s argv/exit-code/output shape in
      `libs/edge-bridge/test/install/uninstall-cli.test.mjs`.
- [X] T021 [P] [US2] Idempotency test: run `install()` twice against the same fixture, assert the
      second run reports `already-installed` and the file is byte-identical to after the first
      run, in `libs/edge-bridge/test/install/us2-idempotent.test.mjs`.
- [X] T022 [P] [US2] Conflict test: seed a fixture where the landfall key already holds a
      *different* value, assert `install()` reports `conflict` and never overwrites it, in
      `libs/edge-bridge/test/install/us2-conflict.test.mjs`.
- [X] T023 [P] [US2] Uninstall round-trip test: install, add an unrelated MCP server entry by
      hand, uninstall, assert the landfall entry is gone and the unrelated entry (and every other
      setting) is untouched, in `libs/edge-bridge/test/install/us2-uninstall.test.mjs`.
- [X] T024 [P] [US2] Left-in-place test: install, hand-edit the landfall entry to something else,
      uninstall, assert status `left-in-place` and the hand-edit survives, in
      `libs/edge-bridge/test/install/us2-left-in-place.test.mjs`.

### Implementation for User Story 2

- [X] T025 [P] [US2] Implement `uninstall()` for Claude Code (shell out to `claude mcp remove
      landfall --scope user`) in `libs/edge-bridge/src/install/harnesses/claude-code.mjs`.
- [X] T026 [P] [US2] Implement `uninstall()` for Codex CLI: attempt `codex mcp remove landfall`
      first; if that subcommand errors as unrecognized (research.md R3 — unconfirmed), fall back
      to removing only the exact `[mcp_servers.landfall]` TOML block landfall itself would have
      produced, never a general TOML rewrite, in
      `libs/edge-bridge/src/install/harnesses/codex.mjs`.
- [X] T027 [P] [US2] Implement `uninstall()` for VS Code: no CLI remove flag is documented
      (research.md R3), so directly edit the user-profile `mcp.json`, removing `servers.landfall`
      only via the T002 remove-if-matches check, in
      `libs/edge-bridge/src/install/harnesses/vscode.mjs`.
- [X] T028 [P] [US2] Implement `uninstall()` for Cursor (T002 remove-if-matches against
      `mcpServers.landfall`) in `libs/edge-bridge/src/install/harnesses/cursor.mjs`.
- [X] T029 [P] [US2] Implement `uninstall()` for Claude Desktop (T002 remove-if-matches) in
      `libs/edge-bridge/src/install/harnesses/claude-desktop.mjs`.
- [X] T030 [P] [US2] Implement `uninstall()` for Windsurf (T002 remove-if-matches) in
      `libs/edge-bridge/src/install/harnesses/windsurf.mjs`.
- [X] T031 [US2] Implement the `landfall uninstall` flow body in `libs/edge-bridge/bin/landfall.mjs`
      (the T006 stub): detect only harnesses that currently have a landfall entry (not "every
      detected harness" — contracts/cli.md), call `uninstall()` on each selected harness, print
      the report, set the exit code.
- [X] T032 [US2] Extend `json-merge.mjs` (T002) so install-time and uninstall-time comparisons
      share one implementation of "is this landfall's own entry" — both stories must agree on the
      same answer for the same file, by construction rather than by convention.

**Checkpoint**: US1 and US2 both independently functional; re-running and removing are both safe.

---

## Phase 5: User Story 3 - Choosing which harnesses to configure (Priority: P3)

**Goal**: a user with several harnesses installed can select a subset; unselected harnesses are
provably untouched.

**Independent Test**: two harnesses detected, decline one and accept the other, verify only the
accepted harness's configuration changed.

### Tests for User Story 3

- [X] T033 [P] [US3] Selective-install test: two harnesses detected (e.g. Cursor + Claude
      Desktop fixtures), decline one in the prompt, accept the other, assert only the accepted
      harness's file changed and the declined one is byte-identical to before, in
      `libs/edge-bridge/test/install/us3-selective.test.mjs`.
- [X] T034 [P] [US3] `--only <id>` test: restrict to one named harness id among several detected;
      assert the others are neither prompted for nor touched; an unknown id exits 2 (usage error)
      per `contracts/cli.md`, in `libs/edge-bridge/test/install/us3-only-flag.test.mjs`.
- [X] T035 [P] [US3] `--yes` test: every detected harness is configured with no prompt interaction
      at all, in `libs/edge-bridge/test/install/us3-yes-flag.test.mjs`.

### Implementation for User Story 3

- [X] T036 [US3] Extend the prompt (T004) and the `landfall install` flow (T018) so `--only`
      filters the candidate set *before* the prompt is shown, and so declining a pre-checked
      harness in the multi-select genuinely skips its `install()` call, in
      `libs/edge-bridge/src/install/prompt.mjs` and `libs/edge-bridge/bin/landfall.mjs`.

**Checkpoint**: all three user stories independently functional.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [X] T037 [P] Delete the PR #257 repo-local wiring per FR-010: `.claude-plugin/marketplace.json`,
      `.claude/settings.json`, `.cursor/mcp.json`, `.vscode/mcp.json`, `.codex/config.toml`,
      `libs/edge-bridge/.claude-plugin/plugin.json`.
- [X] T038 [P] Revert `.gitignore`'s `!.vscode/mcp.json` carve-out back to plain `.vscode/*` (no
      exception needed once `.vscode/mcp.json` no longer exists in the repo).
- [X] T039 [P] Replace the "Zero-config: auto-registered per harness from this checkout" section
      of `libs/edge-bridge/README.md` with `landfall install` / `landfall uninstall` usage
      instructions (quickstart.md), keeping the existing "any other MCP client" manual-snippet
      fallback section intact per FR-011.
- [X] T040 Run `pnpm nx run edge-bridge:test` (the existing `node --test
      'libs/edge-bridge/test/**/*.test.mjs'` target, which already globs the new `test/install/`
      directory) and confirm every new and existing test passes.
- [X] T041 Manually walk `quickstart.md` against at least one real installed harness per adapter
      family (one CLI-driven: Claude Code or Codex; one JSON-merge: Cursor, VS Code, Claude
      Desktop, or Windsurf) to close research.md R3's open verification items (`codex mcp remove`
      existence, `code --add-mcp` re-run behavior, Cursor's config path/schema), and update
      research.md R3 with the confirmed findings.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: no dependencies.
- **Foundational (Phase 2)**: depends on Setup; blocks every user story.
- **User Stories (Phase 3-5)**: all depend on Foundational; may proceed in priority order or in
  parallel by harness/story once staffed. US2 and US3 each build directly on US1's per-harness
  adapter files (same files, additive methods) — they are independently *testable* but not
  independently *mergeable* before US1's adapters exist.
- **Polish (Phase 6)**: depends on all three user stories being complete (T037-T039 in particular
  must not land before `landfall install`/`uninstall` are the *working* replacement, or the repo
  is left with no MCP wiring for anyone in the interim).

### User Story Dependencies

- **US1 (P1)**: depends only on Foundational.
- **US2 (P2)**: depends on Foundational; its adapter tasks (T025-T030) each depend on the matching
  US1 adapter file existing (T011-T016) since they add a sibling method to the same file, but its
  tests and its `uninstall` flow are independently verifiable once US1 ships.
- **US3 (P3)**: depends on Foundational and on US1's prompt/flow (T004, T018) existing to extend.

### Within Each User Story

- Tests are written first and must fail before the corresponding implementation task lands.
- Per-harness adapters (parallel, distinct files) before the registry wiring/flow task that
  imports all of them.

### Parallel Opportunities

- T002, T003, T004 (Foundational) — distinct files, no cross-dependency among them.
- T011-T016 (US1 adapters) — six distinct files, all depend only on T002 (already done).
- T025-T030 (US2 `uninstall()` additions) — six distinct files, parallel to each other.
- T037, T038, T039 (Polish) — distinct files/concerns.

---

## Parallel Example: User Story 1

```bash
# All six adapters can be built together once Foundational is done:
Task: "Implement Claude Code adapter in libs/edge-bridge/src/install/harnesses/claude-code.mjs"
Task: "Implement Codex CLI adapter in libs/edge-bridge/src/install/harnesses/codex.mjs"
Task: "Implement VS Code adapter in libs/edge-bridge/src/install/harnesses/vscode.mjs"
Task: "Implement Cursor adapter in libs/edge-bridge/src/install/harnesses/cursor.mjs"
Task: "Implement Claude Desktop adapter in libs/edge-bridge/src/install/harnesses/claude-desktop.mjs"
Task: "Implement Windsurf adapter in libs/edge-bridge/src/install/harnesses/windsurf.mjs"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Phase 1 (Setup) → Phase 2 (Foundational) → Phase 3 (US1).
2. Stop and validate: `landfall install` works end-to-end for at least one real harness on a real
   machine.
3. Do **not** run Phase 6's file-deletion tasks (T037-T039) yet — the repo still needs a working
   MCP wiring path for other contributors until uninstall (US2) also exists, since deleting the
   old wiring first and shipping only `install` with no `uninstall` leaves no way back for anyone
   who installs into the wrong harness by mistake.

### Incremental Delivery

1. Setup + Foundational → foundation ready.
2. US1 → validate on a real machine → this is the MVP.
3. US2 → validate idempotency/uninstall → safe to recommend broadly now.
4. US3 → validate selective install → full spec coverage.
5. Polish (T037-T041) → remove the old repo-local wiring and update docs, only now that its
   replacement is complete and tested.

## Notes

- [P] tasks touch different files and have no unmet dependency within their phase.
- Every JSON-writing adapter shares one merge/idempotency/conflict implementation (T002) rather
  than reimplementing the check six times — this is what makes SC-002/SC-003 provable by a single
  well-tested module instead of six similar-but-subtly-different ones.
- Avoid: hand-writing another harness's internal config format when that harness offers its own
  CLI (research.md R1) — always prefer the shell-out adapter in that case.
