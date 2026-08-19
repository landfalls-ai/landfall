# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

<!-- SPECKIT START -->
**Active plan:** `specs/119-local-investigation-harness/plan.md` — Local Investigation & Validation Harness: a repeatable, on-demand local dev flow that runs diverse incident scenarios through the Diagnosis Agent ("Beacon") on a locally-hosted model instead of the cloud provider, so its real agentic behavior can be exercised and regression-checked offline. Reuses every existing mechanism rather than building new infrastructure (Constitution Principle I): the already-shipped `libs/simulation` scenario registry (LocalStack-materialized), the existing `libs/signals` plugin catalog, the real `core-api` REST API (not the in-process `live-session.mjs` path — deliberately, to catch application-level wiring bugs that path can't see, per research.md R2), the real `landfall` MCP Edge Bridge for a genuine second-investigator collaboration check, and the already-shipped Grandbo org-memory citation pipeline. Five validation areas, each independently testable (spec.md User Stories 1-5): the investigation itself; the dashboard actually rendering the right widgets and live-updating on request, not just first-render; chat producing a real agent reply; a second real investigator joining via Edge Bridge with two-way context sharing confirmed; and org memory captured in one investigation actually being cited by a later, related one, with that citation visible in Grandbo's UI. Two clarifications resolved autonomously with grounded defaults during `/speckit.clarify` (operator directive to run the full SDD cycle autonomously): bounded-wait budgets (10 min investigation conclusion, matching this session's own observed real local-Qwen3.8 timing; 2 min for single-turn dashboard-update/chat checks), and "related investigation" for the org-memory story = same scenario run twice. Constitution Check: PASS on all reachable principles, N/A on Principle III (product-scale statelessness — this is single-engineer local tooling, not a deployable service) and the v1.2.0 integration-requirements gate (no new externally-facing integration added). Two mechanism claims re-verified directly against source rather than trusted from this feature's own seed planning conversation, per the same discipline the mandatory senior review enforces: `query_org_memory` **is** live in `TOOL_NAMES`/`SYSTEM_PROMPT` (a past feature's plan had flagged this as dead wiring; confirmed fixed on current `dev`), and the `OrgMemoryCitation` write/read pipeline is real end-to-end (`diagnosis.service.ts`'s fire-and-forget `recordCitation` → migration `0042` → `GET .../citations` → Grandbo UI). **Senior design review (constitution v1.3.0, 2026-08-19, run via Opus): did not pass as originally drafted** — 9 mechanism errors and 8 must-fix gaps, all corrected (not silently overwritten — each research.md item states what was wrong and why). The two most consequential: FR-006's dashboard read path was `GET .../dashboard`, which 404s for a purely agent-driven incident (agent widgets live on the timeline as `agent.widget.*` events, not a dashboard version) — corrected to read the timeline directly (research.md R2a); and incidents were being created via a bare `POST /o/:slug/incidents`, which leaves Beacon investigating "an unspecified entity" for every scenario — corrected to fire the scenario's real trigger via `@landfall/simulation`'s existing `ScenarioRunner`/`HttpTriggerGateway` (research.md R2), the same mechanism `libs/simulation/src/cli.ts` already uses. Also found and reused real prior art the original draft never evaluated: `@landfall/incident-sim`'s `PitfallAssertion`/`HarnessRun` shape (Principle I) and `apps/core-api/test/integration/mcp-bridge.ts`'s `McpProcess` driver for the real `landfall-cli` binary — replacing a design that would have spawned a full Claude Code agent per check (which would have violated SC-001's "single command, no manual steps"). **Implementation status (2026-08-19): CODE COMPLETE, 40/40 tasks**, on branch `20260820-local-investigation-harness`. Typecheck clean (`diagnosis-agent`, `simulation`); 5/5 `node:test` unit tests green. Real, live verification against the actual local stack (no mocking) found 3 more real bugs in this feature's own first implementation attempt (wrong `post_finding` MCP arg name, wrong finding/chat event types+payload field guessed instead of read from the actual installed `landfall-cli` source and core-api's real event-append sites) — fixed the same way the senior review was conducted, by reading real source rather than re-guessing. Confirmed genuinely working live: a real investigation reaching a correct conclusion with real tool-call evidence; a second investigation pass producing new dashboard widgets; a real finding posted by a spawned `landfall serve` process landing on the real timeline; and — the most direct answer to "does context sharing actually work" — two independently spawned real teammate processes (real minted share-links, not the harness's own check) exchanging two-way context live, screenshotted showing "WAR ROOM · 2 ACTIVE · 1 AGENT · 2 CLI" in the browser. Honest gaps, recorded rather than glossed over: a full 6-scenario rotation was not run end-to-end (would need 1-2 hours of sequential local-model time); the org-memory citation carry-forward mechanism (FR-012/013) is re-verified against live source (research.md R5) and its manual-entry half is confirmed real via Grandbo's own UI, but the live citation itself wasn't observed to completion — two competing concurrent harness invocations (an operator debugging artifact, not the harness's design) starved the shared local Ollama instance and were killed before either finished the org-memory sequence's second investigation; and a chat-reply check failed at a consistent ~121s mark in two different runs, traced live to the same local-model contention rather than a code defect, now documented in quickstart.md as an operational constraint (don't run concurrent harness invocations against one local Ollama instance).

