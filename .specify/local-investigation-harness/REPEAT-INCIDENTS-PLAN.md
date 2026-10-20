# Repeated incident testing with several agents and several people, locally

Written 2026-10-19. Status: Phases 0 to 5 run the same day (PR landfalls-ai/landfall#2409);
what each one did and found is in `REPEAT-INCIDENTS-VERIFICATION.md` beside this file. The
text below is the plan as written before the work, with the facts the work corrected
(the two core-api caps, the submodule pin) folded in where they sat.

The question this answers: how do we run an incident through Landfall again and again, on this
machine, with more than one person in the room (each with a real role) and more than one kind
of agent (Beacon, scripted `landfall serve` agents, real Claude Code sessions, the Claude desktop
app), and know after each run whether the product still does what it did last time.

The short answer: almost every piece exists as a one-shot harness. What is missing is (1) real
roles for the people, (2) a runner that repeats a run and cleans the room between runs, and (3) a
summary that compares one run with the last. This plan reuses the harnesses and adds those three.

## 1. What exists, and what each one proves

| Entry point (`pnpm nx run diagnosis-agent:<target>`) | People | Agents | Model | Time | Proves |
|---|---|---|---|---|---|
| `collab-harness -- --users=N --agents-per-user=M` | N real org members, one owner and N-1 responders | N×M scripted `landfall serve` agents, each in its own XDG dirs, joined by its own human's link | none (the `quiet` play needs one) | about 1 min | What crosses between people's agents: notes ungated, findings held until an admin admits or a second human corroborates, artifacts, presence, search, reactions; publish-to-visible latency per observer |
| `local-harness -- --scenario=<key>` | 1 | Beacon on Ollama, plus one scripted investigator | yes | 3 to 10 min | Beacon converges, widgets match the scenario and live-update, a chat reply arrives, org memory carries forward, architecture map surfaces |
| `terminal-harness -- --script=busy|idle|hold|smoke` | 3 (alice at a real terminal, bob and carol scripted) | one real Claude Code with the mod, two scripted agents | optional (`--no-beacon`) | 5 to 10 min | How much the room interrupts a person working in Claude Code; an interruption ledger, a cast and an mp4 |
| `pair-harness -- --story=aws-trio|cache-pair|edge-live|edge-widgets|full-demo` | 4 (owner plus three responders; "commander" and "viewer" are names only) | up to three Claude Code terminals, the Claude desktop app, browsers | yes | 10 to 20 min | The full picture, recorded: terminals, desktop, web wall, latency.json |
| Practice sandbox (`POST /o/:slug/practice/runs {scenario}`) | any member | Beacon through a room-scoped connection | yes | 3 to 5 min | A catalog incident with its own LocalStack account and bucket, Demo button, hints, End with cleanup |

Scenario keys for `--scenario` (`libs/simulation/src/scenarios/index.ts`): `cloudfront-5xx`,
`payments-degraded`, `db-pool-exhaustion`, `queue-backlog`, `cache-stampede`,
`adversarial-misleading`. Practice catalog, playable today: `one-bad-value`, `everything-is-red`.
The pair harness's `cascade-demo` and `web-edge-demo` are long-running simulators, not registry
scenarios.

Guides: `COLLAB-QUICKSTART.md`, `TERMINAL-UX-QUICKSTART.md` in this directory;
`demos/lab/INCIDENT-RUNBOOK.md` for the hosted lab (production, not local).

### The four gaps

1. **Roles.** Every harness invites every non-first user as `responder`
   (`libs/diagnosis-agent/local-harness/collab/fleet.ts:24`). No run has ever had an admin who
   is not the owner, or a viewer. A role is set only at invite time; there is no role-change
   route. So "multiple personas" today means owner plus responders, nothing else.
2. **Repetition.** No harness has an iteration, soak or compare mode. `local-harness` and
   `collab-harness` leave their rooms open, and alert dedup (#2168) folds the next fire of the
   same scenario into the still-open room, so a naive shell loop tests one room N times.
   `terminal-harness` is the only one that resolves its room (`terminal/room.ts:150`).
3. **Comparison.** Each run writes `report.json` (collab, local), `ledger.json` (terminal) or
   `latency.json` (pair) into `.runs/`. Nothing reads two of them side by side.
4. **Hosted-only seats.** `demos/lab/seats.mjs` and `demos/recording/seats.sh` point at
   `app.landfalls.ai`; the Claude desktop seat exists only inside `pair-harness`.

## 2. The environment (one-time per machine, then per session)

Servers, all from this checkout:

```
pnpm dev:up                                   # postgres, valkey, nats, openfga, mailhog :8025, localstack :4566, ...
pnpm nx run persistence:db:generate
ollama serve                                   # local; or the LAN box in OLLAMA_BASE_URL when it answers
ADMISSION_GATE_ENABLED=true INTEGRATIONS_ALLOW_INSECURE_URL=true PRACTICE_ENABLED=all \
  OLLAMA_BASE_URL=http://localhost:11434/v1 OLLAMA_MODEL=qwen3-coder:30b \
  pnpm nx serve core-api                       # :3001; process env beats .env
pnpm nx serve web                              # :5173
```

Preflight the harness bootstrap already enforces: `.env` has `DIAGNOSIS_DATA_SOURCE=live` and
`DIAGNOSIS_RUN_TIMEOUT_MS>=600000`, `/health/ready` is green, Ollama answers, a `landfall`
binary resolves (`LANDFALL_BIN` or PATH; `/opt/homebrew/bin/landfall` is 0.10.5 and `dev` pins
the submodule at v0.10.0; either carries the Claude Code mod, so prefer the installed binary
and check `git submodule status` before trusting a checkout's copy, which goes stale).

For terminal and pair runs: `claude`, `tmux`, `asciinema`, `agg`, `ffmpeg` (all via brew).
Desktop stories need macOS Accessibility and Screen Recording for iTerm2 and the Mac unlocked.

Rules every loop must keep (each one cost a session once):

- **One Ollama inference at a time.** The `.runs/.lock` PID lock already serialises
  model-bearing runs; the loop runner must take the same lock, never run two tiers with a model
  concurrently, and must not run while the operator is debugging Beacon.
- **Register throttle 5 per 15 min, login 10 per min.** Create the people once, cache
  `.runs/collab/session-<org>.json`, reuse. Fresh users per iteration is out, and so is a
  fresh org per matrix: core-api caps a person at two owned organizations
  (`ORGS_MAX_PER_USER`), and alice already owns `collab-harness` and `loop-smoke`. The loop
  reuses one org and closes its rooms; that is what `--end` is for.
- **Ten hand-declared incidents per org per rolling day** (`AI_INCIDENTS_PER_ORG_PER_DAY`,
  default 10): every T0 room is one. A local core-api that serves loops runs with
  `AI_INCIDENTS_PER_ORG_PER_DAY=1000` (and `ORGS_MAX_PER_USER=20` to allow a scratch org);
  the runner stops with a BLOCKED headline, not a row of failures, when the cap bites.
  Trigger-opened (T1, T2) and sandbox (T4) rooms do not count against it.
- **Close the room between iterations** with a human-only `status.changed` (`resolved` when the
  run should feed the postmortem and the Company second brain, `archived` when it should not).
  Otherwise dedup folds the next fire into the open room.
- **Agents run from a neutral cwd.** The CLI holds any share whose text names the working
  directory's basename; a seat inside this repo cannot say "landfall". The harnesses already use
  `runDir/<who>/checkout-service`; keep that.
- **One identity per XDG triple** (`XDG_CONFIG_HOME`, `XDG_STATE_HOME`, `XDG_RUNTIME_DIR`),
  runtime path short (`/tmp/lfp/<who>`, macOS caps socket paths near 104 bytes). Never copy a
  `credentials.json` between identities: the refresh token rotates and signs the original out.
- **Never `pkill -f "landfall serve"`**: it kills the operator's own Claude Code MCP server.
  Kill by PID. Never `seats.mjs clean` next to a pair run (`rm -rf ~/lf-live` takes the
  desktop seat with it).
- **Edge rate limit 60 requests per 10 s** per identity; pace pollers.
- **Local DB is db-push based.** A 500 on org creation after a merge means a migration is
  missing locally; apply its SQL with `psql`, never `db push --accept-data-loss`.

## 3. People: the persona fixture

One JSON file, `personas.json`, in the `--users-file` shape the collab harness already reads,
extended with `role`:

```json
[
  { "name": "alice", "email": "collab-alice@landfall.local", "role": "owner" },
  { "name": "adam",  "email": "loop-adam@landfall.local",    "role": "admin" },
  { "name": "bob",   "email": "collab-bob@landfall.local",   "role": "responder" },
  { "name": "carol", "email": "collab-carol@landfall.local", "role": "responder" },
  { "name": "vic",   "email": "loop-vic@landfall.local",     "role": "viewer" },
  { "name": "zed",   "email": "loop-zed@landfall.local",     "role": "owner", "org": "loop-other" }
]
```

What each persona is for, and what the run asserts about them:

| Persona | Role | Seat | Asserts |
|---|---|---|---|
| alice | owner | Claude Code terminal (tier 2+), else scripted | can declare, resolve, share the wall; her agent's finding is staged, not visible |
| adam | admin, not owner | browser or scripted | admits a staged finding directly with a reason (Settings → Governance "Admins may admit items directly" on); the admission is audited; can turn that switch off and the next admit is refused |
| bob, carol | responder | scripted `landfall serve`, bob on Claude desktop in tier 3 | corroboration admits bob's finding (bob's post counts as his own vote, carol's is the second); a responder cannot admit directly; cannot `status.changed` |
| vic | viewer | browser only (Playwright context with `landfall.accessToken`) | sees the room and admitted items only; every write (chat, admit, resolve, share-link mint) is refused; manager brief reads |
| zed | owner of a second org | API only | sees no incident, no artifact, no memory, no brain page from the loop org (tenant isolation, RLS) |
| api-key principal | key minted by alice | API only | can read and append where a human can, is allowed to adopt a shared wall (#2273 decision) |

Why the roles matter: OpenFGA maps owner and admin to `organization#admin`, everything else to
`organization#member` (`deploy/docker/openfga/authorization-model.fga`). A loop without adam and
vic never exercises the admin branch of the admission gate as a non-owner, and never exercises a
member who may read but not write.

## 4. Agents: who is in the room besides the people

| Agent | How it joins | Deterministic | Use in the loop |
|---|---|---|---|
| Beacon | `POST /o/:slug/incidents/:id/diagnose` (or the trigger starts it) | no, model | tier 1+; the one thing that needs Ollama |
| Scripted `landfall serve` (`collab/mcp-investigator.ts`, plays in `collab/plays.ts`) | share link minted by its human, stdio JSON-RPC | yes | every tier; the cheapest observer of "what crossed" |
| Claude Code with the mod (`terminal/`, tmux + asciinema) | link pasted into the prompt | no, but scripted keystrokes | tier 2; the interruption ledger |
| Claude desktop app (`terminal/desktop/*.swift`, osascript + OCR) | link pasted into the Code tab | no | tier 3 only; slow and needs the screen |
| Hosted connector (`claude.ai landfalls`, read-only) | the operator's own session | n/a | not in the loop; a manual check per release |

Delivery semantics the assertions rely on: the server stages, admits and pushes in about 0.1 s;
an agent sees news on its next tool call of any kind, so a play that wants the delta in a
specific call must call `get_updates` first; the daemon leaves a room one minute after its last
reader and a single-use link cannot rejoin (mint a new one per seat per iteration).

## 5. Incident sources, and how each starts and ends a room

| Source | Start | End between iterations |
|---|---|---|
| Registry scenario through LocalStack and the ingest trigger | `--scenario=<key>` (collab, terminal, local) | `status.changed` resolved or archived by the owner, then re-fire |
| Web-declared incident | `POST /o/:slug/incidents {title, severity}` (collab default) | same |
| Practice run | `POST /o/:slug/practice/runs {scenario}` then poll `GET .../runs/:id` until not `preparing` | `POST .../runs/:id/end` (204); cleanup removes the bucket, log groups, credentials; the room goes `archived`; `PRACTICE_MAX_CONCURRENT` is 1, so strictly serial |
| Generic trigger webhook | `POST` to the generic trigger with a synthetic alert | same as scenario |

Resolve feeds the postmortem and the second brain's learning pass; archive does not. The loop
resolves one room per scenario per iteration (so lifecycle assertions run) and archives the
rest.

## 6. The matrix: tiers

Each tier is a reason to run, not a size. Lower tiers run more often.

| Tier | Command | People | Agents | Model | Wall time | Run when |
|---|---|---|---|---|---|---|
| **T0 smoke** | `collab-harness -- --users-file=personas.json --org=loop-smoke --skip=quiet` | alice, adam, bob, carol, vic | 4 scripted (vic has none) | no | about 1 min | every iteration; before every PR that touches the room, gate, edge or CLI |
| **T1 Beacon** | `collab-harness -- --users-file=... --scenario=<key> --observe-timeout=120000` then the `local-harness` checks on the same room | same | same plus Beacon | yes | 3 to 10 min | nightly over all six scenarios; before a model or prompt change |
| **T2 terminal** | `terminal-harness -- --script=busy --scenario=cache-stampede --users-file=... --permissions=default` | alice real, bob and carol scripted | Claude Code with the mod | optional | 5 to 10 min | before a CLI release or a hooks/mod change |
| **T3 full** | `pair-harness -- --story=full-demo --permissions=default` | 4 | terminals, desktop, two browsers | yes | 15 to 20 min | before a demo or a release; by hand, attended |
| **T4 practice** | `POST .../practice/runs {scenario}` for each playable card, then the T0 plays on that room | alice plus adam | scripted plus Beacon | yes | 3 to 5 min each | nightly; it is the only path that exercises room-scoped connections and cleanup |
| **T5 soak** | T0 ×20 then T1 over all scenarios ×3, serial, overnight | | | yes | about 3 h | weekly; after a realtime, gateway, kv or event-bus change |

## 7. The runner: `incident-loop`

A new nx target in `libs/diagnosis-agent/project.json` beside the others, file
`local-harness/loop/index.ts`, a thin orchestrator that only calls what exists:

```
pnpm nx run diagnosis-agent:incident-loop -- \
  --tiers=t0,t1 --scenarios=cache-stampede,cloudfront-5xx --iterations=5 \
  --personas=personas.json --org=loop-smoke \
  [--resolve-every=1] [--baseline=<runId>] [--stop-on=fail|never] [--keep-last-room]
```

Per iteration:

1. Take `.runs/.lock` if any selected tier bears a model.
2. Ensure the people exist (cached session; register only on a cache miss, with the throttle
   message surfaced, not swallowed).
3. For each scenario: open the room (fire the trigger, or create, or start a practice run),
   run the tier's harness against `--incident=<id>` (every harness already accepts it), mint a
   fresh link per agent seat.
4. Run the persona plays (section 8) as the relevant identity.
5. Resolve the room on iterations where `i % resolve-every == 0`, else archive. Wait for the
   lifecycle assertions (postmortem present, learning pass wrote something) only on resolved
   rooms.
6. Append one row to `.runs/loop/<loopId>/iterations.jsonl`: iteration, tier, scenario,
   incident id, every check with pass/fail and `genuineEvidence`, the timings below, the run
   directory of the underlying harness.

At the end: `summary.json` and `summary.md` with pass rate per check, median and p95 of each
timing, and a `diff` block against `--baseline` (checks that went green to red, timings that
moved more than 50 % or 5 s). A check that fails in one iteration out of N is a flake row, not a
failure, until it fails twice in a row; `--stop-on=fail` honours only the second.

Timings worth keeping per iteration (most already exist in the harness reports):

- trigger to `incident.opened`; room open to Beacon's first `agent.step`; to first widget; to
  `agent.run.concluded`
- `share_with_room` return time; staged to admitted; admitted to visible for each observer
  (collab already measures publish-to-visible per observer)
- link mint to join; join to first `get_brief`
- resolve to postmortem; resolve to the learning pass's first written lesson
- interruption counts from the terminal ledger (stop-hook blocks, plumbing-only digests)

Logs: the runner never captures the harness output into memory; it tees to `run.log` in the
iteration's directory and prints one line per check.

## 8. Persona plays to add (collab `plays.ts`, each one a Check)

These are the assertions sections 3 and 4 promise. Each is small; all read the same room.

- `admin-direct-admit`: adam (admin, not owner) admits bob's staged finding with a reason; the
  audit row carries the reason; alice's agent sees it on its next call.
- `admin-switch-off`: adam turns "Admins may admit items directly" off; the next direct admit
  is refused; turned back on at the end.
- `responder-cannot-admit`: carol's direct admit is refused (403); carol corroborating admits it.
- `viewer-read-only`: vic reads the room and the manager brief; chat, admit, share-link mint,
  `status.changed` each refused; vic never appears as an author anywhere.
- `human-only-events`: bob's agent trying `context.attached`, `steer.recorded`,
  `status.changed` is refused (`HUMAN_ONLY_EVENT_TYPES`).
- `tenant-isolation`: zed lists incidents, artifacts, brain index, org memory: nothing from the
  loop org; a direct GET by id is 404, not 403.
- `api-key-principal`: alice's key reads the timeline and adopts the shared wall.
- `handoff-brief`: after a resolve, the known/tried/pending brief exists and names the admitted
  finding, not the staged one.
- `brain-learned`: after a resolve, `brain_recent_changes` shows a lesson from this incident; on
  the next iteration, Beacon's run cites it (`org-memory-cited` already exists in local-harness).
- `second-fire-folds`: a re-fire while the room is open folds into it (dedup); after resolve a
  re-fire opens a new room. This pins the behaviour the loop depends on.

## 9. Phases

**Phase 0, today, no code.** Run the matrix by hand with what exists and write down the numbers
as the first baseline:

```
# T0 five times, closing the room by hand between runs (owner token from .runs/collab/session.json)
for i in 1 2 3 4 5; do
  pnpm nx run diagnosis-agent:collab-harness -- --users=4 --org=loop-smoke --skip=quiet
  # POST /o/loop-smoke/incidents/<id>/events {type:'status.changed', expectedSeq, payload:{status:'archived', reason:'loop'}}
done
# T1 once per scenario, serial
for s in cache-stampede cloudfront-5xx db-pool-exhaustion; do
  pnpm nx run diagnosis-agent:terminal-harness -- --script=smoke --scenario=$s --no-video   # resolves its room itself
done
# T4 once
curl -X POST .../o/loop-smoke/practice/runs -d '{"scenario":"one-bad-value"}'; ... end
```

Deliverable: `.runs/loop/baseline-2026-10-19/` kept out of git, and a short note in this file's
"Baselines" section with the pass rates and p95s. This is also the dry run that tells us which
of the stale guide claims (section 11) bite.

**Phase 1, roles and clean exits (one PR, harness only).**
`fleet.ts`: honour `role` per users-file entry (default `responder`; `owner` creates or owns the
org; a second `org` field creates and pins a second org). `collab/index.ts`: `--end=resolve|archive|keep`
(default `archive`), reusing `terminal/room.ts`'s `setStatus`. Print the real war-room URL
(`/?warroom=1&slug=&incident=`), not the org page. Add `--org` and `--users-file` to
`pair-harness` (it is hard-coded to `collab-harness`). Acceptance: T0 runs five times in a
row with one command each and five distinct incident ids.

**Phase 2, the runner.** `incident-loop` as in section 7, T0 and T1 only, `iterations.jsonl`,
`summary.md`, `--baseline`. Acceptance: a 10-iteration T0 loop and a 3-scenario T1 loop each
finish unattended, and the summary flags a deliberately broken check (run once with
`CHAT_REACTION_ALWAYS_REPLY=true` to see `quiet` go red).

**Phase 3, persona plays.** Section 8, one Check each, behind `--skip=`. Acceptance: every play
has `genuineEvidence` true at least once, and `viewer-read-only` plus `tenant-isolation` are
in the default T0 set.

**Phase 4, seats in the loop.** T2 through the runner (terminal harness already resolves its
room); T4 practice start and end as a source; the desktop seat stays attended (T3), never
looped. Acceptance: a nightly `--tiers=t0,t1,t4` run over all scenarios completes in under two
hours on the local model.

**Phase 5, soak and triage.** `--iterations=20`, a `flakes.md` listing checks that failed once
and passed on retry, with the harness run directory to look at. Decide per flake whether it is a
product bug (file it) or a harness timing (fix the play). Acceptance: one weekly soak whose
`diff` block is empty against the previous week.

Later, not planned here: a launchd entry for the nightly (PLAN.md deliberately kept runs
on-demand; revisit after Phase 5 shows the loop is quiet), and recording a T3 run as a demo
cut (`demos/recording/README.md` is the process).

## 10. What a green run means, and what it does not

Green at T0 means the room, the gate, roles, tenancy and delivery semantics hold with no model.
Green at T1 means Beacon converged on this scenario on this model in this time; it says nothing
about a different model or Bedrock in production. Green at T2 means a person at a terminal was
interrupted no more than the baseline. Nothing here sees the hosted MCP App canvas, the Edge
desktop app's own panel (`apps/edge`), real voice media, or Buzz; those keep their own checks.

## 11. Guide fixes to make in the Phase 1 PR

Found while taking the inventory; each one would mislead the next person running the matrix.

- `COLLAB-QUICKSTART.md`: `--skip` also takes `artifact-content`, `voice`, `reactions`,
  `quiet`; `--users=4` does not hit a seat limit (pair-harness runs 4); the edge surface does
  have `read_artifact`; "no model" is true except for the `quiet` play (CLAUDE.md says the same).
- `PLAN.md`: header still says "DRAFT, not yet built"; names `local-harness.mjs` (it is
  `index.ts`); lists 2 scenarios of 6; names `qwen3.8`.
- `TERMINAL-UX-QUICKSTART.md` and the `terminal/index.ts` header: `--script` also takes
  `hold`; `--keep-room`, `--mod`, `--snap-ms` undocumented; the `--mod` example path holds an
  earlier mod on tags before v0.10.0 (the `dev` pin is v0.10.0; a stale checkout of the
  submodule misleads, which is how the first draft of this plan got it wrong).
- `pair.ts` header: stories `terminal-probe` and `desktop-probe` exist; `--compose` defaults
  `--speed` to 2.
- `demos/lab/lab.sh` header: `break` and `fix` also take `connlimit`.
- `specs/20261002-124029-practice-rooms/plan.md`: cap default is 1 in code, not 3; the practice
  CLI and the sandbox console routes it promises do not exist.

## Baselines

Phase 0, 2026-10-19, harness as of `dev` 783eb531, core-api from the same commit on :3001 with
the gate on, local Ollama `qwen3-coder:30b`, CLI 0.10.5, org `collab-harness`, four people
(owner plus three responders, one scripted agent each).

**T0 (no model), 5 runs, `--users=4 --skip=quiet`, room archived by hand after each:**
5 of 5 runs green, 19 of 19 checks each, 42 to 44 s wall per run, five distinct rooms.
Publish-to-visible latency per play over the 5 runs (15 observer samples each):

| play | median | p95 |
|---|---|---|
| note-broadcast | 1588 ms | 1593 ms |
| finding-admin (staged to visible after an admin admit) | 81 ms | 96 ms |
| finding-corroborate | 50 ms | 63 ms |
| artifact-handoff | 31 ms | 46 ms |
| reactions-visible-to-agents | 20.3 s | 20.4 s |

Raw rows and logs: the session scratchpad `baseline-t0/` (not in git); harness reports under
`libs/diagnosis-agent/local-harness/.runs/collab/collab-17924004*` in the main checkout.

**T1 (Beacon on local `qwen3-coder:30b`), one run per scenario, `--scenario=<key> --users=4
--skip=quiet`, then `POST .../diagnose` by hand (the collab harness's scenario path only fires
the trigger), room resolved after Beacon stopped:**

| scenario | checks | diagnose | first `agent.step` | Beacon stopped | how | queries | widgets rendered |
|---|---|---|---|---|---|---|---|
| cache-stampede | 18/19 | 202 | 50 s | 296 s | gave up, `max_model_calls` (25) | 23 | 1 |
| cloudfront-5xx | 18/19 | 202 | 50 s | 290 s | gave up, `max_model_calls` (25) | 24 | 0 |
| db-pool-exhaustion | 18/19 | 202 | 47 s | 353 s | gave up, `max_model_calls` (25) | 24 | 0 |

The one failing check on every scenario run is `join-brief`: a trigger-opened room carries no
`title` on `incident.opened`'s payload, so the play had nothing to look for and the anti-vacuity
guard failed it (fixed in Phase 1's PR by reading the title from the incidents listing). The
give-ups are the local-model pattern feature 120 and the 2026-10-03 note describe: the 30B model
keeps querying and never concludes; production Beacon (Bedrock) is not measured by this tier.
The learning pass wrote `memory.learned` on two of the three resolved rooms within the run.
