# Market Research — the collaboration layer Landfall competes in

*Research snapshots: 2026-09-05, extended 2026-09-07 (update block above §1, plus §8).
Companion to `PROJECT_GOALS.md` (the "why") and
`COMPETITIVE_LANDSCAPE.md` (the 2026-07-21 AI-SRE-focused snapshot, now partly stale).*

> **Framing correction.** An earlier pass of this research sized the **AI SRE** category.
> Landfall is not in it (`PROJECT_GOALS.md`, "Explicit non-goals"). Landfall is in the
> **collaboration** market, and specifically in the phase *after* an AI SRE hands over a
> direction: several humans and their own agents investigating in parallel, today scattered
> across Zoom, Slack, DMs and pasted agent transcripts. That market got funded in 2026.
> Nobody in it has taken it to an incident.

---

## Update — 2026-09-07 (read this before §3, §4 and §5)

A second research pass, aimed at the competitor teardown this document deferred, moved three
things. Two of them change a recommendation.

**1. §3 understates what incumbents already charge, and the repricing case is stronger for a
different reason.** §3 quotes incident.io and Rootly at "$19–$20". That is entry list price for
response alone. The real comparable includes on-call, which is where responders live:

| Incumbent, as actually contracted | Effective per user / month | Basis |
|---|---:|---|
| incident.io Team + on-call | $31 | $19 response + $12 on-call, list |
| **incident.io Pro + on-call** | **$45** | $25 + $20 list; a 100-user contract runs ~$54k/yr |
| Rootly Scale + on-call, 100+ users | $42–$67 | $50–80k/yr on verified purchase data |
| Dust Pro | $30 | list, credits-metered since July 2026 |
| **Dust Max** | **$150** | list, 40,000 credits/seat |

So $45/responder/month is not a 2.4× stretch above incident coordination. **It is exactly what a
mature incident.io customer pays today**, and it sits between the two published tiers of the
closest thesis competitor. Keep the §7.1 repricing decision; **change its justification.** The
argument is no longer "we are a collaboration tool, so charge collaboration prices" — a frame the
buyer has to accept before the number makes sense. It is "this is the going rate for a responder
seat, and we replace more of the stack than the seat you already buy." That version survives a
buyer who rejects our framing.

**2. §5's second uniqueness claim is now wrong as written, and Microsoft is the reason.** §5 says
"nobody holds shared context inside a bounded, high-stakes hour." Microsoft has shipped **Shared
Agent Context**, and it is framed around incidents explicitly: two paths, a direct real-time MCP
channel between agents for fast investigation, and a shared memory layer that writes findings into
PagerDuty, GitHub Issues, ServiceNow or Jira. It sits alongside A2A in Azure AI Foundry. Live and
event-scoped is no longer an empty quadrant, and the occupant is not a seed-stage company.

What survives, and it is narrower than what §5 claims:

- Microsoft's unit is **agent-to-agent**. Humans are not in a room; they participate by watching a
  ticket. Their stated oversight mechanism is "the collaboration features built into your workflow
  tool" — which is the fragmentation in `PROJECT_GOALS.md` G1 and G3 restated as a feature.
- Nothing vets what crosses the channel. The gate column in §4 is still empty for everyone else.

Rewrite §5.2 from "nobody is live and event-scoped" to **"nobody puts many humans and many of
their own harnesses in one room, and nobody gates what enters it."** The weaker claim is still a
claim, and unlike the old one it is defensible against a Microsoft slide.

**3. Glean is now publishing incident-response positioning**, listing Glean Search and Glean Agents
as incident tooling and arguing that teams resolve faster when AI tools sit on one shared-context
platform. It still positions as the knowledge layer that makes other incident tools work, not as
the room. Treat it as category validation from a $300M-ARR incumbent and as notice that the
"shared context during an incident" phrase is no longer ours to define.

Two smaller notes, both refining §2 rather than correcting it:

- **Dust's Series B took strategic money from Datadog and Snowflake**, and Dust names Datadog as a
  customer. §6 lists "Dust adds an incident mode" as a risk; that risk now has an observability
  incumbent on the cap table. Dust also reports 240% NRR and 70% weekly active usage.
