# Landfall (Situation Room) — Product Plan

> **Read this first (2026-09-27).** This file is the July 2026 draft with September patches
> and is kept as a historical record. `PROJECT_GOALS.md` and `PITCH.md` are the only
> documents that marketing, docs and investor copy are written from. A reader will meet the
> known contradictions below in the body of this file (line numbers are for this file with
> this note in place):
>
> - The agentic opening (the blockquote just below) and the heading "The agentic core (the
>   differentiator)" (L89) versus `PROJECT_GOALS.md`'s fragmentation lead.
> - Three differentiator statements (L89, L231-234, L519) versus the single one in
>   `PROJECT_GOALS.md:129` (G2 plus G2b).
> - About 25 approve/execute statements (L73-75, 93, 115, 117, 128, 131, 137, 193, 204, 310,
>   311, 314, 349, 351, 354, 388, 408, 419, 454, 475, 481, 483, 511, 514), superseded by
>   Decision 3 at L453 (suggest only, never execute).
> - Security as a launch-tier pack (L56, 133, 197, 202-213, 333-341), superseded by "SOC is
>   a same-room expansion, never a security-product pitch".
> - Two inconsistent MCP tool lists (L167, L187), superseded by the docs CLI reference
>   (twelve bridge-mode tools, nineteen direct, twenty names).
> - Stale "War Room" product name (L181, 187, 279, 366, 388).
> - L489 "normalized signal model" versus Decision 2 at L452.
> - L497 "the monorepo holds the CLI" versus the Go CLI in `landfalls-ai/landfall-cli`.

> A dynamic, agentic incident-response workspace built around a **conversation**. When
> something breaks — caught by NOC automation or triggered by a human — a chat/video war
> room spins up and the right people join via a link. An AI agent investigates *in the
> conversation* first, then progressively materializes a custom dashboard from the metrics
> and logs it finds — a live canvas that anyone in the room can reshape with a prompt.

*Status: historical draft (July 2026, September patches); see the note above · Owner: Jonathan · Last updated: 2026-09-27*

> **Naming.** The project/platform is **Landfall** (short for "situation room"). Within Landfall, a
> single per-incident workspace is a **war room**. "Landfall" = the product; "a war room" = one
> incident instance inside it.

---

## 1. The problem

Incident response today is a scramble across a dozen tabs. When something breaks the responders spend the first (and most expensive) minutes just **assembling context**: which dashboards, which logs, which runbook, who's on call, what changed recently, who to tell. The tooling is static — the same generic dashboard whether the incident is a CloudFront edge failure or a database deadlock. Knowledge evaporates when the call ends.

**And since 2026 the scramble is agent-scale.** Every responder now arrives with their own AI — Claude Code, Codex, Cursor, a vendor copilot — holding a private slice of the incident. Daily agent use among engineers went 47.3% → 80.8% in a year, at a median of **5 agents per engineer**. A six-person bridge therefore carries **30–60 private agent sessions**, each capable of a confident wrong answer (61% of engineers name hallucination as where agents fail them most), and the only transport between them is a human pasting text into Slack. AI did not fix incident fragmentation; it multiplied it. Two responders chase the same hypothesis without knowing it, and the postmortem cannot reconstruct what one responder's agent found because that transcript closed with their laptop. See `MARKET_RESEARCH.md` for the evidence base.

**Cost of the status quo**

- **Cost of coordination** — the real, measurable tax: how many people were pulled in, how many teams, at what levels, and how much of that was re-establishing what somebody already knew. The VOID recommends reporting this *instead of* MTT*.
- **Context fragmentation, now at agent scale** — Datadog in one tab, CloudWatch in another, Slack, Zoom, the runbook wiki, the deploy log, PagerDuty, and N private agent sessions. No single surface.
- **Unverified claims spreading** — one responder's agent states a cause with confidence; it reaches everyone, gets repeated, and steers the room. Nothing separates a claim from an accepted fact.
- **Tribal knowledge** — the person who knows how to read the CloudFront logs may be asleep.
- **Weak trail** — the timeline of "what we tried and what happened" is reconstructed painfully afterward, if at all.
- **Comms lag** — status page updates and stakeholder messages are manual and late.
- Slower **MTTA / MTTR** follows from all of the above. It is the outcome, not the pitch (`PROJECT_GOALS.md`).

## 2. The vision

A War Room is a **live, ephemeral-but-recorded workspace** created per incident, and its spine is a **conversation** — chat plus optional video — not a dashboard. Responders and AI agents work the incident in one shared thread. The agent **investigates in the conversation first** (querying metrics, logs, traces and recent changes, narrating what it finds), and *as evidence accumulates* it **progressively materializes a custom canvas** — the charts, log views, maps and tables this specific incident warrants. Nothing is pre-templated: a CloudFront edge failure grows a different canvas than a DB deadlock — and a **security breach** grows a different canvas again (kill-chain, IOCs, affected identities), with its own agents, data sources and comms (see §4.7).

Crucially, the canvas is **dynamic and prompt-driven**. Anyone in the room can reshape it in natural language — *"add origin latency split by region," "drop the map, show me the WAF logs," "pin the deploy timeline"* — and the agent rebuilds it. The dashboard is a continuous *output of the conversation*, not a fixed screen you stare at.

**Four pillars**

1. **One vetted shared context** — every responder and every responder's own agent works against a single record of what the room actually believes. A finding or hypothesis is *staged*, corroborated and *admitted* before it reaches anyone else's context, so a confident wrong answer never becomes the room's working theory by repetition (§4.10). This is the pillar nobody else has.
2. **Instant assembly** — from trigger to a populated chat/video room with the right people and context in seconds.
3. **Conversation-driven generative canvas** — the agent investigates in chat, then builds and rebuilds an incident-specific dashboard from the data it finds; users mutate it with prompts.
4. **Trailed collaboration** — every message, finding, canvas change and action is captured as a structured, replayable timeline that becomes the postmortem, the next runbook, and the organization's memory — which holds *admitted claims only*.

## 3. Core user journey

```
  TRIGGER                CREATE                 ASSEMBLE               WORK                RESOLVE            LEARN
┌──────────┐         ┌────────────┐        ┌──────────────┐      ┌────────────┐     ┌────────────┐     ┌────────────┐
│ NOC auto │──┐      │ War Room    │        │ Agent gathers│      │ Chat + gen │     │ Verify     │     │ Auto       │
│ (Datadog │  ├────▶ │ instance    │──────▶ │ context,     │────▶ │ UI, run    │───▶ │ recovery,  │───▶ │ postmortem │
│  alert)  │  │      │ created,    │        │ builds custom│      │ actions w/ │     │ close,     │     │ + runbook  │
│          │  │      │ link sent   │        │ dashboard,   │      │ approvals, │     │ notify     │     │ capture    │
│ Human    │──┘      │ to on-call  │        │ pulls people │      │ timeline   │     │            │     │            │
│ "trigger"│         └────────────┘        └──────────────┘      └────────────┘     └────────────┘     └────────────┘
```

**Narrative walkthrough (your CloudFront example, expanded)**

