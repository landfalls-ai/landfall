# Landfall Hiring Plan

**Prepared for:** Jonathan (Founder)  
**Date:** 2026-07-28  
**Scope:** 18-month roadmap to GA + first 5–10 paying customers  
**Hiring Model:** Remote-first, time-zone flexible (Israel-based founder + distributed team OK)

---

## Hiring Rationale

The platform is **technically complete and production-ready**. The code, architecture, and delivery pipeline are proven. The constraint is **team capacity**, not technical risk. The founder is currently the sole point of failure for:
- Codebase ownership & technical decisions
- Deployments & infrastructure
- Product roadmap & prioritization
- Sales & customer conversations

This plan is **sequenced in two waves:** (1) **technical execution team** (immediately) to unblock shipping + operations, (2) **GTM team** (when first customers are in sight) to close revenue.

---

## Wave 1: Technical Execution Team (Now → Q1 2027)

Hire immediately in this order. These roles unblock the founder to focus on product + sales.

---

## 1. VP Engineering / Technical Co-Founder

### Summary
Lead engineer and technical authority; owns codebase, team, and shipping velocity.

### Expertise & Responsibilities
- **Codebase stewardship:** Own the monorepo, enforce quality standards, design review, refactoring roadmap, tech-debt triage.
- **Team leadership:** Hire + onboard engineers (backend, frontend, DevOps), establish team practices (code review, incident response, deployment SOP).
- **Shipping authority:** Own release process, CI/CD pipeline (currently entirely founder-operated), production incidents, and observability.
- **Technical roadmap:** Partner with the founder on architectural decisions (db migrations, service boundaries, library upgrades). Unblock engineers.
- **Architecture evolution:** Design the path to scale (multi-region, high-availability, performance optimization).
- **Cross-functional liaison:** Report to the founder; interface with PM and SalesEng on feasibility + capacity.

