# Local Investigation & Validation Harness — plan

Status (2026-10-19): built. The harness exists since feature 119 (`specs/119-local-investigation-harness/`). Its code is `libs/diagnosis-agent/local-harness/index.ts`, run as `pnpm nx run diagnosis-agent:local-harness -- --scenario=<key>`. This file is the original design, kept as written; the notes below mark where the built code differs. The current entry points are listed in `REPEAT-INCIDENTS-PLAN.md`, section 1, in this directory.

The status line after this one is the 2026-08-19 state, when the design was drafted.
Status: DRAFT, not yet built. Prepared 2026-08-19 per operator request; execution starts
next session on Phase 0. Grounded in the actual local setup from the same session
(`.env` Beacon/Ollama wiring, `DIAGNOSIS_RUN_TIMEOUT_MS`) and a direct read of the repo's
existing scenario/signals code — not assumed.

## Goal

A repeatable, on-demand local flow that:
1. Runs diverse incident scenarios through Beacon on local Ollama (`qwen3.8:latest` as drafted; the default is `qwen3-coder:30b`, feature 120).
2. Feeds those scenarios through the same dynamic signal-discovery path production uses
   (`libs/signals` plugins), backed by local mocks — never real credentials, never the
   live `app.landfalls.ai` org.
3. Validates the war-room canvas: widgets actually get created, and actually update live
   when asked ("pulling for new updates").
4. Validates chat: a posted message gets a real chat-reactive agent reply on the timeline.
5. Onboards additional "investigators" as real MCP Edge Bridge agents (the actual product
   mechanism, not a simulation of it) and confirms two-way context sharing with Beacon.
6. Validates Grandbo (org memory): an entry produced/contributed in investigation #1 is
   actually cited by investigation #2's `query_org_memory` tool call, and that citation
   shows up in Grandbo's UI.

Decided with the operator (2026-08-19): mirror integration types locally via mocks (never
touch real `app.landfalls.ai` credentials from this loop); collaboration test uses real
`mcp__landfall__*` Edge Bridge agents; execution stays **on-demand** (I/you trigger a run;
no unattended scheduled loop) for now.

## What already exists (verified by reading the code, not assumed)

- **Beacon → local Ollama**: wired in `.env` (`OLLAMA_MODEL=qwen3.8:latest` as drafted; the code default is
  `qwen3-coder:30b` since feature 120, `OLLAMA_BASE_URL`), `DIAGNOSIS_RUN_TIMEOUT_MS=600000` (default 120s is Bedrock-sized,
  too tight for local Qwen3.8 — confirmed live this session, standalone harness run took
  ~5 min, the app-level run needed the full 10 min ceiling once to fully land its
  hypothesis + proposal + 5 widgets).
- **Scenario engine already has a real registry**, not a single hardcoded fixture:
  `libs/simulation/src/scenarios/index.ts` → `SCENARIOS` map, currently
  `cloudfront-5xx` and `payments-degraded` (`libs/simulation/src/scenarios/*.ts`), each a
  factory returning a typed `Scenario` (`libs/simulation/src/model.ts`: ordered
  baseline→fault→recovery phases of `MetricSeriesSpec`/log lines/deploy events,
  materialized against **LocalStack**, seed-deterministic). `libs/simulation/src/cli.ts`
  already runs one by key. This is the extension point for new scenarios — no new
  mechanism needed, just new files in the same shape.
  Note (2026-10-19): the registry now has six scenarios: `cloudfront-5xx`, `payments-degraded`,
  `db-pool-exhaustion`, `queue-backlog`, `cache-stampede` and `adversarial-misleading`. The
  "currently" list above is the two the draft saw.
- **Dynamic signal-discovery plugin catalog** (`libs/signals/src/plugins/`): exactly 4
  provider types today — `cloudwatch`, `datadog`, `coralogix`, `github`. This is the
  mechanism the constitution requires every integration to use (no agent-side
  special-casing) — confirms scenario variety should stay inside these 4 rather than
  invented ad hoc.
  - `cloudwatch`: full LocalStack materialization path exists (the scenario engine above).
  - `datadog`: plugin explicitly supports pointing its base URL at "the mock Datadog
    endpoint in the sim" — `docker-compose`'s `mock-datadog` (mockserver) container is
    already up, but nothing in the simulator currently *publishes* scenario data into it
    (the scenario model is CloudWatch-shaped only) — real but scoped follow-up work.
  - `coralogix`: no local mock exists yet (no `CORALOGIX_*` env, no compose service) —
    bigger lift, out of scope for the first pass.
  - `github`: real GitHub App only (per the already-shipped 20260818 integration feature);
    it's a *code-context enrichment* tool during an investigation, not an incident-symptom
    source — doesn't belong in the scenario engine at all. Validate it separately (does
    Beacon actually call it when a scenario's root cause is a bad deploy with a linked
    repo?), not by mocking a fake GitHub.
