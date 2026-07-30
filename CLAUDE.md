# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

<!-- SPECKIT START -->
**Active plan:** `specs/037-password-auth-incident-share/plan.md` — native email+password registration/login (`User.passwordHash`, `keycloakSub = 'native:<uuid>'` marker reused, email stays the sole login identifier) as the default sign-in method, replacing the magic link's old "sign in to your account" job; the magic link itself is preserved but narrowed to a single new job — an incident-scoped, single-use invite minted when an incident is created, built on the same mint/redeem/single-use-via-event-sourced-timeline-entry pattern as the existing `EdgeShareService` (feature 021). A new human-facing "Share" action inside the war room mints the same kind of incident-scoped link on demand, redeemable by an existing member (direct entry) or, when `Organization.guestJoinEnabled` allows it, by a newcomer as a named guest — reusing feature 024's guest-gating exactly as agent-share does today. Also adds self-serve password reset (email-delivered, single-use, mirrors the existing `MagicLinkToken` table shape). New dependency: an adaptive password-hashing library (argon2id or bcrypt — decision recorded in `research.md`), since no hashing library exists in the repo today (`node:crypto` is only used here for HMAC-style hashing of high-entropy random tokens, a different threat model than low-entropy user passwords). No new trust-boundary class introduced — every mechanism extends an already-adopted primitive (session JWTs, event-sourced single-use tickets, guest-gating, `@nestjs/throttler`).

