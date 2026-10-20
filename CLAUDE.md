# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

<!-- SPECKIT START -->

**Active plan:** `specs/20261017-business-process-impact/plan.md` (business-process impact mapping on the architecture map; default-off behind `BUSINESS_IMPACT_ENABLED`).

**Shipped 2026-10-18 (PRs #2394, #2396 to #2400), all deployed:** the UI overhaul,
`specs/20261018-ui-overhaul/` (record: `verification.md`). Every page fits 390, 1024, 1366 and 1440 px;
optional text moved into InfoTips (helper words 6,615 to 313, overflowing pages 27 to 0, audit
108/108 with `apps/web/scripts/ui-audit/audit.mjs`). New shared pieces in `libs/warroom-ui/src/ds`
(Tooltip, Popover, InfoTip, Drawer, Modal, Tabs, Field, Choice, Notice, DataTable, SortableList,
`escapeThisLayer`) and `libs/org-ui/src/features/shared` (PageHeader v2, SettingsLayout, SaveBar,
ConfirmDialog). Use them; do not hand-roll overlays. Server additions: `GET /o/:slug/incidents?status=&q=`,
`GET /o/:slug/audit?routine=hide`, `ENDED_INCIDENT_STATUSES` in `@landfall/contracts`. The MCP App canvas
bound is 450 KB now. Follow-ups shipped the same day (#2402, #2403, CLI v0.10.6), including the Edge
panel driven live in an isolated window (`verification-edge-live.md` has the isolation recipe); only
Coralogix's two docs pictures stay open, for want of a real Coralogix account.

**Shipped 2026-10-02 (PRs #2314, #2315, #2316, #2317, #2319, #2320), all deployed:** the Company
second brain became a learning organism, and three things around it. (1) **It learns by itself**
(`specs/20261002-second-brain-learning-cycle/`): after every resolved room a learning pass reads the
admitted findings and writes lessons, assumed architecture, improvements and a learning review, with
nobody accepting anything; each belief shows why it is held; migration 0070. (2) **Demo sandbox**
(`specs/20261002-124029-practice-rooms/`, code name `practice`): a Demo button on the Incidents tab,
a catalog of simulated incidents, per-run LocalStack resources; migration 0069; dark in production
behind `PRACTICE_ENABLED`. (3) **The brain as a vault** (`specs/20261002-second-brain-vault/`):
Download for Obsidian, four `brain_*` tools and three prompts on the hosted connector, a Wiki view;
the vault is a projection (`libs/brain-vault`), never the store. (4) **The CI pipeline was
redesigned** after measuring it (see the pipeline section below). Records of what was run live,
including the export opened in Obsidian and a remote client against production:
`verification/` in each directory. Still owed by the operator: whether to remove the architecture
the 2026-10-02 rehearsal taught the brain before the 2026-10-04 session
(`demos/live-session/README.md`), enabling the Demo sandbox in production, the constitution note for
the sandbox console exception, and the Edge panel checks. Production's web address is
`app.landfalls.ai` since 2026-10-03 (`WEB_BASE_URL`; `dev.landfalls.ai` still serves the same app and
stays an allowed origin). The API's public address is still `api-dev.landfalls.ai`: renaming it
breaks every connected assistant, so it waits for the operator's word.

**Shipped 2026-10-06 (PRs #2345 and the chart follow-up, landfall-cli #38 to #44, CLI v0.9.6):** the Landfall mod for
Claude Code 2.1.287+, `specs/20261006-claude-code-mods/`. `landfall hooks install` also installs
`landfall@landfall`, which shows the room above the prompt while the person is not typing (band with
keys 1 catch up, 2 show the room, 3 later; a toast for an @-mention; `/room`) and never takes a turn;
the agent still hears the room with the person's next message, and Landfall's own hooks stand down
under `LANDFALL_MOD`. Channels were rejected (they start turns). Recorded end to end with two real
sessions in default permission mode by the new `diagnosis-agent:pair-harness`. Charts: after an
agent's metric read the band offers `Chart ready: <metric> · 4: add it to the room`, and key 4 runs
`landfall chart` (the room daemon's `query` op, then the workspace spool), with no turn and no
dialog; a band button's `$.mcp.call` never raises `tool.check`, so it would always ask. Agents chart
with `share_with_room` `fromQuery`. Recorded again as an AWS incident with three responders, Beacon
and a commander (`verification-aws-trio.md`, 7 widgets). Since v0.9.6 (2026-10-07) the mod also
shows the room at a glance: status, severity, who is here and Beacon in the status line, the others
and where they work under the prompt, everyone with their agents in `/room`
(`verification-room-glance.md`). Still owed by the
operator: **rotate `HOMEBREW_TAP_TOKEN`** (expired, 401; the v0.9.x casks were written by hand), a
Desktop-app check, and Claude Code 2.1.287+ on this Mac.

**Most recently shipped before that (2026-09-21 to 2026-09-27, PRs #2262, #2263, #2264, #2266, #2267, #2268,
#2273):** the canvas widget review, seven features against one review
(`specs/20260921-widget-review/review.md`), each with its own spec directory and record. The
card's resting face is a title, one status dot and a ⋯ menu, with everything the platform knows
about a widget behind an info panel (#2262). A chart or timeline can be brushed to re-read one
widget for its own narrower window (#2263). A widget names the resource it is about as a typed
`EntityRef` rather than a string, and an org-level Resources tab reads them through a partial
expression index, migration 0068 (#2264). Two new widget types, `events` (audit trail) and `graph`
(topology), bring the catalog to nine; `findings` was cut and stays cut until somebody captures a
real GuardDuty and Security Hub payload (#2266). Landfall's own MCP tools render as MCP Apps: the
connector declares `capabilities.extensions['io.modelcontextprotocol/ui']`, serves a
self-contained `ui://landfall/canvas.html`, and answers with the incident's real cards, re-executed
per viewer through the credential wall (#2267). The canvas answers back: an outage stopped reading
as silence, an empty card offers what would actually help, the wall packs tighter on request, and
charts and maps describe themselves (#2268). And an incident commander can share the wall's
arrangement so every non-diverged responder sees it — one new human-only timeline event folded
client-side, no new route; a viewer's own arrangement always wins once they've made one, which a
third explicit adoption state (`unset`/`own`/`following`) is what makes buildable at all (#2273,
`specs/20260921-190000-shared-canvas-wall/`, unblocked 2026-09-27 once the operator answered its
one held-open decision: an API-key principal stays allowed, inheriting the same exposure every
other human-only type already has). Still owed by the operator: **a live MCP host check** (attach
the connector in Claude or VS Code and confirm the frame renders real series — no test in the repo
can see this, and the two most likely failures are invisible to CI), a real GuardDuty + Security
Hub capture to unblock `findings`, a real CloudTrail capture to confirm the `events` mapping, and
the Edge-panel checks each phase's record names.

**Shipped the same day (PR #2265):** War-room chat and context upgrade,
`specs/20260921-101054-war-room-chat-context/plan.md`: the room reads as one conversation (every
row left-aligned, author by avatar shape and hue with the accent reserved for Beacon, a five-value
confidence ladder instead of percentages, citation chips, folded markdown, one live run row fed by
new `agent.step` narration) and can be told what the incident is about (six kinds of attachment as
attributed timeline events that reach every agent through `get_brief`, component-scoped runs, a
versioned org instructions document, runbook links read from the triggering alert, attributed
steering). Humans can talk to each other: mentions, replies, four reactions, paste-to-artifact,
unread divider, room search, and Beacon answers only when mentioned or when a question goes
unanswered for a grace window (`CHAT_REACTION_ALWAYS_REPLY` now defaults OFF, a deliberate
reversal of the 2026-09-13 directive). Memory is proposed and written only after a human accepts.
Chrome above the chat is one 34px room bar after an operator review found the first build left the
conversation 49% of the panel; it is 78% now, and `FR-001a` makes that testable. Migration 0068.
The CLI follow-up shipped 2026-09-26 as `landfalls-ai/landfall-cli#33`: `get_brief` renders the
attachments, instructions, focus and listening the frame already carried, and the submodule pin
moved with it. No `set_context` tool: the server holds `context.attached`, `steer.recorded` and
`beacon.listening.changed` in `HUMAN_ONLY_EVENT_TYPES`, so an agent principal cannot append them
— the room's scope is the people's call. Still owed by the operator: the deployed walkthrough on
`app.landfalls.ai`, a live `get_brief` against a room with something pinned (the local CLI
credentials have expired and the refresh token is rejected, so re-authenticating needs `landfall
login`), and a decision on the stale OpenAPI contract (`research.md` R21). Live record:
`verification.md` there.

**Shipped 2026-09-14 (PR #2241):** Landfall Edge desktop parity,
`specs/20260914-090029-edge-desktop-parity/plan.md`: the macOS app is a Slack-shaped, multi-page
app that renders the web app's own pages (`libs/org-ui`, new) and war room (`libs/warroom-ui`)
through one host seam (`WarRoomHost.transport` to the daemon's `api.request`/`room.events`), signs
in by browser handoff, ships its Full-tier ACP adapters inside the bundle (no Node/npx on the
machine), installs the `landfall` CLI in one click, removes itself in user mode, and attaches to
Buzz Desktop in one owner action (an import snapshot Edge writes; it never holds a Buzz identity).
The updater is compiled in only for a signed build. Live records: `verification-deployed.md`
there. Still owed by the operator: the Buzz import itself, the upstream request to Block (drafted
in `verification-us7.md`), the `landfall-cli` follow-up (write the absolute command path in
`landfall install`), a clean-account run of quickstart §6, and Apple signing.

**Shipped the same day:** real voice adapters, `specs/20260914-real-voice-adapters/plan.md`:
LiveKit as the voice room's media transport and any OpenAI-compatible speech API as its engine, both
chosen by `VOICE_MEDIA_PROVIDER`/`VOICE_STT_PROVIDER` and defaulting to the simulated/mock stand-ins
everywhere except `dev`. Production wiring landed the same day (PR #2239): a self-hosted LiveKit
container on the `dev` app instance, two new security-group ports for its media path, and a Caddy
`/rtc` route on the existing domain — applied via a targeted `terraform apply` and verified live
(`voice/capabilities` reports `simulatedMedia: false`, `voice/token` returns a real signed LiveKit
JWT). STT stays on the mock engine in `dev` on purpose (operator directive: the conversation itself
matters, not transcription derivatives) — no Whisper/OpenAI wiring exists yet.

**Active plan:** `specs/20260906-204144-data-source-sdk/plan.md` (Data Source SDK: a typed
`kind` — metrics/logs/changes/chat — on every telemetry operation, `MetricsSource`/`LogsSource`
canonical capabilities with source-owned shape adapters (raw stays on the wire; constitution
v2.2.0 records the raw-plus-optional-shaping rule), a published Landfall Source Protocol over
HTTP and gRPC so an external developer hosts a service and connects it by base URL, a
marketplace for per-organization source enablement, and `get_signal_catalog`/`query_signals`
so every agent that joins an investigation — not only Beacon — sees and queries the same
catalog). Merged to `dev` 2026-09-07 (PR #2190, one merge commit reconciling onto Pluggable
Core, which shipped while this branch was open: the remote/fake sources became
`SourcePluginFactory`s and the remote trigger became a `TriggerProvider`, both registered in
Pluggable Core's own registries rather than a bespoke switch arm). Ships: `libs/signals/src/
plugins/kinds.ts` + per-plugin `toSeries`/`toEntries`, `libs/signals/src/plugins/shape-registry.ts`
(the credential-free shape lookup the dashboard engine's `WidgetExecutor` wires in — remote's own
shaping is instance-scoped and not yet covered there), the protocol schema + generated OpenAPI/proto
(`libs/signals/src/protocol/`), `RemoteSourcePlugin`/`RemoteSourceFactory`/`remoteProvider`,
`source_installs` (migration `0057`) + the marketplace routes and web tab, and the Edge/hosted-
connector signal tools. Docs: `/integrations/remote-source`, `/triggering/remote-source`,
`/architecture/data-sources`, `/reference/source-sdk`, `docs/architecture/data-source-sdk.md`.
Still owed by the operator: the deployed walkthrough with docs screenshots
(`verification-deployed-TEMPLATE.md` in that feature's directory), and the CLI follow-up in
`landfalls-ai/landfall-cli` (`landfalls-ai/landfall-cli#12`, `get_signal_catalog`/`query_signals`
for `landfall serve`). The CLI-submodule-pin gap recorded here (three Edge unit suites red
because the submodule had drifted past the commit the Minimum-tier fixtures were read from) was
closed the same day by PR #2196 and has stayed closed: `cli-submodule-precondition`,
`us5-coexistence` and `minimum-tier-baseline` are green at the current pin. Moving the pin is a
deliberate, four-part edit, not a bump — the submodule pointer, `CLI_PINNED_COMMIT` in
`apps/edge/test/setup/require-cli-submodule.ts`, and the `source.pin`/`recordedOn` block in
`apps/edge/test/fixtures/minimum-tier-tool-surface.json`, each with a note saying what moved in
the CLI and why the tool counts did or did not change. Those three suites are the thing that
catches a pin moved without that.
The feature just before it, Pluggable core
(`specs/20260906-202137-pluggable-core/plan.md`), keeps its own record. Merged as four stacked PRs
(#2188 Phase 0, #2189 Phase 1, #2191 Phase 2, #2192 Phase 3, 2026-09-07); every selector defaults
to today's behaviour. Ships: `libs/kv` (KeyValueStore/DistributedLock/PubSub over one shared Redis
client), an `EventBus` port over NATS, `ScheduledJobRegistry` (structural single-owner via
`BACKGROUND_ROLES`, `GET /health/jobs`), a `WidgetExecutor` port (in-process or the sandbox-worker
process), typed `AgentPorts`, organization-memory ports
(`MEMORY_STORE`/`MEMORY_RETRIEVER`: Postgres, in-memory, Zep Cloud), `SourcePluginFactory`
telemetry sources plus a generic MCP-server source (real `mcp-grafana` capture as its fixture),
`TriggerProvider` (ten providers, one guard, one contracts vocabulary), an `OnCallProvider` with
per-tenant override, capability ports (Teams/Telegram now send), `WidgetTypePlugin`, a
propose-only `RemediationAdapter`, an `Authorizer` port over OpenFGA, an `AuditSink` port with
fan-out, OpenFeature flags, and a `WorkflowRunner` port. One real regression was caught by CI and
fixed before merging (Phase 2's dashboard-engine/sandbox-worker ESM-transform gap; see
`verification-deployed.md`'s dedicated section). The Caddy route for the generic trigger endpoint
was applied live via a targeted Terraform apply, verified against `api.landfalls.ai`. Still owed
by the operator: four docs screenshots for the MCP-server integration page, and a `ZEP_API_KEY`
to run the live Zep conformance suite.
The feature just before that, Buzz via ACP
(`specs/20260905-104436-buzz-acp-integration/plan.md`, PR #2185), keeps its own record. Still owed
by the operator there: the live checks (T028, T041), the read-only capture of real relay events
that replaces the placeholder tag-layout fixture (T071), a captured `call_webhook` delivery
(T072), and the deployed walkthrough with docs screenshots (T073); two CLI follow-ups in
`landfalls-ai/landfall-cli` (`landfall install --buzz`, a real `landfall --version`).
Canvas widgets v3 (`specs/20260904-130050-canvas-widgets-v3/plan.md`, PR #2180) keeps its own
record and its CLI follow-up branch `widget-catalog-v3`.
Main-context integrity
(`specs/20260904-095747-main-context-integrity/plan.md`, PR #2174, commit `3d8d1533`, all 50 tasks), shipped a **behavior change**: every finding or hypothesis an external agent shares is staged through the
admission gate and reaches other agents' context only once admitted; an org admin can admit
directly with a required reason, controlled by "Admins may admit items directly" under Settings
→ Governance (migration `0055`, default on, audited); the postmortem headline and org memory take
admitted claims only, memory subjects come from a claim's origin rather than statement tags; a
web-declared incident now carries its own `incident.opened` at seq 0. Deployed walkthrough:
`verification-deployed-2026-09-04.md` in that feature's directory. One CLI follow-up is owed in
`landfalls-ai/landfall-cli` (the installed CLI must be v0.7.4+ to consume `/j/` share links).
The features merged just before it keep their own records: settings scoping
(`specs/20260904-091743-settings-scoping-admin-gating/`, PR #2169), alert dedup/recovery
(`specs/20260904-090804-alert-dedup-recovery/`, PR #2168 — its quickstart's live-trigger step
still needs the operator organization's ingest token, never rotate it: the real Datadog webhook
uses it), and suggest-only remediation
(`specs/20260903-223324-suggest-only-remediation-quiet-widgets/`, PR #2166, constitution v2.0.0).
Main-context governance (`specs/20260903-101046-shared-context-governance/`, PR #2156) keeps 3
open browser tasks; Landfall Edge (`specs/20260831-105509-landfall-edge/`) keeps its 6
managed-deployment tasks waiting on Apple Developer enrollment or a real MDM tenant.

Per-feature history is not tracked in this file — each feature's own `specs/NNN-*/plan.md`
(or `specs/YYYYMMDD-*/plan.md`) is the record of what it did and why. This file only points
at the current Active plan.

The platform was rebranded Situ → **Landfall** and now has a real deployment path — Vercel (web) + Fly.io (services + all-on-Fly managed data), alongside the K8s/Helm/Argo CD path. See `deploy/DEPLOY.md`. Roadmap + autopilot state (the 001–020 build loop): `.specify/autopilot/roadmap.md`, `.specify/autopilot/state.json`. Edge architecture: `EDGE_AGENT_INTEGRATION.md` (root).
<!-- SPECKIT END -->

## Git/GitHub identity (binding, 2026-08-17)

**Every `git` commit and every `gh`/GitHub API action taken in this repo, its submodules, or any `landfalls-ai` repo — from now on — MUST use the `jhonny-landfalls` GitHub identity (`Jhonny <jhonny@landfalls.ai>`), never `pickjonathan` / `Jonathan Pick` / any personal address.** This applies to commit author and committer, PR/issue authorship, comments, and any `gh api` write.

**Why:** the operator's personal GitHub account (`pickjonathan`, real name, personal email) was previously the committer/owner of record on `landfalls-ai`'s public repos (`landfall-cli`, `homebrew-landfall`, `landfall-aws-onboarding`), directly de-anonymizing them. `landfalls-ai` org ownership was transferred to `jhonny-landfalls` (now co-owner alongside `pickjonathan`), and the entire prior git history of the three public repos was rewritten (author/committer, commit-message `Co-authored-by:` trailers, stale `pickjonathan/landfall` path references in file content) to show only the `Jhonny` identity, then force-pushed. GitHub-native content that isn't a git object (PR/issue "opened by", comments) was cleaned up where the API allows it (comments deletable; PR authorship itself is NOT reassignable or deletable by anyone — a hard platform limit, not a choice).

**How to apply:**

- Before committing in `external/landfall-cli` or `external/homebrew-landfall`, confirm `git config user.email` resolves to `jhonny@landfalls.ai` (already set locally in both as of 2026-08-17). If working anywhere else under `landfalls-ai` (including this monorepo's own history, and any new `landfalls-ai` repo), set it explicitly the same way before the first commit — don't rely on a global/personal git default.
- For `gh` CLI actions (PRs, issues, comments, releases) against any `landfalls-ai` repo, prefer an active `gh auth` session logged in as `jhonny-landfalls`. If only a `pickjonathan`-authenticated session is available, the resulting Git _content_ (commits) is still fine as long as author/committer identity is set correctly per the point above — but avoid `pickjonathan`-authored PRs/issues/comments on `landfalls-ai` repos, since that authorship is permanent and cannot be fixed after the fact.
- The private `landfall` repo's _past_ history was left untouched (not public, operator-accepted), but new commits there should follow the same identity rule going forward for consistency.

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

**Landfall** (short for "situation room") — an agentic, conversation-first incident-response platform (see `PRODUCT_PLAN.md` for the full vision). When something breaks, a chat/video **war room** spins up, an AI crew investigates _in the conversation_, and it progressively materializes a custom, prompt-reshapeable dashboard "canvas" from the metrics and logs it finds.

**Naming:** the project/platform is **Landfall**; a single per-incident workspace inside it is a **war room**. (The repo directory is still `war-room`.)

**Status:** the base-platform feature (`001-base-infrastructure`, all 10 user stories) is **implemented** — a pnpm+Nx monorepo of NestJS services + a React SPA, with self-service onboarding, per-org tenancy, invitations, OIDC/SCIM, RBAC + OpenFGA authz, Stripe billing, the incident event backbone, multi-instance realtime, hash-chained audit, OpenTelemetry tracing, and DB-enforced (RLS) tenant isolation — all integration-tested in CI. See `README.md` for run/test commands and `specs/001-base-infrastructure/tasks.md` for task status. New work still follows the Spec-Driven Development (SDD) workflow below.

**Deployable apps:** `core-api` (the whole REST surface), `sandbox-worker`, `edge` (the Landfall Edge daemon, `specs/20260831-105509-landfall-edge/`), and the Vite SPAs `web` / `marketing` / `docs` (`apps/landing`, the pre-marketing splash page, was deleted 2026-08-24 — its SEO head had already been ported to `apps/marketing`).

**One image, four processes (since PR #2008, `specs/20260825-service-extraction-roadmap/`).** The `core-api` image runs as **four** containers distinguished only by env: `core-api` itself (`BACKGROUND_ROLES=none`), `background-worker` (`BACKGROUND_ROLES=diagnosis,relay,sweeps,reactors` — the only role-bearing process), `trigger-ingest`, and `realtime-gateway` (`REALTIME_MODE=remote`, `APP_ENTRY=realtime-gateway.main.js`, the Caddyfile's `/socket.io/*` upstream). **This line used to say core-api serves the `/realtime` namespace; it has not since #2008.** An unset `BACKGROUND_ROLES` means LEGACY — reactors and relay run in-process — which is exactly the correlated-load coupling the split exists to escape, so never leave it unset on a new container. See `deploy/aws/modules/app_instance/templates/docker-compose.yml.tftpl`. **`apps/gateway` and `apps/billing` no longer exist** — both were Phase-1 scaffolds that were nevertheless built, shipped and health-checked in every environment. `billing` was a literal `@Module({})` (the real implementation is core-api's `BillingModule`); `gateway` served one demo `/whoami` route, and the realtime namespace everyone assumed it hosted has always been core-api's — the Caddy `/socket.io/*` route pointed at it regardless, which is why realtime push was dead on `dev`. Do not reintroduce a service without a route; if an edge/BFF is wanted later, that is a spec, not a scaffold. Historical `specs/NNN-*/` artifacts still name both apps — those are point-in-time records and are deliberately left as written.

**`external/landfall-cli` is a git submodule, not source in this repo, and it is written in Go.** It tracks `landfalls-ai/landfall-cli` (extracted out in feature 050, see that plan for the rationale — a publicly `brew install`-able artifact cannot live in a private monorepo). **It has been Go since `5ac3f55`; the TypeScript/Node implementation was deleted in `5e698b4`** (`specs/20260822-golang-cli-rewrite/`). Say Go and mean it when planning against the CLI: nothing in it is a pnpm workspace package, nothing in it is importable from this monorepo, and a plan that treats it as reusable TypeScript is planning against a deleted codebase (recorded because `specs/20260831-105509-landfall-edge/research.md` R9's first-draft reuse list did exactly that). Verify its behavior against the submodule at its pinned commit or against a running binary, never against prose in this file or in `EDGE_AGENT_INTEGRATION.md`. `git submodule status external/landfall-cli` shows a leading `-` when it is uninitialized — the common state in a throwaway worktree or a fresh clone that skipped `git submodule update --init`, and it means the directory exists but is empty: nothing under it is readable or editable until initialized. Any change to the CLI's own behavior (its MCP tool surface, its hooks, `landfall install`/`login`/`serve`, etc.) is a **separate PR in that other repo**, sequenced after the monorepo-side change it depends on lands in `dev` — the established two-PR rhythm every CLI-touching feature since 050 has used (092, 103, 104, and 20260812-010632 below all did this). Don't attempt to edit files under `external/landfall-cli` expecting them to land in this repo's history; they won't.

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
for a real Claude session that's already a real MCP client. **To test several people's agents
sharing context in one room** (2026-09-13): `pnpm nx run diagnosis-agent:collab-harness --
--users=3 --agents-per-user=1` puts N real org members, each with their own `landfall serve`
agent(s) joined through their own share link, into one incident and asserts what crosses between
them (ungated notes, gated findings held until an admin admits or another human corroborates,
artifacts, presence, search) with publish-to-visible latency per observer. No model, about a
minute (the `quiet` play is the exception: it needs a model, skip it with `--skip=quiet`), `--keep` leaves the fleet joined for manual debugging in the browser; needs a core-api
with `ADMISSION_GATE_ENABLED=true` to exercise the gate. Guide:
`.specify/local-investigation-harness/COLLAB-QUICKSTART.md`.

**Recording a demo video of a live room** (2026-09-29): `demos/recording/README.md` is the whole process,
from seats and the sandbox scenario to the take, the edit, narration and in-room voice. The tools sit
beside it, and their state lives in `~/.landfall-demo`. `demos/recording/FIXES.md` maps every room bug the
recordings surfaced to its PR. The short marketing videos built from those recordings (2026-09-30) have their
own playbook, `demos/video-playbook/README.md`: every video's scenes, transcript and sources, its edit list
and slides under `cuts/`, and whether its cut is released or held. Recorders make no sound
(`--mute-audio`, a silent fake mic), because the operator records at night.

**Running the lab incident demo** (2026-10-10): `demos/lab/INCIDENT-RUNBOOK.md` is the whole process, written to be run
from top to bottom: bring the lab up and preflight it, start an incident (`./lab.sh incident schema|config|connlimit`,
`connlimit` being the hard one), let the Grafana alert open the room, bring in a Claude Code terminal with the mod and
the Claude desktop app as extra responders (`demos/lab/seats.mjs`), and resolve it properly (admit Beacon's finding
BEFORE Resolve, or the post-mortem and the Company second brain get nothing). It carries the screenshots and every
gotcha met: never copy a login between profiles (the refresh token rotates and signs the original out), never attach a
read-only tmux client, `/landfall` is not listed in the desktop app's slash menu (a known app gap), and filming or
driving the desktop needs the Mac unlocked and iTerm2 granted Screen Recording and Accessibility. The record of what
was built and verified is `specs/20261010-lab-observability/plan.md`. Still unproven end to end: the Claude desktop
seat joining and seeing the terminal's widgets and findings, and whether the post-mortem email arrives.

**AWS `dev`/`prod` Terraform applies — never build/push images locally.** `deploy/aws/modules/app_instance`'s `null_resource.build_push_app` will run a real local `docker build` + ECR push (network- and Docker-daemon-heavy) the moment any `terraform apply` sees `app_source_revision` (last commit touching `apps/`+`libs/`) drift from state — which happens on almost every apply once `origin/dev` has moved past the local checkout, even for an apply that only touches Terraform/SSM config. **Don't let that happen implicitly:**

- If the only goal is to add/change SSM parameters (`module.secrets`) and roll them out to an already-running instance, run `terraform apply -target='module.app_instance.null_resource.redeploy_compose'` — it re-renders `.env` from SSM and restarts the compose stack entirely via AWS SSM Run Command on the box itself (no local Docker, no image build/push, minimal bandwidth). Confirm first with `terraform plan -target=...` that the plan is _only_ that resource.
- Real application code changes belong in a PR merged to `dev` — `deploy-aws-dev.yml` builds/pushes images and redeploys on that push. It is deliberately a _lightweight_ redeploy: it does **not** re-render `.env` from SSM (a routine code deploy changes no SSM parameter), so a new/changed secret still needs the targeted `terraform apply` above to actually reach the running container.
- Before running any `terraform apply` in `deploy/aws/envs/{dev,prod}`, `git fetch && git log --oneline HEAD..origin/dev` — if the local checkout is behind, `app_source_revision` will show stale and an untargeted apply will trigger the local build regardless of what you actually changed.
- Also note: `render-env.sh.tftpl`/`user_data.sh.tftpl` hardcode `NODE_ENV=production` on **every** AWS environment including `dev` — that's Node's own runtime mode, unrelated to the Terraform `environment` var (`dev`/`prod`), and it means any gate written as `NODE_ENV !== 'production'` (e.g. `DevServiceLoginModule`) can never open on live AWS `dev` either. **Correction (2026-08-12, feature 20260812-010632):** the app now does have such a variable — `DEPLOY_ENV=${environment}`, threaded by the same two `.tftpl` files (`render-env.sh.tftpl:58`), unset outside AWS. First read in `DevServiceLoginModule` (issue #306); `SelfMonReconcileService` now reads it too, to scope its CloudWatch sweep to its own environment's alarms instead of querying every environment's. An unset `DEPLOY_ENV` (local dev, CI, integration tests) must never be read as a claim about which environment you're in — both existing call sites fall back safely rather than guessing.

## GitHub Actions Pipeline

**Status:** redesigned 2026-10-02 after measuring 60 days of runs. The repository is private: 2,000
included minutes a month and a $25 budget that stops Actions when it is spent. September 2026 used
6,293 minutes and Actions stopped on the 29th. Most of that was spent AFTER a merge, not on pull
requests (deploy 39%, a full cold re-verify on the push to `dev` 28%, pull request checks 20%, a
duplicate feature-branch check 9%).

**A merge to `dev` deploys to production whenever Actions has minutes.** Check `gh run list` for
`deploy-aws-dev` before saying anything is or is not deployed.

### What runs when

- **Push to a feature branch:** nothing. Verify locally before pushing (see below). The old
  `verify-feature.yml` ran lint and typecheck on the same commit the PR workflow was already
  checking, on 78% of pushes; it was removed.
- **Pull request to `dev`/`main`** (`ci.yml`, job `verify`): lint, typecheck and unit tests of the
  projects the PR affects. Drafts are skipped; docs-only changes run nothing. A new push cancels the
  run before it.
- **Push to `dev`** (`ci.yml`): the same job, over what the merge changed
  (`nx affected --base=<the commit dev pointed at before>`), not every project. Docs-only merges run
  nothing.
- **Deploy** (`deploy-aws-dev.yml`): a `changes` job asks Nx which deployable apps the merge
  reaches, and only those parts are built and deployed: the two images plus the staged rollout for
  `core-api`/`sandbox-worker`, and each of `web`, `docs`, `marketing` on its own. A shared input
  (lockfile, root config, a Dockerfile, a deploy script), or no previous commit, deploys everything.
  The API health check is a step of the rollout job.
- **Integration (Testcontainers):** `workflow_dispatch` only (`gh workflow run ci.yml -f full=true`).
  Locally: one suite at a time, see the integration notes in the session memory and
  `.github/PIPELINE_OPTIMIZATION.md`.

### Where jobs run (since 2026-10-03)

`verify` and every deploy job run on **three self-hosted runners on the operator's Mac** (label
`landfall-mac`, in `~/actions-runner`), chosen by the repository variable `CI_RUNNER`, and bill no
minutes. Delete that variable and every job is back on a GitHub-hosted runner with no other change:
do that when the Mac is away. A job for an offline runner waits, it does not fail, so check
`gh api repos/landfalls-ai/landfall/actions/runners` before concluding a run is stuck. Jobs see a
separate `HOME` with none of the operator's credentials. Operating notes, how to stop or remove a
runner, and what the isolation does not cover: `.github/PIPELINE_OPTIMIZATION.md`.

### Rules for whoever opens PRs (people and agents)

- Run `pnpm nx affected -t lint typecheck test --base=origin/dev` locally before the first push.
- Open the PR when the work is ready, not as a stream of fix-up pushes: every push to a ready PR is
  a run.
- Keep docs and specs in the feature's own PR, or in a docs-only PR (free). Do not split one
  feature into many small code PRs: each merge costs a verify and a deploy.
- A workflow change is validated by `actionlint` locally; the deploy workflow is only exercised by
  the next code merge, so check that merge's run.

See **`.github/PIPELINE_OPTIMIZATION.md`** for complete guide, FAQ, trade-offs, and monitoring.

## Source-of-truth documents

Read these before doing product/design work. They are the current "code":

- **`PRODUCT_PLAN.md`** — the canonical product spec (problem, vision, agentic core, architecture §6, data model §7, roadmap §9, decisions §11, and the LocalStack simulation/eval harness §13). When a feature spec is written, it should trace back to this.
- **`DESIGN_PROMPT.md`** — the prompt that generates the interactive HTML mockup; defines the intended UX (conversation is the hero, canvas is its output).
- **`COMPETITIVE_LANDSCAPE.md`** — market/competitor reference.
- **`EDGE_AGENT_INTEGRATION.md`** — architecture for edge agents: each war-room member runs a local MCP **Edge Bridge** giving their coding agent incident-scoped context (shipped as feature 012 + refined by 021/025, with a hosted read-only remote gateway for mobile in 030; PRODUCT_PLAN §4.5-4.6).
- **`pitch/`** (README.md first): the current investor deck, the 148-question investor Q&A, the strategy review and the materials outcome (27 and 28 September 2026). Each is a snapshot of a private claude.ai artifact with a markdown text copy in `pitch/text/`. This set is the positioning and claim discipline for any messaging, marketing, video, deck or site work: shared context layer for live incidents, pain channels-first, never "replaces", suggest only.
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

1. Fail-closed guards, in order: toolchain present → no overlapping run (`shlock`, since macOS ships no `flock(1)`) → AC power only → network reachable → a durable `blockedOn` sentinel kept **outside** the worktree (so it survives the next guard's `git reset --hard`) → worktree reset to `origin/dev` in an isolated clone at `~/.landfall-autopilot/wt` (never the human's own checkout — the loop used to stall for 12h reading whatever branch a human had left checked out) → dependency reinstall only on lockfile change → `state.json.localLoopEnabled` kill switch + `state.json.blockedOn`.
2. `board-sync.mjs` — labels → board, run before work selection so a just-validated item is eligible immediately.
3. `consolidate.sh` (stage 5, merge) — merges approved (`review:passed` + CI green) PRs **one at a time**, re-testing every remaining PR against the new `dev` after each merge (clean rebase → force-push, let CI re-run; conflict → `needs-rebase` label, never auto-resolved).

**Every base in the local loop is `dev`, never `main` (2026-09-04).** The loop's worktree, `worker.sh`'s worktree and its phase-A diff ranges, and `consolidate.sh`'s rebase base and merge target all track `origin/dev` — the branch this project deploys and treats as production. `main` is a release branch nothing deploys from and is months behind. Because every script the loop runs is read **out of that worktree**, basing it on `main` meant running months-old automation against today's PRs: on 2026-09-04 the consolidate stage force-pushed two open PRs rebased onto the August release commit, and both had to be restored with `git push --force-with-lease=<branch>:<remote sha>`. If a base ever needs to change again, change it in `local-loop.sh` first — that one file decides which copy of every other script executes. 4. `revise.sh` (stage 4.5) — fixes PRs carrying `review:changes-requested` _before_ any new work starts (closes a dead-end the pipeline originally had — nothing ever revisited a rejected PR; PR #114 and later #262 sat rejected for days before this existed). Two-attempt circuit breaker → `needs-human`, and if this stage did work this iteration, the loop stops there rather than also starting new work. 5. Fan out **N parallel workers** (`state.json.parallelWorkers`, currently 1, capped at 6) via `worker.sh <slot>` — each owns its own worktree and atomically claims one `Ready` board item (`mkdir` is the claim, deliberately not board `Status`, because the read→write gap over the network is exactly where a double-claim happens). Each worker runs one full SDD cycle end to end: Specify → Clarify → Plan → Tasks → Implement → Verify (gate, must be green) → PR → merge per `state.json.mergeGate` (default `green-required`) → record every decision to `decisions.md` → stage the next roadmap entry. **Model-tiered**: Phase A (spec/plan/tasks — judgment-heavy: architecture, buy-vs-build evidence, what NOT to build) runs on a capable model; Phase B (implement once a good `tasks.md` exists — largely mechanical) runs on a cheaper one. The handoff is the artifacts on disk, which the SDD workflow was already structured around.

**Escalation convention**, shared by every routine and the local loop: a step that can't proceed safely — a genuine design fork with no reasonable default, 2-3 failed autonomous attempts on the same point, an external credential, irreversible infra — applies label `needs-human` **and** posts a comment starting with the exact literal `❓ needs-human:` (unified after a real bug where one routine used different wording and was invisible to every routine that greps for that prefix). `unblock-sweeper` is the only thing that clears the label. The board's `Needs Human` Status column makes this visible without opening GitHub.

**Git-flow** (since 2026-08-05): `dev` is a real branch — PRs target it, merging auto-deploys to the dev AWS environment — `main` is the manually-promoted release branch (no prod AWS environment exists yet, so promotion is conceptual, not an actual deploy). `integration` (Testcontainers) runs ONLY on `push: branches: ['dev']` (the same event `deploy-aws-dev.yml` reacts to) or `workflow_dispatch` — never on a PR, never on a push to `main`. `verify` (lint/typecheck/test/build, nx-affected-scoped) is the only thing that gates a PR.

**Guardrails on the pipeline itself:**

- Hard stops, never auto-overridden: a phase can't complete, verify is red, the Constitution Check fails, 2× repeated failure on the same feature, a genuine design-fork decision, a budget/iteration cap reached — write `state.json.blockedOn`, STOP.
- Never weaken the product's own guardrails (suggest-only remediation, the comms approval gate, the credential proxy, tenant isolation, the sandbox) to force a feature to pass.
- `pickjonathan/landfall` is a **private** repo, capped at 2,000 free GitHub Actions minutes/month — hit that cap 3× in one week before being raised to a $10/mo hard-capped budget. This is _why_ `integration`/`e2e` are gated to the `dev` push instead of running on every PR, and why routine cadences and `ticket-implementer`'s WIP cap were tuned down from their original values.
- Every routine and both `worker.sh`/`local-loop.sh` treat a still-`needs-human`-labeled item as an unconditional skip — only `unblock-sweeper` decides otherwise.

**Known open gaps** (recorded, not fixed): nothing watches raw GitHub Actions-minutes consumption directly (only the hard $10 budget cap backstops it); no routine detects a PR stuck on a pre-migration base branch as a class (the git-flow migration's stragglers were only caught because a human noticed live); `pr-shepherd`'s story-closing signal and `story-closer`'s actual close are two separate routines coordinating only through GitHub's own state, with no shared store between them.

Full narrative history + rationale for every pipeline decision: `.specify/autopilot/decisions.md` (append-only, one block per local-loop iteration). The local loop's own step-by-step procedure, read by the autopilot agent every iteration: `.specify/autopilot/runbook.md`.

## Engineering foundations (binding — PRODUCT_PLAN §14)

These constrain every feature spec and implementation. A `/speckit` plan must comply or explicitly justify a deviation.

- **Monorepo + NestJS.** All backend services, frontend, shared contracts, and infra config live in **one monorepo**. (**Correction 2026-08-31:** the CLI is the standing exception and has been since feature 050 — it lives in `landfalls-ai/landfall-cli`, in Go, for the distribution reason recorded above. This bullet used to say "CLI" too.) Each deployable service is a **NestJS** (TypeScript) app; default to **NestJS monorepo mode** — services under `apps/`, shared code under `libs/`, shared `nest-cli.json` (`"monorepo": true`). Use Nest's own building blocks (Guards, Interceptors, Pipes, `@nestjs/config`, `@nestjs/cqrs`, `@nestjs/microservices`, `@nestjs/terminus`, `@nestjs/throttler`, `@nestjs/swagger`) rather than reinventing them.
- **Built for scale from day one.** Stateless services, event-sourced state, async messaging over a bus (no synchronous fan-out), horizontal-scale-ready on Kubernetes, multi-tenant boundary designed in even while single-tenant. No single-node assumptions.
- **Security is first-class.** RBAC + fine-grained permissions built in via NestJS **Guards** (`RolesGuard` for coarse roles + CASL `PoliciesGuard` for resource-scoped policies). **OIDC** auth (`@nestjs/passport` + OIDC strategy) and **SCIM 2.0** provisioning, both **configurable per tenant**. Audit-by-default via a global interceptor; the comms approval gate, least-privilege proxied credentials, secrets in a vault. Not a later hardening pass.
- **Buy/adopt over build; CNCF-first.** Build only Landfall's core (the conversation-driven generative room, the agent crew, the portable dashboard contract). For everything infra-shaped — identity/authz, messaging, workflow, secrets, our own observability — adopt a proven **open-source, CNCF-preferred** component. Any plan proposing to build infra plumbing must first record what OSS was evaluated and why it was rejected. See §14.4 for the candidate map (Keycloak/Ory, NATS, Temporal, Kubernetes, OpenTelemetry, Vault, …).
- **Every new integration ships with docs, dynamic agent access, incident-triggering, and an up-to-date architecture page (constitution v1.2.0, operator directive 2026-08-18, extending the v1.1.0/2026-08-10 docs-only requirement).** A feature that adds or materially changes an externally-facing integration (telemetry source, cloud account type, comms/paging provider, auth provider, source-control provider, …) is NOT Done unless its `spec.md` carries all four as explicit FRs:
  1. A public docs-site (`apps/docs`) setup guide — page component + route + `nav.ts` registry entry + `DocsIndex` card, the AWS/Coralogix pattern — **with annotated screenshots of the connection flow**, not text alone.
  2. Its read/query surface reaches the investigator agent through the **existing dynamic discovery mechanism** (the `@landfall/signals` plugin catalog, `get_signal_catalog`/`query_signals`) — never a hardcoded per-provider agent tool. Connecting it must make the agent capable, with zero agent-side special-casing.
  3. It can **open an incident from its own signal** (alert/webhook/critical event), documented under its own subsection of the docs site's "Triggering Integrations" area — reuses the existing multi-source trigger pipeline (`libs/triggers`, `apps/core-api/src/triggers`, the PagerDuty/Opsgenie webhook-guard pattern) rather than a bespoke path.
  4. The docs site's single "Integrations Architecture" page is updated to describe it, rather than forking a parallel architecture description.

  Known gap (recorded, not silently ignored): item 3 is a going-forward Definition-of-Done gate, not retroactive — AWS/Azure/GCP/Slack/Teams/Telegram have no incident-triggering path yet, and `TriggerSource` doesn't cover every connected provider (tracked separately as story #320). A capability a customer cannot discover and self-serve, or that the agent cannot dynamically reach, is not shipped.

## Intended architecture (from PRODUCT_PLAN §6, for when implementation starts)

Honor these design commitments so the eventual product stays coherent:

- **Event-sourced incident state** — the timeline _is_ the source of truth; current state is a projection (enables replay/audit/postmortem-for-free). Fits `@nestjs/cqrs`.
- **Generative UI over a portable spec** — agents and users emit a validated `widgets + layout + data descriptors` spec, never freeform HTML. Data is resolved on demand at render time through a guardrailed proxy, enforced per-viewer.
- **Two-way MCP** — _inbound_: each observability/infra system (Datadog, CloudWatch/AWS, Coralogix, Grafana, Slack, PagerDuty, k8s, CI/CD) is a tool adapter with read/write tools separated for guardrails; _outbound_: a Landfall MCP server + `warroom` CLI lets external coding agents join a live incident.
- **Suggest only, never execute** (constitution v2.0.0, 2026-09-03) — Landfall never approves or runs a state-changing action. Agents suggest a remediation with blast radius and undo; a human applies it outside Landfall and records it as applied externally. The comms gate (a human approves a drafted stakeholder update before it is sent) is the one approval in the product.
- **Realtime sync** — WebSocket/SSE bus pushes state + UI updates to all room members and agents; must support multi-node fan-out (e.g. Redis pub/sub adapter) from the start.
- **Stack** (§6): NestJS/Node backend (Go permitted for two cases, per constitution v1.5.0: a narrow profiled hot path, **or** a distributed single-binary CLI an end user installs and runs — which is what `external/landfall-cli` is. Its Go rationale is _distribution_, not performance: one static binary with no runtime dependency for somebody who `brew install`s it. Feature `20260822-golang-cli-rewrite` is the record; and, since constitution v2.3.0, a third case: an agent customers install in their own infrastructure, built as a distribution of a CNCF project in its language, which is what the Landfall agent `landfalls-ai/landfall-cluster-agent` is, an OpenTelemetry Collector distribution); Postgres (event store) + Redis + pgvector; Claude via the Anthropic SDK (Opus for orchestration/diagnosis, Haiku for high-frequency tasks); React + typed widget renderer frontend using the `dataviz` design system.
- **Build/demo/eval without a real outage** — Phase 0 runs entirely on the **LocalStack** simulation harness driven by a scenario engine (§13); scenarios double as deterministic evals. The canonical scenario is the CloudFront 5xx / origin-rollback story used across the plan, mockup, and eval.
