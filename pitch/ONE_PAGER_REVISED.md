# Landfall One-Pager — Revised Copy (post-panel)

*Synthesized from the five-reviewer panel (`pitch/VC_PANEL_REVIEW.md`). Section order is
the recommended page order. `[brackets]` mark numbers only the founder can supply — the
panel was unanimous that the AI-adoption figure and a price point are worth adding before
sending. Everything else is ready-to-paste copy.*

---

## Masthead

**LANDFALL** · Pre-seed brief

**Tagline:** An incident scatters your team across five surfaces and five AI agents.
Landfall pulls the whole response into one live war room.

---

## THE PROBLEM

### One incident. Five investigations. Nobody sees the other four.

**AI didn't fix incident fragmentation. It multiplied it.** *(promoted from body copy to
the deck slot — the panel's unanimous "this is the headline" line)*

An alert fires and the response shatters: a Slack channel, a Zoom bridge, and five
responders each opening the AI they already work in — Claude Code, Cursor, Copilot. Each
one investigates in a private session nobody else can see, and what it learns is shared by
paste, screenshot, and DM. Two responders chase the same hypothesis without knowing it,
and the five-minute check that would have ended it goes unrun because everyone assumed
someone else ran it.

Every manager who needs status has to break an investigator's focus to get it — impact,
short-term fix, long-term fix, ETA — then relays a snapshot upward that was already stale
when they got it. Every layer of management pays that tax again, twenty minutes later.

Afterward the postmortem is archaeology: Slack scrollback, a Zoom recording nobody
watches, undated screenshots — and the reasoning that mattered, locked in five private AI
transcripts that closed when five laptops closed.

And none of it carries. The next time the same thing breaks, the room starts from zero.

> **Pull-quote (promoted from the validation box):** At a global-scale tech company, the
> highest-severity outage of the quarter took the company down for hours — and the
> postmortem couldn't reconstruct what had fixed it.

---

## THE SOLUTION

One war room per incident, where every human and every AI agent works in the open. Every
responder brings the agent they already use; Landfall makes all of them visible in one
live context. **We don't race the AI SREs on detection, and we never touch production** —
whatever finds the issue, the resolution after the handoff happens here. The room opens
from the alert you already have: join links land in Slack, the Zoom bridge stays bridged,
briefs post back to the channel. **Nothing new to open at 3am.**

### The four pillars (reordered: differentiation first, demo-ware last)

**BRING YOUR OWN AGENT** — One open-source connector wires each responder's own AI —
Claude Code, Cursor, Copilot and three more — into the room. Their findings land in the
shared, queryable trail; your code and credentials never leave your machine. Nobody
changes tools.

**STATUS WITHOUT THE INTERRUPT** — Managers and execs read the live picture straight from
the room: impact, current hypothesis, short-term and long-term fix, ETA. Stakeholder
briefs draft themselves from it — a deterministic projection of the timeline, no language
model in that path, so it cannot invent a number. Nobody's flow gets broken to produce it,
and the timeline compiles itself into the postmortem draft.

**GENERATIVE CANVAS** — The diagnosis agent investigates out loud and materializes the
incident's dashboard from the signals this incident actually touches: widgets generated,
compiled, and run in a sandbox against read-only proxied credentials. A renamed metric or
a new log shape breaks nothing — and you can pin the dashboards you already know beside
it.

**INCIDENT MEMORY** *(renamed from "The Context Lake")* — A finding enters shared context
only when distinct actors back it and at least one is human: an agent quorum can never
outvote the humans. What's admitted is kept in your tenant — we never copy or store your
telemetry — and the next crew starts where the last one finished, not from zero.

*(Human-in-the-loop folds into the solution paragraph and proof block — "never touches
production" + "every action audited and human-approved" — rather than spending a quarter
of the solution real estate on table-stakes language.)*

---

## WHY NOW

