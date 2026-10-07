# Verification: the Landfall mod against today's settings hooks

**Date**: 2026-10-06 | **Machine**: the operator's Mac, local stack (core-api :3001, web :5173)
**Claude Code**: 2.1.291 for every run (a scratch npm install; the machine's own 2.1.285 predates
mods) | **CLI**: the `claude-code-mod` branch build for every run, also first on the agent's PATH
| **Harness**: `--no-beacon --snap-ms=1000`, permissions auto

The only difference between a pair of runs is `--mod=external/landfall-cli/plugins/claude-code`.
Without it, the settings hooks and the 5 s status line in `~/.claude/settings.json` do the work, as
for every user today.

## Runs

| run | script | mod | report |
|---|---|---|---|
| terminal-1791305721125 | idle | no | `libs/diagnosis-agent/local-harness/.runs/terminal/terminal-1791305721125/report.md` |
| terminal-1791305426152 | idle | yes (first cut) | `…/terminal-1791305426152/report.md` |
| terminal-1791305974003 | idle | yes (polished labels) | `…/terminal-1791305974003/report.md` |
| terminal-1791306246119 | busy | no | `…/terminal-1791306246119/report.md` |
| terminal-1791306433276 | busy | yes | `…/terminal-1791306433276/report.md` |

`.runs/` is git-ignored; the numbers below are copied from those reports.

## On screen: seconds from a room post to the person seeing it

What the harness calls the passive channel: a 1 s pane snapshot that shows Landfall's own line with
"N new" in it.

| item | idle, today | idle, mod | busy, today | busy, mod |
|---|---|---|---|---|
| bob's @alice question | 2.8 s | 0.7 s / 0.6 s | **33 s** | 0.6 s |
| bob's rollback note | (not in script) | (not in script) | 2.9 s | 0.6 s |
| carol's corroborated finding | 2.2 s | 0.1 s / 0.0 s | 2.3 s | 1.0 s |

What the person sees also changed, and that matters more than the seconds:

- **Today**: `🔴 landfall: core-api-db-cpu-high · 3 new` under the prompt.
- **Mod**: a band above the prompt with the room, the count, the newest line in words
  (`collab-bob: @alice can your agent confirm whether the 09:41 deploy also touched…`), and keys
  `1: catch up  2: show the room  3: later`; an 8 s toast for the @-mention; the same status line
  pinned under the prompt; `2` docks every untold line beside the transcript (checked by hand in run
  terminal-1791305974003, then closed with Escape).

## Delivery to the agent: unchanged, once

| measure | idle today | idle mod | busy today | busy mod |
|---|---|---|---|---|
| prompt digests | 1 | 1 / 1 | 2 | 2 |
| substantive / plumbing rows | 3 / 1 | 3 / 1 | 4 / 1 | 4 / 1 |
| item reached the session (s): question, finding | 181, 95 | 182, 99 / 182, 96 | 0.6, 95 | 0.9, 94 |
| Stop-hook blocks | 0 | 0 | 0 | 0 |
| permission prompts | 0 | 0 | 0 | 0 |

In the mod runs the one `hook_additional_context` row in the transcript names `prompt.submit` (the
mod) as its source, and no Landfall settings hook wrote anything: `LANDFALL_MOD` made them stand
down. Delivery still waits for the person's next message by design; the mod never takes a turn.

## Things the numbers do not mean

- **"Landfall lines painted on screen"** went 3 → 6 / 7 (idle) and 11 → 7 (busy). It counts cast
  frames containing a marker, and the only marker either kind of run hits is the "Called landfall"
  row of the agent's own room tool calls (2 or 3 per run, the same in every pair). A band that
  makes Claude Code repaint the screen repaints that row too. It is not a measure of Landfall
  talking more, and the harness should count distinct rows instead (plan.md, owed item 6).
- **"Turns ending in a question to the human"** was 1 in both idle mod runs and 0 in the idle
  baseline. In all three it is the join turn, which ends before the mod has delivered anything; the
  mod runs ended "tell me if you want me to dig into the high database CPU", the baseline "New room
  activity will show up through the hooks and status line here". Model wording, not the mod.
- **Busy baseline had 4 prompts, not 5**: the harness judged the session idle 15 s into a 34 s
  turn, so "answer bob in the room" was typed into the running turn. A harness idle-detection
  wobble, unrelated to the mod.
- **The 33 s in the busy baseline** was not investigated. The question was posted while a turn was
  running, and the settings status line only changed 33 s later; the item itself reached the agent
  in 0.6 s through an in-band tool flush. The mod's band showed it 0.6 s after the post in the same
  situation.

## Tests

- `go test ./...` in `landfall-cli` on the branch: all 17 packages pass; `watch_test.go` covers
  change-only writes, push wake and room follow/unfollow, orphan exit, empty list, `modOwnsEvent`.
- `claude plugin test` in `plugins/claude-code`: 5 pass (delivery with `--from-mod` and its stdin,
  nothing owed, landfall missing, session start + band + keys + later, `/room` text).
- `claude plugin validate plugins/claude-code`: passes; the mod calls `$.process.run/spawn` (only
  `landfall`), `$.ui.*`, `$.prompt.fill/suggest`, `$.env` (`LANDFALL_MOD`, `LANDFALL_BIN`); no
  `$.http`, no `$.fs`.

## Not verified

- The Claude Desktop app's Code tab (mods draw there too).
- An organization with `allowManagedModsOnly` (the fallback to settings hooks is by construction,
  not run).
- A person pressing `1` (catch up) in a real session; the test covers the fill, a person was not
  at the keyboard.
- `/clear` and `/resume`: the watch child and `LANDFALL_MOD` survive them by design
  (`session.start` does not fire again), not exercised.