1. **Trigger.** Datadog monitor fires: CloudFront 5xx error rate > 5% for 3 min on distribution `E123`. (Or a human clicks **Trigger War Room** from Slack / dashboard / mobile.)
2. **Create.** A War Room instance is created with a unique link. On-call SRE + service owner are paged; a join link is posted to the incident Slack channel and pushed to mobile. Severity is auto-proposed (SEV-2) from the alert + blast-radius estimate.
3. **Assemble & investigate (in chat).** The **Diagnosis Agent** opens the conversation with what it already knows and starts investigating *out loud*, narrating each step in the thread: it identifies the entity (CloudFront `E123` → origin ALB → service `web-edge`), pulls metrics (5xx, cache-hit, origin latency, req/s by edge region), greps CloudFront + WAF logs for the error pattern, correlates recent changes (config edits, deploys, WAF rules, cert expiry, flags), and surfaces similar past incidents. As findings land, it **materializes canvas widgets to back them up** — a 5xx timeline with the deploy marker, an affected-regions map, an origin-health tile — so evidence is visible, not just described.
4. **Work & reshape.** Responders converse with the agent and each other over chat and video, steering both the investigation *and the canvas* by prompt: "is this all regions or just eu-west?" → the agent answers and splits the chart by region; "show me the WAF block counts" → a new panel appears; "drop the map." The agent proposes a ranked hypothesis ("origin ALB target group has 2/6 unhealthy hosts since the 14:32 deploy — 78%") and a remediation **suggestion** ("roll back `web-edge`", with blast radius and undo). A human applies it outside Landfall, records that on the Remediation widget, and everyone watches the metrics live on the canvas.
5. **Resolve.** 5xx returns to baseline. The agent confirms recovery across all affected regions, proposes closing, drafts the final status-page update and stakeholder note.
6. **Learn.** The full timeline (alerts, agent findings, human decisions, actions, metric recovery) is compiled into a **draft postmortem**, and the successful remediation is captured as a **reusable runbook**.

## 4. The agentic core (the differentiator)

### 4.1 Conversation is the spine (chat + video)

The primary surface is a **conversation**, not a dashboard. Chat is where the incident is worked: humans talk to each other and to the agents in one shared thread, and an optional **video/voice room** (native, or bridged to Zoom/Meet/Slack huddle) runs alongside for the humans, transcribed straight into the same thread. The agent is a first-class participant — it narrates its investigation as it goes, answers questions, proposes actions, and asks for approvals inline. Everything downstream (the canvas, the actions, the comms) is produced *from* this conversation.

### 4.2 The canvas: a conversation-driven, mutable generative UI

Alongside the conversation is a **canvas** the agent builds *as it investigates* and that users reshape *by prompt*. It is an output of the conversation, not a static screen. The canvas is a **hybrid generative UI**: rendering goes through a **typed widget library** (a grid of widget shells — charts, log views, tables, maps, tiles) so the visual layer stays safe and consistent, while the **code *behind* each widget — the real-time data fetch, transform, and logic — is dynamic, agent-generated, and executed in a sandbox**. So a widget's *shape* is a known, versionable component, but its *data pipeline* is custom code the agent writes (and self-debugs) against the credential-proxied data layer. This is the **dynamic dashboard engine** (its own deeply-planned feature): agents never render freeform HTML into the page, but they *do* write custom fetch/transform code, sandboxed and read-only, to power the widgets. (Earlier drafts specified a pure validated-widget-tree with no custom code; this hybrid keeps the typed-component safety while allowing arbitrary, real-time data logic.)

Two directions of change, both driven by language:
- **Agent-initiated:** as a finding lands ("origin latency spiked at 14:32"), the agent *materializes* the widget that evidences it and places it on the canvas.
- **User-initiated:** anyone can mutate the canvas in natural language — *"add cache-hit ratio," "split 5xx by region," "remove the map," "make the log panel bigger," "pin this"* — and the agent translates the prompt into an edit of the widget tree.

**Component library (the building blocks the agent materializes):**

| Widget | Purpose |
|---|---|
| `MetricChart` | Time-series (line/area), overlay markers (deploys, config changes) |
| `LogStream` | Live-tailing filtered log viewer with pattern highlight |
| `TopologyMap` | Service/dependency graph, affected nodes highlighted, blast radius |
| `GeoMap` | Regional/edge health (great for CDN, multi-region) |
| `MetricTile` / `KPIRow` | Single-stat health tiles, SLO burn, error budget |
| `ChangeFeed` | Recent deploys / config / flag / infra changes, correlated to incident |
| `Table` | Top error URLs, unhealthy hosts, slow queries |
| `Timeline` | The incident trail (auto-built, see 4.3) |
| `ActionCard` | A proposed remediation with an approve/deny/edit gate |
| `HypothesisPanel` | Ranked root-cause hypotheses with confidence + evidence |
| `RunbookStep` | Interactive checklist step, human- or agent-executable |
| `PeoplePanel` | Who's in the room, roles, on-call |
| `AgentActivity` | Live per-participant feed of CLI/local-agent activity: current tool call, last command, files touched |

Every canvas state is versioned and part of the trail — you can scrub back to "what the room looked like at 14:41" and see exactly which widgets existed and why (each widget links to the finding or query that spawned it).

### 4.3 A multi-agent crew

Rather than one monolithic agent, specialized agents with clear responsibilities:

- **Diagnosis Agent** — investigates: queries metrics/logs/traces, correlates changes, generates and ranks root-cause hypotheses, builds the dashboard.
- **Remediation Agent** — proposes and (with approval) executes actions: rollbacks, scaling, cache invalidation, feature-flag flips, failover. Always through guardrails.
- **Comms Agent** — drafts status-page updates, stakeholder emails, exec summaries; keeps severity and ETA current; mirrors to Slack/Teams.
- **Scribe Agent** — maintains the timeline, transcribes the war-room call, and at the end produces the postmortem draft and runbook.
- **Orchestrator** — routes between them, manages the shared incident state, decides what needs a human.

Crews are **domain-specific**: a security incident swaps in a threat-analyst / forensics / containment / threat-intel crew (§4.7). The orchestrator loads the right crew for the incident's domain.

### 4.4 The auto-built timeline (the "trail")