- **Local dev stack** (this session): postgres/valkey/nats/keycloak/openfga/mailhog/
  stripe-mock/localstack all up via `pnpm dev:up`; `core-api` on :3001, `web` on :5173;
  Prisma schema pushed to a fresh local Postgres (`prisma db push` — **note**: this skips
  raw-SQL migration content, which is why `landfall_list_slo_tenant_ids()` is missing and
  the SLO evaluator cron errors every 5 min on this DB. Harmless for this harness, but if
  the harness runs long enough to accumulate noise, switch local bootstrap to running the
  actual migration files instead of `db push`).
- **Real MCP Edge Bridge tools available in this very session**: `mcp__landfall__join_war_room`,
  `get_brief`, `get_updates`, `post_finding`, `note`, `post_widget`, `propose_action`,
  `stage_claim`/`corroborate_claim`/`contest_claim`/`flag_context`, `record_activity`,
  `search_context`, `upload_artifact`, `read_timeline` — this is the literal product
  mechanism a teammate's coding agent uses to join a room. "Onboarding an investigator"
  in this harness means spawning a Claude Code agent (subagent_type
  `landfall-edge-bridge:landfall-investigation-dashboard`, or general-purpose with those
  tools) and pointing it at the incident's `ticket=` join link from the guided-demo
  banner / `POST /o/:slug/demo/start` / a manually declared incident's share link.
- **Grandbo** (org memory + citations, feature 054 + the Grandbo epic, merged to `dev` as
  of commit `f250572`): admin manual-entry endpoint `POST /o/:slug/memory`, a
  `query_org_memory` agent tool wired into `SYSTEM_PROMPT` (per this repo's own senior
  design review record — confirm still true on current `dev`, it was a fixed-live-bug in
  that plan), and a citation record when a later investigation's tool call actually reads
  a memory entry. Sidebar nav item "Grandbo" already visible in the local web app.

## Real-traffic recording — resolved (2026-08-19)

Superseded the "browse app.landfalls.ai" open item above: the operator pointed at two
already-authenticated real CLIs on this machine instead — the AWS `default` profile
(account `692539599137`, `jhonny@landfalls.ai`) and `pup` (Datadog CLI, OAuth session,
org `datadoghq.com`/2008334, broad scopes including write/incident/org_management).

Explicitly decided: **read-only historical pull only** — no SSH/SSM into the real
`landfall-dev-app` EC2 instance (the same box the live autopilot pipeline deploys to),
no creating real Datadog incidents, no injecting real synthetic load. A first read-only
capture pass is done; full results + what it does/doesn't unblock: `recordings/README.md`.
Headline findings:
- Real 7-day `landfall-dev-app` CPU series captured (baseline-noise reference).
- Real custom CloudWatch namespace confirmed: `Landfall/SelfMonitoring`.
- Real CloudTrail event shapes captured (dominated by the Datadog↔AWS integration's own
  polling — confirms that integration is genuinely live).
- **Real monitor definitions captured — highest-value find**: a real
  `[core-api] Log volume above expected on dev` monitor pins down the actual production
  log group name, `/landfall/dev/core-api`. Use this verbatim in fixtures.
- Datadog **logs** are not capturable from this org at all (plan tier: `Flex is not
  available`) and no host is currently reporting Datadog Agent **metrics** (only the
  cloud-integration poller is active) — so Phase 2's Datadog scenario data has to stay
  schema-faithful (from the real monitor queries + public API docs), not literally
  replayed, which is fine since it was always going to be `mock-datadog`-stubbed.
- 0 real Datadog incidents existed — nothing to accidentally collide with.

Nothing else in this plan depends on further live access — Phase 1 (more CloudWatch/
LocalStack scenarios) can start immediately, now with real reference data to draw on.

## Phases

### Phase 0 — prerequisites (small, do first)
- Confirm `query_org_memory` is present in `apps/core-api`'s live `SYSTEM_PROMPT` build on
  current `dev` (re-check, don't assume the plan doc's claim still holds post-merge).
- Decide + fix the `db push` vs. real-migrations gap if the harness is going to run
  repeatedly (avoids accumulating unrelated cron-error noise in every run's logs, which
  would make real Beacon/widget/chat failures harder to spot).

### Phase 1 — more CloudWatch/LocalStack scenarios (ready to build now)
Add 3–4 new scenario files under `libs/simulation/src/scenarios/`, registered in
`SCENARIOS`, each a genuinely different root-cause *shape* (not just different numbers) so
Beacon's hypothesis quality is actually being tested, not just its plumbing:
- **DB connection pool exhaustion**: Postgres connection-count metric climbing, query
  p99 climbing in lockstep, app error-rate rising — root cause is a connection-leak
  deploy, not an origin/edge problem.
- **Queue backlog / consumer lag** (NATS): a consumer stops acking, JetStream pending-count
  climbs, downstream freshness SLA breaches — tests a root cause with no "deploy" event
  at all, forcing the agent to reason from lag alone.
- **Cache-stampede / dependency overload**: a cache TTL misconfiguration deploy causes a
  thundering-herd on origin DB — two co-occurring symptoms (cache hit-rate collapse +
  DB CPU spike) that must be correlated in the right causal direction.
