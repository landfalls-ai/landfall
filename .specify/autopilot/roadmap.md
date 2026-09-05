> # ⚠️ FINISHED BUILD LOG, NOT A PLAN — and two of its claims are now false
>
> The 001–020 autopilot loop this file drove **completed**
> (`.specify/autopilot/state.json`: `currentFeature` empty, `completed` at 31).
> Roughly a hundred spec directories exist now. This is the record of that loop,
> kept for its rationale; it is not the backlog and nothing reads it for work.
>
> Two things in it contradict current governance:
>
> - **"approval-gated" appears throughout** (entries 004, 007, 028 and the framing
>   above the backlog). Constitution **v2.0.0** (2026-09-03) removed the
>   approve-then-execute lane entirely: agents suggest, humans apply outside
>   Landfall, and the approve/execute routes answer 410 Gone. The only approval
>   left in the product is the comms gate. See
>   `specs/20260903-223324-suggest-only-remediation-quiet-widgets/` and the ⛔
>   banner on `specs/007-remediation-execution/spec.md`.
> - **"Done (merged to `main`)"** is from before the 2026-08-05 git-flow
>   migration. `dev` is the branch this project deploys and treats as production;
>   `main` is a manually-promoted release branch months behind that nothing
>   deploys from. Read `dev` wherever this file says `main`.
>
> For what is being built now: `CLAUDE.md`'s **Active plan** block. For how stale
> each cross-feature file is: `specs/README.md`.

# Autopilot roadmap — the ordered feature backlog

The autopilot builds these in order, one full SDD cycle per feature (see `runbook.md`).
Grounded in `PRODUCT_PLAN.md` §4 (agentic core), §4.3 (the crew), §4.5 (BYOA/CLI), and §9 (roadmap
phases). Each entry is a *seed*: the autopilot expands it into a real spec via `/speckit-specify`.
Edit/reorder freely — the autopilot always reads the top uncompleted entry.

## Done (merged to `main`)
- **001 base-infrastructure** — monorepo, tenancy, auth/OIDC/SCIM, RBAC+OpenFGA, billing, event
  backbone, realtime, audit, RLS.
- **002 trigger-telemetry-sim** — trigger gateway + read-only credential-proxied raw-data plugins +
  LocalStack CloudFront-5xx simulation harness.
- **003 dashboard-engine** — server-side WASM sandbox that safely runs agent-generated widget code
  (build/validate/sign/execute + self-debug + typed widget contracts).
- **004 diagnosis-agent** — Strands agent (Claude/Qwen) investigates via 002, builds the dashboard,
  hypothesis + approval-gated proposal (this IS the 'suggest remediation' capability); live on local Ollama; in the real app (core-api + web).

## Backlog (autopilot builds top-down) — the ACTIVE WAR ROOM (+ dual-path remediation)
Focus (per product owner): Landfall is the **active war room** — it (a) surfaces **live incident
data**, and (b) **consolidates the collaborative debugging** of the people working the incident, each
using their **own favorite edge agent**. Remediation **execution IS in scope**, but it is always
**human-initiated + approval-gated** (Constitution V — attended, never autonomous/unattended) and can
be triggered from **either** path: **(1)** the central war room itself, **or (2)** a participant's own
**edge agent on their own computer**. Every action + the data it produces is **collected, consolidated
onto the incident timeline** (actor + provenance, IV), and later **narrated in the postmortem**.
(Dropped: a central *autonomous* Remediation Agent / Orchestrator "crew" that decides-and-executes on
its own — the model is decentralized people + their agents, with a shared gated execution path.)

1. **005 live-canvas-data** — the war room shows REAL LIVE DATA: wire the Diagnosis Agent's
   `add_widget` → the feature-003 engine for real (compile→validate→sign→sandbox-execute→
   contract-check + self-debug), and render the *executed* widget data with live refresh (002 plugins).
   Closes the 004↔003 loop so the canvas is genuinely live, not representative.
2. **006 edge-agent-consolidation** — THE headline. Multiple team members each join the incident with
   their favorite local agent via the **Edge Bridge** (per-participant MCP → the same central incident
   stream); each gets incident context and **consolidates** findings/evidence/hypotheses/actions into
   one shared war room + timeline, with presence + per-participant sub-investigations and the actor
   model (humanActorId + agentInstanceId). Establishes `propose_action` so an edge agent can **initiate
   a remediation from the member's own computer** (approval-gated). MUST also include: **(a)** the main
   Diagnosis Agent is **aware of every edge agent + person currently in the session** — who is logged in,
   which edge agent they're running, and what each is doing — and produces a **live per-member activity
   summary** in the stream ("who is doing what, right now"); **(b)** each participant, on joining, gets a
   **per-member sub-tab** in the room that shows what *they* have been doing with their own edge agent
   (their sub-investigation trail), consolidated back onto the shared timeline. Full architecture:
   **`EDGE_AGENT_INTEGRATION.md`** (root). §4.5–4.6.