Full history of every prior and merged spec lives in each feature's own `specs/NNN-*/plan.md` (or `specs/YYYYMMDD-*/plan.md`) — no longer duplicated here; this file only tracks the current Active plan. The previous active plan, `specs/20260819-121558-platform-hardening/plan.md` (Platform Hardening: config validation, dead tracing wiring, distributed rate limiting, CORS/helmet, GitHub issues #166/#167/#170/#171 bundled as one spec — all four from the same prior code-review batch, none picked up until this pass; scope corrected before designing since #166/#170/#171 referenced the already-removed `apps/gateway`/`apps/billing`, confirmed live rather than trusted from issue text), completed the config schema, wired previously-dead `withSpan`/`tracedFetch` tracing at real business-span locations, added a hand-written Redis-backed `RedisThrottlerStorage` (buy-vs-build call, research.md R11) with an atomic Lua increment-and-window-set, and replaced permissive CORS + added missing `helmet()` to `sandbox-worker`. Senior design review (constitution v1.3.0) did not pass as originally drafted — 5 must-fix/6 should-fix/6 nit, all resolved. Shipped CODE COMPLETE (54 tasks) on branch `20260819-121558-platform-hardening`, merged to `dev` — typecheck clean across 39 projects, unit tests green everywhere (core-api 115/115 suites/1220/1220), integration 88/94 suites/627/648 (6 pre-existing/unrelated failures confirmed by direct A/B testing against the merge-base commit). Before that, `specs/20260819-121322-oncall-context-room/plan.md` (On-Call Context In The Room — Schedules & Handoff Awareness, GitHub epic #193, stories #212+#213 — extends the read-only PagerDuty adapter with `readSchedules`/`readEscalationPolicy`, surfaces current/next on-call + a shift-handoff warning in the war room, records a durable `oncall.handoff.occurred` event via a new `@Cron` sweep, feeds the manager brief), shipped CODE COMPLETE (41/41 tasks) on branch `20260819-121322-oncall-context-room`, merged to `dev` as PR #1962 — its own automated PR review found 3 real blocking findings post-merge-prep (a swallowed secrets-backend error mislabeled as "no policy configured", a sweep that only caught the first of multiple shift-boundary crossings, and silently-skipped multi-schedule escalation levels), all fixed with new tests before merge. Before that, `specs/056-escalation-timer/plan.md` (Escalation Timer + Standing Pre-Approval, GitHub epic #191 "P0-2", stories #210 + #211 — wires the already-shipped-but-dead-wired chain-resolution logic in `libs/oncall/src/escalation.ts` to a live 60-second `@Cron` sweep, adds per-org escalation config, and builds story #211's standing pre-approval model from scratch as a guardrailed Principle V exception; a competing parallel spec drafted in the same pass was consolidated into this one rather than kept as a duplicate), shipped CODE COMPLETE (31/32 tasks) on branch `20260819-121251-oncall-escalation-loop`, merged to `dev` as PR #1961 — its own senior design review caught a real defect in the sibling epic's shipped `escalationPagedEvent` (missing `resolutionSeq`, silently breaking a second paging round) and fixed it; three further real bugs (a missing actor field, a timeout window miscalculated after escalation advanced, a genuine concurrency race in the drafting idempotency check) were found and fixed by its own test suite during implementation. Before that, `specs/20260819-011935-beacon-agent-definitions/plan.md` (Org-Editable Agent Definitions "Beacon", monday.com epic 3170321334) shipped CODE COMPLETE (27/29 tasks) on branch `20260819-011935-beacon-agent-definitions`, merged to `dev`. Before that, `specs/20260818-235255-incident-lifecycle-workflows/plan.md` (Configurable Incident Lifecycle Workflows — a 4-stage incident lifecycle as a new event-sourced fact, org-configurable per-stage query/action steps through the existing remediation propose→approve→execute pipeline), shipped CODE COMPLETE (31/32 tasks) on branch `20260818-235255-incident-lifecycle-workflows`, merged to `dev` as PR #1957. Before that, `specs/20260818-202035-beacon-chat-code-context/plan.md` (Beacon real-time chat & code-context investigator — `ChatReactionService.react()` rewritten onto a real bounded LLM turn instead of a template, a genuine `isDirectedAddress()` mention gate, a `codeFinding` canvas widget, and an auto-triggered repo→service mapping pass closing D15), shipped CODE COMPLETE (all five user stories) on branch `20260818-202035-beacon-chat-code-context`, merged to `dev` as PR #1956. Before that, `specs/20260818-225602-integrations-nav-docs/plan.md` (Integrations: data-source vs trigger navigation + docs linking — capability-shape grouping in the app, six new setup guides, a docsPath bug fix), shipped CODE COMPLETE (28/30 tasks) on branch `20260818-225602-integrations-nav-docs`, merged to `dev` as PR #1955. Before that, `specs/20260818-180433-grandbo-context-lake-explorer/plan.md` (Grandbo Context Lake Explorer — org memory's dedicated branded rail destination) shipped CODE COMPLETE (57/61 tasks), merged to `dev` as PR #1954. Before that, `specs/20260818-github-repo-integration/plan.md` (GitHub source control integration) shipped CODE COMPLETE (43/44 tasks), then verified live post-merge, catching a third real bug (D14) and surfacing a fourth (D15, closed by the Beacon-chat-code-context feature above). Before that, `specs/20260817-095429-warroom-review-fixes/plan.md` (war-room UX repair pass from the Landfall 51 incident review) shipped CODE COMPLETE and merged to `dev` as PR #1943, with a live follow-up in #1945.

