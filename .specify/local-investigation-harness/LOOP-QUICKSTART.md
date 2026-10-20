# The incident loop: run an incident again and again, and compare

**Status:** built 2026-10-19, Phase 2 of `REPEAT-INCIDENTS-PLAN.md`. Code:
`libs/diagnosis-agent/local-harness/loop/`.

`incident-loop` repeats the harnesses that already exist. It opens a room through one of
them, lets it run, closes the room (resolved or archived) so the next alert opens a fresh
one, reads the room's timeline once, and writes down what happened. After N rounds it says
which checks are steady, which are flaky, which are failing, and what moved against an
earlier loop. It adds no checks of its own beyond a handful about the loop itself.

## Run it

```bash
# five no-model rooms, archived between rounds (about 45 s each)
pnpm nx run diagnosis-agent:incident-loop -- --tiers=t0 --iterations=5

# the same, then compare with the loop you kept as the baseline
pnpm nx run diagnosis-agent:incident-loop -- --tiers=t0 --iterations=5 --baseline=loop-20261019T091602Z

# Beacon on two scenarios, three rounds (a model: nothing else may use Ollama meanwhile)
pnpm nx run diagnosis-agent:incident-loop -- --tiers=t0,t1 --scenarios=cache-stampede,cloudfront-5xx --iterations=3
```

Needs `pnpm dev:up`, a core-api serving this checkout with `ADMISSION_GATE_ENABLED=true`,
and the Go CLI (`LANDFALL_BIN=/opt/homebrew/bin/landfall`, or a build of the submodule at
its pin). Every nx command in a worktree wants `NX_DAEMON=false` in front. For loops longer
than ten t0 rounds the core-api must run with `AI_INCIDENTS_PER_ORG_PER_DAY=1000` (see the
limits section below).

## The tiers

| tier | opens the room by | what runs on it | needs, besides the above |
|---|---|---|---|
| `t0` | the web's declare route (`POST /incidents`) | the collab plays, `quiet` skipped | nothing; no model |
| `t1` | the ingest trigger, from `--scenarios` (registry keys) | the collab plays, then the runner starts Beacon (`POST .../diagnose`) and waits for `agent.run.concluded` or `agent.run.gaveup` (`beacon-concluded` passes only on the former; a local 30B model usually gives up at the 25-call guardrail, which the 2026-10-19 baseline records) | LocalStack, `INTEGRATIONS_ALLOW_INSECURE_URL=true`, Ollama |
| `t2` | `terminal-harness --script=smoke`, from `--scenarios` | a real Claude Code session in the room (run with `--keep-room`; the runner closes the room) | `claude`, `tmux`, `asciinema`, Ollama |
| `t4` | the demo sandbox (`POST /practice/runs`), from `--scenarios` (cards: `one-bad-value`, `everything-is-red`) | the collab plays on the sandbox room, wait for Beacon, then the sandbox's own end route | `PRACTICE_ENABLED=all`, LocalStack, Ollama |

T3 (the attended pair-harness with the desktop app) is never looped.

`--scenarios` takes registry keys for t1 and t2 (`cloudfront-5xx`, `payments-degraded`,
`db-pool-exhaustion`, `queue-backlog`, `cache-stampede`, `adversarial-misleading`) and demo
cards for t4. A model tier never starts on a default scenario; name one.

## Flags

| flag | default | meaning |
|---|---|---|
| `--tiers=t0,t1,t2,t4` | `t0` | tiers, in order; one iteration runs all of them |
| `--scenarios=a,b` | none | one room per scenario per tier per iteration |
| `--iterations=N` | 1 | rounds |
| `--personas=<path>` | none | a users file, passed on as `--users-file` and run whole; without it the harness's own `collab-alice/bob/carol` (`--users=3`) |
| `--org=<slug>` | `loop-smoke` | the organization; its owner is the first person in the loop |
| `--resolve-every=N` | 1 | resolve a room on every Nth round, archive the rest; `0` archives all |
| `--baseline=<id\|path>` | none | a loop id under `.runs/loop/`, or the path of a `summary.json` |
| `--stop-on=fail\|never` | `never` | stop after the round in which a check fails twice in a row |
| `--keep-last-room` | off | leave the very last room open (t4: leave its demo running) |
| `--observe-timeout=ms` | harness default | per-observer wait in the collab plays; `1` makes observers time out, which is how to see the summary notice a broken check |
| `--skip=a,b` | none | extra collab plays to skip (t0 always skips `quiet`, t4 `quiet,voice`) |
| `--child-timeout=ms` | 1800000 | stop a child harness that has not finished; its room is still closed |
| `--beacon-timeout=ms` | `DIAGNOSIS_RUN_TIMEOUT_MS` or 600000, plus 60000 | t1/t4: how long to wait for Beacon before reading timings and closing the room; `0` neither starts nor waits |

A typo in a flag, a tier or a scenario fails at once with the valid values named.

## What a run leaves

`libs/diagnosis-agent/local-harness/.runs/loop/<loopId>/` (gitignored):

