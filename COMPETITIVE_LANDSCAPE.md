# Competitive Landscape — Agentic Incident War Rooms

*Research snapshot: 2026-07-21. Focus: war rooms bridging AI agents + humans for real-time
resolution, on-request dynamic dashboards, and executive status/comms.*

---

## Update — 2026-09-05 (read this before the July body)

The July snapshot below is organized around the **AI SRE** category. That is the category
Landfall is *not* in (`PROJECT_GOALS.md`, "Explicit non-goals"). Full re-research is in
**`MARKET_RESEARCH.md`**. Three things below are now wrong or missing:

**1. The MCP claim is stale.** In **March 2026 incident.io shipped an officially supported
remote MCP server** (Claude, ChatGPT, Cursor, Codex) and **Rootly shipped an open-source one**
(Apache 2.0), pitched as resolving incidents without leaving the IDE. "Your harness can reach
the incident record" is no longer a differentiator. What remains differentiated is *many*
responders' harnesses sharing *one vetted* context — G2 plus G2b, not G2 alone.

**2. A whole competitive group was missing: shared-context infrastructure.** This is the group
Landfall is actually in, and it got funded in 2026.

| Player | Funding | Investors / date | What it does | Incident-scoped? |
|---|---|---|---|---|
| **Dust** | $40M Series B | Abstract + Sequoia, May 2026 | "Multiplayer" agentic AI: one shared workspace where humans and agents use the same knowledge, tools and goals. 3,000+ orgs, 51,000 MAU, 300,000 agents | No — async, project-scoped |
| **SageOx** | $15M seed | Canaan, May 2026 | Team Context, a Ledger of Work, the Ox CLI that primes each agent session, capture hardware | No — async |
| **Glen** | YC 2026 | — | Unifies agent sessions from Claude Code, Codex and Cursor with Slack, PRs, tickets, docs, calls; injects prior context; hands a session between harnesses | No — async |
| **Endstack** | Early | — | Collaborative cloud desktop shared by humans and agents | No |
| **Glean** | $7.2B valuation | Wellington-led Series F | Permissions-aware org knowledge graph, **$300M ARR** (+89% YoY) — the incumbent "company second brain" | No |

**None of them vets what enters the shared context.** They all *inject* context; not one
*gates* it. That column is empty for every competitor in this document and full for Landfall,
because none of them has a moment where a wrong shared belief costs money inside the hour.
This, not the canvas, is the defensible claim (`PRODUCT_PLAN.md` §4.10).

**3. Movement in the July groups.**

- **Komodor** shipped **Klaudia Memory** (July 2026): knowledge from past investigations applied
  to new ones — the org-memory claim approached from the Kubernetes side. Komodor is Israeli
  and states $90M raised; it is a Gartner representative vendor.
- **Rootly acquired ThinkHive** (28 July 2026), moving into reliability *of the customer's own
  AI agents*.
- **Gartner published the first Market Guide for AI SRE Tooling** in January 2026 and projects
  enterprise adoption from under 5% in 2025 to **85% by 2029**.
- **Consolidation started**: Freshworks closed **FireHydrant at $88.7M** in Q1 2026; Elastic
  agreed to buy **DeductiveAI** in June 2026 for a reported up-to-$85M at roughly $1M ARR.
- **PagerDuty's ARR grew 1%** in fiscal 2026 while **Datadog's Bits investigations doubled
  quarter over quarter** — budget is moving from coordination to resolution.

---

## TL;DR

The space is crowded in 2026 but **fragmented**. Three separate categories have each solved
*part* of the War Room vision, and the frontier is convergence:

1. **Autonomous AI-SRE investigation agents** — investigate alerts, produce confidence-scored RCA (Datadog Bits AI SRE, Resolve.ai, Cleric, Traversal, NeuBird, Harness, Azure SRE Agent).
2. **Incident coordination + comms platforms** — orchestrate the human response, Slack-native (incident.io, Rootly, FireHydrant, PagerDuty).
3. **Generative dashboards (NL → charts)** — but as *BI/observability authoring*, not incident-scoped (Datadog Bits Chat, Amazon QuickSight, Hex, Power BI Copilot).

