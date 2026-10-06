# Spike plan: a Landfall mod for Claude Code

**Branch**: `20261006-claude-code-mods` (monorepo), `claude-code-mod` (`landfalls-ai/landfall-cli`)
**Date**: 2026-10-06 | **Research**: [research.md](research.md) | **Results**: [verification.md](verification.md)

## Why a spike first

The question was whether mods can replace our hooks and make a live investigation feel more
seamless. The answer depends on two things no document settles: whether a mod can really draw room
news into an idle session within a second, and whether it can do so without a second delivery or a
turn the person did not ask for. So the spike builds the smallest mod that would answer both, and
measures it with the investigator-terminal harness against today's settings hooks on the same
Claude Code build and the same CLI binary.

This is not the full SDD cycle (no spec.md, no tasks.md, no senior review). If the operator wants
to ship it, the next step is `/speckit.specify` from research.md and verification.md, with the
items under "Owed before shipping" as its requirements.

## What was built

**`landfalls-ai/landfall-cli`, branch `claude-code-mod`** (Go, plus the mod in JavaScript):

| Path | What |
|---|---|
| `internal/cli/watch.go` | hidden `landfall watch [--host] [--tick-ms]`: the daemon's subscribe stream per room, peek + status line as one JSON line per change; exits with its parent |
| `internal/cli/status.go` | `StatusLine(ws)` split out of `RunStatus` so `watch` streams the same line; `landfall status` prints nothing under `LANDFALL_MOD` |
| `internal/cli/hookevents.go` | `modOwnsEvent`: stop, file-changed, user-prompt-submit do nothing under `LANDFALL_MOD` unless `--from-mod` |
| `internal/cli/hooksinstall.go` | the `--from-mod` flag |
| `plugins/claude-code/` | the mod: `register.js`, its manifest, five `claude plugin test` tests, README |

**Monorepo, this branch**:

| Path | What |
|---|---|
| `libs/diagnosis-agent/local-harness/terminal/index.ts` | `--mod=<dir>` (passes `--plugin-dir`), `--snap-ms=N`; a `LANDFALL_BIN` named `landfall` now leads the agent's PATH, so the settings hooks and status line run the same build as `serve` (before, a run with `LANDFALL_BIN` measured two builds at once) |
| `libs/diagnosis-agent/local-harness/terminal/tmux.ts` | snapshot interval option; the passive-channel match now finds the mod's band and the display-id status line ("🔴 Landfall 166"), which the lowercase-only match had missed since CLI v0.8.13 |
| `specs/20261006-claude-code-mods/` | this record |

## Measurement

`pnpm nx run diagnosis-agent:terminal-harness -- --script=<idle|busy> --no-beacon --snap-ms=1000 [--mod=external/landfall-cli/plugins/claude-code]`
with `CLAUDE_BIN` = Claude Code 2.1.291 (installed into a scratch directory with npm, so the
machine's 2.1.285 was left alone) and `LANDFALL_BIN` = the branch build. Beacon off: the room events
are injected by the scripted teammates, so a model on the room's side would only add variance.

## Owed before shipping

1. **Distribution**: a `.claude-plugin/marketplace.json` in `landfall-cli`, and `landfall install`
   installing the plugin when `claude --version` ≥ 2.1.287 (research R6).
2. **Release**: a CLI tag with `landfall watch`, a cask bump, the monorepo pin moved with the
   four-part edit CLAUDE.md describes.
3. **Docs**: `docs/architecture/investigator-terminal.md` and the docs site's Claude Code page get a
   "mod" section with screenshots (operator directive 2026-09-21).
4. **Enterprise note**: what an admin sees in `claude plugin validate`, and that
   `allowManagedModsOnly` falls back to the settings hooks.
5. **Desktop app check**: the Code tab draws the band and pane too (elements are shared), not run.
6. **Harness**: "Landfall lines painted on screen" counts repaints of a "Called landfall" row, so a
   band that redraws the screen inflates it (verification.md). Count distinct rows instead.