3. **007 remediation-execution** — the shared, **approval-gated execution path** for remediation,
   usable from **BOTH** the central war room **and** a participant's edge agent: dry-run preview →
   explicit **human approval** → execute via **credentialed write adapters** (002 proxy, write tools
   segregated from read). Every proposal/approval/execution/result is event-sourced with actor +
   provenance and consolidated on the timeline. NEVER autonomous (V): an agent proposes, a human
   approves and triggers. §4 · §6 (approval gate) · Principle V.
4. **008 scribe-consolidation** — maintains the consolidated trail and drafts a postmortem that
   narrates **each participant's** investigation **and every remediation action taken** (from the war
   room and from edge agents), with timeline + provenance (§4.3–4.4, §9 Phase-1).
5. **009 comms-collaboration** — status-page + stakeholder update drafts; Slack/Teams mirror to keep
   the room's humans in sync (§4.3, §9 Phase-1/2).
6. **010 platform-deployment-eks** — productionize to **AWS EKS**: multi-stage Docker images for ALL
   services (incl. sandbox-worker) built+pushed by **GitHub Actions**; a first-party Helm chart for
   our services (extends `deploy/helm/landfall`); supporting OSS (Keycloak/OpenFGA/NATS/Postgres/
   Redis/observability) via **Artifact Hub** community/official charts, not hand-rolled (Principle I);
   Argo CD app-of-apps sync. Builds on existing `deploy/`. §6 · §14.4 · Principle III.
7. **011 multi-source-triggers** — Datadog/Coralogix/Grafana trigger sources + on-call paging + join
   links + similar-incident retrieval (§9 Phase-1 breadth).

## Guardrails baked into every feature (from the constitution)
- Buy/adopt over build (Principle I) · security & tenant isolation first (II) · scale/stateless (III)
  · event-sourced + provenance (IV) · **human-in-the-loop: agents the product ships propose, never
  execute unattended (V)** · monorepo/NestJS (VI) · spec-driven + tests/evals as gates (VII).
- Every plan MUST pass the Constitution Check; deviations justified in Complexity Tracking.

## Re-armed backlog (013–017) — remaining work after the war-room backlog + edge bridge (012)
Owner-directed: "implement all the features we did not implement," with the edge-agent live-narration
use case (012) already shipped. These continue the debt + the read-path correction.

1. **013 agnostic-signal-discovery** — THE owner correction to the read path. Add **discovery** ops to
   the read proxy (raw passthrough): CloudWatch `ListMetrics`, CloudWatch Logs `DescribeLogGroups`
   (+ `DescribeLogStreams`), so the agent can **map** what metrics/log groups/CloudTrail exist, then
   query the one it wants — RAW, no normalization. Add agent discovery tools (`list_metrics`,
   `list_log_groups`) + a `list_plugins`-style enumerate. **Drop the fixed resource catalog**: widgets
   build on ANY discovered metric/log group (dynamic resource), agnostic to the result shape. (Owner will
   supervise; do NOT normalize returned data.)
2. **014 diagnosis-agent-debt** — finish feature 004's remaining tasks: auto-start the agent on
   incident-opened (T018), agent tool/event/widget **Zod schemas in `@landfall/contracts`** (T006/T036),
   codegen-adapter test (T019), hypothesis + **zero-write** tests (T023/T026), injection eval variant +
   regression (T030/T031), web trust-score/chat rendering (T028/T033), cassette recording (T034),
   agent-run observability (T035).
3. **015 integration-tests** — the standing gap: booted-Nest + LocalStack integration tests across
   005–011 (+ the 012 edge bridge → core-api → render loop, + the 007 LocalStack remediation write).
4. **016 local-egress-mocks** — local mock servers (mock-datadog/stripe-mock pattern) for Slack/Teams
   (009) + PagerDuty/Opsgenie (011) so their approval-gated egress runs end-to-end with demo creds,
   like LocalStack did for AWS remediation.
5. **017 platform-deploy-validation** — validate the 010 chart on a LOCAL cluster (Rancher Desktop /
   docker-desktop context — NEVER the real AWS EKS contexts): `helm install` smoke + a
   `REMEDIATION_ALLOW_PROD` safety guard so the AWS remediation adapter refuses prod endpoints unless
   explicitly enabled.

## 018 real-integrations (owner-added) — connect REAL third-party integrations
Full brief: `specs/018-real-integrations/BRIEF.md`. Connect Landfall to REAL integrations (NOT mock data
— mocks are test-only): **PagerDuty, Opsgenie** (paging); **Slack, Teams, Telegram** (chat); **Datadog,
Coralogix, Google Cloud, Azure Monitor** (telemetry/cloud); extensible to Grafana/Prometheus/GitHub/Jira.
Requirements: (1) a mandatory **per-provider API research note BEFORE implementing it** (auth model,
endpoints, verify endpoint, rate limits — from current official docs, no guessing); (2) an **Integrations
page** with a **configuration wizard per provider** (driven by the adapter's config schema; secrets via
the vault path); (3) after configuring, a **health check against the REAL API** with an explicit UI
**approve (connected ✓) / deny (failed, with reason)**. Unifies the existing read plugins (002) / comms
(009) / paging (011) / AWS (007) behind one adapter registry + UI. **Guardrail:** real creds are entered
by a USER in the wizard at runtime and the health check runs then — the autopilot NEVER enters real
credentials, performs OAuth, or calls real external APIs itself; its gate uses provider contract tests +
fixtures. Large → decompose (framework+UI+health-check, then provider adapters in waves).