*(2026-09-05: still true for the full combination, but see the Update above — the shared-context group now ships part of it, and the MCP half of the BYOA claim is no longer unique.)*

**Nobody is clearly shipping the full combination** we've specced: a **conversation-first chat/video war room** where agents and humans co-work, an **ephemeral, incident-scoped, prompt-mutable generative canvas**, and **executive status/comms** — as one product. That gap is the opportunity; the risk is that Datadog (and to a lesser degree incident.io/Rootly) are the closest to closing it.

---

## 1. Autonomous AI-SRE investigation agents

The hottest category. These read alerts, query metrics/logs/traces in parallel, correlate changes, and emit ranked root-cause hypotheses. Most stop at *recommend* (observe-only); some execute pre-approved runbooks.

| Player | What it does | Notable |
|---|---|---|
| **Datadog Bits AI SRE** | GA Dec 2025; investigates alerts, RCA "90% faster," grounded in thousands of real incidents; posts summaries into the incident Slack channel; investigates alongside the team in shared context. | Owns the telemetry *and* the agent *and* incident management — the most dangerous incumbent. Tested across 2,000+ environments. |
| **Resolve.ai** | Autonomous agents investigate in parallel across monitoring, cloud APIs, internal docs. | $1B valuation Dec 2025; CEO ex-Splunk Observability SVP. Well-funded pure-play. |
| **Cleric** | Autonomous AI SRE teammate, investigates 24/7, RCA delivered in Slack. | Explicitly **observation + recommendation only** (no writes). |
| **Traversal** | Autonomous investigation. | Documented 38% MTTR reduction at DigitalOcean, ~36k eng-hours/yr saved. |
| **NeuBird ("Hawkeye")** | Autonomous incident resolution, integrates into Datadog/PagerDuty. | Positions as vendor-neutral across observability stacks. |
| **Harness AI Incident Agent** | Investigation tied to CI/CD + delivery context (change correlation). | Strong on deploy/change correlation angle. |
| **Azure SRE Agent** | Connects observability/DevOps/incident/knowledge tools via **MCP** as an intelligence layer. | Microsoft's platform play; MCP-native like our design. |
| **Komodor** | Publishes the explicit **"war room of AI agents"** thesis: an orchestrator/Incident-Commander agent coordinating specialist agents (AWS, k8s, DB, network). | Architecturally closest to our multi-agent crew — but framed as backend orchestration, not a conversation-first human surface. |

**Vendor claims:** 38–90% MTTR reduction (treat skeptically).

## 2. Incident coordination + communication platforms

Own the *human* response workflow — declare, roles, Slack/Teams orchestration, retrospectives — and are bolting AI investigation on top.

| Player | AI posture | Notes |
|---|---|---|
| **incident.io** | Slack-native; "AI SRE" claims up to 80% of response automated incl. RCA + **fix-PR drafting**; AI actively participates, not just summarizes. | Best fit for chat-native teams. Publishes heavily on exec comms + status pages. |
| **Rootly** | Treats AI as a **core investigation product**: alert correlation, confidence-scored RCA with visible reasoning, suggested fixes, AI meeting bot, Slack/Teams assistant. Ships **AI Executive Alerts with a "Clarity Score."** | Independent, AI-native. Strong on both investigation *and* exec comms. |
| **FireHydrant** | AI summarizes activity, transcribes Zoom/Meet, produces retros — **does not autonomously investigate root cause**; AI on Enterprise only. | Acquired by **Freshworks** (announced Dec 2025, closed Jan 2026). Coordination/documentation-first. |
| **PagerDuty** | Spring 2026 "Path to Autonomous Operations"; agents automate responses, orchestrate across the stack. | Owns paging/on-call; moving up into agentic ops. |

## 3. Generative dashboards (natural language → visualization)

Our "on-request dynamic canvas" exists **as a capability** — but shipped as durable BI/observability *authoring*, not ephemeral incident-scoped canvases.