### Priorities
1. Onboard yourself deeply into the monorepo, autopilot loop, and Spec-Driven Development workflow.
2. Establish a code-review culture and quality bar (the loop currently auto-merges; transition to human-reviewed).
3. Hire + set up the backend + frontend teams (roles #2–#3).
4. Stabilize the CI/CD pipeline and document deployment procedures (founder currently does this live).
5. Build a runbook for production incidents, observability dashboards, and on-call rotation.

### Boundaries
- **Do NOT:** Make unilateral product decisions without the founder. You are the executor, not the PM.
- **Do NOT:** Rewrite code for aesthetics; prioritize shipping + unblocking others over gold-plating.
- **Do NOT:** Accept tech-debt additions without a debt-paydown plan. Enforce the constitution.

### Tools & Permissions
- Full GitHub repo access (admin), with signing power on releases.
- CI/CD system access (GitHub Actions) + ability to modify workflows.
- Access to production Fly.io account (Postgres, Redis, NATS, Keycloak, OpenFGA), staging environment setup.
- Observability stack (Grafana, Tempo, Prometheus) — shared access with founder.
- Communication: Slack, GitHub (issues, PRs, discussions), email.

### Communication
- **Tone:** Async-first, high-context. You're inheriting a codebase with rich decision history (CLAUDE.md, .specify/, roadmap.md). Read everything first; ask clarifying questions before deciding.
- **With the founder:** Weekly 1:1 (30 min, product + blocking decisions). Ad-hoc Slack for urgent unblocks. Bias toward "let's ship" over perfection.
- **With engineers:** Daily standup (15 min async, written). Weekly team sync (30 min, design review + blockers). Code review SLA: 24h.
- **With customers:** Initially through the founder (you focus on capability + reliability). As the customer base grows, you'll be the technical authority for CSM conversations.

### Collaboration & Escalation
- **Escalation path:** To the founder on product conflicts, hiring approvals, or technical debt that requires capital allocation.
- **Works with:** Founder (strategy, product), backend engineer (#2), frontend engineer (#3), PM (#4), SalesEng (#5).
- **Success metrics:** On-time shipping (100% of committed features delivered in-sprint), zero unplanned downtime (99.9%+), new-engineer ramp time <4 weeks, morale (retain all hires).

---

## 2. Senior Backend Engineer

### Summary
Own service reliability, data layer, and the remediation/integration pathways.

### Expertise & Responsibilities
- **Service reliability:** On-call rotation owner; incidents, post-mortems, SLO tracking. Own the `libs/persistence`, `libs/events`, and `libs/auth` shared libraries that every service depends on.
- **Data layer:** Postgres schema evolution (migrations, RLS policy review, performance tuning). Backend for customer integrations (Datadog, CloudWatch, Slack, PagerDuty, Stripe).
- **Core-API ownership:** The main backend service; handle API design, contract evolution, test coverage. Pair with the VP Eng on architecture.
- **New services:** Spin up new NestJS microservices for emerging features (the workspace generator is proven; your job is to make it seamless).
- **Integration testing:** Expand the Testcontainers suite (currently a baseline; should cover every new feature end-to-end).

### Priorities
1. Spend the first week reading the codebase + CLAUDE.md + specs. Pair with the founder on incident-response flow + architecture decisions.
2. Own the data model (schema, RLS policies, migrations). Propose optimizations for the read proxy + signal discovery.
3. Lead Postgres HA/replication setup for production (currently single-node; multi-region needs HA).
4. Expand integration tests; establish a "every PR must have integration coverage" bar.
5. Own the on-call rotation; establish SLO tracking + incident-postmortem culture.

### Boundaries
- **Do NOT:** Change APIs without consensus from the VP Eng + PM. You're a service owner, not a unilateral architect.
- **Do NOT:** Introduce new databases or message queues; keep the stack unified (NATS for async, Postgres for state).
- **Do NOT:** Skip tests for "just fixing something." Every change has test coverage, even if it's just integration.

### Tools & Permissions
- GitHub repo access (write), CI/CD pipeline trigger authority.
- Production database access (read-write, but only via the `landfall_app` role, not superuser).
- Fly.io staging + production environment (limited to services, not billing/auth secrets).
- Observability (Grafana, Prometheus, Tempo, logs).
- Communication: Slack, GitHub.

### Communication
- **Tone:** Detail-oriented, thorough. You're the reliability owner; communicate post-mortems, SLOs, and architecture decisions in writing.
- **With VP Eng:** Sync on technical decisions, blocking issues, and architecture. Async PR review + planning.
- **With other engineers:** Clear API contracts, shared library versions, test expectations. Weekly sync.
- **With customers:** SalesEng will bring integration requirements; you're the technical owner of those adapters.

### Collaboration & Escalation
- **Escalation:** VP Eng on architecture conflicts, founder on policy decisions (e.g., production write scope).
- **Works with:** VP Eng, founder, frontend engineer (#3), PM (#4), SalesEng (#5).
- **Success metrics:** Zero unplanned downtime (99.9%+), test coverage >80%, new-feature latency <2 weeks, RLS audit pass.

---

## 3. Senior Frontend Engineer

### Summary
Own the web platform UX, canvas rendering, accessibility, and the interactive incident-response surface.

### Expertise & Responsibilities
- **Canvas rendering:** The core differentiator — the generative UI that agents build and users reshape. Own the React component library, widget rendering, real-time data flow (WebSocket → component updates).
- **Web platform:** Feature completeness — org dashboard, incident list, war room, integrations wizard. Follow the design in DESIGN_PROMPT.md + the mockups in `Landfall demo build and fixes/`.
- **Accessibility:** WCAG 2.1 AA compliance (dark/light theme, keyboard nav, screen readers, color contrast).
- **Performance:** The canvas needs to render 50+ widgets smoothly; optimize bundle size, re-render frequency, and data fetching.
- **Testing:** E2E tests (Playwright / Cypress) for critical user flows (join a war room, reshape the canvas, approve an action).
- **Component library:** Maintain the typed widget contract (what the Diagnosis Agent can emit; what the frontend can render).

### Priorities
1. Spend the first week reading the codebase + DESIGN_PROMPT.md + the Landfall demo mockups. Understand the intentional design.
2. Audit the current web UI against the design — gap analysis (what's built, what's missing, what's wrong).
3. Lead the org dashboard build (if not complete) — incident explorer, MTTR/MTTA metrics, integrations wizard.
4. Own the canvas rendering performance (profile with DevTools, optimize re-renders, optimize data fetching).
5. Build E2E test coverage for critical flows (currently only unit tests; need Playwright for real browser testing).

### Boundaries
- **Do NOT:** Change the widget contract (how agents emit widgets) without backend + PM consensus. You consume the contract; you don't unilaterally change it.
- **Do NOT:** Add new UI frameworks (Vue, Svelte, etc.). React is the choice; invest in it.
- **Do NOT:** Design new features without the PM. You're the implementer; the PM owns prioritization.

### Tools & Permissions
- GitHub repo access (write), CI/CD pipeline trigger.
- Staging + production web deployments (currently via GitHub Actions → Vercel; you'll own the release process).
- Analytics / user feedback tools (if any; to be set up).
- Communication: Slack, GitHub.

### Communication
- **Tone:** Collaborative + design-conscious. You're balancing engineering + aesthetics. Default to "ship a good thing, not a perfect thing."
- **With VP Eng:** Sync on dependencies (API contracts, real-time sync), design review, architecture.
- **With PM:** Tight feedback loop on UX decisions, prioritization, and customer feedback.
- **With backend:** Clear API contracts, WebSocket message format, error handling.

### Collaboration & Escalation
- **Escalation:** VP Eng on dependencies, PM on prioritization.
- **Works with:** VP Eng, backend engineer (#2), PM (#4), founder.
- **Success metrics:** Lighthouse score >90, E2E test coverage >70%, time-to-interactive <3s on 50-widget canvas, zero critical UX bugs in production.

---

## Wave 2: GTM & Product Team (Q1 2027 → as customers land)

Hire when the first customers are in-flight and the product team has early traction goals.

---

## 4. Product Manager

### Summary
Own roadmap, customer development, and feature prioritization.

### Expertise & Responsibilities
- **Roadmap:** Translate the docs/strategy/PRODUCT_PLAN.md phases (2–4) into quarterly OKRs. Prioritize backlog (currently top-down from founder + autopilot). Balance technical debt vs. customer asks.
- **Customer development:** Interview early customers (orgs with on-call, multi-service architectures). Understand jobs-to-be-done. Identify must-haves vs. nice-to-haves for GA.
- **Feature specs:** Partner with the VP Eng on feasibility; write clear acceptance criteria. Use the SDD workflow (specs/, clarify, plan, tasks).
- **Release planning:** Own GA definition, beta program, launch readiness. Work with SalesEng on customer pilots.
- **Market positioning:** Own the messaging (what Landfall is, why it's different). Input to sales deck + website.
- **Metrics & insights:** Track usage (MTTR/MTTA before/after), adoption, NPS. Propose roadmap adjustments based on data.

### Priorities
1. Spend the first month doing customer interviews (5–10 early beta participants) to validate the MVP and roadmap.
2. Write the GA definition (features required for 1.0, features for 2.0, requirements for scale/compliance).
3. Establish OKRs for Q1–Q2 2027 (e.g., "3 customers in beta by end of Q1, NPS >50, zero critical production incidents").
4. Build the first quarterly plan (which backlog items to ship, in order, with dates).
5. Own the launch narrative (press release, positioning, go-to-market timeline).

### Boundaries
- **Do NOT:** Make technical decisions. You inform the VP Eng; they decide.
- **Do NOT:** Overcommit features without the VP Eng's capacity check. "Velocity" is their metric; you work backward from it.
- **Do NOT:** Ignore the constitution. Some asks (e.g., "skip approval gates for speed") will conflict with Principle V; redirect to roadmap alternatives.

### Tools & Permissions
- GitHub repo access (read, can create issues/discussions).
- CRM tool (to be chosen; Salesforce, HubSpot, Pipedrive — coordinate with SalesEng).
- Customer interview tool (Calendly, UserTesting, etc.).
- Slack, email.

### Communication
- **Tone:** Customer-centric, data-driven. You're the voice of the customer inside the company.
- **With founder:** Weekly 1:1 (30 min); discuss strategy, early feedback, roadmap conflicts.
- **With VP Eng:** Bi-weekly sync (30 min) on roadmap feasibility + capacity. Async for feature specs.
- **With customers:** Direct interviews monthly; gather feedback on features, UX, pricing.

### Collaboration & Escalation
- **Escalation:** Founder on strategy/funding questions, VP Eng on technical feasibility.
- **Works with:** Founder, VP Eng, frontend engineer, backend engineer, SalesEng (#5).
- **Success metrics:** 3+ customers in beta by end of Q1, NPS >40 (50 by Q2), 100% of roadmap items shipped on-time, zero late product surprises.

---

## 5. Solutions Engineer / DevOps Lead

### Summary
Own integrations, customer deployments, and operational reliability at scale.

### Expertise & Responsibilities
- **Integrations:** Partner with the backend engineer to test + support customer integrations (Datadog, CloudWatch, Slack, PagerDuty, etc.). Own the integration test plan + documentation.
- **Customer deployments:** Set up Fly.io or Kubernetes environments for customers (initially on-premise or private cloud; SaaS later). Document SOPs.
- **On-premise support:** For enterprise customers who want to self-host, own the Helm chart + deployment guide. Support customer DevOps teams.
- **DevOps scaling:** Own the path from single-instance (staging) to HA (multi-region, failover). Propose observability dashboards + alerting.
- **Support escalations:** Own L2/L3 support (production incidents for customers), post-mortem, follow-up.
- **Documentation:** Runbooks, deployment guides, integration guides. Keep them current.

### Priorities
1. Audit the current deployment (Fly.io setup, Helm chart, staging/prod parity). Propose improvements.
2. Document the customer deployment flow (getting a customer from "signed contract" to "live incident" in one day).
3. Own the first 3 customer deployments (be in the Slack channel, support their on-call, resolve issues).
4. Build operational dashboards (customer health: uptime, incident frequency, mean-time-to-detect per customer).
5. Propose the HA/multi-region path (currently single-node on Fly.io; customers will ask for geographic redundancy).

### Boundaries
- **Do NOT:** Implement features. You own the deployment + support, not the code.
- **Do NOT:** Modify the core codebase (only deploy + test, unless you're fixing a deployment-related bug with the VP Eng).

### Tools & Permissions
- GitHub repo access (read, can create issues).
- Fly.io admin access (all apps: prod, staging, all customer deployments).
- Kubernetes access (if customers use EKS; initially limited to namespace operations, not cluster admin).
- AWS (if customers want AWS-hosted; limited to VPC + managed-DB operations).
- Observability (Grafana, Prometheus, logs).
- Slack, email.

### Communication
- **Tone:** Operational, solutions-oriented. You're the bridge between the company and customers' infrastructure.
- **With VP Eng:** Sync on deployment changes, scaling needs, observability gaps. Async for incident post-mortems.
- **With PM + SalesEng:** Coordinate on customer onboarding, deployment timelines, feature rollout windows.
- **With customers:** Be the trusted on-call contact for production issues (during business hours initially).

### Collaboration & Escalation
- **Escalation:** VP Eng on infrastructure changes, founder on customer issues that require product decisions.
- **Works with:** VP Eng, backend engineer, PM, SalesEng, founder.
- **Success metrics:** Zero customer deployment delays >1 day, 99.9% uptime SLA met, first customer deployed within 2 weeks of signing, NPS from customer DevOps >50.

---

## 6. Sales / BD (Post-MVP, When Customer Leads Exist)

### Summary
Close early customers, build go-to-market motion, and establish sales process.

### Expertise & Responsibilities
- **Outbound:** Build a target list of ICP companies (Platform Engineering teams, multi-service shops, companies with expensive on-call). Run initial campaigns (LinkedIn, cold email, warm intros).
- **Customer discovery:** Own sales conversations, demo, discovery calls. Qualify leads. Build case studies.
- **Sales process:** Establish a repeatable SOP (discovery → demo → POC → close). Set up Salesforce/HubSpot pipeline.
- **Pricing & packaging:** Partner with founder on pricing model (per-seat, per-incident, per-org). Communicate value.
- **Customer success:** Own the post-sale kickoff, onboarding, ensuring customers see ROI (MTTR improvements, on-call load reduction).
- **GTM narrative:** Own the positioning, pitch deck, website messaging.

### Priorities
1. Hire when the first 2–3 customer leads are in-flight (indicates market traction).
2. Close the first 3–5 customers (establish repeatable process, build case studies).
3. Expand from warm intros → outbound motion (target list, campaigns).
4. Establish NPS + retention metrics; feed feedback into the PM for prioritization.

### Boundaries
- **Do NOT:** Commit to features you can't deliver. VP Eng owns the roadmap; you sell what's shipping.
- **Do NOT:** Override the product for a single deal (no special features for one customer; those become tech debt).

---

## Hiring Timeline & Budget

### Wave 1 (Now → Q1 2027): Technical Team

| Role | Timing | Salary (US-equivalent) | Equity |
|------|--------|--------|--------|
| **VP Engineering / Technical Co-Founder** | Immediate | $180–220k | 2–4% |
| **Senior Backend Engineer** | Q4 2026 (month 2) | $160–200k | 0.25–0.5% |
| **Senior Frontend Engineer** | Q4 2026 (month 2) | $160–200k | 0.25–0.5% |
| **Subtotal (payroll/year)** | — | **$500–620k** | **2.5–5%** |

*Note: Israeli engineers / remote-friendly; adjust salary bands for location. Benefits: health insurance, laptop, home-office stipend, conference budget.*

### Wave 2 (Q1 2027 → as customers land): GTM + Product

| Role | Timing | Salary (US-equivalent) | Equity |
|------|--------|--------|--------|
| **Product Manager** | Q1 2027 (month 3–4) | $140–180k | 0.25–0.5% |
| **Solutions Engineer / DevOps** | Q1 2027 (month 3–4) | $140–180k | 0.25–0.5% |
| **Sales / BD** | Q2 2027 (when leads exist) | $120–160k + 15–25% commission | 0.1–0.25% |
| **Subtotal (payroll/year, all 3)** | — | **$400–520k** | **0.6–1.25%** |

### Estimated Runway & Funding

- **Monthly burn (team + ops):** ~$35k (team) + ~$5k (infra, tools) = **$40k/month**
- **Runway for 18 months:** ~$720k
- **Suggested seed funding:** **$750k–$1M** (covers 18 months + buffer for marketing, travel, lawyer)

---

## Hiring Process & Evaluation

### For VP Engineering / Technical Co-Founder

**Must-haves:**
- 8+ years backend engineering experience (Node/TS, Postgres, distributed systems).
- Built or led teams (at least hired 1–2 people).
- Shipped B2B SaaS to production (not just startup hobby projects).
- Can commit to operator role (not advisory; full-time).

**Interview process:**
1. **Technical screen (1h):** Architecture design question (e.g., "design Landfall's multi-region failover"). Assess depth + communication.
2. **Codebase review (2–3h):** Clone the repo, run it locally, propose 3 improvements (code quality, performance, test coverage). Assess how they read unfamiliar code.
3. **Product alignment (1h):** Walk through docs/strategy/PRODUCT_PLAN.md + CLAUDE.md + the roadmap. Assess if they understand the vision + are excited.
4. **Reference checks (2):** Prior direct reports + technical leads who've worked with them.

**Offer structure:**
- **Base:** $180–220k (negotiable for the right person).
- **Equity:** 2–4% (vesting 4 years, 1-year cliff). Signals this is a co-founder role, not hired help.
- **Start date:** ASAP. This person is the critical path.

### For Senior Backend / Frontend Engineers

**Must-haves:**
- 5+ years professional experience in their domain (backend: Node/Postgres/microservices; frontend: React/TypeScript).
- Shipped B2B SaaS to production.
- Can ramp deeply on a mature codebase (not green-field work; more "own this" than "start this").

**Interview process:**
1. **Technical screen (1h):** Domain-specific problem (backend: design a multi-tenant data model; frontend: optimize a 1000-widget canvas render).
2. **Take-home (4h):** Real code task (e.g., add a new integration, implement a widget). Assess code quality + shipping mindset.
3. **System design (1h):** "You own the Postgres layer for the next 12 months. What's your plan?" Assess strategic thinking.
4. **Culture fit (1h):** VP Eng + founder. Can they work async? Do they understand the constitution? Are they here for the mission?
5. **Reference (1):** Prior manager or tech lead.

**Offer structure:**
- **Base:** $160–200k (negotiable).
- **Equity:** 0.25–0.5% (4-year vesting, 1-year cliff).

### For PM / SalesEng / Sales

Use standard startup hiring process (discovery call → case study → references). The bar is "can execute" + "understand the market" rather than prior-startup experience.

---

## Integration & Onboarding

### Day 1

- Founder intro + 1:1 (30 min). Share docs/strategy/PRODUCT_PLAN.md + CLAUDE.md + this hiring plan.
- Set up local dev environment (pnpm install, docker compose up, etc.).
- Give repo + GitHub access. Grant Slack access.

### Week 1

- **Deep read:** docs/strategy/PRODUCT_PLAN.md, CLAUDE.md, DESIGN_PROMPT.md, `.specify/autopilot/roadmap.md`.
- **Code walkthrough:** Pair with founder for 1h on the monorepo structure, shared libraries, service boundaries.
- **Autopilot demo:** Show the build loop, how SDD works, how features ship.
- **Customer demo:** Show a live war room (either real incident or recorded walkthrough).
- **Architecture sync:** 1h deep-dive on core systems (event sourcing, RLS, realtime, remediation approval gate).

### Month 1

- **Ramp:** Own a small feature or bug fix (not a critical path item). Establish code-review rhythm.
- **Document:** Write a ramp-up guide for the next hire (what they wish they'd known week 1).
- **Blockers:** Weekly 1:1 with VP Eng to unblock, propose improvements.

---

## Success Criteria (End of Year 1)

### Team
- ✅ 5 people on payroll (founder + VP Eng + 2 engineers + PM or SalesEng).
- ✅ Morale: NPS from team >50. Zero unplanned departures.
- ✅ Velocity: 2 major features shipped per sprint (currently ~1/week; efficiency may go down as processes formalize, then back up as the team scales).

### Product
- ✅ Feature completeness: Phase 2 roadmap (predictive rooms, deploy-risk radar, major-incident command) in progress.
- ✅ Stability: 99.9% uptime SLA. Zero critical bugs in production.
- ✅ Integration coverage: 10+ real integrations (currently ~6).

### GTM
- ✅ 3–5 paying customers (not just betas).
- ✅ MTTR/MTTA improvements measured (e.g., "customers see 30% faster incident resolution").
- ✅ $10k–$20k MRR (suggests $120k–$240k ARR if selling on annual contracts).

### Funding
- ✅ Raised a seed round (suggested $750k–$1M) to cover the 18-month roadmap.

---

## Notes & Cautions

### Why No Immediate Sales Hire?

The product is ready for customers, but the sales process is currently **founder-led** (founder talks to prospects, understands their needs, may run a POC). This is intentional:
1. **No pre-product-market fit signals yet.** You need 3–5 customers to know if the positioning + pricing work.
2. **Founder credibility:** Early customers buy the founder's vision. It's harder to sell "incident response" if the CEO isn't talking.
3. **Cost:** A sales hire without proven ICP/messaging will burn cash on cold outreach that may miss.

**When to hire sales:** When you have 2–3 inbound leads and a repeatable close process. Then a sales hire scales what already works.

### Why No Immediate Product Hire?

The product is founder-owned right now, which works for a mature, shipping codebase. A PM hire *after* VP Eng + engineers stabilizes the engineering team makes sense — the PM can then focus on roadmap + customers without firefighting code issues.

### Equity Philosophy

Equity is sized by role:
- **VP Eng:** 2–4% (co-founder bet; carries significant risk + ownership).
- **Senior engineers:** 0.25–0.5% each (key early employees; not founders, but critical to execution).
- **PM / SalesEng:** 0.25–0.5% (key for GTM).
- **Sales:** 0.1–0.25% (variable role; commission is the main incentive).

Total equity dilution for these hires: ~5–7% (leaves room for future fundraising, employee pool, advisor equity).

### Conflict Avoidance: Principle V in Hiring

The product's Principle V is "agents propose, humans approve." This should **not** be misapplied to hiring:
- **Don't wait for consensus on every hire.** The founder + VP Eng decide on hiring; it's not a team democracy.
- **Don't hire by committee.** One person owns the hire decision (founder for VP Eng; VP Eng for engineers; PM for analysts, etc.).
- **Do get references + feedback,** but move fast. Hiring consensus kills velocity.

---

## Summary

**Landfall is ready to scale.** The technical product is mature; the delivery pipeline is proven. The next phase is building the team.

**Hire immediately:** VP Engineering (technical co-founder), then 2 senior engineers (backend + frontend). This unblocks the founder to sell.

**Hire next:** PM + SalesEng when the first customers are in-flight (indicates market traction).

**Sequence:** Wave 1 now (Q4 2026), Wave 2 in Q1 2027 as customers materialize.

**Budget:** ~$40k/month team burn. Raise a $750k–$1M seed to cover 18 months + launch buffer.

**Success metric:** 3–5 paying customers by end of Year 1, NPS >40, $10–20k MRR, 99.9% uptime, and a stable, excited team.

Landfall's constraint is no longer technical. It's team capacity and GTM. Hire the team; sell the product. Go.