In eighteen months the median responder went from no AI agent to one of their own —
[X]M developers now work in Claude Code, Cursor, or Copilot daily. Five agents now show up
to every incident, and none of them can see the other four. The AI SREs are funded and
shipping — Resolve.ai at a $1B valuation, Datadog's Bits AI — and they hand off the first
context. **The resolution that follows is what nobody owns.**

---

## WHO IT'S FOR

**Buys:** the VP Engineering or Head of SRE who pays the status tax and owns the
postmortem. **Uses:** SREs, on-call engineers, and incident commanders — and the AI agents
they already bring. **Lands:** free, with one responder, via an open-source connector.
*(SOC/security-IR claim cut per panel: different buyer, different compliance surface;
reintroduce when a security design partner exists — the engine supports it with its own
crew and need-to-know access, per PRODUCT_PLAN §4.7.)*

---

## COMPETITION & MOAT

incident.io and Rootly own today's Slack-channel room, where an AI is one more solo
investigator. A chat stream can't hold what resolution needs as shared state: a live
canvas, findings the room corroborates or contests, a timeline every agent can query. And
the deeper problem is structural: **every incumbent ships its own investigation agent —
Datadog's Bits, incident.io's, Rootly's — so none of them can be neutral about the agent a
responder actually brings.** Landfall is observability-agnostic and agent-agnostic by
design; that neutrality is the product, and copying it means cannibalizing their own
agent. The moat compounds: every closed incident feeds the org's incident memory — exactly
what that failed postmortem was missing.

---

## MARKET

