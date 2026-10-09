# Landfall Investor Deck

*Text extraction of `pitch/artifacts/2026-09-28-investor-deck.html`, the snapshot of record. Same words, markdown layout; diagrams appear as their accessible descriptions. Regenerate with `python3 pitch/artifacts/extract_text.py`.*

## Slide 1 (Pre-seed, Tel Aviv, September 2026)

LANDFALL

### Landfall is the shared context layer for live incidents.

Incidents fragment across Slack, Teams, Zoom, DMs and every responder's favorite harness. Landfall is the one war room where every finding lands, vetted.

Contact: jhonny@landfalls.ai · landfalls.ai

## Slide 2 (The problem)

### An incident fragments along five lines, and shared context breaks with it

1. **Channels:** Slack, Teams, Zoom, DMs.

2. **Investigations:** private sessions in each responder's favorite harness (their coding agent); a pasted guess reads as fact.

3. **Status:** managers interrupt responders for stale snapshots.

4. **History:** postmortems are archaeology across closed laptops.

5. **Memory:** each incident starts from zero.

**About 8** people-hours per major incident at 250+ person companies (incident.io).

##### Field story

At a large Israeli company, one responder's change fixed production; the incident-response postmortem could not reconstruct it.

## Slide 3 (Why now)

### Three clocks started in twelve months; nobody owns the live incident's shared context

##### Developers brought their favorite harness

39%of professional developers use Claude Code at work, up from 18% in January (JetBrains, Aug 2026).

##### AI SRE tools go mainstream

85%of enterprises on AI SRE (site reliability engineering) tools by 2029, from under 5% in 2025 (Gartner).

##### Shared context got funded for async work

$55Minto shared context in May 2026 (Dust, SageOx), async and project-scoped.

## Slide 4 (The solution)

### Consolidation: one war room and one admitted context beside the channels people keep

Each responder's favorite harness joins the war room over MCP, the standard a coding agent uses to call outside tools. Every finding is staged; only admitted findings reach other agents and Grandbo, the context lake. Responders stay in their harness; the incident commander works in the room.

*Diagram:* Before: three channels and three private harness sessions with no connections between them. After: the harnesses feed one war room through the admission gate, where every finding is staged; the room posts approved updates back to Slack and Teams today; Slack messages enter the room's timeline only, attributed and outside the shared context, by Jan 2027; the Zoom bridge is unchanged beside the room.

## Slide 5 (How it works)

### What enters the shared context: agents vote too, humans carry more weight

*Diagram:* Findings from any source, a responder's harness, Beacon, any agent you run over MCP, or a person, are staged. Distinct voices corroborate them: agents vote too, and humans carry more weight. Admitted findings become the shared context, and only admitted context reaches every agent's brief, the manager brief, the postmortem headline and Grandbo. Removal: the author's retraction, or two voices including a human; a human override always wins.

- An agent's vote, a corroboration or a contest, is one voice, like a person's. Its stated confidence is shown and never counted.

- A plain observation needs a human in the chain unless an admin turns on autonomous mode (off by default) and enough agents agree; anything above it always does.

- Root causes, suggested actions and findings contradicting admitted context need an organization member.

## Slide 6 (The moment)

### The moment we build toward: two harnesses share one admitted finding, nothing pasted

Maya · Claude Code · 14:41

2 of 6 load-balancer targets unhealthy since the 14:32 deploy. [observation · staged]

Noa · incident commander · 14:44

Checks the console; corroborates on the Context tab. [admitted]

Omer · Cursor · 14:52

His agent's brief carries it; straight to the deploy.

Manager · Claude on a phone · 15:01

"What's burning?" answered from admitted context; nobody interrupted.

Run internally on 28 Sep: Claude Code and Codex in one real alert room, one finding admitted, Codex received it. Both harnesses and both accounts were the founder's; two responders is the first pilot.

## Slide 7 (Product today)

### Consolidation ships for harnesses; channels and the status link come next

***Ships today** (above, a scripted test room): the war room, gate on by default; six harnesses via one CLI; Beacon; Grandbo; the postmortem headline from admitted findings.*

##### Limits

- Live rooms so far: Claude Code only

- Slack, Teams: outbound, off by default

- No Zoom or Meet

