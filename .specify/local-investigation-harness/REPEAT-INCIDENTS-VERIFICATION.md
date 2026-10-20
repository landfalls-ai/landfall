# Repeated incident testing: what was run live, 2026-10-19

Record for `REPEAT-INCIDENTS-PLAN.md`. Every number here comes from a run on this machine on
2026-10-19: core-api from this branch on :3001 (`ADMISSION_GATE_ENABLED=true`,
`INTEGRATIONS_ALLOW_INSECURE_URL=true`, `PRACTICE_ENABLED=all`, local Ollama
`qwen3-coder:30b`, from the Phase 2 runs on also `AI_INCIDENTS_PER_ORG_PER_DAY=1000` and
`ORGS_MAX_PER_USER=20`), web on :5173, CLI 0.10.5 from Homebrew, Claude Code 2.1.303. The
run directories named below are gitignored (`libs/diagnosis-agent/local-harness/.runs/`).

## Phase 0: baseline with the harness as it was on `dev` 783eb531

Recorded in the plan's "Baselines" section. T0: 5 of 5 runs green, 19 of 19 checks, 42 to 44 s
each. T1: Beacon started and ran on all three scenarios and gave up at the 25-call guardrail
each time (251 to 321 s); `join-brief` failed on every scenario room because a trigger-opened
room has no title on `incident.opened`.

## Phase 1: roles from a personas file, `--end`, the real room link

Command, five times in a row:

```
LANDFALL_BIN=/opt/homebrew/bin/landfall NX_DAEMON=false pnpm nx run diagnosis-agent:collab-harness -- \
  --users-file=libs/diagnosis-agent/local-harness/personas.json --org=loop-smoke --skip=quiet --end=archive
```

| run | incident | checks | room after |
|---|---|---|---|
| 1 | `01a15370-72c5-7382-a37b-acf91ba98cfe` | 19/19 | archived |
| 2 | `01a15371-4560-7e91-9369-6cf1a54b3e96` | 19/19 | archived |
| 3 | `01a15371-ed71-7950-9f00-d3c181386d68` | 19/19 | archived |
| 4 | `01a15372-b1ba-79d3-bf9c-d5258b9d7577` | 19/19 | archived |
| 5 | `01a15373-9d44-78f1-a2e4-d6170399aca1` | 19/19 | archived |

`GET /o/loop-smoke/members`: collab-alice owner, loop-adam admin, collab-bob responder,
collab-carol responder, loop-vic viewer. `GET /o/loop-other/members` as zed: zed owner; zed's
session on `/o/loop-smoke/incidents` is 401. Run 5's `report.json` carries
`endedWith: "archived"` and `participants` (alice, adam, bob, carol, vic with one agent each;
zed with none and `org: loop-other`). Also exercised: `--end=bogus` refused; `--end=resolve`
gives `resolved`; `--end=keep` leaves the room open; `--incident=<id>` defaults to keep; a
users file asking for adam as viewer when he is already admin logs the mismatch and continues
as admin.

Two product limits found here and recorded in the plan: two owned organizations per person
(`ORGS_MAX_PER_USER`), ten hand-declared incidents per org per rolling day
(`AI_INCIDENTS_PER_ORG_PER_DAY`).

Not run: `pair-harness --org/--users-file` (typecheck only; it needs the desktop seat).

## Phase 2: the `incident-loop` runner

t0, three iterations, `--org=loop-runner --resolve-every=0` with a scratch users file (bob as
owner, because alice had reached the org cap): loop `loop-20261019T091602Z`, clean, 22 of 22
checks in each round, about 41 s each, three distinct rooms, each archived by the harness. The
same command with `--baseline=loop-20261019T091602Z`: loop `loop-20261019T091829Z`, "No
differences". With `--observe-timeout=1 --stop-on=fail`: `note-broadcast` failed twice in a
row, the loop stopped after round 2 with FAILING, the diff named the check (3/3 to 0/2). A
`--child-timeout=20000` run stopped the child mid-plays, recovered the room id from its log and
archived the room itself. SIGINT mid-round: child stopped, room archived, summary written, no
`landfall serve` left behind. Running past the daily incident cap stops with BLOCKED after the
first refused round instead of recording failures.

t1, one iteration on `cache-stampede`, org `collab-harness` (loop `loop-20261019T094433Z`,
10 m 44 s): 25 of 27 checks. The runner started Beacon (`beacon-started` pass), waited, and
resolved the room itself after `agent.run.gaveup` at seq 124 (`beacon-concluded` fail, the
local-model pattern from the baseline). `join-brief` now passes on a scenario room (title read
from the incidents listing). `second-fire-folds-into-open-room` (Phase 3) passed: a second fire
of the same alert folded into the open room. `beacon-replies-when-mentioned` failed: the
`quiet` play's reactive run never answered within 300 s on the local model (the 2026-09-19
note records the same on `gpt-oss:120b`). Timings: room open to first `agent.step` 1 m 35 s.