- **SageOx's `ox` is open source (MIT) and small** — 51 stars, 15 forks at the time of this pass,
  against $15M raised. The thesis is funded; the adoption is not there yet. That is the window.

The teardown behind all of this is §8.

---

## TL;DR

1. **The problem became measurable in the last 12 months.** Daily AI-agent use among
   engineers went 47.3% → 80.8%, median **5 agents per engineer** (mean 10.7). A six-person
   bridge now carries 30–60 private agent sessions with no shared state.
2. **The category got funded twice in May 2026** — Dust ($40M Series B, Abstract + Sequoia)
   and SageOx ($15M seed, Canaan) — plus Glen (YC 2026). All three are **asynchronous and
   project-scoped**. None is incident-scoped.
3. **Reframing roughly doubles the defensible seat price.** As incident tooling the
   comparables are $19–$20/user/mo. As the collaboration layer they are Copilot at $30 and
   Agentforce from $125. Same product, ~2× contract value.
4. **The admission gate (`libs/vetting`) is the only uncopied asset** — and it is
   under-marketed. Dust, SageOx and Glen all *inject* shared context; none of them *vets* it.
5. **There is a metric nobody else can sell:** the VOID tells orgs to stop reporting MTTR and
   report **cost of coordination** instead. No incumbent can produce that number. Landfall
   produces it as a by-product of its trail.

---

## 1. The problem is now measurable

### 1.1 Coordination was always the cost

- **Laura Maguire**, *Managing the Hidden Costs of Coordination* (ACM Queue; SREcon
  Americas 2020): coordinating an anomaly response carries a real cognitive cost that
  competes with the diagnosis itself, and **tooling adds costs of coordination**, it does not
  only remove them.
- **The VOID** (Verica Open Incident Database): 1,800+ incident reports from ~600
  organisations. 53% of reported incidents are externally resolved within two hours; the
  duration distribution is positively skewed, so **the mean is a bad representation** and
  MTTR oversimplifies. Its recommendation: report **SLOs and cost-of-coordination data**
  (how many people, how many teams, at what org levels) instead of MTT*.
- Only ~25% of VOID reports explicitly identify a root cause or use formal RCA.

That recommendation has sat unsatisfied because no tool in the incident stack sees all of the
coordination. Landfall structurally can — see §5.

### 1.2 Agents multiplied it

| Signal | Figure | Source |
|---|---|---|
| Engineers using AI agents daily | **80.8%**, up from 47.3% a year earlier | Temporal, *State of Development 2026* (550+ engineers, US/UK, surveyed 29 Apr – 25 May 2026) |
| Agents per engineer | **median 5, mean 10.7**, some >100 | Temporal 2026 |
| Trust agent outputs at least somewhat | 85.5% | Temporal 2026 |
| Agent usage YoY | **nearly doubled** | Amplify Partners, *2026 AI Engineering Report* (1,000+ engineers, with Notion and Vercel) |
| Deployed agents that can **write** data | **89%**, up from 52% | Amplify 2026 |
| Where agents fail engineers most | **61% hallucinations** | Amplify 2026 |
| Most common guardrails | human-in-the-loop approval, permission gating | Amplify 2026 |
| Multi-agent collaboration penalty | ~**50% lower success** collaborating vs solo; **26%** of failures are communication breakdown (vague messages, no response, repetitive status with no actionable detail) | multi-agent systems research, 2026 |
| Recovery from a context switch | **20+ minutes** to regain deep focus | widely replicated attention research |

**The arithmetic that defines the market:** a SEV-1 bridge with six responders now has 30–60
agent sessions attached, each holding private context, each capable of a confident wrong
answer, and the only transport between them is a human copying text into Slack.

### 1.3 Competitors describe the problem in their own words

> "Split-brain communication occurs when one conversation runs in Zoom while another runs in
> Slack without synchronization, causing critical context to get lost and responders to waste
> time re-establishing what's already been discussed."
> — **Rootly**

> "At its worst, a war room is a sprawling bridge where too many people watch one person
> investigate, decisions get made by social momentum rather than evidence, and the incident
> extends because the room never narrows."
> — **Traversal**, war room glossary

### 1.4 Why an incident is the sharpest instance of the problem

