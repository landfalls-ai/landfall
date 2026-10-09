# Verification: an AWS incident, three responders, Beacon, and widgets from one key

**Date**: 2026-10-06 | **Run**: `pair-1791317237032` | **Incident**: Collab Harness 82,
`cloudfront-5xx-high` (scenario `cloudfront-5xx`: CloudFront 5xx concentrated in eu-west-1, ALB
healthy hosts 6 to 2, the 14:32 `web-edge v2.3.1` deploy; CloudWatch on the local LocalStack)
**Shipped versions**: `landfall` v0.9.5 from Homebrew (landfall-cli #38 to #43), mod
`landfall@landfall` 0.3.0 installed by `landfall hooks install` | **Claude Code**: 2.1.291,
**permission mode default** for all three | **Beacon**: a core-api of its own on :3007
(`BACKGROUND_ROLES=diagnosis`, the start call runs it there) on local Ollama `qwen3-coder:30b`

## What the operator asked for, and what this run shows

The 2026-10-06 two-person recording had no widgets and no Beacon. The ask: an AWS incident, three
incident responders, widgets being created, and the mods creating them as seamlessly as possible.

| asked | shown |
|---|---|
| AWS incident | a CloudWatch alarm opens the room; every read is CloudWatch (CloudFront, ALB, deploy logs) |
| three responders | Alice (edge), Bob (origin), Dave (deploys), each in their own Claude Code, own checkout, own share link, own XDG homes; Carol is incident commander in the web war room |
| Beacon takes part | Beacon investigates from second 29 and draws its own widgets; Carol waits for them before resolving |
| widgets created | 7 on the canvas: 4 by Beacon, 1 by Dave's agent, 2 by key presses |
| mods create widgets seamlessly | after an agent's metric read the band offers `Chart ready: <metric> · 4: add it to the room`; one key, and about two seconds later a toast says it landed. No model call, no turn, no permission dialog |

## The canvas

| seq | author | type | title |
|---|---|---|---|
| 6 | Beacon | logView | Investigation status |
| 10 | Beacon | logView | Remediation (fast fix and durable mitigation) |
| 46 | Alice, key 4 | chart | 5xxErrorRate |
| 49 | Bob, key 4 | chart | HealthyHostCount |
| 66 | Dave's agent | chart | Deployments in incident window: web-edge v2.3.1 (cumulative) |
| 77 | Beacon | chart | CloudFront 5xx Error Rate Over Time (Overall) |
| 85 | Beacon | geo | 5xx Error Rate by Region |

## What happened (seconds into the film)

| at | who | what |
|---|---|---|
| 23 | Carol | pages @alice @bob @dave in the war room |
| 29 | Beacon | starts investigating |
| ~30 | all three | paste their own links; their agents join |
| ~55 | each | asks their agent for their slice: 5xx by edge region; ALB healthy hosts and origin p99; what changed |
| 120, 122 | Alice, Bob | press **4**: two charts land from two key presses, toasts within about two seconds, no dialog in any frame |
| ~150 | Dave | asks his agent to chart the deployments and share the deploy as a finding; it charts it (`share_with_room` `fromQuery`) and stages the finding |
| 192 | Carol | asks @alice whether the edge 5xx jumps with the deploy; Alice is not typing, so it shows above her prompt |
| 203 | Alice | presses **1** (catch up) and sends it; her agent finds the onset at 18:48Z and points out that the deploy's "14:32" label does not match its own log times |
| 246 | Alice | corroborates Dave's finding in the war room; it is admitted |
| ~260 | Bob | his agent posts the rollback to v2.3.0 as a suggestion only, with evidence, dry run and undo |
| 292 | Dave | presses **2** to see the room beside his transcript |
| 298 | Beacon | has drawn its charts; the room shows "7 widgets added to the canvas" |
| 307 | Carol | resolves the incident |

Permission prompts answered (all Yes, as a person would): Alice 6, Bob 7, Dave 11. Turns started by
Landfall: 0. Landfall lines left in each scrollback: 0, 1, 1.

## How key 4 became one key (what the runs found)

| version | what happened in the recording | change |
|---|---|---|
| v0.9.2 | 4 called `share_with_room` with `fromQuery` over Claude Code's MCP connection; Claude Code then asked "Do you want to proceed?" for the same share, and the chart waited for an answer | the CLI side (`fromQuery`, `ChartFromSignalRead`) stays: agents chart with it |
| v0.9.3 | the mod approved its own call in `tool.check`, matched by `origin.plugin === 'landfall'`; the installed mod is not spelled that way | match the call itself |
| v0.9.4 | still a dialog. A probe mod showed why: Claude Code raises `tool.check` for a plugin's MCP call made inside a typed command, but **not** for one made from a band button or a timer, and asks the person directly | take the share out of Claude Code's tool permissions |
| v0.9.5 | 4 runs `landfall chart --query <json>`: the room daemon makes the read with the room's own session (new `query` op), the CLI builds and checks the chart and queues it on the workspace spool, the session's worker publishes it | no dialog, toast in about two seconds |

The harness also needed fixes the runs exposed: the org owner (not Carol) configures the scenario's
AWS connection and starts Beacon; the local database was one migration behind `dev` (0073, applied
with `psql`, additive); Carol waits for Beacon's charts before resolving; the trust dialog is
accepted only once its cursor is on "Yes" (one run lost Alice's session when Enter landed on "No,
exit"); a session whose recording ended counts as gone.

## Not done, recorded

- Beacon ran on a second core-api (:3007) of this session's own, because the shared :3001's model
  host (a LAN Ollama) is unreachable; stopped after the recording.
- Bob's agent posted the rollback as a suggestion only; nobody applied it in this run (the story has
  Carol announce the rollback).
- The Desktop app and an organization with `allowManagedModsOnly`: not run.
- `HOMEBREW_TAP_TOKEN` is still expired; v0.9.2 to v0.9.5 casks were written by hand from each
  release's checksums.

## Files

- film: `libs/diagnosis-agent/local-harness/.runs/pair/pair-1791317237032/incident.mp4` (5:16, real
  time) and `incident-x3.mp4` (1:46); per terminal `alice.mp4`, `bob.mp4`, `dave.mp4`; room `warroom.webm`
- stills: `screenshots/aws-charts-added-with-one-key.png`, `aws-canvas-and-suggestion.png`,
  `aws-alice-question.png`, `aws-alice-chart-ready.png`, `aws-alice-chart-added.png`
- the run's `report.md` (timeline, canvas, per-person measures, transcripts)