Bottom-up: ~[N]k engineers carry a pager at companies with 200+ engineers; at
$[P]/responder/month that is $[N×P×12]/yr of directly addressable seats today — expanding
with AI-agent adoption, not telemetry volume. Category comp: ~$4.5B incident-management
software. **We price the room, not the data.** *(Dropped: "inside ~$19B AIOps" — it filed
the company in the category it explicitly isn't in.)*

---

## BUSINESS MODEL

$[P] per responder / month. **Land:** open-source connector, free, one responder, no
procurement. **Expand:** the first shared incident pulls in the rest of the on-call
rotation. **Convert:** SSO/SCIM, RBAC and audit move it to an org annual plan.
**Retain:** the incident memory only exists where the incidents ran — switching cost
compounds with every closed incident.

---

## PROOF *(merged Traction + Field Validation + platform facts; this is the boxed block)*

Two design-partner conversations active, two more queued. Live today: a real war room
where the diagnosis agent and responders' own agents investigate one incident in shared
context, against connected AWS and observability accounts — read-only — with the timeline
captured as it happens. Shipped: multi-tenant (Postgres row-level security), SSO/SCIM,
RBAC, hash-chained audit trail, realtime rooms, billing — every agent action audited and
human-approved. SOC 2 [in progress / targeted Qn / not yet started — state it plainly].

**Field validation:** The incident-response team at a global-scale tech company confirmed
the pain and is attempting an internal build — a spend only their scale affords. Every
team below that scale has the same problem and no build option.

---

## TEAM

Jonathan Pick — Architected a regulated fintech's multi-region AWS footprint and built its
NOC and SOC: SIEM, incident management, escalation, runbooks. Took the company through EY
and BDO audits. A decade on call.

---

## THE ASK

Raising **$2M pre-seed** [instrument: SAFE, $Xm cap · $Z committed / lead open] ·
24 months of runway to four design partners in production, first paid teams, and
$[Y] ARR — with the target that **the share of incident work happening inside the room
passes 80% at every design partner.**

---
---

# Change log vs. the current one-pager

| # | Change | Panel rationale |
|---|---|---|
| 1 | Headline: "Five agents. Zero shared context." → "One incident. Five investigations. Nobody sees the other four." + promoted "AI didn't fix incident fragmentation. It multiplied it." to the deck | Protagonist is the org's response, not agents; kills the AI-infra/AI-SRE first read |
| 2 | Problem rebuilt as five escalating planes, each with its own sentence (incl. the missing fifth: memory) | The five-plane thesis was compressed into clauses; the buyer's pains were buried |
| 3 | Added pillar: **Status without the interrupt** (replaces Human-in-the-loop's box) | G3 was a named problem with zero product on the page — the cheapest proof Landfall isn't an AI SRE; the no-LLM brief is a free anti-hallucination claim |
| 4 | Restored: "We don't race the AI SREs on detection" / "never touch production" / "timeline compiles itself into the postmortem" / "Two design-partner conversations active" | The compression pass cut exactly the anti-category disambiguators and the only countable commercial signal |
| 5 | Solution lede demotes Beacon from protagonist to participant; proper noun dropped | Matches PROJECT_GOALS ("the product is the room"); a named internal component buys nothing at screening stage |
| 6 | "harness" (×2) eliminated | AI-lab vocabulary, not on-call vocabulary — the page's clearest credibility tell |
| 7 | "The Context Lake" → "Incident Memory"; "corroborated" given its mechanism (distinct actors, ≥1 human, agents can't outvote humans) | "Lake" implies telemetry storage — collides with the non-goal for exactly the regulated buyer courted; passive "corroborated" undersold the codebase's most novel primitive |
| 8 | Competition: "you can't retrofit" absolute → the neutrality/incentive moat, Datadog named and answered | Difficulty claims get rebutted; incentive claims don't. Datadog was cited as tailwind, never answered as the threat |
| 9 | "Enterprise-ready from day one" → specific shipped list + honest SOC 2 status; "billing" dropped from the enterprise list | The one falsifiable claim on the page (README: live-IdP SSO not yet exercised); candor from an audit-scarred founder is worth more |
| 10 | "Nothing pre-built" → "renamed metric breaks nothing" + "pin the dashboards you already know" | Restores the payoff, defuses the practitioner's familiarity-at-3am objection |
| 11 | SOC / "outage or a breach: the room is the same" cut | Pre-seed scope creep into a different buyer; also substantively wrong to a security buyer as stated |
| 12 | Who-it's-for split into Buys / Uses / Lands | The economic buyer was a trailing clause; ICP now matches the extended brief |
| 13 | Market reframed bottom-up; AIOps nesting dropped | AIOps is the category the company says it isn't in; the AI-adoption figure is the missing most-important number |
| 14 | Business model: unit price + land/expand/convert/retain | "Self-serve" + "bought by leadership" was self-contradictory with the reconciling word cut |
| 15 | Proof leads with the room (multi-agent, shared context, captured timeline), then the platform | The old traction line proved the AI-SRE product, not this one |
| 16 | Field validation: restored severity/stakes/timing; internal build reframed as budgeted pull with its reason | The three details that made the anecdote credible were all cut |
| 17 | Ask completed: instrument, cap, committed, ARR target + thesis-native 80%-in-the-room metric | Stage-incomplete; the metric is one only this thesis can produce |
| 18 | Orphaned "TODAY / WITH LANDFALL" captions: restore the brief's before/after visual into the dead top-right column, or cut the captions | Captions without their image read as a production error; the visual is the thesis in one glance |
| 19 | "Led audits with EY and BDO" → "Took the company through EY and BDO audits" | Ambiguous as written (could read as having worked for a Big Four firm) |

## Extended-brief fixes (before it travels)

- "shared chat and **video**" → "shared chat …, with voice transcribed straight into the
  timeline" (video is simulation-only in the codebase; restore the word when a real SFU
  adapter is wired).
- "Full story on page 2" → inline the bio (the brief is a single page; the pointer dangles).
- Label it "Pre-seed brief" to match; make the positioning sentence byte-identical with
  the one-pager's; standardize on "connector" (not "CLI") in both docs.
- TAM/SAM labels are inverted (SAM is a slice of TAM, not a neighboring category) — moot
  if the bottom-up market frame is adopted in both.
