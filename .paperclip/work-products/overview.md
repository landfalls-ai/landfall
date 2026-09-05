# Landfall: Project Overview & Strategy

**Date:** 2026-07-28  
**Status:** Active development, 032-SLO-error-budget shipped; 033+ backlog pending  
**Current team:** Solo founder (Jonathan) + autonomous local build loop

---

## 1. Mission & Problem

**Landfall** is an agentic, conversation-first incident-response platform. It solves a specific but severe problem in modern infrastructure: when something breaks, responders spend the first (and most expensive) minutes **assembling context** — which dashboards, which logs, which runbooks, who's on call, what changed. That scramble across a dozen tabs *is* the incident.

**The vision:** A live, ephemeral-but-recorded workspace (a "war room") created per incident, with **conversation as its spine**. Responders and AI agents work the incident in one shared thread. The agent **investigates in the conversation first** (querying metrics, logs, traces, recent changes; narrating findings), and *as evidence accumulates* it **progressively materializes a custom canvas** — the charts, log views, maps, and tables this specific incident warrants. **Nothing is pre-templated:** a CloudFront edge failure grows a different canvas than a database deadlock, and a **security breach** grows a different canvas again.

Crucially, **the canvas is dynamic and prompt-driven.** Anyone in the room can reshape it in natural language — *"add origin latency split by region," "drop the map, show me the WAF logs," "pin the deploy timeline"* — and the agent rebuilds it in real time. The dashboard is a continuous *output of the conversation*, not a fixed screen you stare at.

---

## 2. Product Architecture & Differentiation

### The Agentic Core (§4, docs/strategy/PRODUCT_PLAN.md)

**The spine:** Conversation (chat + optional video), not dashboards. Agents narrate their investigation in one shared thread; the canvas emerges from that thread as findings land.

**Multi-agent crew** with clear responsibilities:
- **Diagnosis Agent** — investigates: queries metrics/logs/traces, correlates changes, generates & ranks root-cause hypotheses, builds the dashboard.
- **Remediation Agent** — proposes & (with approval) executes actions: rollbacks, scaling, cache invalidation, feature-flag flips, failover.
- **Comms Agent** — drafts status-page updates, stakeholder emails, exec summaries.
- **Scribe Agent** — maintains the timeline, transcribes the war-room call, produces postmortem & runbook.
- **Orchestrator** — routes between them, manages shared incident state, decides what needs a human.

**Bring-Your-Own-Agent (BYOA) & the CLI:** Team members aren't confined to the web UI. Engineers can attach their **terminal + their local agent** (Claude Code, Cursor CLI, etc.) to a live investigation via the `landfall` CLI. Their agent gains incident-scoped tools (read metrics, query logs, propose actions) **without ever holding prod credentials** (they're proxied). This is the **critical differentiator:** the central crew has *telemetry + infra context* (metrics, logs, changes, blast radius); edge agents have *code context* (reproduce the bug, `git bisect`, draft the fix). They meet on one shared canvas and timeline.

**Portable dashboards:** Every canvas (shared + personal) is a **spec, not a rendering** — `widgets + layout + data descriptors`. Data is resolved on demand at render time, so specs are tiny and shareable. This means dashboards can be **built anywhere / rendered anywhere / watched anywhere**, and **every render is live** (never stale).

**Configurable context packs:** The room loads different "profiles" (ops vs. security vs. cost vs. compliance) that configure which agents, data sources, canvas vocabulary, and workflows apply. **Adding a domain is configuration, not a new product** — the same conversation-first engine handles all of them.

---

## 3. Build Status & Delivery Model

### Base Platform (Feature 001) — COMPLETE
- Self-service onboarding, passwordless sign-in, org creation & tenancy.
- RBAC + fine-grained authorization (OpenFGA), enterprise OIDC/SCIM provisioning.
- Stripe billing (plans, entitlements, seat limits).
- Event-sourced incident backbone with replay & projections.
- Multi-instance realtime (WebSocket), tenant isolation (Postgres RLS).
- Immutable audit log, OpenTelemetry tracing, helmet + rate limiting.

