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

## Shipped (2026-10-06, operator: "do everything you need and ship it")

1. **Distribution**: the mod is `landfall@landfall` in `landfall-cli`'s existing marketplace;
   `landfall hooks install` installs it on Claude Code 2.1.287+ and updates it on later runs
   (landfall-cli #38, #39). `LANDFALL_CLAUDE_MOD=0` skips it.
2. **Release**: v0.9.0 and v0.9.1 tagged; GitHub releases published by goreleaser; the Homebrew
   casks written by hand from the releases' checksums because `HOMEBREW_TAP_TOKEN` has expired
   (401). Monorepo pin moved to v0.9.1 with the four-part edit (v0.9.5 after item 5).
3. **Docs**: `docs/architecture/investigator-terminal.md` section 4a; the docs site's Claude Code page
   ("The room above your prompt", with a screenshot from the recorded incident) and its
   architecture page ("The Claude Code mod").
4. **Harness**: the line count reads the final scrollback; `pair-harness` plays a two-person
   incident with two real sessions in default permission mode and films it
   ([verification-e2e.md](verification-e2e.md)).
5. **Charts from a key** (operator, same day: "There were no widgets created and beacon didn't take
   part. I want AWS incident with 3 incident responders and widgets creating. The mods should create
   the widgets as seamless as possible"): v0.9.2 to v0.9.5 (landfall-cli #40 to #43).
   `share_with_room` takes `fromQuery`, so an agent charts a read without copying points; after an
   agent's metric read the band offers `Chart ready: <metric> · 4: add it to the room`, and 4 runs
   `landfall chart`, which reads through the room daemon (new `query` op) and queues the chart on
   the workspace spool. No model call, no turn, no permission dialog (a band button's `$.mcp.call`
   never raises `tool.check`, so it always asked; the local path is why). Monorepo pin moved to
   v0.9.5. `pair-harness` plays an AWS incident with three responders, Beacon on, and a commander
   in the war room: 7 widgets, 2 of them from one key each
   ([verification-aws-trio.md](verification-aws-trio.md)).

6. **The room at a glance** (operator, 2026-10-07: "show who's in the incident room and what is
   the status"): v0.9.6 (landfall-cli #44), mod 0.4.0. The status line carries the incident's
   status and severity, who is here and Beacon's run; the hint line under the prompt names the
   others and where they work; `/room` opens on the status, the leading theory and everyone with
   their agents; a toast marks a status change. From the frame the daemon already caches, never
   a network wait ([verification-room-glance.md](verification-room-glance.md)).

## Still owed

- **Rotate `HOMEBREW_TAP_TOKEN`** in `landfalls-ai/landfall-cli` (a fine-grained PAT scoped to
  `homebrew-landfall`, Contents read and write); until then every release needs a hand-written cask.
- **Enterprise note**: what an admin sees in `claude plugin validate`, and that
  `allowManagedModsOnly` falls back to the settings hooks.
- **Desktop app check**: the Code tab draws the band and pane too (elements are shared), not run.
- **This Mac's Claude Code** is 2.1.285 (Homebrew cask lags npm): the operator's own sessions load
  the mod once it is 2.1.287+.
- The cosmetic and hold observations at the end of verification-e2e.md.
