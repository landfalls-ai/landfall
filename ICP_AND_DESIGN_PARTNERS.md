# ICP and Design Partners — who Landfall is for, and who to sign first

*Research pass: 2026-09-07. Companion to `MARKET_RESEARCH.md` (the market) and
`PROJECT_GOALS.md` (the why). This file is the "who".*

> `MARKET_RESEARCH.md` §7.5 says to qualify design partners on **agent density** rather than
> company size, and stops there. It never says who that is, what to ask them, or where to find
> them. That is what this file is for.

---

## TL;DR

1. **Agent density and coordination pain move in opposite directions with company size.** Agent
   intensity is highest in the smallest engineering orgs and decays as they grow; bridge size,
   the manager interrupt tax and postmortem archaeology all grow. Qualifying on density alone
   walks you into companies with no coordination problem.
2. **The ICP is the overlap band, and it is narrow:** roughly **80–600 engineers**, cloud-native,
   already paying for incident tooling, where a SEV-1 pulls 5–10 people and agent use is daily.
3. **Two buyers, not one.** The champion is an incident commander or staff SRE who feels the
   interrupt tax. The budget owner is the engineering or reliability leader who already signs a
   $15–50k incident tooling renewal. The blocker is security review, and the gate is the answer
   to it — sell it there, not only in the pitch.
4. **Disqualify on bridge size before agent count.** One responder with ten agents is a demo.
   Six responders with two agents each is a customer.
5. **Do not lead SOC.** The security room is real and the pain is worse, but the sales cycle and
   evidentiary requirements are wrong for a pre-seed design partner. Keep it as expansion,
   qualify one SOC partner late, and stop claiming it in the same breath as engineering.
6. **The realistic first three come from the operator's own network,** not from a cold list. Glen
   — the closest comparable at the same stage — has six design partners and every one is a small
   AI-native startup. That is what says yes at this stage; plan for it rather than around it.

---

## 1. The tension nobody has named yet

`MARKET_RESEARCH.md` §1.2 establishes agent density. It does not check how density is
distributed, and the distribution is the problem.

**Agent intensity falls as engineering orgs grow.**

| Segment | Signal |
|---|---|
| Under 50 developers | ~80% at weekly-or-higher AI usage; Claude Code preferred (~75% at the smallest) |
| 50–200 developers | Just over 70% weekly-or-higher |
| Large enterprise | Lower intensity, GitHub Copilot as the default; procurement friction, security review and heterogeneous tooling all cited as the cause |

**Coordination pain rises as they grow.**

| Segment | Signal |
|---|---|
| Small teams | The whole team is on the bridge; everyone already knows what everyone is doing |
| Mid-size | Multiple service owners, a manager who was not in the room, a real postmortem obligation |
| Fortune 500 cloud-native | SEV0–1 bridges span **6–20+ functional owners** |

There is a genuine tension in the enterprise data worth stating plainly rather than smoothing
over: **breadth and intensity point different ways.** Anthropic's 2026 report has enterprises
*ahead* on deploying agents for production code (91% vs 83% for SMBs), while the developer
surveys have per-engineer usage frequency *highest* in the smallest companies. Both can be true —
enterprises deploy agents more widely and each engineer leans on them less hard. For our purposes
the per-engineer number is the one that matters, because the thing that fragments a room is how
many private sessions each responder is running, not how many agents the company has procured.

**The consequence for qualification.** "How many agents does a responder run?" is necessary and
not sufficient. A twelve-engineer startup will score brilliantly on it and have nothing for
Landfall to collapse: there is no manager to interrupt, no second team to duplicate work, and the
postmortem is a Slack thread everyone already read. Ask the density question second.

---

## 2. The ICP

**Engineering organisation of roughly 80–600 engineers, cloud-native, already paying for incident
tooling, where a SEV-1 pulls five or more people from more than one team and daily agent use is
the norm.**

Why the band:

- **Below ~80 engineers**, G3 (status fragments) and G4 (history fragments) barely exist. The
  room is small enough to coordinate itself. Landfall is admired and not needed.
- **Above ~600**, three things go wrong at once: agent intensity per responder starts decaying,
  security review becomes a multi-month gate a pre-seed vendor cannot clear, and the incident
  process is already owned by an incumbent with a renewal cycle. Winnable later, not first.