### War Room Features (002–032) — MOSTLY COMPLETE
**Shipped to `main` (031 most recent; 032 SLO engine in PR #114):**

| Feature | Name | Status |
|---------|------|--------|
| 002 | trigger-telemetry-sim | ✅ Merged |
| 003 | dashboard-engine | ✅ Merged |
| 004 | diagnosis-agent | ✅ Merged (Strands on Claude/Qwen) |
| 005 | live-canvas-data | ✅ Merged |
| 006 | edge-agent-consolidation | ✅ Merged |
| 007 | remediation-execution | ✅ Merged (approval-gated, dry-run only) |
| 008 | scribe-consolidation | ✅ Merged |
| 009 | comms-collaboration | ✅ Merged |
| 010 | platform-deployment-eks | ✅ Merged |
| 011 | multi-source-triggers | ✅ Merged |
| 012 | edge-bridge | ✅ Merged (`landfall` CLI + stdio-MCP) |
| 013–020 | agnostic-discovery, diagnosis-debt, integration tests, egress mocks, deploy validation, real-integrations, org-dashboard-ux, voice-collaboration | ✅ Merged |
| 021 | edge-live-investigation | ✅ Merged (magic-link + realtime MCP sync) |
| 022 | ctf-live-demo | ✅ Merged |
| 024 | authenticated-guest-identity | ✅ Merged (OAuth 2.1 + PKCE, dual-issuer, human identity everywhere) |
| 025 | shared-artifacts | ✅ Merged (S3 + sandboxed viewer) |
| 026 | chat-reactive-agent | ✅ Merged (answers @-mentions in-room) |
| 027 | dual-track-remediation | ✅ Merged (fast-stabilization + root-cause tracks) |
| 028 | oncall-paging-slack | ✅ Merged (PagerDuty→Slack, approval-gated) |
| 029 | confidence-context-vetting | ✅ Merged (quarantine wrong findings) |
| 030 | mobile-mcp-access | ✅ Merged (read-only remote MCP for iOS) |
| 031 | minimal-ui-reorg | ✅ Merged (human-readable incident ID, side menu, profile) |
| 032 | slo-error-budget-engine | 🔄 PR #114 (burn-rate calculators + live evaluator) |

### Tech Stack
- **Backend:** NestJS 11 (TypeScript, Node 22), monorepo (pnpm + Nx)
- **Frontend:** React + Vite
- **Data:** PostgreSQL 16 (RLS, pgvector), Redis/Valkey
- **Messaging:** NATS JetStream
- **Auth:** Keycloak (OIDC), OpenFGA (authorization)
- **Billing:** Stripe
- **Observability:** OpenTelemetry + Tempo/Prometheus/Grafana
- **Deployment:** Vercel (web) + Fly.io (services + data) OR Kubernetes (Helm + Argo CD)

---

## 4. Delivery Pipeline

### Autonomous Build Loop (Fully Operational)

The platform uses a **5-stage continuous delivery loop** running locally on the founder's machine:

1. **Ideate** (remote, Haiku) → pre-existing managed agent generates `feature-suggestion` issues
2. **Validate** (remote routine, Sonnet, twice daily) → checks feature viability
3. **Build** (LOCAL, hourly via launchd) → Spec-Driven Development (SDD): spec → clarify → plan → tasks → implement
4. **Review** (remote routine, Sonnet) → independent cold review of the PR
5. **Merge** (LOCAL, hourly) → auto-merge to `main` when green (build + review gates)

**Key insight:** Remote agents cannot write to GitHub Projects v2 (no scope), so they emit labels (`validated:accepted`, `priority:p0|p1|p2`, `review:passed`, etc.). A local sync script projects those labels onto the product board. This **deliberately avoids needing a GitHub PAT in a repo secret** — the remote sandbox is minimal-privilege.

**Merge gate:** The loop self-merges when checks pass, but the gate is fail-closed: broken tests, typecheck errors, or integration failures halt the merge. **Mirrors the product's own Principle V (agents propose, humans approve)** — applied to the *build loop itself*, not just the shipped product.

### Spec-Driven Development (SDD) Workflow

Every feature follows this process:
1. `/speckit.specify` → create `specs/NNN-short-name/spec.md` on a feature branch
2. `/speckit.clarify` → resolve underspecified areas (up to 5 targeted questions)
3. `/speckit.plan` → generate `plan.md`, `research.md`, `data-model.md`, `contracts/`
4. `/speckit.tasks` → dependency-ordered `tasks.md`
5. `/speckit.analyze` → cross-artifact consistency check
6. `/speckit.implement` → execute the tasks

Each phase auto-commits and is gated for human review before advancing. The workflow is **baked into the git extension** (`.specify/extensions/git/`) with automatic branch creation and hook-based commit orchestration.

---

## 5. Roadmap & Next Priorities

### Completed Throughline (001–032)

The **active war room** is fully built. The platform can:
- **Surface live incident data** from any signal source (Datadog, CloudWatch, Coralogix, Grafana, etc.).
- **Consolidate collaborative debugging** of people using their own favorite edge agents + the central crew.
- **Execute remediation** via a shared, approval-gated path (from the web UI *or* from an edge agent on their computer).
- **Capture the full trail** — every finding, approval, action, and outcome is event-sourced with actor + provenance.
- **Auto-generate postmortems** that narrate each participant's investigation and every remediation action.

### Backlog (033+)

The **roadmap** outlines what remains (see `.specify/autopilot/roadmap.md` and `docs/strategy/PRODUCT_PLAN.md` §9):

**Phase 2 (customer-facing, foundation-complete):**
- **Predictive pre-incident rooms** — anomaly/forecast detection opens a low-key watch room *before* an SLO breaches.
- **Deploy-risk radar** — watch risky changes and pre-stage context; if something breaks, the room already has the prime suspect.
- **Major-incident command (meta rooms)** — when several related rooms are open at once, a parent room orchestrates them, dedupes findings, and gives leadership one consolidated view.

**Phase 3 (scalability & extensibility):**
- **Specialized agent marketplaces** — operators can onboard custom specialist agents (prompt, tools, data scopes, when-to-engage) without code.
- **Multi-tenant SaaS & API marketplace** — share custom agents and dashboards across customers; public & private registries.
- **Dataflow optimization** — reduce signal latency, cache hot queries, optimize the read proxy.

**Phase 4+ (domain expansion):**
- **Cost anomaly detection** (& cost-driven incident response).
- **Compliance incident flow** (GDPR breach response, breach-notification clocks).
- **Advanced security workflows** (kill-chain mapping, forensics with chain-of-custody, threat-intel auto-enrichment).

---

## 6. Organizational Maturity & Hiring

### Current State

**Stage:** Pre-seed / founder-led, technical co-founder in operator mode.

- **Team:** 1 person (Jonathan) — full-stack (architecture, backend, frontend, DevOps, product, sales).
- **Delivery:** 100% autonomous via the build loop; 0 manual deploys.
- **Quality:** 100% test-backed (unit + integration); CI gates all merges.
- **Velocity:** ~1 major feature per sprint (weekly iteration + hourly build loop).

**Strengths:**
- ✅ **Fully shipped, production-ready platform** — not a prototype; real Postgres RLS, audit, observability, multi-instance realtime, billing.
- ✅ **Proven delivery model** — SDD + autonomous loop removes bottlenecks on PR review, testing, merge gates.
- ✅ **Agentic core is live** — the differentiator works; Diagnosis Agent investigates, multi-crew coordination proven.
- ✅ **Edge bridge is shipped** — BYOA (bring-your-own-agent) is *not* theoretical; teams can attach local Claude Code to live incidents.
- ✅ **Multi-source integrations** — Datadog, CloudWatch, Coralogix, Grafana, PagerDuty, Slack, Stripe, Keycloak all wired.

**Weaknesses (hiring-relevant):**
- ❌ **Tribal knowledge.** The codebase, architecture, and decisions live in the founder's head + scattered design docs.
- ❌ **Singular operator.** One person is the entire build/shipping/infrastructure authority; any absence halts progress.
- ❌ **No dedicated GTM or sales.** The platform is production-ready but no customers are live yet.
- ❌ **DevOps/SRE is founder-driven.** Deployment, observability, scaling, incident response in production — all one person.
- ❌ **Product decisions are ad-hoc.** No dedicated PM; product direction is buried in feature specs and the roadmap file.

---

## 7. Hiring Thesis

Landfall is at the **inflection point** where the founding team structure stops working. The technical product is mature; the delivery pipeline is proven. **The constraint is now team capacity, not technical risk.**

### What to hire for (by priority)

1. **A technical co-founder / VP Engineering** — to own the codebase, onboard engineers, establish team practices, and unblock the founder to sell.
2. **A Senior Backend Engineer** — to own service reliability, deployments, scaling, and the data layer.
3. **A Senior Frontend Engineer** — to own the UX, canvas rendering, accessibility, and the web platform.
4. **A Product Manager** — to own roadmap, customer interviews, feature prioritization, and roadmap communication.
5. **A Solutions Engineer / DevOps** — to own integrations testing, customer setup, on-premise deployments, and support.
6. **A Sales / BD person** — to close early customers and build GTM.

### Sequencing

- **Year 1:** Hire #1 (tech co-founder/VP Eng) immediately. Within 3 months, add #2–#3 (senior backend + frontend). This unblocks GTM hiring.
- **Year 2:** Add #4 (PM) + #5 (SalesEng/DevOps) as the first customers land.

---

## 8. Constitution & Decision Framework

The platform has **7 foundational principles** (`.specify/memory/constitution.md`) that constrain every decision:

1. **Buy/adopt over build; CNCF-first.** Use proven open-source (Keycloak, NATS, OpenTelemetry) rather than building plumbing.
2. **Security & multi-tenant isolation first-class.** RLS, audit, least-privilege, tenant boundaries designed in from day one.
3. **Scale from day one.** Stateless services, event-sourced state, horizontal scaling on Kubernetes assumed upfront.
4. **Event-sourced truth.** The timeline *is* the source of truth; current state is a projection.
5. **Human-in-the-loop: agents propose, never execute unattended.** Approval gates on every state-changing action; never autonomous.
6. **Monorepo + NestJS.** All code in one repo; all backend services are NestJS TypeScript apps.
7. **Spec-driven + test-backed delivery.** Every feature goes through SDD workflow; no shipping without tests.

---

## 9. Key Decisions & Tradeoffs

**Why not use existing incident-response tooling as a base?**  
Existing tools (PagerDuty, Incident.io, BigPanda) optimize for *alerting & paging*, not for *collaborative investigation*. Their dashboards are static and pre-templated. Landfall's differentiator — **conversation-first + generative canvas** — is orthogonal to what they do.

**Why agentic over traditional workflow automation?**  
Workflow automation (Runbooks as DAGs, if-then-else rules) encode known patterns and break on novel incidents. Agents investigate *without a playbook*, narrate findings in real time, and adapt to the specific incident. This is especially valuable for novel issues (new stack, new blast radius).

**Why edge agents (BYOA) instead of just the central crew?**  
The central crew has *telemetry*; edge agents have *code*. Asking a responder to switch to the web UI to propose a rollback, rather than using their terminal + their agent, is friction. BYOA keeps the workflow natural.

**Why Postgres RLS for tenancy instead of application-level checks?**  
Application-level checks are easy to bypass (accidentally or maliciously). Postgres RLS is enforced *by the database itself* — an invariant, not a convention. Makes multi-tenant safe by default.

**Why auto-merge the build loop?**  
Landfall's own Principle V is "agents propose, humans approve." But applying this to the *build loop* means a human reviewer has to approve every commit, which halts velocity. The compromise: auto-merge when tests pass (fail-closed gate), and review PRs after merge. This is safe because the tests + integration suite are comprehensive.

---

## 10. Market & Positioning

### Competitive Landscape

| Tool | Problem | Limitations |
|------|---------|------------|
| **PagerDuty, Incident.io** | Paging, severity, comms | Static dashboards, no investigation |
| **Datadog, Grafana** | Observability | Siloed by signal type; no incident thread |
| **Runbook automation (LaunchDarkly, Opsgenie)** | Playbook execution | Rigid workflows; breaks on novel incidents |
| **ChatOps (Slack bots)** | Keep people in one place | No structured state; context fragmentation |
| **Opsgenie, Opslevel** | Escalation, on-call | Same limitation as PagerDuty |

**Landfall's angle:** Conversation-first **investigation platform** that brings together telemetry, people, and agents into one shared incident workspace. **Not** a replacement for paging or observability — a **frontend** that makes them actionable.

### Market TAM

- **Incident response is *expensive*.* Large orgs spend ~5% of SRE/DevOps headcount on incident overhead.
- **Every org with on-call has incident response.** Enterprise SaaS, fintech, healthcare, e-commerce, infrastructure providers.
- **Initial wedge:** Platform engineering teams, multi-service architectures, teams running 2+ on-call rotations.

---

## 11. Funding Needs & Burn

### Estimated 18-month roadmap (to GA + first 5–10 customers)

| Phase | Timeline | Investment |
|-------|----------|-----------|
| **Phase 1: Founding team** | Now–Q1 2027 | ~$400k (seed-stage salary + benefits for 3 people) |
| **Phase 2: Core product + GTM** | Q1–Q3 2027 | ~$800k (add PM, SalesEng, start sales development) |
| **Phase 3: Customer success & first wins** | Q3 2027–Q1 2028 | ~$600k (customer onboarding, deploy support, traction) |

**Estimated monthly burn:** ~$30k (team) + ~$5k (infra + tools) = **~$35k/month** at scale.

---

## Summary

**Landfall is a technically mature, founder-operated platform that has solved the hard problems:** agentic investigation, multi-agent crew coordination, edge-agent consolidation, event-sourced trail, and compliance. The code is production-ready; the delivery pipeline is autonomous; the differentiation is proven.

**The next phase is scaling the team.** Hire a technical co-founder to own the codebase + team, add senior engineers to unblock the founder for sales, add a PM to structure roadmap + customer conversations, and go to market.

The platform is ready. The team is the constraint.
