# Landfall One-Pager, Revised Copy (post-panel)

*Synthesized from the five-reviewer panel (`pitch/VC_PANEL_REVIEW.md`), then corrected by
the operator (2026-08-28): every war room has live voice conversation built in alongside
the chat interface, investigations branch into sub-investigations with dedicated
dashboards, and responders can upload artifacts into the room. Section order is the
recommended page order. `[brackets]` mark numbers only the founder can supply; the panel
was unanimous that the AI-adoption figure and a price point are worth adding before
sending. Everything else is ready-to-paste copy.*

*Style rule for the final pager: no em dashes, no arrows, no decorative symbols. Plain
punctuation only, so the copy reads as written by a person.*

---

## Masthead

**LANDFALL** (Pre-seed brief)

**Tagline:** An incident scatters your team across five surfaces and five AI agents.
Landfall pulls the whole response into one live war room.

---

## THE PROBLEM

### One incident. Five investigations. Nobody sees the other four.

**AI didn't fix incident fragmentation. It multiplied it.** *(promoted from body copy to
the deck slot, the panel's unanimous "this is the headline" line)*

An alert fires and the response shatters: a Slack channel, a Zoom bridge, and five
responders each opening the AI they already work in, whether that is Claude Code, Cursor,
or Copilot. Each one investigates in a private session nobody else can see, and what it
learns is shared by paste, screenshot, and DM. Two responders chase the same hypothesis
without knowing it, and the five-minute check that would have ended it goes unrun because
everyone assumed someone else ran it.

Every manager who needs status has to break an investigator's focus to get it: impact,
short-term fix, long-term fix, ETA. They relay a snapshot upward that was already stale
when they got it, and every layer of management pays that tax again, twenty minutes later.

Afterward the postmortem is archaeology: Slack scrollback, a Zoom recording nobody
watches, undated screenshots, and the reasoning that mattered locked in five private AI
transcripts that closed when five laptops closed.

And none of it carries. The next time the same thing breaks, the room starts from zero.

> **Pull-quote (promoted from the validation box):** At a global-scale tech company, the
> highest-severity outage of the quarter took the company down for hours, and the
> postmortem couldn't reconstruct what had fixed it.

---

## THE SOLUTION

One war room per incident, where every human and every AI agent works in the open. Talk or
type: every room has a live voice conversation built in alongside the chat thread, and
both feed the same timeline. Every responder brings the agent they already use, and
Landfall keeps every finding synchronized into that one shared, live timeline instead of
locked inside a private session. When a lead needs deeper digging, it branches into a
sub-investigation with its own dedicated dashboard that still shares the same context, and
responders upload artifacts (logs, configs, screenshots) straight into the room, so
evidence lives in the incident instead of in DMs. **Detection tools find the issue;
Landfall keeps everyone, human and agent, working from the same synchronized context while
they resolve it.** It never changes production itself: agents propose, a permitted human
executes. When the incident closes, that timeline becomes the postmortem and the org's
incident memory. The room opens itself from the alert you already have, join links land in
Slack, and briefs post back to the channel, so responders never have to remember a new tool
in the middle of an outage.

### The four pillars (reordered: differentiation first, demo-ware last)

**BRING YOUR OWN AGENT.** One open-source connector wires each responder's own AI (Claude
Code, Cursor, Copilot and three more) into the room. Their findings land in the shared,
queryable trail; your code and credentials never leave your machine. Nobody changes tools.

**STATUS WITHOUT THE INTERRUPT.** Managers and execs read the live picture straight from
the room: impact, current hypothesis, short-term and long-term fix, ETA. Stakeholder
briefs draft themselves from a deterministic projection of the timeline, with no language
model in that path, so it cannot invent a number. Nobody's flow gets broken to produce it,
and the timeline compiles itself into the postmortem draft.

**GENERATIVE CANVAS.** The diagnosis agent investigates out loud and materializes the
incident's dashboard from the signals this incident actually touches: widgets generated,
compiled, and run in a sandbox against read-only proxied credentials. Each
sub-investigation gets its own dedicated dashboard. A renamed metric or a new log shape
breaks nothing, and you can pin the dashboards you already know beside it.

**INCIDENT MEMORY** *(renamed from "The Context Lake").* A finding enters shared context
only when distinct actors back it and at least one is human: an agent quorum can never
outvote the humans. What's admitted is kept in your tenant (we never copy or store your
telemetry), and the next crew starts where the last one finished, not from zero.

*(Human-in-the-loop folds into the solution paragraph and proof block: "never touches
production" plus "every action audited and human-approved". It no longer spends a quarter
of the solution real estate on table-stakes language.)*

---

## WHY NOW