- **Parallelism peaks.** Ordinary work is one engineer per task; an incident is 3–8 people on
  the same task at once — exactly when duplicated/contradictory context costs most.
- **The clock is real.** 54% of significant outages cost >$100k, 16% of the worst >$1M
  (Uptime Institute). Minutes re-establishing known facts convert directly into money.
- **Habits are weakest under stress.** The hardest part of selling a collaboration layer is
  changing where people work. During an incident people go wherever the answer is.
- **Evidence is disposable today.** A responder's agent transcript closes with their laptop,
  so the postmortem cannot reconstruct it (this is `PROJECT_GOALS.md` G4).

---

## 2. The real category: shared context infrastructure

The correct competitive set is **not** Resolve / Traversal / Cleric — those produce a
direction and hand it over. It is the group building the layer where humans and their agents
share one understanding.

| Company | Funding | Investors / date | What it consolidates | Traction |
|---|---|---|---|---|
| **Dust** | $40M Series B | Abstract + Sequoia, May 2026 | "Multiplayer" agentic AI: one shared workspace where humans and agents use the same company knowledge, tools and goals | 3,000+ orgs, 51,000 MAU, 300,000 agents deployed, no churn in 2025 |
| **SageOx** | $15M seed | Canaan, with A.Capital, Pioneer Square Labs, Founders' Co-op; May 2026 | Team Context module; **Ledger of Work** recording reasoning and intent; the **Ox CLI** that primes each agent session; web app; Ox Dot capture hardware; Auto Rewind | Launched Jan 2026 |
| **Glen** | YC 2026, seed | — | Unifies agent sessions from **Claude Code, Codex, Cursor** plus Slack, PRs, tickets, docs, calls; injects prior context into new sessions; hand a session between harnesses mid-task; doubles as a company brain | A dozen+ SF startups |
| **Endstack** | Early | — | Collaborative cloud desktop shared by humans and agents | Early |
| **Glean** | $7.2B valuation, $150M Series F | Wellington led; Sequoia, Lightspeed, Khosla, Citi, Capital One Ventures | Permissions-aware organisational knowledge graph — the incumbent "company second brain" | **$300M ARR** by May 2026, +89% YoY |
| **mem0 / Letta / Zep** | $24M / $10M (at $70M post) / n.d. | Basis Set (mem0), Felicis (Letta) | Agent memory as infrastructure — **plumbing Landfall could buy, not competitors** | mem0: 186M API calls in one quarter |
| **Landfall** | Pre-seed, unraised | — | The same idea **scoped to a live incident**, with an **admission gate** on every claim and a memory that only holds admitted claims | Built and deployed; no signed design partner |

**Good news and bad news in one sentence:** two funded companies plus a YC company are
selling the thesis that agents working in isolation is the central problem of AI-native
teamwork — which removes the hardest part of a pre-seed pitch — and none of them has a reason
to stay out of incidents forever. Dust would arrive with 3,000 organisations already
installed.

---

## 3. Sizing and pricing — the most actionable finding

If Landfall is *incident tooling*, the comparable seat is $19–$20. If Landfall is *the
collaboration layer where an incident gets worked*, the comparables are much higher.

| Product | Per user / month | What it buys |
|---|---:|---|
| Zoom Workplace | $14.16 | The bridge call, AI Companion included |
| Slack Business | $15.00 | The channel (after a 20% rise in Jan 2026) |
| incident.io / Rootly | $19–$20 | Incident process on top of the channel |
| Microsoft 365 Copilot | $30.00 | AI on top of the collaboration suite (on top of the suite licence) |
| Salesforce Agentforce | from $125.00 | Agent seats as a Slack add-on |

**Two builds of the same product:**

| | Price/responder/mo | 40-responder ACV | 100 customers | 1,000 customers |
|---|---:|---:|---:|---:|
| Conservative (incident-tooling frame) | $25 | $12,000 | $1.2M | $12M |
| **Defensible (collaboration frame)** | **$45** | **$21,600** | **$2.2M** | **$21.6M** |

Context pools: enterprise collaboration software ≈ **$67B in 2026**, growing ~12.5%; Slack
alone ≈ $3B revenue; Glean reached $300M ARR selling organisational context; the **entire**
incident-coordination pool is **under $1B**. Landfall's addressable pool depends entirely on
which of those it is understood to belong to.