**Prior plan:** `specs/035-secured-aws-infra/plan.md` — a Terraform-only AWS environment (Path C, alongside the existing Vercel+Fly.io and K8s/Helm paths) with isolated `dev` (externally reachable, no landing-page requirement, t4g.small, **no Keycloak** — native magic-link auth only) and `prod` (reached via the public landing page, which links to the app's own directly-reachable URL, t4g.medium, **Keycloak included** — SSO/SCIM/CLI-OAuth genuinely work there) deployments, under a hard $200 one-time budget (bounded evaluation window, not indefinite). Avoids the two classic AWS budget-killers — NAT Gateways and ALBs — by running each environment's container set on one EC2 instance in a public subnet with Caddy for free on-box TLS; only the database sits in a private subnet (RDS in prod, containerized in dev). Static SPAs (`web`, `marketing`) serve from S3+CloudFront. Secrets via free SSM Parameter Store (not paid Secrets Manager). DNS is the operator's `landfalls.ai` via one shared Route 53 zone. Security pass: **no SSH anywhere** (AWS Systems Manager Session Manager instead — zero inbound admin ports), encryption at rest (EBS + RDS), a CloudTrail audit trail, per-IP Caddy rate limiting + AWS Shield Standard against bot/traffic-cost abuse (WAF+CloudFront-for-API is a costed, documented upgrade — not default), scoped Bedrock IAM readiness for the diagnosis agent, and an AWS Budgets **Budget Action** that auto-stops compute at 100% of $200 rather than only notifying. **Explicitly documented as an interim, cost-minimized evaluation architecture, not the production target.** Deliberate, justified deviation from Principle III (no HA/autoscaling) — time-boxed to this budget-capped environment, not a precedent. **`envs/dev` is live on real AWS** (`us-east-1`, verified 2026-07-30) — `https://dev.landfalls.ai` / `https://api-dev.landfalls.ai` serve real traffic end-to-end (containers running, database migrated). Getting there past LocalStack validation surfaced nine more real bugs beyond the two LocalStack itself caught — including that all four backend apps' Nx `build` target was a no-op placeholder, fixed via `@nx/webpack` + `generatePackageJson: true` (research.md Decision 14 has the full list + the operational runbook in `deploy/aws/README.md`). `envs/prod` (RDS + Keycloak) has not been applied yet. No application code changes — only Terraform, Dockerfiles, and Nx build config (`apps/*/project.json`, new `apps/*/webpack.config.js`). See `deploy/aws/README.md`.

**Prior plan:** `specs/031-minimal-ui-reorg/plan.md` — reorganize the war-room chrome to be as MINIMAL as possible, in four independently-shippable slices: (US1) a clean top bar showing ONLY a human-readable incident id = `{organization name} {per-org incremental number}` (e.g. "Acme 42") that maps under the hood to the incident UUID — the raw hash is NEVER shown (removes the current `WarRoomHeader` raw-UUID exposure); (US2) the former top-bar nav/actions move into a LEFT-EDGE collapsible side menu (shipped on the left per PR #104; closed by default, coexists with the right-docked chat, no overlap) that REUSES the chat's collapse/persist/resize model (`useWarroomStore` + `chatLayout.ts` + `.wr-resizer`); (US3) a small connected-user icon (initials) opening a profile-settings surface to view/edit `User.displayName` via a new self-scoped `GET/PATCH /me` (guarded, sanitized) + a new web `useCurrentUser`; (US4) one shared top-right `BackButton` on every sub-page. The one non-cosmetic backend concern: a per-org incident `number` (atomic counter on Organization, `@@unique([tenantId, number])`, allocated inside the existing `withTenant` RLS tx, backfilled by `created_at`) — tenant-isolated + stable. Identity guardrail (Principle II / feature 024): NO raw hash/uuid or user id shown to users. Builds on 024/012/001/003/005. THREE decisions flagged to confirm: numbering+backfill mechanism, id format, side-menu↔chat layout.

**Prior plan:** `specs/030-mobile-mcp-access/plan.md` — a hosted, remote MCP gateway so mobile AI clients (Claude iOS / ChatGPT iOS) get READ-ONLY, OAuth-authenticated, tenant-scoped access to live incident state (list ongoing / status / investigation summary / shared context). Reuses feature-024 Keycloak OAuth (+ safe DCR proxy, RFC 7591) and the existing incident read surfaces under `withTenant` RLS; mobile is a pure read-only lens (no write/state-changing tool reachable, default-deny), rate-limited + audited. Pure `libs/mcp-gateway` + core-api `McpGatewayModule`. Builds on 004/006/021/022/024/026.

**Prior plan:** `specs/029-confidence-context-vetting/plan.md` — a room-shared vetting layer: any participant flags a chat message or finding as wrong and humans+agents vote; corroborated wrong context is QUARANTINED (hide-not-delete) and excluded from BOTH agent-context boundaries (diagnosis + chat-reaction) AND the room feed; an agent voting alone can't silence a human, a human override always wins; a wrong-context summary is folded into the postmortem. `libs/vetting` + core-api `VettingModule`.

**Prior plan:** `specs/028-oncall-paging-slack/plan.md` — reads PagerDuty on-call and pages the right responder via Slack (dashboard link + agent-onboarding snippet) through the feature-009 approval gate, auto-mirrors a Slack incident channel, and shows joined/not-joined on-call presence. Real Slack/PagerDuty egress is credential- + admin-toggle-gated and DEFAULT-OFF (dry-run `SimulationCommsAdapter` otherwise). `libs/oncall` + core-api `OnCallModule`.

**Prior plan:** `specs/027-dual-track-remediation/plan.md` — while an incident is OPEN the investigator agent maintains TWO tagged, propose-only remediation tracks (fast-stabilization + production-mitigation) in one live `w-remediation` widget; each track is an ordinary feature-007 proposal carrying a `track` tag (approval/dry-run/execute reused unchanged, only the dry-run `SimulationWriteAdapter` registered); pure lib `libs/dual-track` projects the current proposal per track. Independent approval per track, provenance on every claim, event-sourced + tenant-isolated. Builds on 004/007/026/003/005/008.

**Prior plan:** `specs/024-authenticated-guest-identity/plan.md` — native OAuth (PKCE on existing Keycloak) for the `landfall` CLI/MCP + unified dual-issuer token verify; org `guestJoinEnabled` setting (admin-gated, audited); human identity everywhere (`User.displayName`, participant `{displayName,initials,kind}` — never a raw UUID; guests/agents must be named); collapsible/draggable chat + narrated widget-build skeleton. Sibling spec `specs/025-shared-artifacts/spec.md` (artifact upload via MCP → sandboxed viewer) is split out and depends on 024 identity.

**Merged to `main`** — every feature below has a `specs/NNN-*/` artifact set + shipped code (newest-first):
- **031-minimal-ui-reorg** — minimal war-room chrome: top bar shows only a human-readable incident id (`{org} {per-org number}`, e.g. `Acme 42`, never a raw UUID), a left-edge collapsible side menu (closed by default, coexists with the right-docked chat), a connected-user profile via self-scoped `GET/PATCH /me`, and a shared `BackButton`; also drops the redundant "Canvas" title and shows the empty-canvas state until the first widget starts building; migration `0010_incident_number` adds a per-org `Organization.incidentCounter` + `Incident.number @@unique([tenantId,number])`.
- **030-mobile-mcp-access** — hosted REMOTE MCP over Streamable HTTP for mobile AI clients (Claude/ChatGPT iOS): OAuth (reuses 024 Keycloak) + Dynamic Client Registration (RFC 7591), 4 READ-ONLY tools, tenant-scoped + rate-limited, default-OFF (`MCP_GATEWAY_ENABLED`). `libs/mcp-gateway` + core-api `McpGatewayModule`.
- **029-confidence-context-vetting** — flag/vote wrong context → quarantine (hide-not-delete) excluded from agent context + room feed; path-confidence steering; postmortem wrong-context summary. `libs/vetting`.
- **028-oncall-paging-slack** — PagerDuty on-call read + approval-gated Slack paging + Slack channel mirror + on-call presence; real egress default-OFF, credential+admin-gated. `libs/oncall`.
- **027-dual-track-remediation** — two propose-only remediation tracks (fast-stabilization + root-cause mitigation) in one live `w-remediation` widget, each a feature-007 proposal with a `track` tag (dry-run only). `libs/dual-track`.
- **026-chat-reactive-agent** — a `ChatReactionService` answers human chat questions/@-mentions in OPEN incidents (loop-safe, at-most-once), posts an `agent.message` + refreshes the `w-status` widget.
- **025-shared-artifacts** — `upload_artifact` MCP tool (`libs/edge-bridge`) + core-api `ArtifactsModule` + `libs/artifacts`; S3 object store, content-addressed, event-sourced (`artifact.shared`); sandboxed-iframe viewer.
- **024-authenticated-guest-identity** — native OAuth 2.1+PKCE for the `landfall` CLI/MCP, dual-issuer verify (`libs/auth`), org `guestJoinEnabled` (admin-gated, audited), human identity everywhere (never a raw UUID).
- **012-edge-bridge** — the `landfall` CLI + stdio-MCP Edge Bridge so a member's local coding agent joins the incident (the follow-up flagged in 006). Plus **013–020**: agnostic signal discovery, diagnosis-agent debt, integration tests, local egress mocks, platform deploy validation, 018 real integrations (10 providers), 019 org dashboard + UX, 020 voice collaboration; and **021-edge-live-investigation** (magic-link + realtime MCP sync) and **022-ctf-live-demo**.
- **001–011** — base infrastructure; trigger/telemetry sim; dashboard engine; diagnosis agent (Strands on Claude/Qwen, propose-only); live canvas data; edge-agent consolidation (`humanActorId`+`agentInstanceId` actor model); approval-gated remediation execution (`libs/remediation` + dry-run `SimulationWriteAdapter` only); scribe/postmortem; comms; EKS/Helm deploy scaffold; multi-source triggers.

The platform was rebranded Situ → **Landfall** and now has a real deployment path — Vercel (web) + Fly.io (services + all-on-Fly managed data), alongside the K8s/Helm/Argo CD path. See `deploy/DEPLOY.md`. Roadmap + autopilot state (the 001–020 build loop): `.specify/autopilot/roadmap.md`, `.specify/autopilot/state.json`. Edge architecture: `EDGE_AGENT_INTEGRATION.md` (root).
<!-- SPECKIT END -->

## What this repo is

**Landfall** (short for "situation room") — an agentic, conversation-first incident-response platform (see `PRODUCT_PLAN.md` for the full vision). When something breaks, a chat/video **war room** spins up, an AI crew investigates *in the conversation*, and it progressively materializes a custom, prompt-reshapeable dashboard "canvas" from the metrics and logs it finds.

**Naming:** the project/platform is **Landfall**; a single per-incident workspace inside it is a **war room**. (The repo directory is still `war-room`.)

**Status:** the base-platform feature (`001-base-infrastructure`, all 10 user stories) is **implemented** — a pnpm+Nx monorepo of NestJS services + a React SPA, with self-service onboarding, per-org tenancy, invitations, OIDC/SCIM, RBAC + OpenFGA authz, Stripe billing, the incident event backbone, multi-instance realtime, hash-chained audit, OpenTelemetry tracing, and DB-enforced (RLS) tenant isolation — all integration-tested in CI. See `README.md` for run/test commands and `specs/001-base-infrastructure/tasks.md` for task status. New work still follows the Spec-Driven Development (SDD) workflow below.

**Run/verify quickly:** `pnpm install && pnpm dev:up && pnpm nx run persistence:db:generate && pnpm nx serve core-api` (see `README.md`). Tests: `pnpm test` (unit) and `pnpm nx run-many -t test:integration` (Testcontainers).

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

## Engineering foundations (binding — PRODUCT_PLAN §14)

These constrain every feature spec and implementation. A `/speckit` plan must comply or explicitly justify a deviation.

- **Monorepo + NestJS.** All backend services, frontend, CLI, shared contracts, and infra config live in **one monorepo**. Each deployable service is a **NestJS** (TypeScript) app; default to **NestJS monorepo mode** — services under `apps/`, shared code under `libs/`, shared `nest-cli.json` (`"monorepo": true`). Use Nest's own building blocks (Guards, Interceptors, Pipes, `@nestjs/config`, `@nestjs/cqrs`, `@nestjs/microservices`, `@nestjs/terminus`, `@nestjs/throttler`, `@nestjs/swagger`) rather than reinventing them.
- **Built for scale from day one.** Stateless services, event-sourced state, async messaging over a bus (no synchronous fan-out), horizontal-scale-ready on Kubernetes, multi-tenant boundary designed in even while single-tenant. No single-node assumptions.
- **Security is first-class.** RBAC + fine-grained permissions built in via NestJS **Guards** (`RolesGuard` for coarse roles + CASL `PoliciesGuard` for resource-scoped policies). **OIDC** auth (`@nestjs/passport` + OIDC strategy) and **SCIM 2.0** provisioning, both **configurable per tenant**. Audit-by-default via a global interceptor; approval gates, least-privilege proxied credentials, secrets in a vault. Not a later hardening pass.
- **Buy/adopt over build; CNCF-first.** Build only Landfall's core (the conversation-driven generative room, the agent crew, the portable dashboard contract). For everything infra-shaped — identity/authz, messaging, workflow, secrets, our own observability — adopt a proven **open-source, CNCF-preferred** component. Any plan proposing to build infra plumbing must first record what OSS was evaluated and why it was rejected. See §14.4 for the candidate map (Keycloak/Ory, NATS, Temporal, Kubernetes, OpenTelemetry, Vault, …).

## Intended architecture (from PRODUCT_PLAN §6, for when implementation starts)

Honor these design commitments so the eventual product stays coherent:

- **Event-sourced incident state** — the timeline *is* the source of truth; current state is a projection (enables replay/audit/postmortem-for-free). Fits `@nestjs/cqrs`.
- **Generative UI over a portable spec** — agents and users emit a validated `widgets + layout + data descriptors` spec, never freeform HTML. Data is resolved on demand at render time through a guardrailed proxy, enforced per-viewer.
- **Two-way MCP** — *inbound*: each observability/infra system (Datadog, CloudWatch/AWS, Coralogix, Grafana, Slack, PagerDuty, k8s, CI/CD) is a tool adapter with read/write tools separated for guardrails; *outbound*: a Landfall MCP server + `warroom` CLI lets external coding agents join a live incident.
- **Approval gate always** — every state-changing action requires explicit human approval with a dry-run preview (Phase 0–2). Agents propose; they never write unattended.
- **Realtime sync** — WebSocket/SSE bus pushes state + UI updates to all room members and agents; must support multi-node fan-out (e.g. Redis pub/sub adapter) from the start.
- **Stack** (§6): NestJS/Node backend (Go only for a proven hot path); Postgres (event store) + Redis + pgvector; Claude via the Anthropic SDK (Opus for orchestration/diagnosis, Haiku for high-frequency tasks); React + typed widget renderer frontend using the `dataviz` design system.
- **Build/demo/eval without a real outage** — Phase 0 runs entirely on the **LocalStack** simulation harness driven by a scenario engine (§13); scenarios double as deterministic evals. The canonical scenario is the CloudFront 5xx / origin-rollback story used across the plan, mockup, and eval.