```
iterations.jsonl    one row per round per tier per scenario, appended as each finishes
summary.json        the same numbers the markdown shows; also what --baseline reads
summary.md          read this
loop.log            the runner's own log
iter-01-t0/run.log  the child harness's whole output, teed live
```

Each row: tier, scenario, incident id, how the room ended and who ended it, wall time, the
child's exit code, every check (verdict, shortfall, `genuineEvidence`), the timings, the
delivery latencies of every observer, and the child's own run directory.

## Reading `summary.md`

- **The headline** is CLEAN, FLAKY, FAILING, or BLOCKED BY A SERVER LIMIT. Exit code 1 for
  FAILING and BLOCKED (and for an interrupted loop), 0 otherwise.
- **Failures:** a check that failed in two rounds in a row. "In a row" counts the rounds the
  check ran in. With one round, a failed check cannot show a repeat and counts as failing.
- **Flakes:** a check that failed but never twice in a row. Not a verdict. `look at` is the
  child harness's run directory; the `run.log` in the round's own directory is the output.
- **Checks:** pass rate and a history, one letter per round (P or F). Keys read
  `<tier>[:<scenario>]/<check>`. Beyond the harness's own checks, the loop adds
  `harness-completed` (a result existed), `room-is-fresh` (this room was not one an earlier
  round used, so dedup did not fold the alert into it), `room-ended` (the room was closed),
  and for t1/t4 `beacon-started` and `beacon-concluded`.
- **Timings:** median and p95 (nearest rank, so three rounds' p95 is the largest) of wall
  time, room open to first `agent.step`, first widget event and `agent.run.concluded`,
  Beacon's run from `agent.run.started`, first staged claim to its admission, and resolve to
  the first `postmortem.*` event. A timing that never happened is not listed. The postmortem
  one is usually absent: the timeline is read once, right after the room closes.
- **Deliveries:** every observer's publish-to-first-sighting latency, pooled over rounds.
- **Counts:** for t2, the interruption counts from the terminal ledger.

## The baseline workflow

1. Run the loop on a build you trust and keep its id (`loop-...` in the first log line).
2. After a change to the room, the gate, the CLI or the model, run the same command with
   `--baseline=<that id>`.
3. The `Against baseline` block lists: checks that passed every round before and fail now (and
   the reverse); timings, deliveries and counts whose median moved more than 50 percent or
   more than 5 s; things that happen now and did not, or stopped happening; checks in only
   one loop. A 50 percent move under 200 ms is ignored as noise. Empty means "No differences".
4. Compare like with like: same tiers, scenarios and model.

## Rules that cost a session once

- **One Ollama inference at a time.** When any tier is t1, t2 or t4 the loop holds
  `.runs/.lock` for the whole run and tells its children (through
  `LANDFALL_HARNESS_LOCK_PARENT`, honoured by `lock.ts`) that the holder is their parent.
  Do not run `local-harness`, a scenario collab or a pair run alongside it, and not while
  you are debugging Beacon. t0 takes no lock.
- **Register throttle: 5 per 15 minutes; login 10 per minute.** People are created once and
  their sessions cached; the loop never registers per round. First run in a new org invites
  the others and may take a few extra seconds.
- **Close the room between rounds.** The loop does: the harness does it with `--end`, and the
  runner does it when the harness did not (a crash, a timeout, Ctrl+C). Resolve feeds the
  postmortem and the Company second brain; archive does not. `--resolve-every=N` mixes them.
- **Agents run from a neutral cwd** (the harnesses give each its own); do not point the loop at
  a directory that names the product.
- **Never `pkill -f "landfall serve"`:** it kills your own Claude Code MCP server. Ctrl+C the
  loop; it stops the running harness's process group by id and writes the summary.

## Server limits that look like failures

Both are core-api's, both are about the account, not the product:

- **Ten incidents declared by hand per organization per rolling day** (`AI_INCIDENTS_PER_ORG_PER_DAY`
  on core-api). Every t0 round is one; t1, t2 and t4 rooms come from a trigger or the sandbox and
  cost none. The loop recognises the 429 and stops with BLOCKED rather than recording the rest
  as failures. To run a longer t0 loop, start core-api with a larger value, or use another org.
- **Two organizations per person, permanently** (`ORGS_MAX_PER_USER`). The harness users already
  own `collab-harness` and `loop-smoke`; a third org needs an owner who has a free slot. Reuse
  `loop-smoke`, or name an owner in a `--personas` file.

## Not covered

The loop sees the room, the gate, delivery, Beacon and the terminal ledger. It does not see the
hosted MCP App canvas, Edge's own panel, real voice media or Buzz.

The persona plays (admin as a non-owner, a viewer, tenant isolation, an API key, the catch-up
brief, the post-resolve lifecycle) run in t0, t1 and t4 whenever `--personas` names a roster
with an admin, a viewer or an outsider (`libs/diagnosis-agent/local-harness/personas.json`).
A viewer is read-only since 2026-10-20 (landfalls-ai/landfall#2408), so `viewer-writes-refused`
is expected green in every round. A red check there is a regression, and it makes the loop
FAILING; do not skip it. The `--skip=` flag still takes any play id, for a play you mean to
drop, but no loop needs `--skip=viewer-writes` any more.