> Do **not** put an analyst TAM on the one-pager. The four firms sizing AIOps put 2026
> anywhere from $14.4B to $47.3B, and one puts all of "observability" below Datadog's own
> guided revenue. Build it bottom-up from responder seats.

---

## 4. Competitive map, on the dimensions that decide this

| Player | Live, during the event | Many humans at once | Their own harnesses | **Claims vetted before sharing** | Memory of past events |
|---|---|---|---|---|---|
| Dust | Async | Yes | Its own agents | **No** | Company knowledge |
| SageOx | Async | Yes | CLI primes sessions | **No** | Ledger of work |
| Glen | Async | Yes | Claude Code, Codex, Cursor | **No** | Institutional learning |
| Glean | No | Indirect | Via connectors | **No** (ranking, not vetting) | Category leader |
| Slack / Teams / Zoom | Yes | Yes | Paste only | **No** | Scrollback |
| incident.io / Rootly | Yes | Chat, not shared state | MCP: one agent → one record | **No** | Retrospectives |
| Komodor | Yes | No | No | **No** | Klaudia Memory (Jul 2026) |
| **Landfall** | **Yes — the unit is the event** | **The premise** | **Bridge, bidirectional** | **Admission gate** | **Admitted claims only** |

Read the vetting column down. It is empty for everyone except Landfall — not because the
others have not got to it, but because **none of them has a moment where a wrong shared
belief costs money within the hour.**

### Stale points in `COMPETITIVE_LANDSCAPE.md` (2026-07-21 snapshot)

- **incident.io shipped an officially supported remote MCP server in March 2026** (Claude,
  ChatGPT, Cursor, Codex); **Rootly** shipped an open-source one (Apache 2.0). "Your harness
  can reach the incident record" is no longer differentiated. What remains differentiated is
  *many* responders' harnesses sharing *one vetted* context (G2 + G2b).
- **Komodor** shipped **Klaudia Memory** (July 2026) — past investigations informing new ones,
  i.e. the org-memory claim from a different direction. Komodor is also Israeli.
- **Rootly acquired ThinkHive** (28 July 2026) — AI-agent reliability, a different expansion.

---

## 5. What is actually unique, ranked by how hard it is to copy

1. **The admission gate (`libs/vetting`) — the real differentiator, and under-marketed.**
   Dust, SageOx and Glen all inject shared context into agents; none vets it. Landfall stages
   every finding and hypothesis, shows an agent's stated confidence **without counting it**,
   requires corroboration against a real bar, records an audited admin override with a
   reason, and lets only admitted claims reach the postmortem headline and org memory
   (`specs/20260903-101046-shared-context-governance`,
   `specs/20260904-095747-main-context-integrity`). Set that against **61% of engineers
   naming hallucination as the top agent failure**, and against Microsoft Research publishing
   **VeriTrail** (Jan 2026) to trace hallucination provenance through multi-step workflows:
   this is both defensible and moving with the research. It should be the first sentence of
   the pitch, not a governance footnote.
2. **Live and event-scoped is a genuine gap.** Every funded company in the group is
   asynchronous and project-scoped — they make tomorrow's agent smarter about yesterday.
   Nobody holds shared context inside a bounded, high-stakes hour, which is where willingness
   to pay is highest and habit resistance is lowest.
3. **A second brain fed by admitted claims beats one fed by transcripts.** Glean indexes and
   ranks everything; Glen replays prior sessions; Landfall's memory holds only what a room
   accepted as true, with the reasoning attached. Smaller, cleaner corpus, compounding
   quality gap — and the only version a regulated buyer can defend.

### The metric nobody else can sell

The VOID's explicit recommendation is to stop reporting MTTR and start reporting **cost of
coordination**: how many people were pulled in, how many teams, at what level. No incumbent
can produce it, because no incumbent sees every investigator's work. Landfall produces it as
a by-product of its own trail — responders engaged, duplicated hypotheses avoided, status
requests served without interrupting anyone, claims admitted vs rejected. Shipping that as a
report hands the buyer a number their own industry's research told them to track and that
nobody has ever given them.