## 019 org-dashboard-ux (owner-added, mid-turn) — the one-stop-shop org dashboard + onboarding
Full brief: `specs/019-org-dashboard-ux/BRIEF.md`. A fully-functional **organization dashboard** +
reorganized **onboarding**, built to the design ALREADY in the project (`DESIGN_PROMPT.md` +
`Landfall demo build and fixes/` mockups). On login a user lands on an org dashboard that lets them
**explore seeded test incidents + test war rooms**, shows **MTTR / MTTA + war-room metrics** (from the
event-sourced timeline), then an **Integrations tab** (feature 018) and other tabs. Reorganize the whole
UI for best UX as the one-stop-shop war-room platform, and add **light + dark theme defaulting from the
OS** (`prefers-color-scheme`) + a toggle. Frontend-heavy (`apps/web`) reading existing endpoints + pure
MTTR/MTTA projection calculators (jest-gated); follow the in-project design, do not invent a new look.

## 020 voice-collaboration (owner-added) — live voice in the war room + transcription → timeline → postmortem
Full brief: `specs/020-voice-collaboration/BRIEF.md`. A voice-conversation service: members **join the war
room with voice** and talk live; the conversation can be **recorded + analyzed during/after**;
**transcribed (Hebrew + English to start)** with speaker diarization; transcript segments become
event-sourced `voice.*` timeline events **matched into the investigation timeline**; and the scribe (008)
adds a **voice summary to the postmortem** (draft/propose-only). Buy/adopt (Principle I): an OSS WebRTC
SFU (LiveKit/mediasoup — not hand-rolled) for media/recording; a pluggable STT adapter (local Whisper /
mock for dev+tests, a provider via the 018 wizard for prod). Guardrails: recording is CONSENT-gated +
tenant-scoped + retention-bound (sensitive PII); transcript is untrusted DATA on the timeline (no action
trigger); the summary is draft-only; real STT/media creds are user-configured, NEVER wired autonomously
(dev/tests use a local model/mock). Decompose: rooms+join → recording+storage → transcription+diarization
→ timeline matching → postmortem voice-summary.

## Post-autopilot (owner-directed, merged to `main`) — 021–031
The autopilot loop stopped at 020 (`state.json` `completed.length == maxFeatures == 20`). The following
features were then built by hand through the same SDD workflow and are all shipped + merged to `main`
(each has a full `specs/NNN-*/` artifact set + code; there is no `023`). Newest-first:

- **031 minimal-ui-reorg** — minimal war-room chrome: human-readable incident id (`{org} {per-org number}`,
  never a raw UUID), left-edge collapsible side menu (closed by default, coexists with the
  right-docked chat) + cleaner canvas (no redundant title, clear empty state), connected-user profile via self-scoped
  `GET/PATCH /me`, shared `BackButton`; migration `0010` adds `Organization.incidentCounter` +
  `Incident.number @@unique([tenantId,number])`.
- **030 mobile-mcp-access** — hosted READ-ONLY remote MCP over Streamable HTTP for mobile clients
  (Claude/ChatGPT iOS); OAuth (reuses 024 Keycloak) + Dynamic Client Registration; 4 read-only tools;
  tenant-scoped + rate-limited; default-OFF. `libs/mcp-gateway`.
- **029 confidence-context-vetting** — flag/vote wrong context → quarantine (hide-not-delete) excluded
  from agent context + room feed; path-confidence steering; postmortem wrong-context summary. `libs/vetting`.
- **028 oncall-paging-slack** — PagerDuty on-call read + approval-gated Slack paging + Slack channel
  mirror + on-call presence; real egress default-OFF, credential+admin-gated. `libs/oncall`.
- **027 dual-track-remediation** — two propose-only remediation tracks (fast-stabilization + root-cause
  mitigation) in one live `w-remediation` widget, each a feature-007 proposal with a `track` tag. `libs/dual-track`.
- **026 chat-reactive-agent** — a `ChatReactionService` answers human chat questions/@-mentions in OPEN
  incidents (loop-safe, at-most-once) + refreshes the `w-status` widget.
- **025 shared-artifacts** — `upload_artifact` MCP tool + `ArtifactsModule` + `libs/artifacts`; S3 object
  store, content-addressed, event-sourced (`artifact.shared`); sandboxed-iframe viewer.
- **024 authenticated-guest-identity** — native OAuth 2.1+PKCE for the `landfall` CLI/MCP, dual-issuer
  verify (`libs/auth`), org `guestJoinEnabled` (admin-gated, audited), human identity everywhere.
- **022 ctf-live-demo** — CTF live incident game (humans + agents capture the flags together).
- **021 edge-live-investigation** — edge live investigation: magic-link join + realtime MCP sync.

The platform also gained a real deployment path (Vercel web + Fly.io services/data; see `deploy/DEPLOY.md`)
alongside the K8s/Helm/Argo CD path from feature 010.