The platform was rebranded Situ → **Landfall** and now has a real deployment path — Vercel (web) + Fly.io (services + all-on-Fly managed data), alongside the K8s/Helm/Argo CD path. See `deploy/DEPLOY.md`. Roadmap + autopilot state (the 001–020 build loop): `.specify/autopilot/roadmap.md`, `.specify/autopilot/state.json`. Edge architecture: `EDGE_AGENT_INTEGRATION.md` (root).
<!-- SPECKIT END -->

## Git/GitHub identity (binding, 2026-08-17)

**Every `git` commit and every `gh`/GitHub API action taken in this repo, its submodules, or any `landfalls-ai` repo — from now on — MUST use the `jhonny-landfalls` GitHub identity (`Jhonny <jhonny@landfalls.ai>`), never `pickjonathan` / `Jonathan Pick` / any personal address.** This applies to commit author and committer, PR/issue authorship, comments, and any `gh api` write.

**Why:** the operator's personal GitHub account (`pickjonathan`, real name, personal email) was previously the committer/owner of record on `landfalls-ai`'s public repos (`landfall-cli`, `homebrew-landfall`, `landfall-aws-onboarding`), directly de-anonymizing them. `landfalls-ai` org ownership was transferred to `jhonny-landfalls` (now co-owner alongside `pickjonathan`), and the entire prior git history of the three public repos was rewritten (author/committer, commit-message `Co-authored-by:` trailers, stale `pickjonathan/landfall` path references in file content) to show only the `Jhonny` identity, then force-pushed. GitHub-native content that isn't a git object (PR/issue "opened by", comments) was cleaned up where the API allows it (comments deletable; PR authorship itself is NOT reassignable or deletable by anyone — a hard platform limit, not a choice).