In eighteen months the median responder went from no AI agent to one of their own.
[X]M developers now work in Claude Code, Cursor, or Copilot daily. Five agents now show up
to every incident, and none of them can see the other four. The AI SREs are funded and
shipping (Resolve.ai at a $1B valuation, Datadog's Bits AI), and they hand off the first
context. **The resolution that follows is what nobody owns.**

---

## WHO IT'S FOR

**Buys:** the VP Engineering or Head of SRE who pays the status tax and owns the
postmortem. **Uses:** SREs, on-call engineers, and incident commanders, plus the AI agents
they already bring. **Lands:** freemium, with the first responders, via an open-source connector.
*(SOC/security-IR claim cut per panel: different buyer, different compliance surface.
Reintroduce when a security design partner exists; the engine supports it with its own
crew and need-to-know access, per PRODUCT_PLAN §4.7.)*

---

## COMPETITION & MOAT

incident.io and Rootly own today's Slack-channel room, where an AI is one more solo
investigator. A chat stream can't hold what resolution needs as shared state: a live
canvas, findings the room corroborates or contests, a timeline every agent can query. And
the deeper problem is structural: **every incumbent ships its own investigation agent
(Datadog's Bits, incident.io's, Rootly's), so none of them can be neutral about the agent
a responder actually brings.** Landfall is observability-agnostic and agent-agnostic by
design. That neutrality is the product, and copying it means cannibalizing their own
agent. The moat compounds: every closed incident feeds the org's incident memory, exactly
what that failed postmortem was missing.

---

## MARKET

Bottom-up: ~[N]k engineers carry a pager at companies with 200+ engineers; at
$[P]/responder/month that is $[NxPx12]/yr of directly addressable seats today, expanding
with AI-agent adoption rather than telemetry volume. Category comp: ~$4.5B
incident-management software. **We price the room, not the data.** *(Dropped: "inside
~$19B AIOps". It filed the company in the category it explicitly isn't in.)*

---

## BUSINESS MODEL

Priced per responder. **Freemium** up to a seat and incident threshold [X seats /
Y incidents: founder to set]. **Premium** unlocks the security tier: SSO/SCIM, RBAC,
audit. **Enterprise** adds self-hosted deployment. **Land:** open-source connector, no
procurement. **Expand:** the first shared incident pulls in the rest of the on-call
rotation. **Retain:** the incident memory only exists where the incidents ran, so
switching cost compounds with every closed incident.

---

## PROOF *(merged Traction + Field Validation + platform facts; this is the boxed block)*

Two design-partner conversations active, two more queued. Live today: a real war room with
voice and chat in one thread, where the diagnosis agent and responders' own agents
investigate one incident in shared context against connected AWS and observability
accounts, read-only, with the timeline captured as it happens. Shipped: multi-tenant
(Postgres row-level security), SSO/SCIM, RBAC, hash-chained audit trail, realtime rooms,
billing, and every agent action audited and human-approved. SOC 2 [state it plainly: in
progress / targeted Qn / not started].

**Field validation:** The incident-response team at a global-scale tech company confirmed
the pain and is attempting an internal build, a spend only their scale affords. Every team
below that scale has the same problem and no build option.

---

## TEAM

Jonathan Pick. Architected a regulated fintech's multi-region AWS footprint and built its
NOC and SOC: SIEM, incident management, escalation, runbooks. Took the company through EY
and BDO audits. A decade on call.

---

## THE ASK

Raising **$2M pre-seed** [instrument: SAFE, $Xm cap, $Z committed / lead open], 24 months
of runway to four design partners in production, first paid teams, and $[Y] ARR, with the
target that **the share of incident work happening inside the room passes 80% at every
design partner.**

---
---

# Change log vs. the current one-pager

| # | Change | Panel rationale |
|---|---|---|
| 1 | Headline "Five agents. Zero shared context." replaced with "One incident. Five investigations. Nobody sees the other four.", and "AI didn't fix incident fragmentation. It multiplied it." promoted to the deck slot | Protagonist is the org's response, not agents; kills the AI-infra/AI-SRE first read |
| 2 | Problem rebuilt as five escalating planes, each with its own sentence (including the missing fifth: memory) | The five-plane thesis was compressed into clauses; the buyer's pains were buried |
| 3 | Added pillar: Status without the interrupt (replaces Human-in-the-loop's box) | G3 was a named problem with zero product on the page; it is the cheapest proof Landfall isn't an AI SRE, and the no-LLM brief is a free anti-hallucination claim |
| 4 | Restored: "We don't race the AI SREs on detection", "never touch production", "timeline compiles itself into the postmortem", "Two design-partner conversations active" | The compression pass cut exactly the anti-category disambiguators and the only countable commercial signal |
| 5 | Solution lede demotes Beacon from protagonist to participant; the proper noun is dropped | Matches PROJECT_GOALS ("the product is the room"); a named internal component buys nothing at screening stage |
| 6 | Both uses of "harness" eliminated | AI-lab vocabulary, not on-call vocabulary; the page's clearest credibility tell |
| 7 | "The Context Lake" renamed "Incident Memory"; "corroborated" given its mechanism (distinct actors, at least one human, agents can't outvote humans) | "Lake" implies telemetry storage, colliding with the non-goal for exactly the regulated buyer courted; passive "corroborated" undersold the codebase's most novel primitive |
| 8 | Competition: the "you can't retrofit" absolute replaced with the neutrality/incentive moat, with Datadog named and answered | Difficulty claims get rebutted; incentive claims don't. Datadog was cited as tailwind and never answered as the threat |
| 9 | "Enterprise-ready from day one" replaced with the specific shipped list plus an honest SOC 2 status; "billing" dropped from the enterprise list | The one falsifiable claim on the page (README: live-IdP SSO not yet exercised); candor from an audit-scarred founder is worth more |
| 10 | "Nothing pre-built" replaced with "renamed metric breaks nothing" plus "pin the dashboards you already know" | Restores the payoff and defuses the practitioner's familiarity-at-3am objection |
| 11 | SOC line "an outage or a breach: the room is the same" cut | Pre-seed scope creep into a different buyer, and substantively wrong to a security buyer as stated |
| 12 | Who-it's-for split into Buys / Uses / Lands | The economic buyer was a trailing clause; ICP now matches the extended brief |
| 13 | Market reframed bottom-up; the AIOps nesting dropped | AIOps is the category the company says it isn't in; the AI-adoption figure is the missing most-important number |
| 14 | Business model: unit price plus land/expand/convert/retain | "Self-serve" plus "bought by leadership" was self-contradictory with the reconciling word cut |
| 15 | Proof leads with the room (voice and chat, multi-agent, shared context, captured timeline), then the platform | The old traction line proved the AI-SRE product, not this one |
| 16 | Field validation: severity, stakes and timing restored; the internal build reframed as budgeted market pull with its reason | The three details that made the anecdote credible were all cut |
| 17 | Ask completed: instrument, cap, committed, ARR target plus the thesis-native 80%-in-the-room metric | Stage-incomplete; the metric is one only this thesis can produce |
| 18 | Orphaned "TODAY / WITH LANDFALL" captions: restore the brief's before/after visual into the dead top-right column, or cut the captions | Captions without their image read as a production error; the visual is the thesis in one glance |
| 19 | "Led audits with EY and BDO" replaced with "Took the company through EY and BDO audits" | Ambiguous as written (could read as having worked for a Big Four firm) |
| 20 | Operator correction (2026-08-28): the lede now claims what the product actually has: built-in voice conversation plus chat in every room, sub-investigations with dedicated dashboards, artifact upload into the room. Zoom stays named only as the thing bridged in | Corrects the panel's assumption that live conversation was roadmap; sub-investigations and artifact upload also directly answer the "paste, screenshot, and DM" pain named in the problem |
| 21 | All em dashes, arrows and decorative symbols removed from the pager copy | Operator style rule: the page must read as human-written; AI-typical typography undermines that |
| 22 | Operator corrections (2026-08-28, round 2): pricing restated as freemium up to a seat/incident threshold, Premium security tier (SSO/SCIM, RBAC, audit), Enterprise self-hosted; the compressed "we don't race the AI SREs on detection / never touch production / nothing new to open at 3am" sentence rewritten in plain language (detection tools find the issue, Landfall is where the team resolves it, it never changes production itself, the room opens from the existing alert) | The founder found the compressed sentence unclear; if the founder stumbles, a skimming VC will too. Pricing now matches the actual model instead of an inferred one |
| 23 | Operator correction (2026-08-30): "Landfall is where the team resolves it" replaced with "Landfall keeps everyone, human and agent, working from the same synchronized context while they resolve it"; added that the timeline becomes the postmortem and incident memory when the incident closes | Resolution is not the product; execution stays in the responder's own tools after human approval. The product is synchronizing every investigator's context, human and agent, into one live timeline, which is also what becomes the postmortem and the org's second brain. The old line let a reader believe Landfall performs resolution itself |

## Extended-brief fixes (before it travels)

- "shared chat and video" should read "shared chat and voice" (voice conversation is live
  in every room today; claim "video" only when a real video bridge ships).
- "Full story on page 2" needs the actual bio inlined (the brief is a single page; the
  pointer dangles).
- Label it "Pre-seed brief" to match; make the positioning sentence identical to the
  one-pager's; standardize on "connector" (not "CLI") in both docs.
- TAM/SAM labels are inverted (SAM is a slice of TAM, not a neighboring category); moot if
  the bottom-up market frame is adopted in both.
- Apply the same style rule: no em dashes or decorative symbols in the brief either.
