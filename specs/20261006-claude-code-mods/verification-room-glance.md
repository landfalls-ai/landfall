# Verification: the room at a glance in Claude Code

**Date**: 2026-10-07 | **Ask** (operator): "I want to further enrich the user interface of Claude
using the mod. Maybe show who's in the incident room and what is the status." | **Shipped**:
landfall-cli #44, released as v0.9.6, mod `landfall@landfall` 0.4.0 | **Runs**:
`pair-1791389938112`, `pair-1791390444301`, `pair-1791391031789` (the last is the record), all
`pair-harness --story=aws-trio` against a core-api on :3007 with Beacon on local Ollama, three
Claude Code 2.1.291 sessions in default permission mode.

## What the person sees

| where | what | when |
|---|---|---|
| status line | `🔴 cloudfront-5xx-high · open · 4 here · Beacon investigating · 3 new`; 🟡 once mitigated, 🟢 once resolved | always, while the folder is in a room |
| hint line under the prompt | `Here: collab-bob (Claude Code) · collab-carol (war room) · collab-dave (Claude Code)` | while the person is not typing |
| `/room`, key 2 | status, leading theory, `In the room (4 here)` with each person, their agents and what each is doing, then the news | on demand, no model call |
| toast | `cloudfront-5xx-high is now resolved`; `<room>: Beacon concluded` | once per change |

Stills: `screenshots/room-glance-status-line.png` (mid-incident, with Carol's question as one
toast), `screenshots/room-glance-pane.png` (Dave's pane), `screenshots/room-glance-resolved.png`
(Alice six seconds after Carol resolved: the toast and the green line).

## Where the data comes from

The context frame the room daemon already reads and caches (`GET /edge/context/frame`): the
incident's status and severity, the participants with presence (`active` is "seen in the last
45 s"), the brief. Nothing new on the server. The daemon's `peek` carries it as `status`
(`narrate.RoomStatus`), and it never waits on the network: a stale frame is read again in the
background.

## What the three runs found

| run | finding | fix |
|---|---|---|
| 1 | Beacon missing: its `agent.run.started` came a second before the responders' daemons joined, so their rings never had it | Beacon's own work events (`agent.query`, `agent.step`, `agent.widget.requested`, ...) also say it is investigating |
| 1 | every responder shown "in the war room": the server's participant `kind` is membership (`member`, `guest`, `agent`), so a member's Claude Code session arrives as `member` | a browser tab is the `web:<who>:<tab>` instance; anything else is an agent session |
| 1 | the people line was cut at the row's end | shorter form, `name (tool)` |
| 1 | the pane's last line was the old status line | it draws the same line as the status bar |
| 1 | resolving writes `status.changed`, not `incident.*`, so the frame waited out its 30 s cache | `status.` and `severity.` mark the frame stale |
| 2 | an @-mention toasted three times: keyed by the room's newest seq, which every later event moves | keyed by the mention's own seq; mod test added |
| 2 | the resolve not yet drawn five seconds after it: the background read finished between the watch loop's 2 s ticks | the read starts on the event itself, `watch` asks again in 250 ms while a read is in flight, and a generation count stops a read from before a change clearing the stale mark |
| 3 | all of it right; resolved drawn green with its toast within a few seconds | (record run) |

## Checks

- landfall-cli: `go vet`, `go test ./...` (and `-race` on daemon, cli, narrate), `claude plugin
  validate`, `claude plugin test` 14 of 14; PR checks on macOS and Linux green.
- Monorepo: the pin's guard suites (`minimum-tier-baseline`, `us5-attach-modes`,
  `cli-submodule-precondition`) 46 of 46 at e798274; `docs:build`; ESLint on the changed files.

## Not done, recorded

- A person's display name is what the server sends; the harness accounts read `collab-alice` and
  so on.
- The pane is a side pane of fixed width; long agent activity lines are cut with an ellipsis.
- `HOMEBREW_TAP_TOKEN` is still expired; the 0.9.6 cask was written by hand from the release's
  checksums.