Additional shape:

- **Cloud-native and multi-service.** Fragmentation of investigation requires more than one
  system to investigate.
- **Already buying incident tooling** — incident.io, Rootly, FireHydrant or PagerDuty. This is a
  qualifier, not a disqualifier: it proves budget, proves the pain is recognised, and gives a
  concrete comparison for the $45 seat (see `MARKET_RESEARCH.md` update block — a mature
  incident.io Pro plus on-call contract is already $45/user/month).
- **A Slack or Teams culture with a Zoom or Meet bridge for SEV-1s.** G1's split-brain has to be
  present.
- **A postmortem obligation somebody actually performs.** Where nobody writes postmortems, G4 and
  G5 are unsellable.

---

## 3. Who to talk to

| Role | What they are | What moves them | What to say |
|---|---|---|---|
| **Champion** — incident commander, staff/principal SRE, on-call lead | Runs the bridge, gets interrupted for status, writes the postmortem | The interrupt tax and the archaeology, felt personally | "Nobody has to break your focus to get status, and the postmortem is a draft, not a dig." |
| **Budget owner** — VP Engineering, Director of Reliability/Platform, Head of SRE | Signs the incident tooling renewal; answers for outage cost upward | A number they can report. **Cost of coordination** (`MARKET_RESEARCH.md` §5) is the one their own industry's research asked for and nobody supplies | "You can finally report how many people an incident actually cost you." |
| **Blocker** — security and procurement | Agent output entering shared context is new attack surface to them, and correctly so | Evidence that nothing unvetted propagates | The admission gate, the audited override with a required reason, the credential proxy. **This is the gate's second job and the pitch keeps forgetting it.** |
| **Beneficiary** — engineering manager, service owner, exec on the escalation | Currently the source of the interrupt | Self-serve live status without joining the bridge | Read-only room access. Cheap to demo, and it is the buyer's boss. |

The gate is a security-review asset, not only a differentiator. `MARKET_RESEARCH.md` §7.2 says
lead with it; this adds that it should be *repeated* to a different person for a different reason.

---

## 4. The qualification script

Six questions, in this order. The order matters — the first two disqualify fastest.

1. **"Walk me through your last SEV-1. Who ended up in the room?"**
   Looking for: **five or more people, from more than one team.** Fewer than four, or all from
   one team — disqualify. No amount of agent density fixes a room that does not fragment.
2. **"While that was happening, how many times did someone ask for a status update?"**
   Looking for: an eye-roll, and a number greater than two. This is G3, and it is the fastest
   test of whether the pain is felt rather than agreed with.
3. **"During that incident, how many of the responders were also asking an AI agent — Claude
   Code, Cursor, Codex, a vendor copilot?"**
   Looking for: most of them, unprompted. **Five or more agents per responder means the pain is
   present today; one means a demo they will admire and not buy** (`MARKET_RESEARCH.md` §7.5).
4. **"Did two people end up chasing the same theory without knowing it? Did anything an agent
   said turn out to be confidently wrong?"**
   Looking for: a specific story. This is the gate's qualifying question, and a real anecdote
   here is the strongest buying signal in the script. 61% of engineers name hallucination as the
   top agent failure — most people have this story and have never been asked for it.
5. **"How long after it closed did the postmortem take, and where did you dig for it?"**
   Looking for: days, and the words Slack, Zoom recording, screenshots. Anyone who says the
   transcripts were gone is describing G4 for you.
6. **"What are you paying for incident tooling today?"**
   Establishes budget and gives you the $45 comparison directly.

**Hard disqualifiers.** A single-team bridge. No postmortem practice. An agents-are-banned policy.
A security review that starts at three months — real, and it does not make them a bad customer,
only a bad *design partner*.

---

## 5. Where to find them

Ranked by realistic yield at pre-seed, not by size of audience.

1. **The operator's own network, and second-degree introductions from it.** This is not a
   fallback. Every question in §4 requires a candid answer about a bad day, which nobody gives a
   stranger. Glen — same stage, same category — shows six design partners, all small AI-native
   startups, all plausibly network-sourced. Expect the same shape.