**How to apply:**
- Before committing in `external/landfall-cli` or `external/homebrew-landfall`, confirm `git config user.email` resolves to `jhonny@landfalls.ai` (already set locally in both as of 2026-08-17). If working anywhere else under `landfalls-ai` (including this monorepo's own history, and any new `landfalls-ai` repo), set it explicitly the same way before the first commit — don't rely on a global/personal git default.
- For `gh` CLI actions (PRs, issues, comments, releases) against any `landfalls-ai` repo, prefer an active `gh auth` session logged in as `jhonny-landfalls`. If only a `pickjonathan`-authenticated session is available, the resulting Git *content* (commits) is still fine as long as author/committer identity is set correctly per the point above — but avoid `pickjonathan`-authored PRs/issues/comments on `landfalls-ai` repos, since that authorship is permanent and cannot be fixed after the fact.
- The private `landfall` repo's *past* history was left untouched (not public, operator-accepted), but new commits there should follow the same identity rule going forward for consistency.

## Autopilot Safeguards & Optimizations (2026-08-11)

**Token budget** — kill switch (`tokenBudget.killSwitchEnabled`) + circuit breaker (auto-disables non-critical routines at 75/90/100% of a $10/week soft cap; current spend ~$0.115/week). Status: `.specify/autopilot/token-circuit-breaker.sh`; config: `state.json` `tokenBudget` section + `TOKEN_SAFEGUARDS.md`.

**Blockers cleared (2026-08-11)** — PR #1613 merged (unblocked 056/058); 051 gated to skip e2e (CI doesn't run it); `parallelWorkers` 1→2. Commit `a87c187`.

**Webhooks deployed (2026-08-11 14:35 UTC, Phase 1+2 COMPLETE)** — 6 routines now trigger on GitHub events instead of cron polling via `RemoteTrigger create_webhook_trigger`: 
- Phase 1 (PR routing): `PR-review` on `pull_request.synchronize`/`.labeled`; `pr-shepherd` on `pull_request_review.submitted`/`pull_request.labeled`; `feature-validation` on `issues.labeled`/`.opened`
- Phase 1 (Spec delivery): `story-spec-planner` on `issues.labeled` (validated:accepted), `pipeline-tracer` on `workflow_run.completed`, `ticket-implementer` on `issues.labeled` (ready)
- Expected: **50% token reduction** ($0.115→$0.058/week), **36x faster feedback** (3h→<5min). Cron cadences stay as fallback.

**Lean pipeline cleanup (2026-08-11 15:52 UTC)** — reviewed all 15+ routines; disabled 15 low-value/stale:
- **4 removed from autopilot scope** (non-blockers): `story-closer` (6h sweep, $0.003/week), `board-digest` (weekday digest, $0.002/week), `integration-scout` (enhancement discovery, $0.015/week), `onboarding-ux-auditor` (UX audit, $0.008/week)
- **11 stale send_later reminders** (one-shot from 2026-08-08, already fired) — all disabled
- **Result: 6 core routines remain** (PR-review, pr-shepherd, ticket-implementer, feature-validation, story-spec-planner, pipeline-tracer, unblock-sweeper) — high-velocity, zero noise. Total: ~$0.030/week (vs. $0.115 pre-cleanup). Constitution Check: PASS, no deviations.

Files added this pass: `.specify/autopilot/{state.json,token-circuit-breaker.sh,TOKEN_SAFEGUARDS.md,autopilot.sh}`, `specs/102-cli-api-key-auth/{QUICK_ACTION.md,EXECUTION_LOG.md}`.

## What this repo is

**Landfall** (short for "situation room") — an agentic, conversation-first incident-response platform (see `PRODUCT_PLAN.md` for the full vision). When something breaks, a chat/video **war room** spins up, an AI crew investigates *in the conversation*, and it progressively materializes a custom, prompt-reshapeable dashboard "canvas" from the metrics and logs it finds.

**Naming:** the project/platform is **Landfall**; a single per-incident workspace inside it is a **war room**. (The repo directory is still `war-room`.)

**Status:** the base-platform feature (`001-base-infrastructure`, all 10 user stories) is **implemented** — a pnpm+Nx monorepo of NestJS services + a React SPA, with self-service onboarding, per-org tenancy, invitations, OIDC/SCIM, RBAC + OpenFGA authz, Stripe billing, the incident event backbone, multi-instance realtime, hash-chained audit, OpenTelemetry tracing, and DB-enforced (RLS) tenant isolation — all integration-tested in CI. See `README.md` for run/test commands and `specs/001-base-infrastructure/tasks.md` for task status. New work still follows the Spec-Driven Development (SDD) workflow below.

**Deployable apps:** `core-api` (the whole REST surface **and** the Socket.IO `/realtime` namespace), `sandbox-worker`, and the three Vite SPAs `web` / `marketing` / `landing`. **`apps/gateway` and `apps/billing` no longer exist** — both were Phase-1 scaffolds that were nevertheless built, shipped and health-checked in every environment. `billing` was a literal `@Module({})` (the real implementation is core-api's `BillingModule`); `gateway` served one demo `/whoami` route, and the realtime namespace everyone assumed it hosted has always been core-api's — the Caddy `/socket.io/*` route pointed at it regardless, which is why realtime push was dead on `dev`. Do not reintroduce a service without a route; if an edge/BFF is wanted later, that is a spec, not a scaffold. Historical `specs/NNN-*/` artifacts still name both apps — those are point-in-time records and are deliberately left as written.

**`external/landfall-cli` is a git submodule, not source in this repo.** It tracks `landfalls-ai/landfall-cli` (extracted out in feature 050, see that plan for the rationale — a publicly `brew install`-able artifact cannot live in a private monorepo). `git submodule status external/landfall-cli` shows a leading `-` when it is uninitialized — the common state in a throwaway worktree or a fresh clone that skipped `git submodule update --init`, and it means the directory exists but is empty: nothing under it is readable or editable until initialized. Any change to the CLI's own behavior (its MCP tool surface, its hooks, `landfall install`/`login`/`serve`, etc.) is a **separate PR in that other repo**, sequenced after the monorepo-side change it depends on lands in `dev` — the established two-PR rhythm every CLI-touching feature since 050 has used (092, 103, 104, and 20260812-010632 below all did this). Don't attempt to edit files under `external/landfall-cli` expecting them to land in this repo's history; they won't.

**Run/verify quickly:** `pnpm install && pnpm dev:up && pnpm nx run persistence:db:generate && pnpm nx serve core-api` (see `README.md`). Tests: `pnpm test` (unit) and `pnpm nx run-many -t test:integration` (Testcontainers).

**Debug Beacon locally against a real local model (feature 119):** the diagnosis agent
runs against local Ollama by default in dev (`OLLAMA_MODEL`/`OLLAMA_BASE_URL` in `.env`,
`LANDFALL_AGENT_PROVIDER` unset/`ollama`) — no cloud credentials needed. **Default local
model is `qwen3-coder:30b`, not a smaller/lighter tag** (feature 120, 2026-08-19,
operator-confirmed): a real head-to-head on the identical `cache-stampede` scenario showed
a smaller `qwen3.8` model stuck in a non-converging query-repeat loop 3/3 attempts (600s+
timeout each), while `qwen3-coder:30b` converged cleanly in 82s — a genuine model-capability
gap on harder, multi-signal-correlation scenarios, not a harness or timeout defect. Override
`OLLAMA_MODEL` for a lighter/faster model on scenarios that don't need the extra reasoning
depth. To run a repeatable local investigation and watch it live: `pnpm dev:up`, `ollama
serve` with a pulled model, `pnpm nx serve core-api`/`web`, then either open the app and
declare an incident (real UI, real war room), or drive it headlessly with
`pnpm nx run diagnosis-agent:local-harness -- --scenario=<key>` (`--list-scenarios` to see
what's available) — a repeatable harness that creates a real incident, triggers Beacon, and
checks the investigation/dashboard/chat/multi-investigator-collaboration/org-memory paths
all actually work, not just that the process didn't crash. **Run one invocation at a time**
— a local Ollama instance serves one inference at a time, so concurrent invocations starve
each other (observed live: an investigation that took 381s alone exceeded a 600s timeout
running concurrently with a second invocation). Full guide:
`specs/119-local-investigation-harness/quickstart.md`. To join a live war room as an
additional investigator **yourself** (Claude Code, not the harness's own scripted check),
use the real `landfall` MCP tools already available in-session
(`mcp__landfall__join_war_room` etc.) directly — don't spawn a separate `landfall serve`
process to simulate yourself; that mechanism is for the harness's own deterministic,
non-LLM collaboration check (`libs/diagnosis-agent/local-harness/mcp-investigator.ts`), not
for a real Claude session that's already a real MCP client.

**AWS `dev`/`prod` Terraform applies — never build/push images locally.** `deploy/aws/modules/app_instance`'s `null_resource.build_push_app` will run a real local `docker build` + ECR push (network- and Docker-daemon-heavy) the moment any `terraform apply` sees `app_source_revision` (last commit touching `apps/`+`libs/`) drift from state — which happens on almost every apply once `origin/dev` has moved past the local checkout, even for an apply that only touches Terraform/SSM config. **Don't let that happen implicitly:**
- If the only goal is to add/change SSM parameters (`module.secrets`) and roll them out to an already-running instance, run `terraform apply -target='module.app_instance.null_resource.redeploy_compose'` — it re-renders `.env` from SSM and restarts the compose stack entirely via AWS SSM Run Command on the box itself (no local Docker, no image build/push, minimal bandwidth). Confirm first with `terraform plan -target=...` that the plan is *only* that resource.
- Real application code changes belong in a PR merged to `dev` — `deploy-aws-dev.yml` builds/pushes images and redeploys on that push. It is deliberately a *lightweight* redeploy: it does **not** re-render `.env` from SSM (a routine code deploy changes no SSM parameter), so a new/changed secret still needs the targeted `terraform apply` above to actually reach the running container.
- Before running any `terraform apply` in `deploy/aws/envs/{dev,prod}`, `git fetch && git log --oneline HEAD..origin/dev` — if the local checkout is behind, `app_source_revision` will show stale and an untargeted apply will trigger the local build regardless of what you actually changed.
- Also note: `render-env.sh.tftpl`/`user_data.sh.tftpl` hardcode `NODE_ENV=production` on **every** AWS environment including `dev` — that's Node's own runtime mode, unrelated to the Terraform `environment` var (`dev`/`prod`), and it means any gate written as `NODE_ENV !== 'production'` (e.g. `DevServiceLoginModule`) can never open on live AWS `dev` either. **Correction (2026-08-12, feature 20260812-010632):** the app now does have such a variable — `DEPLOY_ENV=${environment}`, threaded by the same two `.tftpl` files (`render-env.sh.tftpl:58`), unset outside AWS. First read in `DevServiceLoginModule` (issue #306); `SelfMonReconcileService` now reads it too, to scope its CloudWatch sweep to its own environment's alarms instead of querying every environment's. An unset `DEPLOY_ENV` (local dev, CI, integration tests) must never be read as a claim about which environment you're in — both existing call sites fall back safely rather than guessing.

## GitHub Actions Pipeline (Three-Tier Optimization)

**Status:** Live as of 2026-08-11 (PR #1635, merged to `dev`)

CI runs a **three-tier pipeline** to minimize minutes while maintaining quality gates:

### Tier 1: Feature Branches (Minimal) ⚡
- **Trigger:** Push to `NNN-*` branches (e.g., `102-cli-api-key-auth`)
- **Cost:** ~3-5 minutes (lint + typecheck only)
- **File:** `.github/workflows/verify-feature.yml`
- **Purpose:** Fail-fast feedback while developing; no approval needed
- **Skip:** docs, specs, `*.md` files (path-ignore)

### Tier 2: PR to `dev`/`main` (Full Verify) ✅
- **Trigger:** `pull_request` to `dev` or `main`
- **Cost:** ~10-15 minutes (lint + typecheck + unit tests)
- **File:** `.github/workflows/ci.yml`
- **Purpose:** Quality gate before merge approval
- **Note:** No build (done by deploy workflow independently), no integration tests (manual only)

### Tier 3: Integration Tests (On-Demand) 🧪
- **Trigger:** `workflow_dispatch` only (manual)
- **Cost:** ~20-30 minutes (Testcontainers: Postgres + Redis + NATS + OpenFGA + MailHog)
- **File:** `.github/workflows/ci.yml` (integration job)
- **Purpose:** Comprehensive validation before release
- **Run:** `gh workflow run ci.yml -f full=true` or Actions tab → "Run workflow"
- **Local:** `pnpm nx run-many -t test:integration`

**Minutes Saved:** ~67% reduction (1,800 min/month → 600 min/month)

See **`.github/PIPELINE_OPTIMIZATION.md`** for complete guide, FAQ, trade-offs, and monitoring.

## Source-of-truth documents

Read these before doing product/design work. They are the current "code":

- **`PRODUCT_PLAN.md`** — the canonical product spec (problem, vision, agentic core, architecture §6, data model §7, roadmap §9, decisions §11, and the LocalStack simulation/eval harness §13). When a feature spec is written, it should trace back to this.
- **`DESIGN_PROMPT.md`** — the prompt that generates the interactive HTML mockup; defines the intended UX (conversation is the hero, canvas is its output).
- **`COMPETITIVE_LANDSCAPE.md`** — market/competitor reference.
- **`EDGE_AGENT_INTEGRATION.md`** — architecture for edge agents: each war-room member runs a local MCP **Edge Bridge** giving their coding agent incident-scoped context (shipped as feature 012 + refined by 021/025, with a hosted read-only remote gateway for mobile in 030; PRODUCT_PLAN §4.5-4.6).
- **`Landfall demo build and fixes/`** — self-contained HTML mockups (`War Room.dc.html`, etc.) of the vision. Reference/demo artifacts, not the app.

## The Spec-Driven Development workflow

Features are built by invoking the `speckit-*` skills (slash commands `/speckit.*`) **in this order**:

1. `/speckit.constitution` — establish project principles. **The constitution is ratified (v1.0.0)** at `.specify/memory/constitution.md` (7 principles incl. buy-over-build/CNCF-first, security & multi-tenant isolation, scale-from-day-one, event-sourced truth, human-in-the-loop, monorepo/NestJS, test-backed delivery).
2. `/speckit.specify` — create the feature spec. Creates a feature branch + `specs/NNN-short-name/spec.md`.
3. `/speckit.clarify` — resolve underspecified areas (up to 5 targeted questions encoded back into the spec).
4. `/speckit.plan` — generate design artifacts (`plan.md`, `research.md`, `data-model.md`, `contracts/`, `quickstart.md`).
4.5. **Mandatory senior design review** (constitution v1.3.0, binding, added 2026-08-18): before `/speckit.tasks`, have a model more capable than the plan's author review `spec.md`+`plan.md` (+ `research.md`/`data-model.md`/`contracts/`), explicitly checking its reuse/mechanism claims against the live source, not just internal consistency. Fix every finding (or record why one is deliberately deferred) before proceeding. Not a formality — its first run caught seven must-fix errors a same-model self-review missed entirely (see the constitution's v1.3.0 Sync Impact Report and `specs/20260818-github-repo-integration/research.md`'s revision note for the concrete example).
5. `/speckit.tasks` — generate the dependency-ordered `tasks.md`.
6. `/speckit.analyze` — cross-artifact consistency check across spec/plan/tasks (non-destructive).
7. `/speckit.implement` — execute the tasks.

Supporting skills: `/speckit.checklist` (custom quality checklists) and `/speckit.taskstoissues` (convert tasks to GitHub issues). The bundled `speckit` workflow (`.specify/workflows/speckit/`) chains specify → plan → tasks → implement with human review gates between each.

### Per-feature layout

Each feature lives in `specs/NNN-short-name/` on a matching branch `NNN-short-name` (sequential 3+ digit prefix; timestamp form `YYYYMMDD-HHMMSS-name` also valid). Scripts in `.specify/scripts/bash/` resolve paths and enforce this:
- `create-new-feature.sh` — creates the branch, feature dir, and seeds `spec.md` from the template.
- `common.sh` — path/branch resolution (`get_feature_paths`, `check_feature_branch`); repo root is located by the `.specify/` marker, not git.
- `check-prerequisites.sh` / `setup-plan.sh` — validate/prepare prerequisites for a phase.

Templates for each artifact live in `.specify/templates/` (resolved through an override → preset → extension → core priority stack in `resolve_template`).

## Git automation (important)

The **git extension** (`.specify/extensions/git/`, configured in `.specify/extensions.yml`) auto-runs hooks around every speckit phase:
- `before_specify` → creates a **feature branch** automatically.
- `before_*` / `after_*` for every phase → **auto-commit** outstanding changes (most are `optional: true`, so they prompt).

Because of this, running a speckit command will create branches and commits on your behalf. Don't manually create feature branches when using `/speckit.specify` — it does that. When committing outside these hooks, follow the repo's normal rules (branch off `main`, don't commit to `main` directly).

## Agentic SDLC — the autonomous delivery pipeline

Landfall builds itself. A continuous **idea → validate → build → review → merge → promote** loop runs across **15 `claude.ai` routines** (11 enabled+recurring, 4 disabled one-shot reminders — `RemoteTrigger {action:"list"}` is the live source of truth, not this doc or any memory file) plus **one local launchd loop** (`com.landfall.autopilot`, hourly, `.specify/autopilot/`). Both repos are in scope for the whole pipeline: `pickjonathan/landfall` (private) and `landfalls-ai/landfall-cli` (public, since spec 050).

**Why split remote/local.** A `claude.ai` routine's sandbox token has `repo` scope only — no Docker, no Projects-v2 field-write scope. So: ideation, validation, spec/task planning, PR review, and light janitorial work run **remote**; anything needing Docker (the Testcontainers integration suite) or the ability to write board `Status` fields runs **local**, on this machine, lid-closed, on AC power.

**The label ↔ board contract.** Remote routines can't write Projects v2 fields, so they express decisions as GitHub labels (`validated:accepted`, `priority:p0|p1|p2`, `review:passed`, `review:changes-requested`, `needs-human`, `needs-rebase`). `.specify/autopilot/board-sync.mjs` — run locally, every local-loop iteration, before work selection — projects those labels onto board `pickjonathan/2`'s `Status` column (including a manually-added `Needs Human` option, since `gh project`/the Projects-v2 API has no way to script adding a Status option or a workflow). This deliberately avoids ever putting a Projects-v2-scoped PAT in a repo secret.

**Remote routines** (cadence and model can drift — re-list before trusting a specific value):
- `feature-validation` (stage 2, Sonnet, `13 */2 * * *`) — validates ideate-stage suggestions, labels `validated:accepted` + priority.
- `story-spec-planner` (Sonnet, `30 */4 * * *`) — turns accepted stories into `spec.md`/`tasks.md`.
- `ticket-implementer` (Sonnet, `50 */2 * * *`, WIP cap 5) — clears its own `review:changes-requested` PRs first, then implements agent-ok'd tasks as `claude/issue-*` PRs.
- `PR-review` (stage 4, Sonnet, `37 * * * *`) — independent reviewer (never the PR's own author-account, since GitHub forbids self-approval anyway), labels `review:passed`/`review:changes-requested`, 3-strike circuit breaker → `needs-human`.
- `pr-shepherd` (Sonnet, `51 */3 * * *`, rate-limited before moving the deploy-triggering ref) — moves review-passed PRs forward; posts the story-closing checklist comment.
- `story-closer` (Haiku, `29 */6 * * *`) — closes `type:story`/`type:epic` issues once every sub-issue is closed and nothing carries `needs-human`; deliberately the cheapest model in the pipeline (pattern-matching, not judgment).
- `unblock-sweeper` (Haiku, hourly `5 * * * *`) — the ONLY routine that checks `needs-human` items for a repo-owner reply (cheap `comments(last:1)` GraphQL check, full thread only read if the latest author is the repo owner); clears the label so the other five never have to look.
- `integration-scout` (every 6h, `44 */6 * * *`) — finds integration opportunities.
- `pipeline-tracer` (hourly, `55 * * * *`) — the one routine with persistent cross-run memory; status digest, watches the dev-branch-triggered CI run.
- `board-digest` (weekdays, `0 14 * * 1-5`) — read-only reporting.
- `onboarding-ux-auditor` (twice daily, `12 8,20 * * *`) — Playwright-driven UX audit of the live `dev` app (landing → org-first sign-in → first-run guided demo → war room canvas/chat/side-menu); hard constraint never to submit the disposable demo account's real password anywhere (uses issue #306's dev-only service-login token if merged, else skips authenticated exploration); dedupes findings via an HTML-comment marker in issue bodies, capped at 3 new issues/run, labeled `feature-suggestion,enhancement,area:onboarding-ux`.
- Plus up to 4 disabled one-shot `send_later` PR check-in reminders at any given time — ad hoc, not part of the steady-state cadence.

**Local loop** (`com.landfall.autopilot`, launchd, hourly `StartInterval=3600`, `AbandonProcessGroup=true` so backgrounded workers survive the parent process exiting):
1. Fail-closed guards, in order: toolchain present → no overlapping run (`shlock`, since macOS ships no `flock(1)`) → AC power only → network reachable → a durable `blockedOn` sentinel kept **outside** the worktree (so it survives the next guard's `git reset --hard`) → worktree reset to `origin/main` in an isolated clone at `~/.landfall-autopilot/wt` (never the human's own checkout — the loop used to stall for 12h reading whatever branch a human had left checked out) → dependency reinstall only on lockfile change → `state.json.localLoopEnabled` kill switch + `state.json.blockedOn`.
2. `board-sync.mjs` — labels → board, run before work selection so a just-validated item is eligible immediately.
3. `consolidate.sh` (stage 5, merge) — merges approved (`review:passed` + CI green) PRs **one at a time**, re-testing every remaining PR against the new `main` after each merge (clean rebase → force-push, let CI re-run; conflict → `needs-rebase` label, never auto-resolved).
4. `revise.sh` (stage 4.5) — fixes PRs carrying `review:changes-requested` *before* any new work starts (closes a dead-end the pipeline originally had — nothing ever revisited a rejected PR; PR #114 and later #262 sat rejected for days before this existed). Two-attempt circuit breaker → `needs-human`, and if this stage did work this iteration, the loop stops there rather than also starting new work.
5. Fan out **N parallel workers** (`state.json.parallelWorkers`, currently 1, capped at 6) via `worker.sh <slot>` — each owns its own worktree and atomically claims one `Ready` board item (`mkdir` is the claim, deliberately not board `Status`, because the read→write gap over the network is exactly where a double-claim happens). Each worker runs one full SDD cycle end to end: Specify → Clarify → Plan → Tasks → Implement → Verify (gate, must be green) → PR → merge per `state.json.mergeGate` (default `green-required`) → record every decision to `decisions.md` → stage the next roadmap entry. **Model-tiered**: Phase A (spec/plan/tasks — judgment-heavy: architecture, buy-vs-build evidence, what NOT to build) runs on a capable model; Phase B (implement once a good `tasks.md` exists — largely mechanical) runs on a cheaper one. The handoff is the artifacts on disk, which the SDD workflow was already structured around.

**Escalation convention**, shared by every routine and the local loop: a step that can't proceed safely — a genuine design fork with no reasonable default, 2-3 failed autonomous attempts on the same point, an external credential, irreversible infra — applies label `needs-human` **and** posts a comment starting with the exact literal `❓ needs-human:` (unified after a real bug where one routine used different wording and was invisible to every routine that greps for that prefix). `unblock-sweeper` is the only thing that clears the label. The board's `Needs Human` Status column makes this visible without opening GitHub.

**Git-flow** (since 2026-08-05): `dev` is a real branch — PRs target it, merging auto-deploys to the dev AWS environment — `main` is the manually-promoted release branch (no prod AWS environment exists yet, so promotion is conceptual, not an actual deploy). `integration` (Testcontainers) runs ONLY on `push: branches: ['dev']` (the same event `deploy-aws-dev.yml` reacts to) or `workflow_dispatch` — never on a PR, never on a push to `main`. `verify` (lint/typecheck/test/build, nx-affected-scoped) is the only thing that gates a PR.

**Guardrails on the pipeline itself:**
- Hard stops, never auto-overridden: a phase can't complete, verify is red, the Constitution Check fails, 2× repeated failure on the same feature, a genuine design-fork decision, a budget/iteration cap reached — write `state.json.blockedOn`, STOP.
- Never weaken the product's own guardrails (the approval gate, the credential proxy, tenant isolation, the sandbox) to force a feature to pass.
- `pickjonathan/landfall` is a **private** repo, capped at 2,000 free GitHub Actions minutes/month — hit that cap 3× in one week before being raised to a $10/mo hard-capped budget. This is *why* `integration`/`e2e` are gated to the `dev` push instead of running on every PR, and why routine cadences and `ticket-implementer`'s WIP cap were tuned down from their original values.
- Every routine and both `worker.sh`/`local-loop.sh` treat a still-`needs-human`-labeled item as an unconditional skip — only `unblock-sweeper` decides otherwise.

**Known open gaps** (recorded, not fixed): nothing watches raw GitHub Actions-minutes consumption directly (only the hard $10 budget cap backstops it); no routine detects a PR stuck on a pre-migration base branch as a class (the git-flow migration's stragglers were only caught because a human noticed live); `pr-shepherd`'s story-closing signal and `story-closer`'s actual close are two separate routines coordinating only through GitHub's own state, with no shared store between them.

Full narrative history + rationale for every pipeline decision: `.specify/autopilot/decisions.md` (append-only, one block per local-loop iteration). The local loop's own step-by-step procedure, read by the autopilot agent every iteration: `.specify/autopilot/runbook.md`.

## Engineering foundations (binding — PRODUCT_PLAN §14)

These constrain every feature spec and implementation. A `/speckit` plan must comply or explicitly justify a deviation.

- **Monorepo + NestJS.** All backend services, frontend, CLI, shared contracts, and infra config live in **one monorepo**. Each deployable service is a **NestJS** (TypeScript) app; default to **NestJS monorepo mode** — services under `apps/`, shared code under `libs/`, shared `nest-cli.json` (`"monorepo": true`). Use Nest's own building blocks (Guards, Interceptors, Pipes, `@nestjs/config`, `@nestjs/cqrs`, `@nestjs/microservices`, `@nestjs/terminus`, `@nestjs/throttler`, `@nestjs/swagger`) rather than reinventing them.
- **Built for scale from day one.** Stateless services, event-sourced state, async messaging over a bus (no synchronous fan-out), horizontal-scale-ready on Kubernetes, multi-tenant boundary designed in even while single-tenant. No single-node assumptions.
- **Security is first-class.** RBAC + fine-grained permissions built in via NestJS **Guards** (`RolesGuard` for coarse roles + CASL `PoliciesGuard` for resource-scoped policies). **OIDC** auth (`@nestjs/passport` + OIDC strategy) and **SCIM 2.0** provisioning, both **configurable per tenant**. Audit-by-default via a global interceptor; approval gates, least-privilege proxied credentials, secrets in a vault. Not a later hardening pass.
- **Buy/adopt over build; CNCF-first.** Build only Landfall's core (the conversation-driven generative room, the agent crew, the portable dashboard contract). For everything infra-shaped — identity/authz, messaging, workflow, secrets, our own observability — adopt a proven **open-source, CNCF-preferred** component. Any plan proposing to build infra plumbing must first record what OSS was evaluated and why it was rejected. See §14.4 for the candidate map (Keycloak/Ory, NATS, Temporal, Kubernetes, OpenTelemetry, Vault, …).
- **Every new integration ships with docs, dynamic agent access, incident-triggering, and an up-to-date architecture page (constitution v1.2.0, operator directive 2026-08-18, extending the v1.1.0/2026-08-10 docs-only requirement).** A feature that adds or materially changes an externally-facing integration (telemetry source, cloud account type, comms/paging provider, auth provider, source-control provider, …) is NOT Done unless its `spec.md` carries all four as explicit FRs:
  1. A public docs-site (`apps/docs`) setup guide — page component + route + `nav.ts` registry entry + `DocsIndex` card, the AWS/Coralogix pattern — **with annotated screenshots of the connection flow**, not text alone.
  2. Its read/query surface reaches the investigator agent through the **existing dynamic discovery mechanism** (the `@landfall/signals` plugin catalog, `get_signal_catalog`/`query_signals`) — never a hardcoded per-provider agent tool. Connecting it must make the agent capable, with zero agent-side special-casing.
  3. It can **open an incident from its own signal** (alert/webhook/critical event), documented under its own subsection of the docs site's "Triggering Integrations" area — reuses the existing multi-source trigger pipeline (`libs/triggers`, `apps/core-api/src/triggers`, the PagerDuty/Opsgenie webhook-guard pattern) rather than a bespoke path.
  4. The docs site's single "Integrations Architecture" page is updated to describe it, rather than forking a parallel architecture description.

  Known gap (recorded, not silently ignored): item 3 is a going-forward Definition-of-Done gate, not retroactive — AWS/Azure/GCP/Slack/Teams/Telegram have no incident-triggering path yet, and `TriggerSource` doesn't cover every connected provider (tracked separately as story #320). A capability a customer cannot discover and self-serve, or that the agent cannot dynamically reach, is not shipped.

## Intended architecture (from PRODUCT_PLAN §6, for when implementation starts)

Honor these design commitments so the eventual product stays coherent:

- **Event-sourced incident state** — the timeline *is* the source of truth; current state is a projection (enables replay/audit/postmortem-for-free). Fits `@nestjs/cqrs`.
- **Generative UI over a portable spec** — agents and users emit a validated `widgets + layout + data descriptors` spec, never freeform HTML. Data is resolved on demand at render time through a guardrailed proxy, enforced per-viewer.
- **Two-way MCP** — *inbound*: each observability/infra system (Datadog, CloudWatch/AWS, Coralogix, Grafana, Slack, PagerDuty, k8s, CI/CD) is a tool adapter with read/write tools separated for guardrails; *outbound*: a Landfall MCP server + `warroom` CLI lets external coding agents join a live incident.
- **Approval gate always** — every state-changing action requires explicit human approval with a dry-run preview (Phase 0–2). Agents propose; they never write unattended.
- **Realtime sync** — WebSocket/SSE bus pushes state + UI updates to all room members and agents; must support multi-node fan-out (e.g. Redis pub/sub adapter) from the start.
- **Stack** (§6): NestJS/Node backend (Go only for a proven hot path); Postgres (event store) + Redis + pgvector; Claude via the Anthropic SDK (Opus for orchestration/diagnosis, Haiku for high-frequency tasks); React + typed widget renderer frontend using the `dataviz` design system.
- **Build/demo/eval without a real outage** — Phase 0 runs entirely on the **LocalStack** simulation harness driven by a scenario engine (§13); scenarios double as deterministic evals. The canonical scenario is the CloudFront 5xx / origin-rollback story used across the plan, mockup, and eval.