- **Datadog Bits Chat** — generates full Datadog dashboards *and individual widgets* from a single NL prompt. This is the closest thing to our canvas, **but** it authors persistent Datadog dashboards, not a war-room-scoped, conversation-driven surface.
- **Amazon QuickSight** — multi-sheet dashboards from NL prompts.
- **General BI**: Hex Magic, Power BI Copilot, Tableau Pulse, Looker+Gemini, ThoughtSpot Sage — NL question → SQL → chart → narrative. Reported ~90% faster dashboard creation.

**Gap:** none of these are *incident-scoped, ephemeral, replayable, and mutable inside a live war-room conversation.* They build dashboards you keep; we build a canvas that exists for the incident and is part of its trail.

## 4. Executive status & stakeholder communication

Maturing fast in 2026 — this is becoming table stakes, not a differentiator.

- **Atlassian JSM** — native Public Status Pages + AI: **Smart Stakeholder Suggestions** and **auto-drafted status page updates** (Atlassian Intelligence drafts titles/messages from incident data; human reviews/publishes). Rolled out from Feb 16, 2026 (Enterprise).
- **Rootly** — **AI Executive Alerts with a Clarity Score**; audience-appropriate summaries (exec vs. end-user).
- **incident.io** — audience-tailored summaries, exec channels vs. status page; heavy best-practice content.
- **eesel AI, OneUptime, Echo Prime** — outage comms + PIR drafting.
- **Caveat everyone flags:** LLM hallucination (3–27%); externally-published AI text needs human review — validates our **approval-gate-always** stance on comms too.

---

## 5. Where the white space is (our differentiation)

Mapping the four angles you care about against the field:

| Capability | Bits AI SRE | Resolve/Cleric | incident.io | Rootly | FireHydrant | **War Room (us)** |
|---|---|---|---|---|---|---|
| Agent + human co-working in real time | Slack thread | Slack | Slack | Slack/Teams | Slack | **Native chat + video room, agent as participant** |
| Conversation-first (investigate *in* the thread) | partial | partial | ✓ | ✓ | ✗ (summarize) | **✓ core spine** |
| On-request dynamic dashboards | Bits Chat (persistent DD) | ✗ | ✗ | ✗ | ✗ | **✓ ephemeral, incident-scoped, prompt-mutable canvas** |
| Canvas tied to the incident trail / replayable | ✗ | ✗ | ✗ | ✗ | ✗ | **✓ versioned canvas in the timeline** |
| Executive status page + stakeholder comms | via DD IM | ✗ | ✓ | ✓ (Clarity Score) | partial | **✓ approval-gated drafts** |
| Guardrailed action with approval | runbooks | Cleric = none | ✓ | ✓ | ✗ | **✓ approval-gate-always** |

**The defensible wedge = the intersection nobody owns:**

