# Landfall: Project Goals

*Status: v1.2 · 2026-09-27 · Companion to `PRODUCT_PLAN.md` (the "how"); this file is the "why".*

## The one-sentence goal

**Landfall exists to aggregate the fragmentation that an incident creates (of people, of
investigations, of status, of history, and of organizational memory) into one shared,
conversation-first war room.**

Landfall is **not** an "AI SRE" product. It does not exist to replace responders with an
autonomous agent that fixes incidents by itself. AI agents in Landfall are participants and
force-multipliers *inside* the shared room; the product is the room: the single surface
where every human's and every agent's work converges, stays visible, and stays usable
afterward.

**Who it is for.** On-call engineers, NOC and SOC teams, plus the service owners, managers
and stakeholders who get pulled into the incident. An outage or a breach, the room is the
same. On-call engineering and NOC teams are the beachhead; the SOC is a same-room expansion,
never a security-product pitch. Your AI SRE hands responders the first direction. Landfall
is complementary to it: the room where the humans resolve what comes next.

## The problem, stated as fragmentation

When an incident occurs today, the incident itself immediately *creates* fragmentation, and
every existing tool category attacks only one shard of it:

1. **People fragment.** Responders are summoned into Slack channels, Zoom bridges, Teams
   threads, several at once. Communication about a single incident splinters across
   surfaces that don't see each other.

2. **Investigations fragment.** Each responder starts digging with their own favorite
   tools, increasingly their own AI coding/ops agents (Claude Code, Codex, Cursor, a
   vendor copilot), in their own terminal, on their own screen share. Nobody sees anyone
   else's investigation. Findings are duplicated, contradicted, or lost; context lives in
   N private chat histories instead of one shared record.

   **This plane changed scale in 2026.** Daily AI-agent use among engineers went from 47.3%
   to 80.8% in twelve months, at a median of **5 agents per engineer** (mean 10.7), per
   Temporal (State of Development 2026, n=554, agent-builder sample). A six-person bridge
   can carry **30 to 60 private agent sessions** (derived: six responders times the median
   or mean), each capable of a confident wrong answer. 61% of engineers name hallucination
   as where agents fail them most, per Amplify Partners (The 2026 AI Engineering Report,
   2 Jul 2026). Fragmentation is now agent-scale, not human-scale, which is why G2b exists.
   (`MARKET_RESEARCH.md` §1.2.)

3. **Status fragments.** A manager logs in and needs to know where things stand. The only
   way to get it is to **break the investigators' context** (interrupt the people doing
   the work), and what they get back is a stale snapshot: current status, short-term
   remediation, long-term remediation. They then re-narrate that snapshot up the chain,
   where it goes stale again. Every layer of management repeats the interrupt tax.

4. **History fragments.** After the incident closes, the postmortem is **archaeology**: a
   manager excavates Slack scrollback, Zoom recordings, dashboard screenshots and personal
   AI transcripts, trying to reassemble a timeline of what was tried, by whom, and what
   happened.

5. **Memory fragments.** The context painfully assembled during one incident is not
   available to the next one. The next similar issue starts from zero, even when the
   organization has already solved it once.

## The goal, per fragmentation plane

Each plane of fragmentation maps to a standing product goal. A feature earns its place in
Landfall by collapsing one of these planes into the shared room; a feature that doesn't is
out of scope regardless of how impressive it is in isolation.