---

## 6. Risks that would break this thesis

- **The surfaces fight back with habit, not features.** Slack, Teams and Zoom already have
  the room. Bridging in rather than replacing is the only credible entry — `PROJECT_GOALS.md`
  G1 already says so. Hold that line.
- **Dust or Glen adds an incident mode.** Both already ingest agent sessions and chat; an
  incident is one more workflow to them, and Dust arrives with 3,000 orgs. The defence is the
  gate and the telemetry proxy, which are incident-shaped and not worth building for general
  knowledge work.
- **The gate is friction at the worst moment.** Asking for corroboration mid-SEV-1 is when
  people have least patience. If the room feels slower, the product dies regardless of how
  correct the governance is. **Report-only mode should be the pilot default**, with
  enforcement earned after the first clean postmortem.
- **The buyer may not have this pain yet.** Multi-agent fragmentation is ~12 months old.
  Qualify on **agent density**, not company size.

---

## 7. Decisions this research should force

1. **Reprice** from ~$25 to ~$45 per responder per month, justified against Copilot at $30
   rather than incident.io at $19.
2. **Relead with the gate.** The canvas, the war room and the investigation are all available
   elsewhere. Staged, corroborated, admitted context is not.
3. **Adopt cost of coordination as the sales metric.** The industry's own incident research
   asked for it; no vendor supplies it. Build the report, put it in the postmortem.
4. **Retarget the competitive slide** from Resolve/Traversal to Dust, SageOx, Glen and Glean:
   *they serve the project, Landfall serves the emergency.*
5. **Qualify design partners on agent density.** "How many agents does a typical responder
   run?" Five or more means the pain is present today; one means a demo they will admire and
   not buy.

---

## 8. Teardown: Dust, SageOx, Glen — and the two entrants §2 missed

*Second research pass, 2026-09-07. §2 named these companies from their funding announcements.
This section reads their actual products and asks one question of each: how far is it from here
to a live incident, and what would it still be missing when it arrived?*

### 8.1 The four questions that decide it

For each, the same test: is the unit of work a live event; can many humans be in it at once; can
each of them bring their own harness; and is anything checked before it enters everyone else's
context.

| | Unit of work | Many humans, live | Own harnesses | Vets what enters | Distance to an incident mode |
|---|---|---|---|---|---|
| **Dust** | Project / workspace | Async, shared projects | Its own agents, 100+ connectors | No | **Product decision, not engineering** |
| **SageOx** | Repo / session | Async, sync-on-upload | Ox CLI primes Claude Code, Codex, Gemini | No | Far — capture model is offline-first |
| **Glen** | Session / codebase | Async | Claude Code, Codex, Cursor | No | Far — value is retrospective |
| **Glean** | Enterprise corpus | No | Via connectors | No (ranking) | **Already marketing at it** |
| **Microsoft Shared Agent Context** | **The incident** | **No — agents, not people** | Partner agents over MCP | **No** | **Zero. It is here.** |
| **Landfall** | The incident | The premise | Bridge, bidirectional | **Admission gate** | — |

### 8.2 Dust — the one with the shortest path and the worst timing for us

$40M Series B (Abstract and Sequoia lead), **with Snowflake and Datadog participating**, taking
total funding past $60M. 3,000+ organisations, 300,000 agents deployed, 70% weekly active usage,
**240% NRR**, zero churn in 2025. Datadog is both an investor and a named customer.

The product already has most of the primitives an incident mode needs: shared projects,
conversations, to-do lists, notifications, cloud compute, 100+ connectors, granular permissions,
cost monitoring, audit trails and agent analytics. Their stated Series B roadmap is agents that
improve as they are used, **collaboration primitives making humans and agents equal
co-contributors with bidirectional access to shared context**, and governance at enterprise
scale. Read that sentence next to `PROJECT_GOALS.md` G2 and it is the same sentence with the
clock removed.

What Dust does not have, and would not get by adding a feature: a telemetry proxy, an event that
opens itself from a signal, and any notion that a claim needs corroborating before it spreads.
Dust's governance is *permissions and audit* — who may see what, and what happened. It is not
*admission* — whether a thing is true enough to share. Those are different products, and only one
of them is worth building for a marketing team.