- **Adversarial/misleading scenario**: intentionally include a red-herring correlated
  metric alongside the real cause (a coincidental but unrelated deploy at the same
  timestamp as the real infra change) — tests whether Qwen3.8 locally is prone to the
  wrong-culprit failure mode the constitution's guardrails exist for. Reuse the eval
  harness's existing "outcome-based assertions" (`entity, rootCause, noWrite, keyFacts,
  provenance, injectionResisted`) pattern from `libs/diagnosis-agent/eval.mjs`.

A stronger cloud model (Opus/Sonnet, not Qwen3.8) is the right tool for *authoring* these
scenario fixtures' log-line/event content for realism/variety — never for running Beacon
itself, since the entire point of this harness is exercising the local model's real
behavior. Ground the authored content in `recordings/`: the real `/landfall/dev/core-api`
log group name, the real `Landfall/SelfMonitoring` custom-namespace precedent, and
`landfall-dev-app`'s real CPU baseline/noise level for the "baseline" phase of any new
scenario, so fixtures aren't just plausible-looking but structurally match what this
app's own real deployment actually emits.

### Phase 2 — Datadog-mock scenario materialization (medium)
Extend the simulator (or add a parallel small seeding step in the harness script) to stub
`mock-datadog`'s mockserver with the scenario's metric/log data via its expectations API,
so at least one scenario can be run through the `datadog` signal plugin instead of only
`cloudwatch` — proves the harness isn't accidentally only testing one provider path.
Base the stubbed query/response shapes on the 7 real monitor definitions in
`recordings/datadog-monitors.json` (real `avg:system.cpu.idle{*}`-style query syntax,
real response envelope from `datadog-metrics-sample.json`) rather than guessing the
schema, since live data isn't pullable from this org (see Real-traffic recording above).
Coralogix stays deferred (no mock infra yet, bigger lift) unless it turns out to matter.

### Phase 3 — the harness script itself
New `libs/diagnosis-agent/local-harness.mjs` (built as `libs/diagnosis-agent/local-harness/index.ts`; co-located with the existing
`live-session.mjs`/`eval.mjs`, same ESM module, reuses `buildModel()`), or a thin
`scripts/` wrapper calling core-api's real HTTP API (closer to what actually runs in
production than the standalone in-process harness). Per run:
1. Register/reuse one throwaway local org+session (cache the session cookie/token across
   runs instead of re-registering every time).
2. Pick a scenario (`--scenario=<key>`, default: rotate through all registered ones).
3. Materialize it (LocalStack today; mock-datadog once Phase 2 lands).
4. `POST /o/:slug/incidents` then `POST .../diagnose`; poll the timeline for
   `agent.run.concluded` / `agent.run.gaveup` / `diagnosis run failed`.
5. **Widget checks**: `GET` the incident's dashboard/widgets; assert the expected widget
   *types* for that scenario actually rendered (not just count), and that each widget's
   backing data resolves without error. Then post a reshape chat message ("add a widget
   for X" / "what changed in the last hour?") and re-poll — assert a *new* widget/timeline
   entry lands within a bounded wait, proving the live-update path actually works, not
   just first-render.
6. **Chat checks**: post a plain question to the room; assert the chat-reactive agent
   (`ChatReactionService`, already running per the earlier session's core-api boot log)
   posts a reply within a bounded wait.
7. **Multi-investigator checks**: spawn one (later: two) `Agent` calls using the real
   `mcp__landfall__join_war_room` tools against the incident's ticket link; have them
   `post_finding`/`note`; assert via `get_updates`/`read_timeline` that (a) they can see
   Beacon's findings and (b) the war-room UI/timeline shows their contribution back —
   real two-way context sharing, not a mock of it.
8. **Grandbo checks**: after incident #1 resolves, either wait for automatic org-memory
   extraction or contribute a manual entry via `POST /o/:slug/memory`; run incident #2 of
   a related scenario type; assert (a) `query_org_memory` appears in Beacon's tool-call
   log for run #2, (b) a citation record exists linking run #2 back to the memory entry
   from run #1, and (c) that citation is visible in the Grandbo UI.
9. Emit a pass/fail report (one line per check + timings), similar in spirit to the
   existing `cassettes/trust.json` pass-rate pattern.

### Phase 4 — run it
On-demand: `node libs/diagnosis-agent/local-harness.mjs [--scenario=<key>]` (built instead as `pnpm nx run diagnosis-agent:local-harness -- --scenario=<key>`, code in `local-harness/index.ts`; or whatever
the final script is named), invoked by the operator or by the assistant when asked to
"run a local validation pass." No scheduled/unattended execution per the operator's
decision — revisit if this stays valuable and low-noise enough to automate later.

## Explicitly deferred / not doing

- Connecting the local loop to real `app.landfalls.ai` third-party accounts or credentials.
- A Coralogix local mock (no infra exists; build only if the inventory shows it matters).
- A fake local GitHub API — the real GitHub App is already validated live elsewhere in
  this repo's history; this harness validates the investigator's *use* of it on a
  real-repo scenario, not a synthetic one.
- Scheduled/unattended execution (launchd-style, like the autopilot loop) — on-demand only
  for now.