1. **Conversation-first war room with real video + agent co-presence** — competitors live *inside* Slack threads (async chat). A purpose-built chat/**video** room where the agent is a first-class participant and humans are literally on a call together is differentiated.
2. **Ephemeral, incident-scoped, prompt-mutable generative canvas** — the true novelty. Datadog can generate *persistent* dashboards; nobody builds a *throwaway, per-incident, reshape-by-prompt canvas that's part of the replayable trail.* This is our "wow."
3. **One surface, whole lifecycle** — most players are either investigation OR coordination/comms. Unifying investigate → canvas → act → executive comms → postmortem in one conversation is the platform bet.

## 6. Threats & hard truths

- **Datadog is the elephant.** It already owns telemetry + Bits AI SRE (investigation) + Bits Chat (NL dashboards) + Incident Management + Slack integration. It is one product decision away from our canvas idea. **Our counter:** be **observability-agnostic** (Datadog + CloudWatch + Coralogix + Grafana/Prom, per the plan) and own the *conversation/video war-room surface* Datadog doesn't have. Don't compete on telemetry depth.
- **incident.io / Rootly own comms + coordination + AI investigation** and iterate fast. Exec status pages are already commoditizing (Atlassian, Rootly Clarity Score) — treat it as table stakes, not a headline differentiator.
- **"Autonomous in 60s" marketing is loud** (AutonomOps, Resolve, Bits). Our approval-gate-always, human-in-the-loop, conversation-first stance is a *deliberate counter-position* — sell trust, auditability, and shared human+agent situational awareness, not "the AI fixes it while you sleep."
- **Build-vs-integrate:** most incumbents assume Slack as the room. Going native chat+video is a bigger build and must be clearly better than "just a Slack channel + Zoom" to justify itself.

## 7. Positioning statement (draft)

> *(2026-09-05: superseded for external copy by `PITCH.md`, which leads with the vetted shared context rather than the canvas. Kept as the July record.)*
>
> Most AI incident tools either investigate *for* you (and drop RCA in Slack) or coordinate the humans. **War Room is the live, conversation-first room where agents and humans solve it together** — the agent investigates in the thread and builds a custom, reshape-by-prompt dashboard from your real telemetry, on video, with every finding and action trailed for the postmortem and summarized for execs. Observability-agnostic, human-in-the-loop by design.

---

### Sources
- [Komodor — The War Room of AI Agents](https://komodor.com/blog/the-war-room-of-ai-agents-why-the-future-of-ai-sre-is-multi-agent-orchestration/)
- [AutonomOps / HealR — Agentic War Room](https://autonomops.ai/features/war-room/)
- [Azure SRE Agent](https://azure.microsoft.com/en-us/products/sre-agent)
- [Datadog — Bits AI SRE](https://www.datadoghq.com/product/ai/bits-ai-sre/) · [Bits launch press release](https://www.datadoghq.com/about/latest-news/press-releases/datadog-launches-bits-ai-sre-agent-to-resolve-incidents-faster/) · [Incident AI docs](https://docs.datadoghq.com/incident_response/incident_management/investigate/incident_ai/) · [DASH 2026 AI roundup (Bits Chat dashboards)](https://www.datadoghq.com/blog/dash-2026-new-feature-roundup-ai/)
- [Resolve.ai / Cleric / Traversal / NeuBird — via NeuBird "Top 20 AI SRE Tools"](https://neubird.ai/blog/top-ai-sre-tools) · [Autonomous Incident Resolution in Datadog (NeuBird)](https://neubird.ai/blog/autonomous-incident-resolution-now-in-datadog/)
- [incident.io — 5 best AI-powered incident platforms 2026](https://incident.io/blog/5-best-ai-powered-incident-management-platforms-2026) · [incident.io vs FireHydrant](https://incident.io/blog/incident-io-vs-firehydrant) · [Incident comms best practices](https://incident.io/blog/incident-communication-best-practices)
- [Rootly — Best Incident Management Platform 2026](https://rootly.com/sre/best-incident-management-platform-2026-rootly-vs-top-rivals-de171) · [AI Executive Alerts with Clarity Score](https://rootly.com/sre/ai-executive-alerts-major-outages-clarity-score) · [AI Copilots in SRE 2026](https://rootly.com/sre/ai-copilots-sre-transforming-devops-productivity-2026)
- [Rootly vs FireHydrant vs incident.io (pingfatigue)](https://pingfatigue.com/rootly-vs-firehydrant-vs-incident-io) · [FireHydrant/Freshworks acquisition context (Arvo)](https://www.aurorasre.ai/blog/rootly-vs-firehydrant)
- [PagerDuty — AI-First Operations Platform](https://www.pagerduty.com/)
- [Harness Incident Agent (Futurum)](https://futurumgroup.com/insights/harness-incident-agent-is-devops-now-the-ai-engineers-of-software-delivery/)
- [Amazon QuickSight — NL dashboard generation](https://aws.amazon.com/blogs/machine-learning/generate-dashboards-from-natural-language-prompts-in-amazon-quick/)
- [Atlassian JSM — AI status pages](https://community.atlassian.com/forums/Jira-Service-Management-articles/No-More-Incident-Communication-Stress-Introducing-Status-Pages/ba-p/3192703)
- [Dash0 — 7 Best AI SRE Tools 2026](https://www.dash0.com/comparisons/best-ai-sre-tools) · [awesome-ai-sre list](https://github.com/agamm/awesome-ai-sre)
