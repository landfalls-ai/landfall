# Landfall: Company Brief

**Company:** Landfall  
**Founded:** 2024  
**Founder:** Jonathan  
**Status:** Pre-seed / founder-led, ready for seed round  
**Headquarters:** Israel (remote-friendly)

---

## Mission

**Landfall makes a team's shared understanding of a live situation trustworthy in real time so that humans and agents working the same problem converge on one picture instead of each building a private, partly-wrong one.**

We eliminate the scramble. When something breaks, incident responders waste the first (and most expensive) minutes **assembling context** — which dashboards, which logs, which runbooks, who's on call, what changed. Existing tools (PagerDuty, Incident.io, Datadog) are *siloed* — alerts in one place, dashboards in another, runbooks in a wiki, Slack threads everywhere. **Context fragmentation = slow MTTA / MTTR.**

Landfall is a **conversation-first incident-response platform.** Responders and AI agents work the incident in one shared thread. The agent investigates in the conversation first (narrating what it finds), and *as evidence accumulates* it **progressively materializes a custom canvas** — the charts, logs, tables, and maps this specific incident warrants. Users reshape the canvas with prompts: *"split 5xx by region," "add origin latency," "drop the map."* **The dashboard is a continuous output of the conversation**, not a fixed screen.

---

## Product

### What We've Built

**A production-ready, fully-featured incident-response platform:**

- **War Room:** Live, ephemeral-but-recorded workspace per incident. Chat + optional video. Agent investigates; humans work the incident. Everything is captured for the postmortem.
- **Agentic Investigation:** A Diagnosis Agent (Claude Opus / Qwen) investigates *in the conversation*, querying metrics, logs, traces, recent changes. It builds the dashboard as evidence lands. No playbooks; no fixed workflows. The agent adapts to the incident.
- **Generative Canvas:** The agent materializes widgets (charts, logs, tables, maps) as findings land. Users reshape the canvas with natural-language prompts. Dynamic, not templated.
- **Edge-Agent Integration (BYOA):** Team members can attach their own laptop + their favorite coding agent (Claude Code, Cursor CLI) to a live incident. Their agent gets scoped tools (read metrics, query logs, propose actions) **without ever holding prod credentials**. Central crew has *telemetry*; edge agents have *code*. They converge on one shared canvas.
- **Approval-Gated Remediation:** Agents propose actions (rollbacks, scaling, cache invalidation). Humans review + approve. Executes only when a human says yes. **Agents propose; humans decide.**
- **Event-Sourced Trail:** Every finding, decision, action, and outcome is captured with actor + provenance. The timeline becomes the postmortem. No reconstruction.
- **Multi-Tenant, Enterprise-Ready:** Postgres RLS for tenant isolation (enforced by the database, not conventions). OIDC/SCIM provisioning. RBAC + fine-grained authz (OpenFGA). Stripe billing. Immutable audit log. OpenTelemetry tracing.

### Technical Maturity

- **Fully shipped, production-ready code.** Not a prototype. Real multi-instance realtime (WebSocket), event sourcing, RLS, observability, billing.
- **32 features delivered.** From base infrastructure (001) through SLO error-budget engine (032). All shipped + merged to `main`. Full SDD (Spec-Driven Development) artifact set + test coverage.
- **Proven delivery pipeline.** Autonomous build loop: spec → clarify → plan → tasks → build → review → merge (5 stages, fully automated, hourly cycle).
- **Deployment paths:** Vercel (web) + Fly.io (services + data), *or* Kubernetes (Helm + Argo CD). Both production-ready.
- **Tech stack:** NestJS monorepo (TypeScript, Node 22), React, Postgres (RLS), Redis, NATS, Keycloak, OpenFGA, OpenTelemetry. CNCF-first. Battle-tested.

---

## Market Opportunity

### Problem & TAM

**Incident response is expensive.** Large organizations spend ~5% of their SRE/DevOps headcount on incident overhead — context assembly, comms, knowledge loss.

**TAM:** Every organization with on-call has incident response.
- **Serviceable market:** Platform engineering teams, multi-service SaaS, fintech, healthcare, e-commerce, infrastructure providers. ~50,000 companies globally with 10+ engineers + active on-call.
- **TAM size:** ~$5B annually (at $100k/year ACV × 50k customers).

### Why Landfall?

Existing tools have **one of two problems:**

| Tool Category | Examples | Limitation |
|---|---|---|
| **Paging/escalation** | PagerDuty, Opsgenie, Incident.io | Optimizes for *who to call*, not for *how to investigate*. Static dashboards. No conversation-driven UI. No agent integration. |
| **Observability** | Datadog, Grafana, Coralogix | Optimizes for signal ingestion + querying. Siloed from incident workflow. No approval gates. No postmortem automation. |
| **Runbook automation** | LaunchDarkly, Opslevel | Rigid workflows; break on novel incidents. No investigation thread. No conversational UX. |
| **ChatOps** | Slack bots, custom scripts | Keep people in one place. No structured state. Context still fragmented. |

**Landfall's angle:** Conversation-first **investigation platform** that brings together telemetry, people, and agents into one shared incident workspace. **It's not a replacement for PagerDuty or Datadog — it's the frontend that makes them actionable.**

### Initial ICP (Ideal Customer Profile)

1. **Platform engineering teams** (Uber, Netflix, Stripe, Atlassian) — large on-call surface, expensive MTTR.
2. **Multi-service SaaS startups** (15–200 engineers) — too big for Slack-based incident response, too small for enterprise tools.
3. **Fintech / trading firms** — high cost of downtime; need agentic investigation for novel incidents.

---

## Traction & Early Validation