| # | Fragmentation plane | Goal | What ships it (today) |
|---|---|---|---|
| G1 | People / comms | One war room per incident is *the* place the incident is worked: chat and voice in a single thread, with existing channels (Slack/Teams/Zoom) bridged in rather than competed with. Today: updates go out to Slack and Teams; bridging in is roadmap. | War-room conversation spine (chat, mentions, replies, reactions, search) and a LiveKit voice room; realtime bus; outbound Slack (per-incident channel, in-place status mirror, one post per significant event, vote buttons back) and outbound Teams/Telegram notifications. Not yet: inbound chat from any channel, Zoom/Meet bridging, video. |
| G2 | Parallel investigations | Every investigation (human, central agent, or a responder's own AI tool) is **visible to the whole room as it happens**. Bring-your-own-agent is a first-class citizen: responders keep their favorite tools, and their findings/activity stream into the shared trail. | `landfall` CLI + MCP Edge Bridge (BYOA); `AgentActivity` widget; per-participant trail threading; Beacon, the room's AI agent, narrating in-thread |
| G2b | Trust in shared context | What one investigator (or their agent) claims does not silently become what everyone believes. Every finding or hypothesis is **staged and admitted** before it reaches other agents' context, with corroboration bars, agent confidence shown but not counted, and an audited admin override. | `libs/vetting` admission gate (modes on / shadow / off; `ADMISSION_GATE_ENABLED` defaults to true); shared-context governance (`specs/20260903-101046-…`) and main-context integrity (`specs/20260904-095747-…`) |
| G3 | Status | Status is a **live projection of the room, not an interrupt**. Anyone (a manager, an exec, a stakeholder) can see the current picture (status, hypothesis, short-term and long-term remediation, ETA) without breaking a single investigator's flow, and stakeholder comms are drafted from that projection, not re-narrated from memory. | Conversation-driven canvas; Status tab (severity, status, duration, on-call, findings feed, sent updates); templated stakeholder update behind the comms approval gate; the manager connector (remote MCP for Claude and ChatGPT: manager brief with a forwardable paragraph, open decisions, org history). Not yet: ETA and next-update, a viewer role in the web app, LLM-drafted comms, a HypothesisPanel. |
| G4 | Post-incident history | The timeline is **captured, not reconstructed**. Every message, finding, hypothesis, approval, action and canvas change is a structured, replayable, per-actor event as it happens, so the postmortem is a draft to edit, not a dig. The postmortem headline takes **admitted claims only**. | Event-sourced trail with per-actor attribution (chat, findings, votes, widgets, edge captures, voice segments); deterministic postmortem draft whose headline takes admitted claims only, with export to an artifact. Not yet: runbook capture, narrative generation (the 'Scribe' is a fold, not an agent). |
| G5 | Organizational memory | The context of past incidents **compounds**: the next incident starts with what the last one learned: similar-incident recall, captured runbooks, org-level memory the agents query before and during investigation. Memory takes **admitted claims only**, so the second brain never remembers something the room rejected. | Org memory (Grandbo, the context lake, `libs/org-memory`): facts proposed at resolution and written only after a human accepts; related-incident surfacing at run start; served in `get_brief` and the manager connector. Not yet: runbook reuse. |

## Explicit non-goals

- **Not an autonomous AI SRE.** Landfall does not aim to remediate incidents unattended.
  Agents suggest; humans apply outside Landfall (Landfall never approves or runs a change; this is the product stance, not a beta limitation).
  "The AI found and fixed it alone" is not our benchmark; "the room converged faster and
  nobody had to be interrupted for status" is.
- **Not another monitoring/observability tool.** Landfall does not collect, store, or
  re-sell telemetry. It sits *above* the customer's existing observability, paging and
  comms stack and aggregates through them (two-way MCP adapters, signal catalog).
- **Not a replacement for responders' preferred tools.** The bet is the opposite:
  responders will always have favorite tools, including their own AI agents. Landfall wins
  by making those tools *visible participants* in one room, not by demanding a switch.
- **Not a general-purpose team context layer.** Dust ($40M Series B), SageOx ($15M seed)
  and Glen (YC 2026) are building shared context for AI-native teams *asynchronously and
  project-scoped*, making tomorrow's agent smarter about yesterday. Landfall's unit is a
  bounded, high-stakes, live event. **They serve the project; we serve the emergency.** A
  feature that only makes sense for everyday knowledge work is out of scope even though it
  would fit the same sentence. **Correction, 2026-09-07:** "they serve the project, we serve the
  emergency" no longer covers the whole field. Microsoft's **Shared Agent Context** is framed around
  incidents explicitly: a real-time MCP channel between agents plus a shared memory layer written
  into PagerDuty, GitHub and ServiceNow. Glean now publishes incident-response positioning too.
  Neither puts many humans and their own harnesses in one room, and neither vets what enters shared
  context, so G2 and G2b still hold; the *asynchronous versus live* half of this non-goal does not.
  See `MARKET_RESEARCH.md` section 8.
- **Not a static dashboard product.** The canvas is an output of the conversation:
  incident-specific, prompt-reshapeable, versioned into the trail. Pre-templated dashboards
  are the status quo being replaced.

## How we know it's working (success signals)

- **Cost of coordination, reported:** the VOID's 2021 report (via InfoQ, June 2022)
  recommends the industry stop reporting MTT* and report *cost of coordination* instead: how
  many people, how many teams, at what org levels. No incumbent produces that number today,
  because none of them sees every investigator's work. Landfall produces it as a by-product of its trail (responders
  engaged, duplicate hypotheses avoided, status served without an interrupt, claims admitted
  vs rejected). **This is the headline metric.**
- **Interrupt tax → zero:** stakeholders self-serve status; investigators report fewer
  "what's the status?" interruptions per incident.
- **One room, not N surfaces:** the share of incident communication and investigation
  activity that lands in (or is bridged into) the war room approaches 100%.
- **Postmortem in minutes:** time from incident close to a review-ready postmortem draft
  drops from days of archaeology to minutes of editing.
- **Memory compounds:** measurable reuse: similar-incident recall consulted during new
  incidents, captured runbooks re-executed, repeat incidents resolved faster than their
  first occurrence.
- Classic MTTA/MTTR improvements follow *from* the above; they are the outcome, not the
  pitch.

## Relationship to other documents

- `PRODUCT_PLAN.md`: the July 2026 product spec (architecture, feature catalog, roadmap),
  kept as a historical record with a "Read this first" note at its top. Every feature there
  should trace to a G1–G5 goal here.
- `COMPETITIVE_LANDSCAPE.md`: market reference; competitors are largely per-plane point
  solutions (paging, retro tooling, AI investigation copilots), which is exactly the
  fragmentation this file names. Its July body is superseded by its 2026-09-05 update: the
  2026-07-21 snapshot is stale on two points, incident.io shipped an official remote MCP
  server in March 2026 and Rootly an open-source one, so "your harness can reach the
  incident record" is no longer unique. What remains unique is G2 plus G2b: *many*
  responders' harnesses sharing *one vetted* context.
- `MARKET_RESEARCH.md` (2026-09-05, extended 2026-09-07 with a competitor teardown of Dust,
  SageOx, Glen, Glean and Microsoft Shared Agent Context): the collaboration-layer read that
  sizes the real category, shared context for humans and their agents, rather than the AI SRE
  category Landfall is not in.
- `ICP_AND_DESIGN_PARTNERS.md`: who the buyer is, the qualification script, and where the first
  design partners come from.
- `PITCH.md` / `PITCH_SHORT.md` / investor one-pagers: external tellings of this story;
  they must stay aligned with the framing in this file (aggregation of incident
  fragmentation, not AI-SRE). Together with this file they are the only documents that
  marketing, docs and investor copy are written from.
