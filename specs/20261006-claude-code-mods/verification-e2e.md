# Verification: a two-person incident, end to end, on the shipped mod

**Date**: 2026-10-06 | **Run**: `pair-1791310974352` | **Incident**: Collab Harness 76,
`core-api-db-cpu-high` (local stack, org `collab-harness`)
**Shipped versions**: `landfall` v0.9.1 from Homebrew (landfall-cli #38, #39), mod `landfall@landfall`
0.1.1 installed by `landfall hooks install` from the published marketplace (not `--plugin-dir`)
**Claude Code**: 2.1.291, **permission mode default** for both people (no skip, no auto mode)

## How it was run

`pnpm nx run diagnosis-agent:pair-harness` (`libs/diagnosis-agent/local-harness/terminal/pair.ts`, new):
two real interactive Claude Code sessions in tmux, each recorded by asciinema, and the war room
recorded in a browser.

- **Alice** and **Bob** each have their own machine, as far as Landfall can tell: their own XDG
  directories (so their own room daemon, spool and reading positions), their own checkout of
  `checkout-service`, and their own share link minted as them. Neither is logged in to the CLI; the
  link is the whole ask.
- **Carol** is the incident commander in the web war room. Her messages go through the same route
  the chat box uses; her browser is the recording of the room.
- A typist types each prompt a few characters at a time, presses `1` and `2` on the band like a
  person, and answers every permission prompt with **Yes after 2.5 s**, counting each one.

## What happened (seconds from the alert)

| at | who | what |
|---|---|---|
| 1 | room | the CloudWatch alert opens the incident |
| 15 | Carol | pages @alice and @bob in the room |
| 17, 18 | Alice, Bob | paste their own share links; their agents join |
| 37 | Alice | asks her agent what the room's signals show for database CPU |
| 39 | Bob | asks his agent about `src/cache.js` in his own checkout |
| 85 | Bob | asks his agent to share "fixed 60 s TTL, no jitter" as a finding; it is staged behind the admission gate |
| 107 | Carol | asks @alice whether the CPU spike lines up with cache expiries |
| 107 to 117 | Alice | **is not typing.** The question shows up as a toast and in the band above her prompt with keys 1, 2, 3; nothing starts a turn |
| 117, 120 | Alice | presses **1** (the mod drafts "Catch me up on what changed in the war room.") and sends it; her agent gets Carol's question and Bob's work with that message |
| 142 | Alice | asks her agent to check whether the spike starts when misses jump (it does: hit rate 96.7% to 49.5% at 17:39 as CPU rose) |
| 161 | Alice | corroborates Bob's finding in the war room; it is admitted, and **Bob's band shows "finding admitted"** |
| 172 | Alice | asks her agent to suggest the fix; it posts a suggestion only, with evidence, blast radius, risk and undo, which the room lists under Suggestions, not applied |
| 209 | Bob | presses **2**: every untold item in a pane beside his transcript; Escape closes it |
| 218 | Bob | asks his agent to apply the suggestion in his checkout and run the tests: jitter on the TTL and per-key coalescing, 17 lines in `src/cache.js`; its check shows 50 concurrent misses making 1 pricing call |
| 285, 293 | Carol | announces the fix is rolling out and resolves the incident |

## Measured

| | Alice | Bob |
|---|---|---|
| prompts typed | 5 | 4 |
| permission prompts answered (Yes) | 9 | 7 |
| room digests handed to the agent with a message | 2 | 1 |
| Landfall tool calls | 8 | 2 |
| Landfall lines left in the final scrollback | 1 | 0 |
| turns Landfall started | 0 | 0 |

The band appeared within a second of each post whenever the person was not typing (1 s snapshots in
`alice/snaps`, `bob/snaps`); the agent heard the room only with the person's own next message.

## Found on the way, and fixed

Recording the incident is what found these; each run before the last one shows them.

| found | where | fix |
|---|---|---|
| The band headlined an older @-mention to somebody else ("@alice…" on Bob's screen at "3 new"): the digest lists mentions first and the daemon cannot tell whose name a mention carries | mod | the band shows the newest item (landfall-cli #39, v0.9.1) |
| A room pane left open could keep the keyboard | mod | sending a message closes the pane (#39) |
| `hooks install` stopped at "already-installed", so a CLI upgrade never moved the mod to a newer version | CLI | an installed mod is updated (#39); verified live: 0.1.0 to 0.1.1 |
| Goreleaser's Homebrew step failed with 401: the `HOMEBREW_TAP_TOKEN` secret has expired | release | the casks for v0.9.0 and v0.9.1 were written by hand from the releases' own checksums; **the token still needs rotating** |
| The harness treated Claude Code 2.1.29x as idle mid-turn: its spinner (`✢ Mulling…`) no longer says "esc to interrupt" | harness | spinner and tool-in-flight lines count as busy |
| Two tool calls at once raise two permission prompts back to back; the harness answered only the first | harness | a prompt with new text, or one that outlives its answer, is answered again |
| "Do you want to make this edit…" / "…overwrite…" were not recognised as permission prompts, so the typist pressed Escape and declined Bob's edit | harness | any "Do you want to …" question offering "1. Yes" is a permission prompt; the generic Escape looks again before pressing |
| Escape followed at once by a letter reads as Alt+letter ("pply that…") | harness | the typist waits 0.7 s after a key before typing |

## Not done, recorded

- **Beacon** did not investigate: its model server (`OLLAMA_BASE_URL`, a LAN host) was unreachable
  and the shared core-api on :3001 was not restarted to point elsewhere. The room shows Beacon's
  "I hit an error answering that"; the incident was worked by the two people and their agents.
- **The working-directory hold did not trigger** in the earlier run where Bob's agent attached
  `src/cache.js:3` and `:8` as references to its finding. That is existing hold behaviour (references
  are not fingerprint-checked), not something this feature changed; worth a look on its own.
- **After the room is resolved** the band can show a type-only line (`#30 memory.proposed`) as is,
  without a friendly label. Cosmetic.
- **Desktop app** (Code tab) and an org with `allowManagedModsOnly`: not run.
- **This Mac's own Claude Code** is still 2.1.285 (Homebrew's `claude-code@latest` cask lags npm);
  the runs used 2.1.291 from npm. The mod is installed in `~/.claude` (user scope), but the
  operator's own 2.1.285 sessions cannot load a mod until Claude Code is 2.1.287 or later; they keep
  the settings hooks meanwhile.

## Files

- film, real time: `libs/diagnosis-agent/local-harness/.runs/pair/pair-1791310974352/incident.mp4` (5:00)
- film, 3x: `…/incident-x3.mp4`; each terminal: `alice.mp4`, `bob.mp4`; the room: `warroom.webm`
- stills: `screenshots/e2e-alice-band-and-toast.png`, `e2e-catch-up.png`, `e2e-suggestion-and-room-pane.png`
- transcripts and the full timeline: that run's `report.md`
