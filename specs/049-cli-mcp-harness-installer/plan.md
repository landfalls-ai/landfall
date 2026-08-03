# Implementation Plan: CLI-Driven MCP Harness Installer

**Branch**: `049-cli-mcp-harness-installer` | **Date**: 2026-08-03 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/049-cli-mcp-harness-installer/spec.md`

## Summary

Replace the repo-pinned, checked-in MCP wiring from PR #257 with two new subcommands on the real,
globally-installable `landfall` CLI: `landfall install` (sign in if needed, detect which of six
supported coding-agent harnesses are present on the machine, let the user pick which to wire up,
and write each harness's *own* global registration — via that harness's CLI where one exists,
Claude Code and Codex, or a non-destructive JSON merge where none does — pointing at the installed
`landfall` binary) and `landfall uninstall` (removes exactly what was added, per harness, and only
if it still matches). No new dependency, no server-side change, no new credential type — the whole
feature is additive code in `libs/edge-bridge` plus deletion of the five now-superseded repo-root
config files and the `.claude-plugin`/`.gitignore` carve-outs PR #257 introduced.

## Technical Context

**Language/Version**: Node.js (ESM `.mjs`), Node ≥22 — matches the repo root `engines` field and
the existing `libs/edge-bridge/bin/landfall.mjs`.
**Primary Dependencies**: none new. Node built-ins only (`node:fs/promises`, `node:path`,
`node:os`, `node:child_process`, `node:readline`); reuses the existing `src/auth.mjs`
(`login`/`getCachedAccessToken`) unchanged. See research.md R1/R2/R4 for why no TOML or prompt
library is added.
**Storage**: N/A — reads/writes each harness's own native, machine-global config file; Landfall
persists no separate installer state (research.md R2 — idempotency is computed by re-reading each
harness's file, not by a landfall-owned manifest that could drift from reality).
**Testing**: Node's built-in test runner (`node --test`), matching `libs/edge-bridge`'s existing
`test/*.test.mjs` convention; per-test temp `HOME`/config-dir fixtures and a stub `claude`/`codex`
on `PATH` for the shell-out adapters (quickstart.md).
**Target Platform**: the developer's own machine — macOS, Linux, Windows. Claude Desktop's adapter
is macOS/Windows only (no official Linux build — research.md R1).
**Project Type**: CLI, extending the existing `libs/edge-bridge` library.
**Performance Goals**: not performance-sensitive; a full `landfall install` run across all six
harnesses is expected to complete in low single-digit seconds, dominated by two subprocess calls
(`claude`, `codex`), not I/O.
**Constraints**: no elevated/admin privileges required or requested; no network calls beyond the
existing `landfall login` OAuth flow; never writes to a harness config file it cannot safely parse
(FR-012); never embeds a credential into any harness's config (a harness's `landfall serve` entry
carries no token — authentication happens later, at join time, via the CLI's own cached session).
**Scale/Scope**: single user, single machine, six harnesses, two new CLI subcommands, plus removal
of five repo-root files and reversion of the `.gitignore`/README changes PR #257 made.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Assessment |
|---|---|
| I. Buy/Adopt Over Build | No infra-shaped capability is being built — this is a few adapters over the local filesystem and two other CLIs' own subcommands. Deliberately adds **zero** new dependencies (research.md R1/R2/R4 record why a TOML library and a prompt library were each considered and rejected in favor of using each harness's own CLI, or plain `JSON.parse`/`readline`). PASS. |
| II. Security & Multi-Tenant Isolation First | No tenant data, no server-side authz surface. Reuses the existing OAuth-backed `landfall login` cache as-is; introduces no new credential type or storage. A harness's registration entry never contains a token — auth is resolved later, per FR-009/R5. PASS. |
| III. Built for Scale & Statelessness | Not applicable: this is local machine tooling with no server component, not a service that could face multi-replica or load concerns. No exception requested — there is nothing here for the principle to govern. |
| IV. Event-Sourced Truth & Immutable Auditability | Not applicable: no incident timeline exists yet at the point this feature runs (it precedes joining any incident). No new event type, no migration. |
| V. Human-in-the-Loop for State-Changing Actions | Not applicable in the sense this principle targets (an agent proposing a production/tenant-state change) — this is the user's own explicit, local, interactive command on their own device. The spirit is honored anyway: FR-003 requires per-harness selection rather than a silent blanket install. |
| VI. Monorepo & Framework Discipline (NestJS) | Lives in the existing monorepo, inside the existing `libs/edge-bridge`. NestJS governs backend *services*; `edge-bridge` is already a plain Node CLI by established precedent (012/021/024), so this introduces no new deviation. PASS. |
| VII. Spec-Driven, Test-Backed Delivery | This plan + `research.md`/`data-model.md`/`contracts/cli.md`/`quickstart.md` + the forthcoming `tasks.md` satisfy the SDD lifecycle; `contracts/cli.md` is this feature's authoritative interface contract (a CLI has no OpenAPI/event schema to publish instead). PASS. |

No violations requiring justification — the Complexity Tracking table below is empty.

## Project Structure

### Documentation (this feature)

```text
specs/049-cli-mcp-harness-installer/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output
├── quickstart.md         # Phase 1 output
├── contracts/
│   └── cli.md             # Phase 1 output — the CLI argv/output contract
└── tasks.md              # Phase 2 output (/speckit-tasks — not created by this command)
```

### Source Code (repository root)

```text
libs/edge-bridge/
├── bin/
│   └── landfall.mjs           # EXTEND: add `install`/`uninstall` dispatch alongside existing commands
├── src/
│   ├── auth.mjs                # UNCHANGED — login()/getCachedAccessToken() reused as-is
│   └── install/                # NEW
│       ├── harnesses.mjs        # the six HarnessDescriptor entries (data-model.md)
│       ├── json-merge.mjs       # shared non-destructive merge + idempotency/conflict check (research.md R2)
│       ├── prompt.mjs           # minimal readline multi-select (research.md R4)
│       └── report.mjs           # Installation Report formatting (contracts/cli.md)
└── test/
    ├── edge-bridge.test.mjs     # UNCHANGED (existing)
    └── install/                 # NEW — per-adapter tests + shared merge-logic tests (quickstart.md)

# Removed as part of this feature (FR-010):
.claude-plugin/marketplace.json          # deleted
.claude/settings.json                    # deleted (contained only the plugin-enabling keys)
.cursor/mcp.json                         # deleted
.vscode/mcp.json                         # deleted
.codex/config.toml                       # deleted
libs/edge-bridge/.claude-plugin/plugin.json  # deleted

# Reverted as part of this feature:
.gitignore                               # remove the `!.vscode/mcp.json` carve-out added by PR #257
libs/edge-bridge/README.md               # replace the "Zero-config: auto-registered per harness
                                          # from this checkout" section with `landfall install` /
                                          # `landfall uninstall` instructions (FR-011 keeps the
                                          # existing manual-snippet fallback section as-is)
```

**Structure Decision**: single project — this is a pure extension of the existing
`libs/edge-bridge` CLI/library plus deletion of the repo-root files it supersedes. No new
app/library/service is created.

## Complexity Tracking

No Constitution Check violations — table intentionally empty.