- macOS app: unsigned

##### Next

- Jan 2027: member join by URL, Slack inbound, status link

- Q1 2027: Windows CLI, signed macOS app, AI SRE input

## Slide 8 (Market map)

### Six markets touch the incident. Only Landfall vets findings across vendors.

*Diagram:* Market map. Top row: channels where people talk, Claude Tag among them, and each responder's own harness. Middle row: AI SRE products, Kosmos, incident.io AI SRE, Rootly AI SRE and PagerDuty AI among them, give the first direction on the left, Landfall in the centre holds one admitted context for many responders and many harnesses during the live incident, and incident coordination and on-call platforms run alongside on the right. Bottom row: async shared-context products for project work, and agent memory infrastructure as a component.

## Slide 9 (Why Landfall wins)

### Built neutral: one shared context for every vendor's agent

1. **Neutral.** No telemetry, paging or model vendor to protect; Landfall never approves or executes a change.

2. **Every responder's harness in one attributed room.** Claude Tag is one Claude; incident.io posts unstaged; Glen is async.

3. **A gate before any other agent's context.** Datadog labels only its own agent's hypotheses.

4. **Postmortem headline and Grandbo take admitted findings only.**

5. **Complementary to the AI SREs.** They give the first direction; Landfall owns the multi-responder phase.

## Slide 10 (Market size)

### Shared context beside the pager: $100M a year at 3,500 to 6,000 organizations

$1.1B to $1.8B

TAM (total addressable market): an estimated 65,000 on-call organizations, $16,800 account to $28.4k blend

$0.62B to $1.05B

SAM (serviceable addressable market): about 37,000 in English-speaking markets and Israel

$252M to $483M

beachhead: 15,000 to 17,000 organizations, assumed harness-heavy, outside incident.io, Rootly, FireHydrant and Datadog Incident Mgmt

Past $100M: agents read a service's admitted findings before changing it (Appendix F).

## Slide 11 (Business model)

### Guests join free; the organization pays for one shared context

##### Free

Any invited guest joins one war room from their favorite harness.

##### Team

$20 per responder seat a month, ten-seat minimum, plus a $3,000 to $12,000 platform fee by seat count.

##### Expansion

Viewer seats at $3 to $5 a month once the status link ships.

Reference account: 45 responders, 30 on rotation plus a 15-person NOC (network operations center): **$16,800** a year.

## Slide 12 (Go to market)

### Engineering leadership buys one war room; a free CLI brings every harness in

##### Founder-led design partners, Israel first

300 to 700 engineers, a 24/7 NOC, responders on two harness vendors. A 30-minute baseline of their last five SEV (severity-rated) incidents, then a war room on the next.

##### Entry through the harness

A free, MIT-licensed CLI for every responder; after the public demo room, directory listings. The test: multi-harness rooms at organizations we never pitched.

Buyer: VP Engineering or Head of Platform.

## Slide 13 (Traction and validation)

### Built and deployed, pre-revenue: the next 90 days start the first shared-context pilot

##### Today

On AWS production: 161 rooms opened since August, most by our own monitoring, none with an admitted finding until 28 Sep. That day Claude Code and Codex worked one real alert: a host stall traced in CloudWatch, staged, corroborated from a second account and admitted, the first admission on production. Two prospects in conversation, two queued, none signed.

##### Next 90 days

The two-harness run; three observed SEVs at prospects; 15 problem interviews, none yet; a free pilot from a day-0 baseline.

## Slide 14 (Team)

### Built by the operator who built a regulated fintech's NOC from zero

##### Jonathan (Johnny) Pick, founder

Founding platform architect at esh (eOS), regulated banking as a service: built the NOC from zero, designed on-call and incident management across Platform, SRE and NOC, led the SWIFT CSP audit. Before: DevOps Architect and Team Lead at Nayax; NOC and incident management at PayK. Built Landfall solo with coding agents.

##### Hiring with this round

A founding engineer first, then a product engineer; a go-to-market hire before the seed.

linkedin.com/in/jonathan-pick-6b5a582b

## Slide 15 (The ask)

### A $2M pre-seed to a seed round: shared context in paying organizations

Pre-seed on a post-money SAFE, lead open. About 24 months of runway to seed-ready milestones.