t4 and t2: see below once run.

## Phase 3: persona plays

Command (org `loop-smoke`, the committed `personas.json`, after the core-api restart with the
caps raised):

```
LANDFALL_BIN=/opt/homebrew/bin/landfall NX_DAEMON=false pnpm nx run diagnosis-agent:collab-harness -- \
  --users-file=libs/diagnosis-agent/local-harness/personas.json --org=loop-smoke --skip=quiet --end=resolve
```

Room `01a15396-9464-79d3-b708-c66f7d4e17b6`, exit 1 as expected: the 19 existing checks pass,
and of the 12 persona checks 11 pass and one fails on purpose. Product status codes observed:

| play | persona | what happened |
|---|---|---|
| `admin-direct-admit` | adam, admin, not owner | `POST .../claims/:seq/admit` 202; `claim.admitted` is a `human-override` by adam with his reason; the audit page has his allowed POST row (the audit log stores actor, method, URL and outcome, not the body); the owner's agent saw it through `get_updates` in about 70 ms |
| `admin-switch` | owner, then adam | `adminAdmitEnabled=false` via `PATCH /governance-settings`; adam's admit 409 "Direct admission by admins is off for this organization"; switched back, the same admit 202; restored in a `finally` |
| `responder-cannot-admit` | carol | `POST .../admit` 403, `POST .../override {admit}` 403; `GET /claims` with the same token 200; the finding stayed waiting |
| `viewer` (`viewer-reads`) | vic | timeline 200, claims 200, catch-up 200 |
| `viewer-writes` (`viewer-writes-refused`) | vic | **FAIL**: `chat.message 201, share-link 201, admit 403, status.changed 201`; the product does not gate a viewer (the status write lands as `investigating`) |
| `human-only-events` | an edge token minted as bob | `status.changed` 403, `context.attached` 403, `steer.recorded` 403, each "human-only event type"; a timeline read with the same token 200 |
| `tenant-isolation` | zed, owner of `loop-other` | 401 on twelve reads of the loop org (incidents list, state, timeline, claims, artifacts, catch-up, postmortem, learning, memory summary, memory entries, postmortems list, members) and on a chat write; his own org 200 |
| `api-key` | alice's key | mint 201; `GET /events` 200 with `incident.opened`; `POST chat.message` 201 and visible; revoke 204; the revoked key 401 |
| `handoff-brief` | a responder | catch-up 200; the admitted finding is under `known`, the staged-only one under `pending` (a waiting item is listed there, not hidden) |
| `lifecycle` (after `--end=resolve`) | owner | learning status `complete`, generated by the model (`ORG_LEARNING_USE_MODEL` unset means on; one local call, about 12 s); postmortem 200 with 5 established findings, the admitted ones among them and none of the staged |
| `dedup-folds` | owner, `--scenario` only | passed inside the runner's t1 validation (above); not run by this harness invocation |

Then `--skip=viewer-writes,quiet --end=archive` (room `01a1538c...`): exit 0, 28 checks pass,
room archived. Then the default roster (`--users=3 --org=loop-smoke --skip=quiet`, room
`01a1538d...`): exit 0, 19 of 19, every persona play logged a skip reason and added no check;
`lifecycle` logged that the room was archived, not resolved.

Unit tests: `test:local-harness` 167 pass, 0 fail, 1 skipped (the pre-existing binary
resolution test without `LANDFALL_BIN`).

## Phase 4: t4 and t2 through the runner

Both in org `collab-harness`, one iteration each, `--resolve-every=1`.

**t4, demo sandbox card `one-bad-value`** (loop `loop-20261019T100219Z`'s sibling, 6 m 08 s):
21 of 21. `POST /o/:slug/practice/runs` returned the run `preparing`; the runner polled it ready
(`practice-ready`), ran the collab plays on the sandbox room with `--incident` (every one of
the 19 passed, `join-brief` included, now that the title comes from the listing), found a Beacon
run already started by the sandbox and waited: `beacon-concluded` PASSED, the one room of the
day on which the local model converged (the sandbox scenario is small). `POST .../runs/:id/end`
returned 204 (`practice-ended`), and the room's last status is `archived`, the sandbox's own
exit. A first attempt before the title fix was 20 of 21 with only `join-brief` red.

**t2, `terminal-harness --script=smoke` on `cache-stampede`** (loop `loop-20261019T100219Z`,
55 s): 5 of 5. The child ran a real Claude Code 2.1.303 session in tmux (permissions `auto`,
CLI 0.10.5), bob and carol joined as scripted agents, Beacon was started by the harness; the
ledger counts: 2 prompts, 2 Landfall tool calls, 0 permission prompts, 0 Stop-hook blocks, 0
questions to the human, 1 Landfall line on screen. Checks `terminal-session-ran` and
`terminal-no-workspace-leak` from the ledger, plus the runner's three. The runner resolved
the room itself (t2 does not wait for Beacon: its subject is the interruption ledger). A first
attempt did not start at all because a stray unused import in `loop/room.ts` failed ts-node's
type check; fixed before this run.

## Phase 5: soak

**T0, 20 rounds, full persona roster, `--resolve-every=5 --skip=viewer-writes`, org
`loop-smoke`** (loop `loop-20261019T100246Z`, 10:02 to 10:21): 20 distinct rooms, wall median
52 s, p95 76 s, no flakes, every check green in every round except one, which failed on 3 of
the 4 resolved rooms and is a product finding, not a flake: `learning-pass-wrote`, "the review
quotes a finding nobody admitted" (rounds 5, 10 and 20; round 15 passed because the model did
not happen to quote the staged statement). Filed as landfalls-ai/landfall#2410 (the learning
draft's compacted timeline keeps staged, never-admitted claims; only quarantined ones are
removed). Delivery latencies pooled over the 20 rounds:

| delivery | samples | median | p95 |
|---|---|---|---|
| note-broadcast | 80 | 1.6 s | 1.7 s |
| finding-admin | 80 | 109 ms | 145 ms |
| finding-corroborate | 80 | 74 ms | 226 ms |
| artifact-handoff | 80 | 41 ms | 55 ms |
| admin-direct-admit (owner's agent sees adam's admit) | 20 | 83 ms | 276 ms |
| reactions-visible-to-agents | 20 | 20 s | 21 s |

Against the Phase 0 baseline (four people, no personas): note-broadcast 1588 to 1600 ms,
finding-admin 81 to 109 ms, finding-corroborate 50 to 74 ms, artifact-handoff 31 to 41 ms; a
roster of six with the persona plays costs tens of milliseconds, the T1 soak and the fix
agent's typechecks were running on the same machine throughout.

**T1, three scenarios, three iterations, `--resolve-every=1 --skip=quiet`, org
`collab-harness`** (loop `loop-20261019T100959Z`, 10:10 to 11:00): 9 rooms, 9 distinct, verdict
FLAKY, 0 failures, 2 flakes, both `beacon-concluded`: `db-pool-exhaustion` gave up at the
25-call guardrail in iteration 1 (FPP) and `cache-stampede` ran past the 660 s wait in iteration
3 (PPF). Beacon concluded on 7 of 9 rooms, against 0 of 3 in the Phase 0 baseline run on the
same model: a load effect (three implementation agents were typechecking during the baseline),
which is the kind of thing the loop is for. Timings over the rooms that concluded:

| scenario | room open to first `agent.step` | to first widget | diagnose to concluded (median, p95) |
|---|---|---|---|
| cache-stampede | 52 s | 39 s | 4 m 26 s, 5 m 02 s |
| cloudfront-5xx | 59 s | 43 s | 5 m 21 s, 6 m 31 s |
| db-pool-exhaustion | 48 s | 40 s | 2 m 16 s (two rooms: 3 m 51 s and 40 s) |

Staged to admitted on the gated finding: 5.8 s (the corroboration play's own pacing). Every
collab check passed in every room; `second-fire-folds-into-open-room` passed nine times.

One runner gap surfaced in iteration 3's `cache-stampede` room: the owner's access token
expired during the 11-minute Beacon wait, the close got a `401 authentication_failed`, and the
room was left open (`ended unknown`, `harness-completed` red for that reason). The next room
re-signed in and was fine. Fixed after the soak by refreshing the owner session again after the
Beacon wait; the leaked room `01a153bf-21d3-7a21-b71e-b69c6662e670` was archived by hand.

## Product findings to file

- A `viewer` is not restricted anywhere: core-api has no role check beyond OpenFGA's
  admin/member split, and the web only labels the role. A viewer can mint a share link,
  upload an artifact, post chat and change a room's status. The `viewer-writes-refused` check
  records this and stays red until the product gates viewers. Filed as
  landfalls-ai/landfall#2408. PR for this work: landfalls-ai/landfall#2409.
- The learning review can quote a staged, never-admitted finding: `compactTimeline` in
  `org-learning.service.ts` removes quarantined claims only. Seen on 3 of 4 resolved rooms in
  the T0 soak. Filed as landfalls-ai/landfall#2410.

  Both fixed on 2026-10-20 (`specs/20261020-viewer-read-only/plan.md` and the correction note in
  `specs/20261002-second-brain-learning-cycle/plan.md`). Rerun of the persona plays with
  `--end=resolve` on `loop-smoke` against the fixed core-api: 32 checks passed, 0 failed;
  `viewer-writes-refused` reads `chat.message 403, share-link 403, admit 403, status.changed 403`
  and `learning-pass-wrote` passed with the model drafting. The harness no longer gives a viewer
  an agent, since a viewer cannot mint a share link.
- Local Beacon (`qwen3-coder:30b`) converges on some runs and gives up at the 25-call
  guardrail on others for the same scenario (baseline: 3 give-ups; T1 soak: concluded in 3 m
  30 s to 4 m 39 s). Not a product fault; a model-and-load effect the loop makes visible.