- ✅ **Founder-built product.** 32 features shipped end-to-end, all merged to `main`. Proves execution + product taste.
- ✅ **Autonomous delivery loop.** Daily shipping cadence (hourly build cycle). Proves repeatability + quality.
- ✅ **Agentic core is live.** Diagnosis Agent investigates, multi-crew coordination works, edge agents integrate. Proves the differentiator works.
- ✅ **Production-ready architecture.** Runs on Fly.io + Vercel. Postgres RLS enforced. Immutable audit log. Stripe billing integration. Not a prototype.
- ✅ **Team structure proven.** Solo founder can ship production infrastructure + complex features. Ready to scale.

**Next milestones (2026–2027):**
- Close first 3–5 beta customers (platform engineering teams, large SaaS).
- Measure MTTR/MTTA improvements (target: 30%+ faster incident resolution).
- Raise seed round ($750k–$1M) to fund team scaling + GTM.

---

## Competitive Advantages

1. **Conversation-first, not dashboard-first.** Incident response is *inherently collaborative*. Landfall makes collaboration the primary UX, not an afterthought.
2. **Agentic investigation, not playbooks.** Agents adapt to novel incidents; playbooks break. Novel incidents are where companies lose money.
3. **Edge-agent integration (BYOA).** Team members keep their own coding environment + agent. Central crew focuses on telemetry + orchestration. This division of labor is natural and unmatched by competitors.
4. **Dynamic canvas, not templated dashboards.** Users reshape the dashboard mid-incident with natural-language prompts. *"Add origin latency split by region"* materializes the chart in seconds. No dashboard configuration.
5. **Multi-domain configurability.** Same engine powers ops incidents, security incidents, cost incidents, compliance incidents. **Adding a domain is configuration, not a new product.**
6. **Approval gates + immutable trail.** Every action requires human approval. Every decision is captured. Postmortems are auto-drafted. This is required for regulated industries; it's also good practice.

---

## Business Model

### Pricing Strategy (Initial)

- **Per-seat subscription:** $200–500/month per user, or $2–5k/month per organization (for up to 10 users).
- **Enterprise:** Negotiated contracts with dedicated support, custom integrations, on-premise deployment.
- **Future:** API-level monetization (e.g., per-incident, per-remediation-execution).

**Rationale:**
- Incident response is used by small, high-paid teams (SREs, on-call engineers, platform teams). Per-seat willingness-to-pay is high.
- Org-level plans capture team growth (as orgs hire more on-call staff, Landfall grows with them).
- Enterprise seat limits + feature flags drive upsell (e.g., dual-track remediation, voice transcription, custom agents are premium).

### Unit Economics (Target)

- **CAC (Customer Acquisition Cost):** $10–20k (founder-led sales initially; efficient as product matures).
- **ACV (Annual Contract Value):** $30–50k (3–10 engineers × $2.5k/year average).
- **Magic Number (NRR):** >1.3 (customer grows into larger seat counts; integrations become more valuable).
- **Gross Margin:** >70% (SaaS infrastructure cost ~15%, support ~10%, R&D amortized).

---

## Funding & Roadmap

### Seed Round (Proposed)

- **Amount:** $750k–$1M
- **Use of funds:**
  - $500–620k: Technical team (VP Eng + 2 senior engineers) over 18 months
  - $200–250k: PM + SalesEng + first customer support + travel
  - $50–100k: Marketing, legal, infrastructure scaling, contingency
- **Timeline:** Close by Q4 2026 / Q1 2027

### 18-Month Roadmap (to GA + 5–10 Customers)

| Period | Goals | Team |
|--------|-------|------|
| **Now–Q4 2026** | Hire VP Eng + 2 senior engineers. Ship phase 2 roadmap (predictive rooms, deploy-risk radar). Close first 3 beta customers. | 3 people |
| **Q1 2027** | Close 3–5 paying customers. Launch PM + SalesEng. Establish repeatable sales process. Measure MTTR improvements (30%+). | 5 people |
| **Q2–Q3 2027** | Expand customer base (10–15 customers, $50–100k MRR). Ship security incident support. Add custom-agent marketplace. | 7–8 people |
| **By Q4 2027** | GA release. Expand to Asia-Pacific ops teams. Start Series A conversations. | 10+ people |

---

## Founding Team

**Jonathan** — Founder & CTO
- Full-stack engineer. Designed + built the entire platform end-to-end (backend, frontend, DevOps, sales, product).
- Proven delivery: 32 shipped features, autonomous build loop, production infrastructure.
- Vision: The mission is to make incident response a conversation, not a scramble.

**Hiring:** VP Engineering / Technical Co-Founder (immediate), then 2 senior engineers (Q4 2026).

---

## Why This Matters

Incident response is where complex systems meet human judgment. **When something breaks, the team's collective understanding of what's happening — and why — *is* the product.**

Existing tools make this understanding **fragmented.** Alerts here, logs there, runbooks in a wiki, Slack threads everywhere, recent changes in a dashboard. Each person has a partial picture. Minutes are lost. Decisions are made on incomplete information. **That's expensive.**

Landfall unifies the picture. In one conversation, with agents and humans collaborating, responders converge on a shared understanding. They see the evidence, understand the trade-offs, and make decisions faster. **That saves money. It also saves customer trust, team morale, and operational confidence.**

The market is ready. Platform engineering is a mainstream practice. On-call rotations are more expensive than ever. Novel incidents (full-stack changes, infra migrations, multi-cloud) are more common, making playbooks obsolete. **Agentic investigation — adaptive, conversational, collaborative — is the next evolution.**

Landfall is building that evolution.

---

## Contact

**Jonathan**  
Founder, Landfall  
Email: pickjonathan@gmail.com  
[Personal website / portfolio — to be added]

---

*Last updated: 2026-07-28*