2. **SREcon.** SREcon26 EMEA and SREcon26 Americas (March, Seattle) both run discussion tracks,
   AMAs and unconference sessions where §4's questions are the normal register of conversation.
   The unconference in particular is a legitimate way to run the script on twenty people in an
   hour. Laura Maguire's cost-of-coordination work is SREcon canon, which makes our headline
   metric a native argument rather than a vendor pitch.
3. **SRE and incident-response practitioner communities** — the public SRE Slack, incident-review
   and resilience-engineering circles. Read-only for a while; these communities eject vendors who
   arrive selling.
4. **The open-source Edge Bridge / `landfall` CLI as top-of-funnel.** The one channel that
   compounds. Somebody installing it to get their own agent into a room is a self-qualified lead
   on question 3, and the install is a smaller ask than a pilot. `sageox/ox` (MIT, 51 stars)
   shows what this channel yields at seed stage — real, slow, and not a substitute for §5.1.
5. **Companies that publicly disclose agent fleets.** Cisco's rollout to ~90,000 employees by
   July 2026 is the visible end of this. Right density, wrong stage for us — file under expansion.

**On a named target list.** One is not included here on purpose. Company size, stack and tooling
can be sourced from public data, but §4's questions 1, 2, 4 and 5 cannot — and those are the ones
that decide whether a company is an ICP fit. A list built only from the public half would be a
list of companies that look right, which is the failure mode this section exists to avoid. Run
§4 against your network first; a cold list is worth building once three conversations have told
you which of the six questions actually predicts a yes.

---

## 6. What to offer, and what to ask for

**Default the gate to Report-only.** `MARKET_RESEARCH.md` §6 identifies enforcement mid-SEV-1 as
the risk most likely to kill the product, and prescribes report-only as the pilot default with
enforcement earned after the first clean postmortem. That is a pilot design decision, so it
belongs in the design-partner offer explicitly: the room is never slower in week one, and the
gate proves its value on the postmortem before it is allowed to interrupt anyone.

**Ask for, in order of what actually costs them something:**

1. Two real incidents run in Landfall — not a simulation. Everything else is opinion.
2. Their first cost-of-coordination report, and permission to use the shape of it (not their
   numbers) publicly.
3. One postmortem produced from the trail, compared against how long the last one took.
4. Named reference after 90 days.

**Give:** free through the pilot, priced at the $45 responder seat afterward with the pilot period
credited; direct access to the operator; and their integrations built on request, which at this
stage is a real advantage over Dust and Glean and worth saying out loud.

**The single number to instrument from day one** is `MARKET_RESEARCH.md` §5's cost of
coordination — responders engaged, duplicate hypotheses avoided, status requests served without
an interrupt, claims admitted versus rejected. It is the metric, the differentiator and the
design-partner deliverable at the same time.

---

## 7. On leading with SOC

`PITCH.md` and `PITCH_SHORT.md` both target "on-call engineering, NOC and SOC teams" together.
The pain is genuinely worse there — analysts face on the order of 4,500 alerts a day, most go
uninvestigated, and burnout is widespread — and agentic SOC tooling is arriving fast enough that
the shared-context problem will land there too.

**It is still the wrong beachhead for design partners.** A security incident carries evidentiary
and chain-of-custody expectations, a different buyer, a longer procurement path, and a strong
prior against a pre-seed vendor touching incident data. Trying to serve both rooms at once also
weakens the qualification script: §4's questions assume a service-owner bridge.

**Recommendation.** Keep SOC in the vision and in the product architecture — the room genuinely
is the same room. Take it out of the *design-partner* definition. Qualify one security partner
only after two engineering partners have run real incidents. The pitch can keep the sentence; the
target list should not.

---

## 8. Open questions this pass could not answer

- **No public data on agents-per-responder *during an incident*,** as opposed to during ordinary
  development. Question 3 in §4 is the instrument for collecting it, and the answer is worth
  publishing — it would be the first number of its kind and the sharpest possible version of
  `MARKET_RESEARCH.md` §1.2.
- **The 80–600 engineer band is inferred**, from adoption-by-size data on one side and bridge-size
  data on the other. No source measures both in the same population. Treat the band as a starting
  hypothesis to be corrected by the first ten conversations, not a finding.
- **Willingness to pay is untested at $45.** Every figure in the pricing case is a comparable, not
  a quote from a buyer. The design-partner conversations are where that gets tested.
