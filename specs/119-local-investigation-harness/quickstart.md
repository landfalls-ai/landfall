# Quickstart: Local Investigation & Validation Harness

**Revision note (2026-08-19, post senior design review)**: the original draft's
prerequisites list was materially incomplete (missing `DIAGNOSIS_DATA_SOURCE`, the org's
AWS-to-LocalStack connection, the ingest token, and the `landfall-cli` binary), and its
"ask for the dashboard to be updated" / "post a plain-language question" steps described
mechanisms that don't do what they imply on current `dev` (research.md R2a, R3, R7). Both
are corrected below.

## A real constraint found running this live (2026-08-19, T038; enforced 2026-08-19, feature 120)

**Run one harness invocation at a time.** A local Ollama instance serves one inference at
a time; two concurrent `local-harness` invocations (or one invocation overlapping with a
manual debugging session hitting the same model) starve each other. **This is now
enforced, not just documented**: the harness refuses to start a second concurrent
invocation (a PID-lockfile guard, `libs/diagnosis-agent/local-harness/lock.ts`, feature
120) — it fails immediately with a clear message naming the already-running process,
rather than silently degrading both runs. A crashed/killed prior run's stale lock is
reclaimed automatically, so it never permanently blocks the next run.

**A second, deeper finding this exposed (feature 120)**: even a genuinely clean,
guard-verified single invocation can still fail to converge — this turned out to be a
real local-model-capability limit on certain scenario shapes, not contention. See
`specs/120-harness-findings-fix/research.md` for the full investigation: `qwen3.8`
(the original local default) got stuck in a non-converging query-repeat loop on
`cache-stampede` in 3/3 real attempts, while `qwen3-coder:30b` converged cleanly in 82s
on the same scenario. **The local default model is now `qwen3-coder:30b`**, not `qwen3.8`
(`.env`'s `OLLAMA_MODEL`) — see `CLAUDE.md`'s "Debug Beacon locally" section.

## Prerequisites (the harness fails fast, per FR-016, if these aren't met)

1. Local dev stack up: `pnpm dev:up` (Postgres, Valkey, NATS, Keycloak, OpenFGA, MailHog,
   stripe-mock, LocalStack — the `mock-datadog` mockserver and `observability` profile
   services are not required for this feature's scenarios, which stay on the `cloudwatch`
   plugin).
2. Local Ollama running with a pulled model, and `core-api` configured for it (`.env`:
   `OLLAMA_MODEL`, `OLLAMA_BASE_URL`; `LANDFALL_AGENT_PROVIDER` unset/`ollama`).
3. `core-api` serving (`pnpm nx serve core-api`) — the harness talks to its real HTTP API
   (research.md R2), it does not boot the service itself.
4. Prisma schema applied to local Postgres (`prisma db push`, or real migrations).
5. **`DIAGNOSIS_DATA_SOURCE=live`** in `.env` — the default (`'scenario'`) makes every
   investigation answer from a canned fixture regardless of which scenario ran
   (research.md R9(1)); the harness's own preflight checks this, but it must actually be
   set correctly, not merely detected as missing.
6. **`DIAGNOSIS_RUN_TIMEOUT_MS≥600000`** in `.env` (research.md R9(3) — same fix applied
   locally earlier this session).
7. The `landfall-cli` binary resolvable (it's a git-pinned devDependency of `core-api`,
   `apps/core-api/package.json:65`) — required for the multi-investigator check (R4).
   **Updated 2026-09-03:** that devDependency (the deleted Node CLI) is gone; the harness now
   resolves the Go `landfall` binary from `LANDFALL_BIN` or `PATH` (`brew install
   landfalls-ai/landfall/landfall`, or a build of `external/landfall-cli`).

## Bootstrap (done once per harness session, by the harness itself — `bootstrap.ts`)

- Register (or reuse a cached) throwaway organization + admin user; cache the Bearer JWT
  under `libs/diagnosis-agent/local-harness/.runs/` (gitignored — research.md R7), never
  under `.specify/` (which is git-tracked).
- Configure the org's `aws` connection against LocalStack's endpoint
  (`POST .../integrations/aws/configure`, research.md R9(2)) — required before any
  scenario's `cloudwatch` reads will resolve.
- Mint a per-org trigger ingest token (`POST .../ingest-token`, owner/admin-gated) — used
  to fire each scenario's real incident-creating trigger (see below).

## Run one pass

```bash
# Run the default scenario rotation, all checks:
pnpm nx run diagnosis-agent:local-harness

# Run one specific scenario:
pnpm nx run diagnosis-agent:local-harness -- --scenario=db-pool-exhaustion

# List available scenarios:
pnpm nx run diagnosis-agent:local-harness -- --list-scenarios
```

## Running against the fake source (no vendor account)

Feature `20260906-204144-data-source-sdk` (US6, FR-024) adds a registered fake telemetry
source that declares both `metrics` and `logs`, so the discovery, query, widget and
joining-agent paths can be exercised end to end with no AWS or vendor credentials configured.
Two switches, one on each side:

- **core-api**: start it with `LANDFALL_FAKE_SOURCE=1`. That registers the `fake` integration
  adapter (no secrets) the same way the Buzz adapter is dev-gated; without it the wizard has
  no `fake` card and the harness's bootstrap step below fails fast.
- **the harness**: pass `--with-fake-source`. Bootstrap then configures a `fake` connection
  through the ordinary `POST .../integrations/fake/configure` route, and the run adds the
  `checks/sdk.ts` block.

```bash
# terminal 1
LANDFALL_FAKE_SOURCE=1 PORT=3002 pnpm nx serve core-api

# terminal 2
pnpm nx run diagnosis-agent:local-harness -- --scenario=cloudfront-5xx --with-fake-source
```

Expected in the report: `discover_metrics` and `discover_log_groups` reach both `cloudwatch`
and `fake`; a chart widget is built from `fake` via its `toSeries` adapter and a log widget
via `toEntries`; the spawned `landfall serve` investigator lists `fake` in
`get_signal_catalog` and reads from it with `query_signals`; the `sdk` check is green. The
flag is additive: every existing check still runs against LocalStack's `cloudwatch`
exactly as before. Full verification steps for the feature:
`specs/20260906-204144-data-source-sdk/quickstart.md`.

## What happens

1. Preflight + bootstrap (above).
2. Materializes the scenario against LocalStack, then **fires the scenario's own trigger**
   (`POST .../triggers/ingest` with the minted token) to create the incident — not a bare
   `POST /o/:slug/incidents`, which would leave the agent investigating "an unspecified
   entity" regardless of scenario (research.md R2).
3. Triggers the investigation, polls the timeline for a terminal state within 10 minutes
   (FR-005), retrying on a `409` from any event append with a freshly-read `expectedSeq`.
4. Reads the incident's **timeline** for `agent.widget.*` events (not `GET .../dashboard`,
   which only reflects manually-built dashboard versions and 404s for an agent-only
   incident — research.md R2a) and checks them against the scenario's expected widget
   kinds (FR-006). Then triggers a **second investigation pass on the same incident** and
   confirms at least one new/changed widget event appears within 2 minutes (FR-007) —
   proving the update path, not a caller-supplied dashboard write or a chat-triggered
   no-data widget stub, neither of which would prove anything real (research.md R2a).