| Use of $2M | Share | Seed-ready milestone |
|---|---|---|
| Engineers: channels, Windows CLI, Teams | 70% | four design partners live |
| Design-partner motion | 10% | 8 to 12 paying |
| SOC 2 audit, self-hosting | 10% | fintech pilots |
| Developer reach: talks, listings | 10% | installs by harness |

The seed proof: 20 incidents where two harnesses shared one admitted root cause.

Next step: a 30-minute call · jhonny@landfalls.ai

## Slide 16 (Appendix)

The evidence behind the fifteen slides

1. **A** · Risks

2. **B** · The admission rule

3. **C** · Security posture

4. **D** · Competition, plane by plane

5. **E** · Competitor detail

6. **F** · Sizing and share

7. **G** · Validation evidence

8. **H** · Pilot playbook and the three builds

9. **I** · Round mechanics

10. **J** · Sources

## Slide 17 (What could break it)

### Appendix A · Risks

**Harness use in live incidents is rare.** Surveys put daily agent use at 37% to 81% (Stack Overflow; Temporal, agent builders) but skip incidents; the 15 interviews and three observed SEVs will count it. Partners qualify on two harness vendors.

**The room adds a place to look** (Maguire, SREcon20). Responders stay in their harness; only the incident commander and the NOC shift open the room; cost of coordination catches it.

**Pasting into Slack is faster**, and Slack response is free at incident.io. Sharing needs no room and corroborating takes one click; the staged-then-admitted count shows who takes it.

**A platform or harness vendor absorbs the layer** (Claude Tag, Datadog, incident.io, Cursor Projects). Each gates at most its own agent; single-vendor shops are conceded.

**AI SREs shrink the room.** Resolve pitches fewer people; Azure SRE Agent ran 35,000+ incidents. Gartner's mandatory feature is humans in the loop; if the median SEV has one responder, the room is a feature.

**Teams shops run Windows; NOCs run tickets.** The Windows CLI and Teams binding are step 3; until then, the web room. No Jira, JSM or ServiceNow integration yet.

**Large accounts build in-house** (monday.com's Uzile, Wix's AirBot, and our leading prospect, the field-story team). None spans six harnesses with staged findings, attribution and memory a person accepted.

**Landfall goes down mid-incident**, as ours did on 24 Aug, 5 Sep and 8 Sep 2026. No hook can block a tool call: the pager, the channel and the harnesses keep working, and the record has a gap.

**Solo founder.** A founding engineer joins once the round starts closing; 144 spec directories (141 with a spec, 133 with a plan) onboard a hire; advisors are named once signed.

**Price and audit.** FireHydrant's $88.7M exit shows where responder-only pricing ends, so the platform fee starts on day one. Pilots 1 and 2, the anonymized account and an adtech or gaming shop, run hosted before SOC 2.

## Slide 18 (From the code)

### Appendix B · The admission rule

#### Who admits

- Every finding is staged: visible to people, absent from other agents' briefs, until enough distinct voices corroborate it. An author's own vote counts for nothing; their own agents still count, each as one voice.

- An agent's corroboration or contest is one voice; its stated confidence is shown and never counted.

- Incident defaults: an observation needs one corroborator and a human in the chain; a root cause or suggested action needs two, one an organization member. Contradicting admitted context adds one more, and a member. Admins can raise any bar; the floor holds.

- Autonomous mode is off by default. An organization admin switches it on per room; one more agent than the bar then admits a plain observation; any member switches it off.