**Read for us.** The Datadog line on the cap table is the part to take seriously. It is a plausible
distribution path from Dust into exactly our room, and it is the concrete version of the §6 risk.
Do not plan on Dust staying out of incidents. Plan on the gate being the thing they have no reason
to build.

### 8.3 SageOx — the thesis funded, the adoption not yet arrived

$15M seed led by Canaan (A.Capital, Pioneer Square Labs, Founders' Co-op), founded 2026 by Ajit
Banerjee, Ryan Snodgrass and Milkana Brace. Four pieces: **Ox CLI** (`ox agent prime` injects team
context before a coding session, records the session back), **Ox MCP** (the same memory inside
ChatGPT, Claude and other MCP clients), **Ox Dot** (a hardware puck that records in-person
meetings and extracts decisions), **Ox Console** (search across recordings, sessions and chats).
Context is distilled into "Knowledge Bubbles" that flow into the next session.

The open-source core (`sageox/ox`, MIT) tells you more than the marketing does. A `.sageox/`
directory per repo; sessions captured by default with credentials stripped locally before sync;
storage in `~/.cache/sageox/` and synced to team repos as LFS blobs; `ox query` to search past
sessions; `ox doctor --fix` to upload sessions that were captured offline. **That last detail is
the whole answer on incidents:** an architecture where sessions cache locally and reconcile later
is deliberately offline-first. It is a good design for a codebase and the wrong one for a room
where six people need to see each other's work inside the same ten minutes. 51 stars and 15 forks
against $15M raised says the same thing from the demand side.

**Read for us.** Not a competitor for the live event on current architecture. The piece to watch is
Ox MCP: if team memory becomes something every MCP client consults by default, "our agent knows
what the team knows" stops being a differentiator for anyone, including us. Our G5 claim has to
stay the narrower one — memory of **admitted** claims, not memory of everything said.

### 8.4 Glen — the sharpest articulation of the problem, aimed away from us

YC 2026. Pulls agent sessions from Claude Code, Codex and Cursor plus Slack, GitHub PRs, tickets,
docs and calls; finds relevant prior context and injects it into a new agent's context window;
distils recurring work into skills and surfaces them automatically; unifies transcripts so a
session can be handed between harnesses mid-task; queryable as a company brain from Slack, MCP or
the web app. Six named design partners: Zaplar, Composio, Litmus, Corgi Insurance, Zima Labs,
Amorphic Labs.

Their framing — every agent session produces reasoning worth keeping, and nearly all of it is
discarded the moment the window closes — **is `PROJECT_GOALS.md` G4 stated better than we state
it**. Worth borrowing the sentence. But the direction of value is backwards from ours: Glen makes
*the next* session smarter using *past* sessions. Nothing in it makes six concurrent sessions
visible to each other while they run.

**Read for us.** Least likely of the three to arrive in incidents, most likely to have written our
copy for us. The one competitive exposure is BYOA: Glen already ingests the same three harnesses
our Edge Bridge targets, so "we can see your Claude Code session" is a commodity claim. The
uncommoditised half is that ours is **live and shared**, not indexed and recalled.

### 8.5 The two entrants §2 missed

**Microsoft Shared Agent Context** is the significant one, and §2 has no row for it. Two paths
between agents: a direct real-time channel over MCP for fast investigation, and a shared memory
layer that writes findings into PagerDuty, GitHub Issues, ServiceNow or Jira. It ships alongside
A2A in Azure AI Foundry. It is described in incident language, not knowledge-work language.

It resolves the fragmentation between *agents* and leaves the fragmentation between *people*
exactly where it was: humans participate by watching a ticket, and the oversight mechanism is
whatever commenting the ticket tool already had. That is `PROJECT_GOALS.md` G1 and G3 unaddressed,
and G2b not attempted. But it means our "live and event-scoped" claim now needs the qualifier in
the 2026-09-07 update, and it means a Microsoft-shop buyer will have an answer to "how do our
agents share context during an incident" that costs them nothing extra.

**Glean** published a 2026 buyer's guide to incident response and agent orchestration, positioning
Glean Search and Glean Agents as incident tooling and arguing that teams resolve faster when their
AI sits on one shared-context platform. It still frames itself as the layer that makes other
incident tools work rather than the room itself. At $300M ARR it does not need to win the room to
take the budget line labelled "shared context."

### 8.6 What the teardown changes

1. **The gate holds.** Five products, five empty vetting columns, and in two cases (Microsoft,
   Glean) an explicit statement that oversight is whatever the surrounding tool already offered.
   §5.1 and §7.2 stand unchanged: lead with the gate.
2. **"Live and event-scoped" no longer holds alone.** Microsoft is in that quadrant. The
   defensible sentence is one room for many humans *and* their harnesses, with a gate on it.
3. **BYOA is commoditising faster than the gate.** Glen ingests the same three harnesses; Ox CLI
   primes them; incident.io and Rootly both ship MCP servers. Ours must be sold as *shared and
   live*, never as *supported*.
4. **The Dust risk is now concrete enough to name in the deck.** Datadog money, Datadog as a
   customer, and a roadmap sentence that is our G2 without a clock.

---

## Confidence

**High confidence** — all funding amounts, investors and dates (company announcements,
investor posts, reporting); published list pricing for Slack, Zoom, Copilot, Agentforce,
incident.io, Rootly; Temporal and Amplify survey figures as published; VOID and Uptime
Institute figures as published.

**Estimates, treat as directional** — private ARR figures; the incident-coordination pool
total; Glen's traction (self-reported, seed stage). Vendor MTTR-reduction claims (38–90%) are
**excluded from this document entirely**.

**Added 2026-09-07 (§8 and the update block).** High confidence: Dust's investor list, traction
and published seat pricing; SageOx's product components, founders and the `sageox/ox` repository
contents, licence and star count; Glen's own product description and named design partners;
incident.io and Rootly published list pricing including on-call add-ons; the existence and framing
of Microsoft Shared Agent Context and of Glean's incident-response guide. Directional, treat with
care: the "$50–80k/yr for 100+ Rootly users" figure is third-party purchase data, not a published
price; the "~$54k/yr for 100 incident.io Pro users with on-call" figure is arithmetic on list
price, so a real contract will be discounted below it; Microsoft Shared Agent Context was read
through search summaries and secondary coverage because the source page did not render for
retrieval — **re-read the primary post before it goes in a deck**; Glen's traction remains
self-reported.

## Sources

- Temporal, *The 2026 State of Development Report: AI Agents* (Aug 2026)
- Amplify Partners, *The 2026 AI Engineering Report* (with Notion and Vercel)
- Laura Maguire, *Managing the Hidden Costs of Coordination*, ACM Queue / SREcon Americas
- The VOID (Verica Open Incident Database) — via InfoQ, *Analyzing Incident Data*
- Uptime Institute, Annual Outage Analysis
- Funding announcements and reporting: Dust (SiliconANGLE, French Tech Journal), SageOx
  (BusinessWire, GeekWire, VentureBeat), Glen (Y Combinator), Glean (Series F announcement),
  mem0, Letta
- Published pricing pages: Slack, Zoom, Microsoft 365 Copilot, Salesforce Agentforce,
  incident.io, Rootly
- Microsoft Research, *VeriTrail: detecting hallucination and tracing provenance in
  multi-step AI workflows* (Jan 2026)
- Rootly and Traversal published glossaries and comparison pages

Added in the 2026-09-07 pass:

- Dust, *Series B: multiplayer AI* (dust.tt); Tech.eu and SiliconANGLE coverage of the round;
  third-party breakdowns of Dust's July 2026 credits-metered seat pricing
- SageOx product pages (sageox.ai/product) and the open-source `github.com/sageox/ox` repository
- Glen (tryglen.com) and its Y Combinator company page
- incident.io and Rootly published pricing pages, plus third-party pricing breakdowns
  (Instatus, Spike, Vendr marketplace) for on-call add-on and enterprise contract ranges
- Microsoft, *Shared Agent Context: How We Are Tackling Partner Agent Collaboration*
  (Microsoft Community Hub / Apps on Azure blog) — **read via secondary coverage, verify**
- Glean, *Best AI tools for incident response and agent orchestration in 2026*
- JetBrains and Stack Overflow 2026 developer survey coverage of agent adoption by company size