5. Posts a chat message that **explicitly addresses the agent** (e.g. `"Beacon, what
   changed in the last hour?"`) on the still-open incident, and waits up to 2 minutes for
   a reply — a plain undirected question intentionally gets no reply on current `dev`
   (research.md R3), so the harness's own check must address the agent to mean anything.
6. Spawns the real `landfall serve` binary as a child process, drives it over stdio MCP
   (the same pattern `apps/core-api/test/integration/mcp-bridge.ts` uses) against the
   incident's real join link, and checks it can read prior findings and that its own
   contribution becomes visible back on the incident (FR-009/010/011) — fully scripted, no
   human or separate agent process required (research.md R4).
7. For the org-memory story specifically (its own two-step sequence, sharing **one**
   organization across both runs since org memory is tenant-scoped — spec.md Assumptions):
   runs the same scenario twice, contributing an org-memory entry via the admin endpoint
   after the first (not relying on automatic extraction, which needs conditions a
   single-participant run can't guarantee), and checks the second investigation's citation
   record via the real `GET .../memory/:entryId/citations` endpoint (FR-012/013).
8. Prints and saves a pass/fail report under `.runs/` (FR-014); a failed check does not
   stop the remaining checks from running (FR-015). Every check requires genuine,
   scenario-specific evidence to report a pass — never merely the absence of an error
   (FR-018).

## Reading a failure

Each failed check's report entry states what was expected vs. what was actually observed,
plus the concrete evidence (a timeline `seq` or a DB row reference) behind the verdict —
see `data-model.md`'s `Check` entity. No need to re-run with extra flags to get this
detail; it's in the report the first time.