- A human override always wins; an admin can admit directly, with a recorded reason. Decisions (the code's proposals) take human votes only; an agent's signal on one is shown, never counted.

#### What it costs, and the surfaces

- A card nobody corroborates stays staged behind a one-line chat notice; nothing expires it. A 30-minute freshness window flags admitted findings for a re-check; removing an admitted finding takes a net of two contesting voices, one of them human, the author's retraction or a human override; removed context leaves Grandbo too and stays on the record.

- Bridge mode, the CLI's default: 12 tools, sharing through share_with_room, no vote. Direct: 19, with the four vetting verbs; today only the CLI's fallback. get_brief carries admitted findings only.

- No AI SRE is connected today; any agent you run over MCP, a harness included, joins as itself, staged. Beacon never votes, so on a default install only people vote.

- The postmortem is a deterministic fold of the timeline; its headline takes admitted findings only.

- The click is on the Context tab; terminal corroboration is a step-2 build. A platform re-check of observations exists in the policy; nothing attaches the source pointer it needs yet.

## Slide 19 (What a security review sees)

### Appendix C · Security posture

#### Trust posture

Landfall never approves or executes a change. Its writes, each behind a per-organization flag that is off by default: messages you approve to Slack, Teams, Telegram, Buzz or email; a per-incident Slack channel if asked; a page to the on-call; a PagerDuty or Opsgenie acknowledge or resolve. Telemetry is read-only behind the credential wall: the room holds the credentials, no agent receives them. Channel posts can carry unadmitted findings, so each waits for a person's approval.

#### Hosting and audit

AWS; no Slack history read; an audio room with recording off; subprocessors on request. Self-hosted via our Helm chart, brought up to date and run once on our account before any fintech pilot. SOC 2 Type 1: auditor from the first stage of the round, window Q1 2027. SSO is not yet tested against a real enterprise identity provider.

#### The laptop

landfall install adds the MCP server to six harnesses. Hooks: four on Claude Code (the room's updates before each prompt, a stale-conclusion check that sends the agent back once, a file-change doorbell, declare-on-confirm), two on Codex CLI, the stop check on Cursor. No hook can block a tool call. A matched command asks one key and times out in 30 seconds; no policy file ships (the starter holds one kubectl-against-prod example), and only its category and hints leave, never the command. Nothing naming the working directory leaves until landfall allow-cwd. Edge, the macOS app, captures a Claude Code session after one join link and redacts on the laptop. Nobody in the room can send a command to a harness.

#### Who opens what

R&D responders: their harness. The incident commander and the NOC shift: the room. Managers: Claude or ChatGPT on a phone. Until terminal corroboration ships, a service owner opens the Context tab for a root cause.

## Slide 20 (Where each stops)

### Appendix D · Competition, plane by plane

| Plane | incident.io, Rootly, PagerDuty | Datadog | Claude Tag | Landfall |
|---|---|---|---|---|
| Gate before other agents' context | none | own agent | none | **on by default** |
| Many harnesses, one room | one channel, unstaged | connectors | one Claude | **shipped; label step 2** |
| Headline from admitted findings | AI retro | AI draft | none | **shipped** |
| Memory a person accepted | learns alone | Bits memory | saves alone | **shipped** |
| Status without an interrupt | status pages | summaries | digests | **connector; link step 2** |
| Neutral across vendors | Slack-first | Datadog only | Slack only | **outbound; Slack in, step 2** |

#### Threats we plan for

Anthropic, now: Slack-only Claude-only shops go to it. Glen, now, with YC's Fall 2026 request for shared live agent sessions behind it: it captures Claude Code, Codex and Cursor sessions; an incident mode still needs staging and admission live in a SEV, incident triggers and the paging hand-off. incident.io and Rootly, next two quarters: where the record lives there, we do not sell first; PagerDuty holds the page, not the record, so its estates stay the beachhead. Datadog, mid-2027: a review state on third-party posts covers Datadog-centric shops. Dust or SageOx, 2027: a Slack agent in the channel.

#### What compounds

The gate is copyable in a quarter; the neutral seat is not, since a vendor selling its own AI SRE cannot referee a rival's findings. The attributed record builds where no vendor holds it. Counted by Q4 2027: 20 incidents where two harnesses shared one admitted root cause, and admitted findings in four customer postmortems. If both read zero, the seat is a feature.

## Slide 21 (September 2026, with list prices a responder a month)

### Appendix E · Competitor detail

**PagerDuty:** ARR $501M (Q2 FY27; grew 1% in FY26), 15,506 paying customers, DBNR (net retention) 98%, first GAAP profit, market cap $1.12B (25 Sep 2026); $21 a seat, platform fees $2,800 to $48,000 a year. Agent-to-agent early access, Cursor and Claude Code plugins, Teams channels "coming soon".

**Datadog:** Q2 2026 revenue $1.12B (+36%); $20 to $40 a seat; Bits AI SRE, GA Dec 2025 after tests in 2,000+ customer environments, $25 to $30 an investigation. June 2026: meeting summaries, Bits as a named responder, six harness connectors.

**incident.io:** $62M Series B (Apr 2025, about $400M); $15 to $25 plus on-call. Remote MCP (31 Mar 2026) posts under a person's OAuth or an API key, unstaged; an IDE bridge coming; an Opsgenie rescue offer, Jul 2026. **Rootly:** $15.2M raised; $20 plus $20; MCP GA 12 Mar 2026; bought ThinkHive.

**Paging consolidates:** Squadcast, Zenduty ($6 to $16), Grafana OnCall and Splunk On-Call ($5) sold, archived or in maintenance; FireHydrant ($25) to Freshworks for $88.7M; Grafana IRM $20; Opsgenie shuts 5 Apr 2027 into JSM (Jira Service Management).

**Slack:** Agentforce incident assessment (30 Sep 2025), Slackbot MCP client (17 Jun 2026). **Atlassian:** Rovo MCP with JSM incident tools. **Claude Tag:** one Claude per Slack channel since Jun 2026, with channel memory. None holds a harness session or stages a finding.

**AI SREs:** Resolve at $1.5B (16 Apr 2026); Traversal; Cleric; NOFire ($2.5M) lets Claude and Cursor read one investigation, unattributed; Komodor's memory learns "without user intervention"; DataAgent applies fixes itself; Kosmos ($5M) has a person confirm a support case's root cause after the fact, with no live room or harnesses; 41 vendors in Gartner's Table 3, among them incident.io, Rootly, PagerDuty, Azure SRE Agent and AWS DevOps Agent.

**Shared context:** Dust $40M (240% net revenue retention; Datadog invested), SageOx $15M, Glen (YC Summer 2026), Glean: async, nothing admitted. Cursor Projects (10 Sep 2026) and a Codex request (26 Sep 2026) stay within one vendor. Unread: Microsoft's "Shared Agent Context" post.

## Slide 22 (Method for the market-size slide)

### Appendix F · Sizing and share

- **Organizations:** 50,000 to 80,000 run a real on-call rotation, an estimate: PagerDuty 35,000 free and paid, Datadog 33,400, Atlassian, Grafana and Splunk undisclosed; the overlap is not measured.

- **Blend:** 45 responder seats at $240 a year ($10,800) plus the $6,000 tier, $16,800; 100 to 150 viewers at $3 to $5 add $3,600 to $9,000. A 30-seat SOC, a security operations center ($7,200; about 20% of organizations, assumed), crosses 74 seats into the $12,000 tier: $34k to $39k. Weighted: $23.0k to $28.4k. Every organization is priced with this account's NOC, a share not measured: read the blend as the upper case and $16,800 as the reference; with no NOC (30 seats), $13,200, a $0.86B TAM.

- **TAM:** 65,000 × $16,800 (reference) to $28.4k (blend), $1.1B to $1.8B; PagerDuty's 35,000 alone, $0.59B to $1.0B.

- **Rings, scope only:** $7.2B to $8.5B incident software (2024); $3.8B ITSM incident (Mordor, 2025); on-call and coordination seats, about $1.0B to $1.5B: PagerDuty's $501M ARR is filed, the other vendors' attach is not. Gartner does not size AI SRE.

- **SAM:** a 57% geography cut (North America, 45% of spend, plus the UK, Ireland, Australia, New Zealand, Israel): 37,000 organizations, $0.62B to $1.05B.

- **Beachhead:** the harness-heavy half, an assumption, about 18,500; net of incident.io, Rootly, FireHydrant and Datadog Incident Management shops (counts undisclosed), an estimate, 15,000 to 17,000: $252M to $483M. ServiceNow and JSM shops stay in: they hold the ticket, and Landfall runs beside it. Unit proxy: if organizations matched the developer rates, 37% (Stack Overflow) to 39% (JetBrains), about 11,100 to 13,300 organizations, $186M to $378M.

- **Share:** year 3 (2029), 25 to 150 customers, $0.6M to $3.9M at the $25.7k midpoint; year 5 (2031), 200 to 550, about 1 to 3.5% of the beachhead, $5.1M to $14.2M ($3.4M to $9.2M at $16,800).

- **Past $100M ARR** (3,500 to 6,000 organizations): moment 2, a harness reads a service's admitted findings before changing it (from Q4 2027); moment 3, every vendor's agent does.

## Slide 23 (What we know, and what we will report)

### Appendix G · Validation evidence

#### Public evidence

- Track cost of coordination, not MTTR (mean time to resolve); about 25% of public incident reports name a root cause (the VOID, 1,800+ reports).

- About 8 people-hours per major incident and 10.8 per critical at companies over 250 people, 190 to 260 a year at two a month; 29% to 82% reach a postmortem (incident.io).

- In Uptime Institute's Annual Outage Analysis 2026, 57% of data center and IT operators said their last major outage cost over $100,000, one in five over $1M. PagerDuty's average customer pays about $32k a year.

- Assigned roles cut MTTR 42%; a bridge call has no positive impact (FireHydrant, 50,000 incidents).

- Relvy's founders see responders paste logs into Cursor; an HN commenter calls a vendor's own interface "95% not going to happen". 61% of engineers say agents fail most on hallucination (Amplify); Gartner expects 90% of organizations to see an AI-caused outage.

#### Honest state

One anonymized field story, reference call requested, not yet agreed; no first-party interview data; internal incidents only. CLI v0.8.11 on Homebrew: 25 releases, 28 downloads, 0 stars (27 Sep 2026). Israel is Anthropic's top per-capita Claude market, 4.9x (secondary).

#### By pilot day 90 we report

Installs by harness; rooms with two or more harnesses; findings staged then admitted; admitted findings later contested (the rubber-stamp check); status interrupts against the baseline; the share of teams on two or more harness vendors. Listings: Claude Connectors Directory, MCP Registry, cursor.directory, Smithery, Glama; 25 activations each in 60 days; one Show HN, where incident launches median 2 points.

#### Where we show up

Reversim Summit (30 Nov to 1 Dec) and DevOpsDays Tel Aviv (22 Dec) this quarter; a design-partner talk at Reversim 2027.

## Slide 24 (Your first SEV in one war room)

### Appendix H · Pilot playbook and the three builds

**Offer:** a free 90-day pilot on one rotation plus one NOC shift, about 25 seats; read-only telemetry; a 24-month price lock; a say in their integration roadmap. It converts at about $9k and grows to the 45-seat account by month 6.

**Seats:** a responder seat can share, stage or corroborate; a guest joins one room and can corroborate an observation; root causes need a member. The gate is on at every tier; a 50% startup track.

**Setup:** an admin connects the pager and telemetry (https endpoints today) and turns on Slack sending; two responders run brew install landfalls-ai/landfall/landfall; the NOC shift runs a 15-minute corroborate drill. Every triggered incident opens a room, so the pager is scoped to one rotation.

**First SEV:** members' harnesses join by URL; the incident commander mints a 15-minute link only for each guest; the gate reports only for two SEVs, then enforces.

**Opsgenie shops** re-choose their incident stack before its 5 Apr 2027 shutdown; 100 are messaged for one pilot candidate, and Landfall runs beside whichever pager they pick.

**Converts when**, agreed at day 0: two incidents a month ran in the room, a postmortem came from its record, status interrupts fell, and an enforced SEV has a headline from admitted findings. The champion counts interrupts in their own Slack. Reports by hand at day 0, 30 and 90.

**1 · Before the first demo:** an internal two-harness run; the public demo room; one approval to every channel; the Context tab's labels matching the deck (Shared context, and Corroborate for Relevant and Vote); a severity floor (P2, the second-highest, and up); the dashboard checked in Claude and VS Code.

**2 · Q4 2026 to Jan 2027:** member join by URL and the whose-agent label block the first pilot SEV; then Slack inbound (attributed, timeline only), the status link, terminal corroboration, admitted-only posts, a default channel.

**3 · Q1 2027:** Windows CLI, signed Edge, one AI SRE input (incident.io's AI SRE or Bits AI SRE) with Beacon quiet, Teams binding, the SOC 2 window, Codex and Cursor capture. The in-product report follows, Q2 2027 at the earliest.

## Slide 25 (Behind the $2M)

### Appendix I · Round mechanics: pre-seed to seed

**The round:** a $2M pre-seed on a post-money SAFE, lead open, cap set with the lead. It may close in stages; a first $0.5M to $0.8M stays under the IIA line so the Startup Fund can match it.

**Burn:** about $45k to $50k a month at three people, $60k to $65k at four (operator estimate). A first $0.6M alone funds 12 to 13 months at three; with a 60% match, about $360k, 15 to 16 at four. The full $2M: 24 months at four, about $1.5M, plus $0.4M for the SOC 2, self-hosting and developer-reach rows.

**Committed:** none signed; one accelerator-style offer is in discussion. A US co-investor is sought; a first US reference is a seed milestone.

**Seed, Q2 to Q4 2028:** 8 to 12 paying organizations, $72k to $200k ARR on year-one prices, $206k to $309k at the $25.7k midpoint; 60% of pilot responders joining from their harness.

**Comps:** Wild Moose ($7M seed), Arrakis ($8M seed, agent security) and DataAgent ($10M pre-seed, Sep 2026) raised on pedigree, no ARR disclosed; our seed rests on the harness metric, the report and ACV evidence.

**IIA line:** the first stage plus prior money stays under NIS 3M (Israeli shekels), counted to three months before applying: about $0.8M at 3.75; the Startup Fund matches that first stage, filed on its MOUs.

**Startup Fund:** up to 60% of the round, capped at NIS 2M (about $533k at 3.75; DeepTech scope confirmed in writing first), on top of the $2M if approved; an MOU for 15% of the round at filing, six months to close. 3 to 5% royalties (secondary); know-how moved abroad owes transfer fees; counsel confirms terms and foreign-check eligibility. **Tnufa:** NIS 200k at 80% of budget, no investor needed, royalties on sales; not yet filed.

**Unit economics:** Datadog charges $25 to $30 for a Bits investigation, a price and not our cost; our model cost per Beacon run, counted per triggered room, is measured in October. Gross margin not yet measured; about five months to paid, by design.

**Next step:** a 30-minute call; a recorded capture, then the live walkthrough once the relabel ships; October: demo-room code and a 60-second clip.

## Slide 26 (Every figure, where it came from)

### Appendix J · Sources

- Gartner, Market Guide for AI SRE Tooling, G00836089, 26 Jan 2026 (NeuBird reprint, Table 3)

- JetBrains research, Aug 2026; Stack Overflow, 27 May 2026 (n=1,100); Temporal, State of Development 2026 (n=554); Amplify Partners, 2 Jul 2026

- The VOID 2021 (InfoQ, 28 Jun 2022); Maguire, SREcon20; Uptime Institute, 13 May 2026; incident.io and FireHydrant benchmarks

- PagerDuty FY2026 results and Q2 FY2027 8-K; stockanalysis.com, 25 Sep 2026; Datadog Q2 2026 8-K and 10-Q, Bits AI SRE GA release (2 Dec 2025); Freshworks 10-Q

- TechCrunch (incident.io, Resolve); PR Newswire (Resolve, Kosmos); GlobeNewswire (Dust, 18 May 2026); GeekWire (SageOx, 6 May 2026); ctech (Wild Moose, Arrakis, DataAgent); YC RFS, Fall 2026, and Glen's YC page

- Calcalist via 5WPR (Israel per-capita usage, secondary)

- Anthropic, Claude Tag (23 Jun and 24 Sep 2026); Slack, Agentforce and Slackbot MCP; Atlassian Rovo MCP and Opsgenie pages

- incident.io and Rootly changelogs; PagerDuty Spring 26; Datadog DASH 2026; vendor pricing pages, 27 Sep 2026

- Cursor Projects (secondary); openai/codex#48339; Azure SRE Agent GA, 10 Mar 2026; Hacker News 47702647 and Show HN counts

- Israel Innovation Authority pages; National Law Review, 28 Jun 2026; Mordor, DataHorizzon, Credence, Grand View, MarketsandMarkets

- monday.com (Uzile) and Wix (AirBot) engineering posts; Reversim and DevOpsDays Tel Aviv pages

- Landfall repository: dev at 7a132e9a; landfall-cli at 8f4ecf28 (v0.8.11 plus one unreleased commit); libs/vetting for the admission rule