Every meaningful event becomes a structured, timestamped entry: alert fired, agent finding, hypothesis raised/rejected, human message/decision, action proposed/approved/executed, metric crossed threshold, severity changed, person joined, and **per-participant local sub-investigation activity** (streamed in via CLI/MCP, §4.5). Events carry an **actor** (which human, which agent — central or a participant's local agent), so the trail is threadable *per participant* as well as globally. This is:

- The **live trail** responders watch ("what's being fixed right now").
- The **audit log** (who approved what, when).
- The **seed of the postmortem** — no reconstruction needed.
- **Replayable** — scrub back to any moment and see state + UI.

### 4.5 Bring-your-own-agent (BYOA) & the `landfall` CLI

> **Naming note (corrected 2026-08-17).** This section was written before the
> Situ → Landfall rebrand and still called the *product* "War Room" and its CLI
> `warroom`. Neither was ever shipped under those names: the product is
> **Landfall**, a single per-incident workspace inside it is a **war room**, and
> the binary is **`landfall`** (extracted to the public `landfalls-ai/landfall-cli`
> repo in feature 050, installable with `brew install landfall`). The commands
> below are corrected to what exists; the ones that were only ever aspirational
> are marked as such, because this document is what new marketing and docs copy
> gets written from and the stale naming was propagating into it.

Not everyone works in a browser. Many engineers live in the terminal with their own coding agent — **Claude Code, Codex, Cursor CLI** — and that agent has something the central crew doesn't: **the local repo, and the ability to reproduce, bisect, and draft a fix.** Landfall lets any engineer attach their terminal *and* their local agent to a live investigation, as a first-class participant.

**The `landfall` CLI** is what a member installs locally. What actually ships today:
- `landfall login` — browser handoff, then a session pinned to one organization (features 043/092/103/104).
- `landfall install` / `landfall uninstall` — register the Landfall MCP server with the coding harnesses already on the machine (Claude Code, Codex, Cursor, VS Code, Claude Desktop, Windsurf), through each harness's own CLI where one exists (feature 049).
- `landfall serve` — the Edge Bridge itself: exposes the live incident as a local **stdio MCP server**.
- `landfall connect aws` — one command from a pinned session to a healthy read-only role-based AWS connection (feature 081).
- `landfall hooks`, `landfall doctor`, `landfall onboard`.

**Aspirational, never shipped** (kept here because the *intent* still stands, not as a description of the product): a `join <link>` / `watch` / `say` / `canvas` / `finding` / `leave` command family. In practice these turned out to belong in the MCP tool surface rather than as shell verbs, because the consumer is the coding agent, not the human typing. Joining happens through `join_war_room`, publishing (findings, notes, widgets alike) through `share_with_room`.

**Bring-your-own-agent (the core of it).** `landfall serve` exposes the live incident as a **local MCP server**, so any MCP-capable coding agent points at it and gains scoped tools. As of the `20260822-092836-warroom-background-bridge` feature, the agent-facing surface is 8 tools: `join_war_room`, `get_brief`, `get_updates`, `read_timeline`, `search_context`, `share_with_room` (the one fire-and-forget publish verb — a background worker classifies and republishes it as a finding/note/widget/claim), `propose_action`, `upload_artifact`. `post_finding`/`note`/`post_widget`/the vetting four (`stage_claim`, `corroborate_claim`, `contest_claim`, `flag_context`)/`record_activity` still exist but moved to that background worker, not the agent's own callable surface. The share link that starts a session is a short opaque `/j/<code>` URL — no incident data or setup instructions in the link text itself; those resolve server-side (the MCP server's own connect instructions, or the link's landing page for a cold start). Telemetry reads are proxied through the room's guardrailed integration layer, so the local agent gets *read* access to Datadog/CloudWatch/etc. **without ever holding prod credentials**. The division of labor is natural and complementary:
- **Central crew** = telemetry + infra context (metrics, logs, change correlation, blast radius).
- **Local agents** = code context (reproduce the bug, `git bisect`, read the failing service, draft the fix PR).

They meet on the shared canvas and timeline — a local agent's repro or draft fix lands in the same room as the central agent's RCA.

**Live presence & activity (on the dashboard).** When someone joins by CLI they appear alongside the video tiles as a **terminal participant** — e.g. *"Jonathan · Claude Code (CLI) — active."* The canvas gets a live **Agent Activity lane** showing, per CLI participant, a safe streaming feed of what their agent is doing *right now*: current tool call, last command, working hypothesis, files touched. The room can literally *see* that a teammate is poking at the ALB config from their terminal in real time — and every action is attributed (human + their agent) in the trail.

**Local investigation threads are logged, not just streamed.** A member may run an entire investigation privately in their own favourite tool — their agent conversation *and* the steps taken (queries, commands, findings, dead-ends). The CLI/MCP documents that thread and **logs it into the situation room as that participant's own sub-investigation** in the trail (§4.4) — attributed and timestamped, distinct from the centralized room's thread. It's more than a live ticker: the full narrative is captured so nothing an individual discovered is lost when they close their laptop, and the postmortem can summarize **each person's** work, not only the central investigation.

**Guardrails.** CLI/agent participants are authenticated, incident-scoped, and **read-only by default**. Write actions (rollback, scale, failover) are never executed from Landfall regardless of origin — a local agent can *suggest* a change; a human applies it outside Landfall. Telemetry access is proxied and least-privilege; secrets are redacted from any streamed command output; everything is audited.

### 4.6 Portable dashboards: metadata specs, shared + personal

Every dashboard in War Room — the shared canvas *and* any personal one — is a **portable spec, not a rendering**. A spec is `widgets + layout + data descriptors`, where each descriptor names *what* data it needs (source, a query against the normalized signal model, entity, time window, transforms) rather than embedding values. **Data is resolved on demand at render time** through the guardrailed proxy. Consequences: specs are tiny and shareable, every render is live (never a stale screenshot), and data access is enforced **per viewer** at resolve time — so sharing a spec never leaks data the viewer isn't entitled to (the widget just shows "no access"). This is what makes dashboards **build-anywhere / render-anywhere / watch-anywhere**.

**Two tiers**
- **Shared incident canvas** — the single general dashboard, built collaboratively via the chat, visible to everyone (§4.2).
- **Personal dashboards** — any MCP/CLI user composes their own dedicated view in their own local tool, *without the SaaS UI*, and pushes the spec to the incident. It becomes part of the incident record, and other participants can watch it rendered live by the SaaS (or by their own local renderer) — a dashboard authored entirely outside the SaaS, resolved and displayed inside it.

**The MCP server** (wraps the War Room API; complements the CLI of §4.5): `get_incident` / `subscribe`, `get_signal_catalog`, `list_dashboards`, `get_dashboard(id)`, `upsert_personal_dashboard(spec)`, `resolve_widget_data(widget)` (proxied, least-privilege — **no prod creds held locally**), `post_message`, `propose_action`. A user's own agent or renderer builds specs, resolves data through the proxy, and pushes personal dashboards into the live session.

**Data resolution — portable vs. local-only.** Widgets on **shared/proxied sources** resolve live for every viewer. Widgets on **local-only sources** (the author's repo, a machine-local query, a source others aren't entitled to) can't be resolved remotely — so the author's renderer **pushes periodic data snapshots** alongside the spec, and those widgets render for others as **snapshots marked stale, with a timestamp and provenance**. Nothing silently pretends to be live.

**Watching, cloning & viewing together.** Opening someone else's personal dashboard renders exactly what its author sees, live, as a **read-only mirror** — you never edit their spec. But you can **clone** it: copy the spec into your own personal dashboard and modify freely from there. And because specs are portable, several people can **watch the same dashboard together** in a synced viewing session. So: *mirror* to watch, *clone* to make it yours, *promote* (with approval) to make it everyone's.

**Promotion to the shared canvas.** A personal dashboard that proves its worth can be **proposed for the shared canvas**; the Incident Commander (or a room vote) approves, and its widgets merge into the general dashboard everyone sees. This is how a specialist's private view becomes part of the collective picture — under the same approval-gate discipline as every other state change.

### 4.7 Configurable context packs (the room is agent-based and domain-agnostic)

The situation room and its canvas are **abstracted from any particular investigation**. The core is **agent-based and configurable**, and knows nothing about "security" or "networking" intrinsically. What an incident *is* comes from a **context pack** — a configurable profile, keyed to incident type, that tells the room which **agents** to load (from the registry, §4.8), which **data sources** to connect, which **canvas vocabulary** to prefer, and which **workflows, comms and governance** apply. Operational / **NOC** and **Security** ship as the first packs; data-privacy, cost, and compliance are just more packs. **Adding a domain is configuration, not a new product** — the same conversation-first, generative engine (§4.2) renders all of them.

A context pack is pure configuration:
`{ agents (by capability, from §4.8), data-source bindings, preferred canvas vocabulary/widgets, severity model, action & approval policy, comms templates, governance/ACL defaults }`.

**Example — the Security pack.** When an incident is declared as (or reclassified to) security, the room loads this pack and re-contexts itself:

- **Security agent crew** (replaces/augments the ops crew): *Threat Analyst* (triage, scope, MITRE ATT&CK mapping), *Forensics/IR* (evidence collection with chain-of-custody), *Containment* (isolate host, revoke sessions, rotate creds, block IPs — behind approval gates), *Threat-Intel* (IOC enrichment against feeds), *Comms/Legal* (regulatory + disclosure).
- **Security data sources** (via the integration layer): SIEM (Splunk / Microsoft Sentinel / Chronicle), EDR/XDR (CrowdStrike, SentinelOne), cloud security (GuardDuty, CloudTrail, Security Hub, WAF), IdP/auth logs (Okta, Entra ID), vuln scanners, IDS/IPS, threat-intel feeds.
- **A security-flavored canvas** (built by the same generative mechanism, different vocabulary): attack **timeline / kill-chain**, **MITRE ATT&CK** technique mapping, affected **assets & identities**, **IOC** table, **lateral-movement graph**, **blast radius of compromise**, containment-status board.
- **Security workflows**: severity by data sensitivity + exposure; **containment & eradication** actions **suggested, never executed** (Decision 3 — Landfall records the suggested containment step, its blast radius and its undo; a responder applies it in the EDR/cloud console and records that they did); **forensic preservation** (snapshot before you remediate); **chain of custody** on every artifact.
- **Security comms**: legal, regulatory **breach-notification** clocks (e.g., GDPR 72h) with deadline tracking, exec and — where required — law-enforcement channels. (Can integrate a regulation reference source for jurisdiction-specific obligations.)
- **Heightened governance**: security rooms default to **need-to-know ACLs** (tighter than ops rooms), an **immutable forensic audit trail**, and confidentiality controls on the timeline and any shared/personal dashboards.

**Dynamic reclassification (the important part).** The context pack isn't fixed at creation. An operational incident can flip to security mid-investigation — *"this 5xx spike is actually credential-stuffing"* — and the room **re-contexts live**: it pulls in the security crew and data sources, **rebuilds the canvas with security widgets**, tightens the ACL, and starts the breach-notification clock — all while **preserving the existing trail** (nothing is lost; the pivot itself becomes a timeline event). The reverse (security → false alarm → ops) works the same way.

This is the generative canvas's real payoff: because the dashboard is assembled *from context* (§4.2) rather than templated, *"build it with security context"* is just a different context fed to the same engine — not a separate product.

### 4.8 Configurable, extensible agents (specialties + bring-your-own)

The room's intelligence is a **configurable roster of agents**, not a fixed set. Three sources feed one registry:

1. **Built-in specialists** — the crew of §4.3 plus domain specialists (threat analyst, forensics, DBA, network, Kubernetes, …).
2. **Onboarded specialties** — operators can add new specialist agents (prompt, tools, data scopes, when-to-engage) **without code**, and slot them into context packs.
3. **Company-supplied agents (BYO, org-level)** — a customer can bring **their own agent** into the platform: a proprietary model, or an internal agent that already knows their systems, topology and runbooks. Registered once, it's available across incidents. This is distinct from an *individual* engineer attaching a personal local coding agent to a single incident (§4.5) — here the *organization* contributes an agent to the platform's roster.

Every agent registers against a **capability contract**: declared specialty, the tools and data scopes it may use, its output schema, and whether it may *suggest* write actions (Landfall never executes them; a human applies a suggestion outside Landfall). Context packs (§4.7) then compose a crew **by capability**, so *"security incident"* automatically pulls the right agents. Companies keep their agents private to their tenant, or — later, in SaaS — publish to a shared catalog.

### 4.9 Major-incident command (meta rooms)

Big incidents are rarely one incident. When several related rooms are open at once — or one incident cascades across services — a **major-incident (parent) room** orchestrates them: it subscribes to the child rooms' trails, **dedupes and merges findings** across them, tracks a single overarching severity and comms line, and gives leadership **one consolidated view** instead of a dozen tabs. Child rooms keep their own crews, canvases and local investigations; the parent adds cross-incident correlation (shared root cause? common dependency?) and a unified timeline. Escalation mirrors the dashboard model: any room can be **attached to (or promoted into) a major-incident room**, and detached when it proves independent.

### 4.10 The admission gate (what "shared context" is allowed to mean)

The room's differentiator is not that context is *shared* — Dust, SageOx and Glen all share
context between humans and agents. It is that shared context is **vetted before it is
shared**. Landfall is the only product in this group with a moment where a wrong shared
belief costs money inside the hour, and the gate is the answer to it.

**The mechanism** (`libs/vetting`; specs `20260903-101046-shared-context-governance` and
`20260904-095747-main-context-integrity`):

- **Everything proposed is staged, not published.** A finding or hypothesis — from a human,
  from Beacon, or from a responder's own agent joined over the Edge Bridge — lands on the
  **Context tab as a waiting item**, not in everyone else's context. An agent's share is
  attributed *"raised by &lt;agent&gt; via &lt;member&gt;"*, so provenance is never lost.
- **Corroboration bars, by claim type.** An observation and a causal claim do not cost the
  same to accept; a causal claim requires two corroborators, at least one an org member.
- **An agent's confidence is shown and not counted.** A model's stated 78% appears as an
  agent signal explicitly labelled *not counted*. Agents can never outvote the humans.
- **Notes stay ungated.** Anything shared as a note is an ordinary feed item and never
  reaches the Context tab — thinking out loud is not a claim.
- **Admitted-only downstream.** Only admitted claims reach other agents' context, the
  postmortem headline, and org memory (§4.4, G4/G5). The second brain never remembers
  something the room rejected.
- **Configurable, and audited.** The gate runs **Enforce / Report-only / Off** per
  organization, an admin may admit directly with a required reason where the org allows it
  (Settings → Governance, on by default), and every mode change and override is audited.

**Why it is the lead, not a footnote.** 61% of engineers report hallucination as where
agents fail them most, and the guardrails they already accept are human-in-the-loop approval
and permission gating. The gate applies that accepted pattern to *knowledge* rather than to
actions, which is the half nobody else has built. It also runs with the research: Microsoft
Research published **VeriTrail** in January 2026 for tracing hallucination provenance through
multi-step workflows.

**The failure mode to design against.** Corroboration is friction at the moment people have
least patience. **Report-only is the pilot default**; enforcement is earned after the first
postmortem that comes out clean.

## 5. Feature catalog

Beyond the core loop, features grouped by theme. (⭐ = strong differentiator, ○ = table stakes.)

### Proactive / prevention
- ⭐ **Predictive pre-incident rooms**: anomaly/forecast detection opens a low-key *watch room* before an SLO breaches, so context is warm when the page fires.
- ⭐ **Deploy-risk radar**: watch risky changes (large diffs, migrations, config edits) and pre-stage context; if something breaks in the window, the room already has the prime suspect.

### Detection & triggering
- ○ **Multi-source triggers**: Datadog, CloudWatch, Prometheus/Alertmanager, Grafana, Sentry, PagerDuty/Opsgenie, custom webhook.
- ○ **Manual trigger** from Slack slash command, mobile, or a dashboard button.
- ⭐ **Auto-severity + auto-scoping**: propose SEV level and affected services from alert payload + blast-radius analysis.
- ⭐ **Alert de-duplication / correlation**: group a storm of related alerts into one War Room instead of ten.

### Assembly & people
- ⭐ **Native chat + video/voice room** (join via link) with the agent as a first-class participant; or bridge an existing Zoom/Meet/Slack huddle. This is the room's primary surface.
- ⭐ **Join by CLI / bring-your-own-agent** (§4.5): attach your terminal and local coding agent (Claude Code, Codex, Cursor) to a live investigation with `landfall login` then `landfall install`; the room exposes itself as a scoped MCP server (`landfall serve`), the agent joins through the `join_war_room` tool, and the dashboard shows CLI participants' live activity.
- ⭐ **Configurable context packs** (§4.7): incident type (NOC/operational, security, …) selects agents, data sources, canvas vocabulary, workflows and governance — configuration, not new code.
- ⭐ **Configurable agent roster** (§4.8): onboard new specialist agents without code, and let a **company bring its own agent** (org-level) into the platform; context packs compose the crew by capability.
- ⭐ **Per-participant investigation logging** (§4.5): each member's local investigation (agent conversation + steps) streams via CLI/MCP and is logged as their own attributed thread in the trail, feeding a per-person postmortem.
- ⭐ **Portable dashboards** (§4.6): dashboards are metadata specs (resolved to live data on demand), not renderings. Build a **personal dashboard** locally via MCP/CLI, push it to the incident, let anyone watch it rendered live (read-only mirror), and promote it to the shared canvas with approval.
- ○ **On-call resolution** via PagerDuty/Opsgenie; auto-page + join link.
- ⭐ **Auto role assignment**: Incident Commander, Comms Lead, Ops/Subject owner — proposed from on-call + service ownership (from a service catalog / Backstage).
- ○ **Join via link** (your requirement): web, no install; mobile push.
- ⭐ **Expertise routing**: pull in the person who last touched the failing service or wrote the relevant runbook.
- ⭐ **Mid-incident handoff brief**: on shift rotation / follow-the-sun, auto-generate a catch-up summary for the incoming responder (known / tried / pending) — kills the worst context-loss moment in long incidents.
- ⭐ **Major-incident command (meta room)** (§4.9): a parent room orchestrates multiple related/concurrent incidents, dedupes findings across them, and gives execs one consolidated view.
- **Voice-driven ops**: talk to the agent hands-free in the video room ("show me eu-west latency"); it answers and reshapes the canvas by voice.
- **Responder load/fatigue awareness**: flag 3am pages and marathon incidents, and suggest rotation.

### Investigation
- ⭐ **Conversation-driven generative canvas** (core, §4.2): agent investigates in chat, materializes widgets from findings, users reshape by prompt.
- ⭐ **Root-cause hypothesis engine** with confidence + linked evidence.
- ⭐ **Change correlation**: recent deploys (CI/CD), config changes (Terraform/CloudFormation), feature flags (LaunchDarkly), infra events (AWS Health).
- ⭐ **Similar-incident retrieval**: semantic search over past incidents & postmortems → "this looks like INC-4412."
- ○ **Live log/metric/trace querying** in-room (Datadog, Coralogix, CloudWatch, OTel/traces).
- ⭐ **Blast-radius & impact**: affected services, customers, regions, and a **cost-of-downtime meter** ticking against revenue/SLA.
- ⭐ **SLO / error-budget burn** tracking during the incident.
- ⭐ **Doc-RAG grounding**: ground agents in your wiki / Confluence / Notion / Drive / runbooks, so recommendations cite *your* docs (with links), not generic knowledge.
- ⭐ **Customer-impact map**: tie the incident to affected accounts (from CRM / account data) so comms are targeted and you know who to call.

### Remediation
- ⭐ **Remediation suggestions**: rollback, scale, restart, cache invalidation, failover, flag flip — each a suggestion card with blast radius and undo, applied by a human outside Landfall and recorded as applied externally.
- ⭐ **Interactive runbooks**: steps humans or agents can execute; progress tracked in the timeline.
- ○ **ChatOps bridge**: run approved actions and see results inline.
- ⭐ **Recovery verification**: agent watches the signal that triggered the incident and confirms sustained recovery before suggesting close ("confidence to close").
- ⭐ **Blast-radius-of-the-fix + rollback plan**: every suggestion states what the *action itself* will touch and how to undo it, so the human applying it outside Landfall decides with the full picture.
- **Canary / safe-to-try experiments**: apply a fix to a small slice, auto-evaluate, then widen or revert.
- ⭐ **Auto draft-fix PR**: link the failing service to recent PRs + owners; the local agent (§4.5) opens a draft fix PR.

### Communication
- ⭐ **Auto-drafted status page** updates (Statuspage/Instatus) — human approves before publish.
- ⭐ **Stakeholder comms**: exec summary, customer email draft, severity/ETA updates.
- ○ **Slack/Teams mirroring**: the room mirrors to a channel thread; messages flow both ways.
- ⭐ **Live call transcription → timeline**: join the Zoom/Meet bridge, transcribe, and auto-summarize decisions into the trail.

### Learn & improve
- ⭐ **Auto postmortem draft**: narrative, timeline, root cause, impact, action items — generated from the trail, including a **per-participant breakdown** that summarizes each individual's own local investigation (via CLI/MCP), not just the centralized room.
- ⭐ **Runbook capture**: turn a successful remediation into a reusable, parameterized runbook.
- ○ **Action-item tracking**: push follow-ups to Jira/Asana/Linear with owners.
- ⭐ **Game-day / simulation mode**: replay a past incident or inject a synthetic one to train responders and test the agents — safe, no production actions.
- **Analytics**: MTTA/MTTR trends, most-frequent root causes, runbook hit rate, agent-vs-human action ratio.
- ⭐ **Recurrence detection → problem management**: cluster repeat incidents ("4th time this quarter") and propose a permanent fix / problem ticket instead of re-firefighting.
- ⭐ **Action-item enforcement loop**: track follow-ups to *done*, verify completion, and reopen if the incident recurs.
- **Customer-facing RCA generator**: an external RCA doc (distinct from the internal postmortem) for affected enterprise customers.

### Security incidents (domain pack)
- ⭐ **Security context switch**: declare or reclassify an incident as security and the room loads a security crew, data sources, canvas vocabulary, and comms (§4.7) — live, without losing the trail.
- ⭐ **Security agent crew**: threat analyst, forensics/IR, containment, threat-intel, comms/legal.
- ⭐ **Security-native canvas**: kill-chain timeline, MITRE ATT&CK mapping, affected assets/identities, IOC table, lateral-movement graph, compromise blast radius.
- ○ **Security integrations**: SIEM (Splunk/Sentinel/Chronicle), EDR/XDR (CrowdStrike/SentinelOne), GuardDuty/CloudTrail/Security Hub/WAF, IdP (Okta/Entra), threat-intel feeds.
- ⭐ **Containment actions**, *suggested only* (Decision 3 — Landfall never runs these): isolate host, revoke sessions, rotate credentials, block IPs — each with blast radius, undo and evidence, and **forensic preservation first**.
- ⭐ **Chain of custody & immutable forensic trail** on all collected evidence.
- ⭐ **Breach-notification clocks**: track regulatory deadlines (e.g., GDPR 72h) and disclosure obligations.
- ⭐ **Need-to-know ACLs**: tighter room / timeline / dashboard confidentiality for sensitive incidents.

### Enterprise & reporting
- ⭐ **Compliance evidence export**: one-click SOC2/ISO incident evidence package (actors, approvals, timeline).
- **SLA-credit automation**: auto-calculate breach credits for affected accounts.
- **Cost-of-incidents & reliability scorecards**: aggregate the trail into per-service health and exec-facing cost reporting.

### Trust, safety, governance
- ⭐ **Permission tiers**: read-only investigation vs. write actions; per-action approval policy by severity/environment.
- ○ **Full audit log** of every agent and human action (immutable trail).
- ⭐ **Human-in-the-loop by default** for any state-changing action; configurable auto-execute for low-risk, well-trusted runbooks.
- ○ **RBAC + SSO**, secrets isolation, least-privilege integration credentials.
- ⭐ **Confidence & provenance**: every agent claim links to the query/data it came from — no unsourced assertions.
- ⭐ **Break-glass access**: temporary, fully-audited, auto-revoked privilege elevation during an incident.
- ⭐ **Agent trust scoring**: track each agent's historical accuracy from the eval harness (§13) and calibrate its displayed confidence accordingly.

## 6. Architecture (high level)

```
                         ┌─────────────────────────────────────────────┐
   Alert sources ───────▶│  Trigger / Ingest Gateway (webhooks, polling)│
 (Datadog, CW, PD, ...)  └───────────────┬─────────────────────────────┘
                                          │  normalize → Incident event
                                          ▼
                         ┌─────────────────────────────────────────────┐
                         │        War Room Orchestrator (state)         │
                         │  incident state · timeline · room lifecycle  │
                         └───┬──────────────┬───────────────┬───────────┘
                             │              │               │
                   ┌─────────▼───┐  ┌───────▼──────┐  ┌─────▼────────┐
                   │ Agent crew  │  │ Integration  │  │  Realtime    │
                   │ (Diagnosis, │  │ layer (MCP / │  │  bus (WS)    │
                   │ Remediation,│  │ tool adapters│  │  → clients   │
                   │ Comms,      │  │ per system)  │  └─────┬────────┘
                   │ Scribe)     │  └──────┬───────┘        │
                   └─────┬───────┘         │                │
                         │          ┌──────▼───────┐  ┌─────▼────────┐
                         │          │ Observability│  │  Web / Mobile│
                         └─────────▶│ & infra APIs │  │  clients     │
                                    │ (DD, CW, AWS,│  │ (gen UI      │
                                    │ Slack, PD,   │  │  renderer)   │
                                    │ k8s, CI/CD)  │  └──────────────┘
                                    └──────────────┘
```

**Key design choices**

- **Two-way MCP.** *Inbound:* each system (Datadog, CloudWatch, AWS, Slack, PagerDuty, k8s, GitHub Actions, LaunchDarkly, Statuspage) is a tool adapter the crew calls; new integrations = new adapters, no core change; read vs. write tools separated for guardrails. *Outbound:* a **War Room MCP server + CLI** wraps the API so external agents (Claude Code, Codex, Cursor) join a live session, resolve data through the proxy, and push personal dashboards (§4.5–4.6).
- **Generative UI over a portable contract.** Agents *and* users emit a validated **dashboard spec** — widget tree + layout + data descriptors — not a rendering. Any client (the SaaS or a local MCP/CLI renderer) renders it by resolving descriptors against live data through the proxy. Specs are portable, versionable, replayable; data access is enforced per-viewer at resolve time. See §4.6.
- **Event-sourced incident state.** The timeline *is* the source of truth; current state is a projection. Enables replay, audit, and postmortem-for-free.
- **Realtime sync.** WebSocket/SSE bus pushes state + UI updates to all room members and agents simultaneously.
- **Ephemeral rooms, permanent record.** The room UI is transient; the incident record (timeline, artifacts, postmortem) is durable and searchable.

**Stack** (see §14 for the binding engineering decisions):
- Repo: a **monorepo** (§14.1). Services are **NestJS** (TypeScript) apps; shared code lives in monorepo libraries.
- Backend: NestJS on Node; Postgres (incident/event store) + Redis (realtime/state) + a vector store (pgvector) for similar-incident search. Go permitted only for a narrow hot-path service if profiling demands it.
- Agents: Claude (Opus 4.8 for orchestration/diagnosis, Haiku 4.5 for cheap high-frequency tasks), tool-calling via the Anthropic SDK; MCP for integration adapters.
- Frontend: React + a typed widget renderer; WebSocket client; the `dataviz` design system for charts.
- Identity & access: **OIDC** login and **SCIM** provisioning (both configurable per tenant); RBAC + fine-grained permissions built in from day one (§14.3).
- Infra: containerized, built **for scale from day one** (§14.2), per-tenant credential isolation, secrets in a vault.
- **Buy/adopt over build**: lean on proven **open-source, CNCF-first** components for everything that isn't Landfall's core (§14.4).

## 7. Data model (sketch)

- **Incident** — id, title, severity, status, affected services/entities, timestamps (detected/ack/mitigated/resolved), impact metrics.
- **TimelineEvent** — id, incident_id, type (alert|finding|hypothesis|message|action|status_change|join), actor (human|agent), payload, timestamp, links/provenance.
- **Hypothesis** — incident_id, statement, confidence, evidence[], status (open|confirmed|rejected).
- **Action** — incident_id, type, params, proposed_by, approved_by, status, dry_run_result, execution_result.
- **RoomLayout** — incident_id, versioned widget tree (for replay).
- **Participant** — incident_id, user, role, joined_at.
- **Runbook / Postmortem** — generated artifacts linked to the incident.

## 8. Guardrails & failure modes (design for these early)

- **Agent is wrong / hallucinates root cause** → every claim carries provenance; hypotheses are ranked, not asserted; humans decide.
- **Destructive action** → never executed from Landfall; suggestions carry blast radius and undo; credentials are read-only and least-privilege.
- **Integration down / rate-limited** → graceful degradation; the room still works with partial data and says what's missing.
- **Alert storm** → correlation/dedup so you get one room, not a hundred.
- **Agent action makes it worse** → every action is reversible-by-design where possible, and the agent watches for regression to auto-flag.
- **Auth on the join link** → links are scoped, expiring, and SSO-gated; sensitive incidents are access-controlled.

## 9. Roadmap

**Phase 0 — Spike (prove the magic).** One trigger source (Datadog), one incident type (e.g., CloudFront/HTTP 5xx), the generative dashboard, chat with a Diagnosis Agent, and an auto-timeline. No write actions. Built and demoed entirely on the **LocalStack simulation harness (§13)** — no production AWS or real outage needed. Goal: the "wow" of a room that assembles itself.

**Phase 1 — MVP.** Multi-source triggers, on-call paging + join links, Slack mirroring, similar-incident retrieval, change correlation, read-only investigation across Datadog/CloudWatch/AWS, auto postmortem draft. Human does all remediation.

**Phase 2 — Suggested remediation.** Remediation Agent that suggests fixes (applied by humans outside Landfall), interactive runbooks, recovery verification, status-page + stakeholder comms drafts (comms approval gate), RBAC/SSO, audit log.

**Phase 3 — Learn & scale.** Runbook capture, game-day/simulation mode, analytics (cost-of-coordination reporting, root-cause patterns, memory reuse), multi-tenant hardening. *(Earlier drafts listed "auto-execute for trusted low-risk runbooks" here; that contradicts decision 3 below and constitution v2.0.0 — Landfall never executes — and has been removed.)*

## 10. Success metrics

> Aligned with `PROJECT_GOALS.md`: MTTA/MTTR are outcomes, not the pitch. The VOID's
> recommendation to the industry is to report **cost of coordination** instead of MTT*, and
> Landfall is the only product positioned to produce that number.

- **Cost of coordination** (headline): responders engaged, teams and org levels pulled in,
  duplicate hypotheses avoided, status requests served without interrupting an investigator.
- **Claims admitted vs contested vs rejected**, and time-to-admission — the health of the
  shared context itself.
- **Time-to-first-hypothesis** and **time-to-assembled-room** (the assembly win).
- **% incidents with a complete postmortem** (should approach 100% since it's auto-drafted).
- **Memory reuse**: similar-incident recall consulted, runbooks re-run, repeat incidents
  resolved faster than their first occurrence.
- **Responder-reported context-switching / satisfaction** (qualitative but important).
- **MTTA / MTTR** reduction — tracked, reported, and deliberately *not* the headline.

## 11. Decisions made

1. **Internal first, SaaS later.** Build around our real stack now, but keep the **integration layer and UI contract fully generic** (no org-specific assumptions leaking into core) so productization is an additive step, not a rewrite. Design the incident/event schema and tenancy boundary as if multi-tenant even while running single-tenant.
2. **Observability plugins — all four, in priority order; RAW data, not normalized.** Ship **Datadog** + **CloudWatch/AWS** first (they cover the NOC-automation trigger and the CloudFront/edge scenarios). Then **Coralogix** (connector already available) and **Grafana/Prometheus**. Each source is a read-only, credential-proxied **plugin** that returns the provider's **raw** native response (wrapped only in a thin provenance envelope) — deliberately **not** normalized into a common internal model. Rationale: a normalization layer is brittle (a provider changing its metric/log shape breaks it); passing raw through lets the agent's generated dashboard code adapt to whatever shape returns and self-debug. A plugin registry lets the agent enumerate connected plugins and pick relevant ones by incident context. *(Revised from the earlier "normalize all four to a common signal model" — see feature 002 clarification.)*
3. **Suggest only, never execute (2026-09-03, supersedes "approval gate always").** Landfall never approves or runs a state-changing action (rollback, scale, failover, flag flip, cache invalidation). Agents investigate and *suggest*; a human applies the change outside Landfall and records it as applied externally. The comms gate (a human approves a drafted stakeholder update before it is sent) is the one approval that exists. Execution from Landfall is not on the roadmap.
4. **Both surfaces.** Standalone **web app** is the primary rich room (generative UI, join via link). A **Slack/Teams mirror** provides chat, notifications, and quick approvals for responders who don't want to leave chat — messages and approval actions flow both ways. The web app and mirror share one incident state via the realtime bus.
5. **Monorepo + NestJS.** All services live in one **monorepo**; each service is a **NestJS** (TypeScript) app, with shared contracts/utilities as monorepo libraries. Detail in §14.1.
6. **Built for scale from day one.** Stateless services, event-sourced state, async messaging, horizontal-scale-ready — no single-node assumptions to unwind later. Detail in §14.2.
7. **Security is first-class.** RBAC + fine-grained permissions, **OIDC** auth and **SCIM** provisioning (both configurable per tenant), audit-by-default. Not a later hardening pass. Detail in §14.3.
8. **Buy/adopt over build; CNCF-first.** Anything that isn't Landfall's core (identity, messaging, workflow, secrets, observability of *our own* stack) uses proven **open-source, CNCF-preferred** components rather than in-house builds. Detail in §14.4.

## 12. Remaining open questions

- **Build vs. buy** for paging & status page — **On-call scheduling: decided 2026-10-17, build.** Landfall owns schedules (layers, restrictions, overrides) and escalation policies, selectable per organization beside the PagerDuty/Opsgenie integrations, which stay (`specs/20261017-130858-native-oncall`). Automatic paging from alerts, SMS/voice/push and calendar export are not in that slice. **Status page: still open** — integrate Statuspage/Instatus rather than build (recommended), or own it?
- **Service catalog source** for ownership/expertise routing — Backstage, a homegrown registry, or infer from CODEOWNERS + deploy history?
- **Call bridge** — which conferencing tool to transcribe (Zoom / Meet / Slack huddle)?

## 13. Simulation & test harness (develop, demo, and eval without a real outage)

You can build and prove the entire loop — **trigger → assemble → investigate → canvas → suggest workaround → resolve → postmortem** — without a production AWS account or a real incident, by pointing the integration adapters at **AWS API mocks** and driving them with a **scenario engine**. This is how Phase 0 gets built and demoed.

**AWS mocking.** Run **LocalStack** — it emulates CloudFront, CloudWatch, ELBv2/ALB, ECS, WAF, CloudTrail and S3 behind the real AWS endpoints. The AWS/CloudWatch adapter needs *no code change*: just set `AWS_ENDPOINT_URL` to LocalStack. Use **Moto** for lighter, unit-level mocking. Because the adapter makes real AWS SDK calls against the mock, this validates the *actual* integration code, not a stub.

**Synthetic telemetry + fault injection.** LocalStack won't produce a realistic incident on its own, so a **scenario** drives it through three phases:
- *Baseline* — normal series (5xx ≈ 0.2%, cache-hit ≈ 92%, origin p99 ≈ 40 ms).
- *Fault (t=0)* — inject the story: a seeded "14:32 deploy" change event, the origin ALB target group flips to **2/6 healthy**, origin p99 steps to 4×, 5xx ramps to ~6%, and CloudFront/WAF access logs are seeded with the matching error pattern concentrated in **eu-west-1**.
- *Recovery* — when the agent's remediation executes against the mock (ECS rollback of `web-edge`), the generator flips to a recovery curve so the agent can **verify sustained recovery** and close.

A small **telemetry simulator** publishes these series into mock CloudWatch (and serves the logs) on a timeline, so the agents query real-shaped data.

**Triggering.** Fire the real trigger gateway with a simulated Datadog/CloudWatch-alarm payload — the same path a production alert takes — so nothing about war-room creation is faked.

**What runs for real (against the mock).** The crew genuinely: identifies the entity (`E123` → ALB → `web-edge`), queries mock CloudWatch/logs, correlates the seeded deploy, builds the canvas, ranks the hypothesis, **suggests the rollback as a dry-run** against LocalStack ECS, and — after human approval — executes, watches recovery, and the Scribe drafts the **postmortem** from the trail.

**Scenarios double as evals (critical for an agent system).** Each scenario is deterministic and replayable, so a golden set becomes a **regression + eval suite**: assert the agent reached the right root cause, suggested the right workaround, respected the approval gate, and that the postmortem contains the key facts (cause, impact, timeline, remediation). This is how you stop a nondeterministic multi-agent system from silently regressing.

**Agent trust scoring (from the harness).** Because evals run continuously, each agent accrues a track record — how often its hypotheses and suggested workarounds proved correct, by scenario class. The room surfaces this as a **calibrated trust score** beside each agent's contributions, so responders weight a rarely-wrong agent differently from a new or historically-shaky one. The sim harness thus becomes a live trust signal, not just a CI gate (see §5, Trust & safety).

**Reference scenario.** The CloudFront 5xx / origin-rollback story above is the canonical Phase 0 scenario — and the same one the design mockup (`DESIGN_PROMPT.md`) depicts — so the demo, the mockup, and the eval all tell one story.

**Beyond AWS.** The pattern generalizes: WireMock/Prism for arbitrary HTTP APIs, mock Datadog/Coralogix/Grafana endpoints for the other observability adapters, and a `kind`/`k3d` cluster for Kubernetes scenarios — each behind the normalized signal model, so scenarios stay backend-agnostic. Ties into the product-facing **game-day / simulation mode** (§5) built on the same harness.

## 14. Engineering foundations (binding decisions)

These are the load-bearing engineering commitments. They constrain every feature spec and implementation. When a `/speckit` plan is written, it must comply with these or explicitly justify a deviation.

### 14.1 Monorepo, NestJS-based services

- **One monorepo** holds all backend services, the frontend, the CLI, shared contracts, and infra config. Single source of truth, atomic cross-cutting changes, shared tooling and CI.
- **Services are NestJS apps.** Use **NestJS monorepo mode** (`nest generate app <name>`, `nest generate library <name>`): each deployable service lives under `apps/`, shared code under `libs/` (imported via path aliases), with a shared `package.json` and `nest-cli.json` (`"monorepo": true`). Alternatively a workspace manager (pnpm workspaces / Nx / Turborepo) may wrap it if we outgrow the built-in tooling — decide at §14.1 planning time, but **NestJS monorepo mode is the default**.
- **Lean on NestJS building blocks** rather than reinventing them: **Guards** (authn/authz, §14.3), **Interceptors** (audit logging, tracing, response shaping), **Pipes** (validation via `class-validator`/`zod`), **Exception filters**, **`@nestjs/config`** (typed config), **`@nestjs/microservices`** or a message-broker transport for inter-service comms, **`@nestjs/cqrs`** (fits the event-sourced model in §6), **`@nestjs/terminus`** (health checks), **`@nestjs/throttler`** (rate limiting), and **`@nestjs/swagger`** (OpenAPI). The agent crew and MCP adapters are ordinary Nest providers/modules.

### 14.2 Built for scale from day one

- **Stateless services** — no in-process session/incident state; all durable state in Postgres (event store), Redis (ephemeral/realtime), and the vector store. Any instance can serve any request.
- **Event-sourced core** (already §6) — the timeline is the log; services are horizontally scalable projections/consumers.
- **Async by default** — inter-service and agent work flows over a message bus (e.g. NATS/Kafka/Redis Streams), not synchronous fan-out, so load spikes (alert storms) buffer instead of topple.
- **Horizontal-scale-ready** — containerized, health-checked (`@nestjs/terminus`), designed to run N replicas behind a load balancer on Kubernetes; the realtime WS/SSE bus must support multi-node fan-out (e.g. Redis pub/sub adapter) from the start.
- **Multi-tenant boundary designed in** (echoes §11.1) even while single-tenant — tenant id threads through data model, auth, and per-tenant credential isolation.

### 14.3 Security as a first-class citizen

- **RBAC + fine-grained permissions built in**, not bolted on. Implement authorization with **NestJS Guards**: a `RolesGuard` for coarse roles and a **policy/attribute-based** layer (CASL `PoliciesGuard`) for resource-scoped permissions (e.g. "can approve prod remediation in this incident"). Permission checks gate both API calls and agent write-proposals.
- **OIDC authentication (configurable).** Login via any OIDC provider (Okta, Entra ID, Auth0, Google, Keycloak) using `@nestjs/passport` + an OIDC strategy (`openid-client`/`passport-openidconnect`). Providers are per-tenant configuration, not code.
- **SCIM provisioning (configurable).** Support **SCIM 2.0** for user/group lifecycle (provision, update, deprovision) from the customer's IdP; lean on an existing SCIM library rather than hand-rolling the protocol (§14.4). Configurable/enable-able per tenant.
- **Guardrails already in the plan stay** — approval gates (§11.3), least-privilege proxied integration credentials, secrets in a vault, need-to-know ACLs for security incidents (§4.7), immutable audit trail. Security-relevant events are audited by default via a global interceptor.
- Ties to the product features already listed under **Trust, safety, governance** (§5): permission tiers, RBAC+SSO, break-glass, full audit log.

### 14.4 Buy/adopt over build — CNCF-first

**Do not build what already exists.** Landfall's core is the *conversation-driven generative incident room, the agent crew, and the portable dashboard contract* — build that. For everything else, **search for and adopt a proven open-source component, preferring CNCF projects** (graduated/incubating) for anything infra-shaped. Every plan that proposes building infra plumbing must first record what OSS was evaluated and why it was rejected.

Non-exhaustive candidate map (evaluate at plan time, don't treat as final):
- **Identity/authz:** Keycloak or Ory (Hydra/Kratos/Keto) for OIDC/IdP + permissions; CNCF **SPIFFE/SPIRE** for workload identity. SCIM via an established library/service.
- **Messaging/streaming:** CNCF **NATS**, or Kafka/Redpanda, or Redis Streams.
- **Workflow/orchestration:** Temporal (durable execution) for long-running incident/remediation workflows.
- **Runtime/infra:** **Kubernetes** (CNCF), Helm/Argo CD for delivery, cert-manager, external-secrets.
- **Observability of *our own* stack:** CNCF **OpenTelemetry** + Prometheus + Grafana (distinct from the customer telemetry we *ingest*).
- **Secrets:** Vault / external-secrets; never home-grown secret storage.
- **Data:** Postgres, Redis, pgvector — all off-the-shelf.

This keeps engineering focused on the differentiator and inherits the security/scale hardening of mature projects for free.
