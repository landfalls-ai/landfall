# Landfall Strategy Review

*Text extraction of `pitch/artifacts/2026-09-27-strategy-review.html`, the snapshot of record. Same words, markdown layout; diagrams appear as their accessible descriptions. Regenerate with `python3 pitch/artifacts/extract_text.py`.*

*Strategy review, before any change is made*

## Landfall Strategy Review

What the goals, the application, the market, the investors, the design-partner field and the public surfaces say on 27 September 2026, and what to change. Nothing in the repo or on the sites was modified. Every proposal below is a suggestion for approval.

**Branch** dev at b166ee7c (0 behind origin/dev; main is 283 commits behind)
**Live surfaces** landfalls.ai, docs.landfalls.ai, app.landfalls.ai head, github.com/landfalls-ai
**Method** 25 agents in two workflows: 5 repo readers, 6 web researchers, 8 fact verifiers, 2 alignment judges, 3 red teams, 1 completeness critic
**Positioning rule applied** fragmentation in channels of communication during incidents; not AI SRE, not AI security

*Contents*

1. The verdict in eight lines

2. Project goals review

3. Application review

4. Strategy: the six amended theses

5. Which investors in Israel

6. Market size and share

7. Design partners

8. Market validation

9. Key differentiators

10. How to market it

11. Docs site and landing page alignment

12. Decisions only you can make

13. Corrections to earlier notes, and open items

*1*

### The verdict in eight lines

Goals

PROJECT_GOALS.md and PITCH.md say the right thing. PRODUCT_PLAN.md (the file marketing copy is written from) still opens on an agentic workspace, carries about 25 approve/execute statements that contradict its own Decision 3, and promotes a security pack to launch tier. PITCH_SHORT.md defines Landfall as "an incident and security response platform" and "built the AI-native, agentic way". Those two files are the upstream source of every drift found on the sites.

Application

Four of five fragmentation planes ship. The one the positioning rule is named after, comms channels, is the weakest: Slack and Teams are outbound-only, real egress is off per tenant by default, the comms tab says "simulated", no Slack message ever enters the room, and there is no Zoom or Meet code at all. The uncopyable part (many harnesses, one attributed room, the admission gate, human-accepted memory) is shipped and verified in code.

Strategy

State the pain in the buyer's order (channels first, then harnesses) and the answer in the product's order (harness joins the room, nothing enters shared context unadmitted, updates go out to Slack and Teams, managers read status without interrupting). Say "one room the channels feed", never "replaces". Build inbound Slack as attributed, unadmitted, overheard context (one direction), a shareable read-only status link, and one-approval fan-out to every channel; do not enter a transcription race with Datadog and PagerDuty.

Investors

Raise the same $1.5-2.5M in two closes. Close 1 now: Tnufa (NIS 200K, no investor needed), the counter to the $150K/7.5% fund, 10-15 operator angels, one pre-seed lead from Meron, Angular, StageOne or Grove at an $8-10M cap, then the IIA Startup Fund on those MOUs. Close 2 after two signed pilots: Hetz (Guy Fighel), Entree, Ibex, boldstart at $12-15M. Do not pitch Pitango First (Komodor board), iAngels (led Wild Moose), MizMaa/Alicorn (led DataAgent), or F2 (in Wild Moose's seed).

Market

Share today is zero. The money already spent coordinating responders is about $1.0-1.5B a year (PagerDuty alone books $501M ARR, flat). Responder-only pricing gives a $270M-1.15B TAM and caps the company near a $175M beachhead SAM; the raise has to show a blended ACV of $25-40k (viewer seats, SOC seats, a platform fee), which is how PagerDuty, Datadog and Dust already price. Credible year-5 share: 1-3% of the beachhead, 200-550 customers, $6-15M ARR blended.

Design partners

Partner 1 is the anonymized Israeli account already in conversation, worked only through the warm channel. Partners 2-3 come from the 300-700 engineer band where NOC, SRE and R&D are separate populations and a VP can sponsor a free read-only pilot: Rapyd, Payoneer, Cato Networks, Lemonade, Moon Active. monday.com and Wix are real signals (both run AI on-call agents in Slack today) but are public companies with internal-build efforts; approach them champion-led after two pilots are live. Do not co-market with Wild Moose; integrate its Slack output through the gate instead.

Differentiators that survive

Six hold under adversarial review: the admission gate (no incumbent separates "posted" from "admitted"), many responders' own harnesses in one attributed room (Claude Tag, Glen, incident.io's MCP and PagerDuty's plugins all stop short of it), the postmortem as a projection of admitted claims, memory written only after a human accepts, complementarity to AI SREs by construction, and the neutral bridge only as a bundle with the first two. Manager status alone does not survive; it is table stakes.

Sites

The body copy on landfalls.ai is fragmentation-led. The SEO and social layer is not: the title tag, og:title, twitter:title, both og:image:alt strings, the text baked into both OG PNGs, the canonical one-liner, the posted X one-liner and the web app's own tab title all say "AI-native". The docs site is better aligned but stale in twelve places a new user hits (tool count, hooks "coming", memory write path, egress default, transcript promise, runbook promise). The Discord invite on every page is expired. A prioritized edit list with proposed text is in section 11.

*2*

### Project goals review

**What is right.** PROJECT_GOALS.md v1.1 (2026-09-05) states the goal in one sentence that every surface should derive from: aggregate the fragmentation an incident creates, of people, investigations, status, history and memory, into one shared conversation-first war room. Its five planes (G1 comms, G2 parallel investigations, G2b trust in shared context, G3 status, G4 history, G5 memory), its non-goals (not an autonomous AI SRE, not observability, not a replacement for responders' tools, not a general team context layer) and its headline metric (cost of coordination, the VOID's recommended replacement for MTTx) are all consistent with the positioning rule. PITCH.md's problem paragraph opens on comms splintering across Slack, Teams and a Zoom bridge and is the best single paragraph in the repo.

**Where the documents drift.** Four things, each with a proposed fix in section 11.

1. **PRODUCT_PLAN.md leads with the AI.** Its opening blockquote (L3-7) is "a dynamic, agentic incident-response workspace" where "an AI agent investigates in the conversation first"; §4 is titled "The agentic core (the differentiator)". The file gives three different differentiators (L68 agentic core, L210-213 vetted shared context, L498 generative room plus agent crew plus dashboard contract) while PROJECT_GOALS.md:120 gives a fourth (G2 plus G2b). About 25 lines still describe an agent that executes with approval (L107 "Remediation Agent proposes and, with approval, executes", L330 "configurable auto-execute for low-risk runbooks", the §13 harness narrative), contradicting Decision 3 at L432 (suggest only, never execute) and constitution v2.0.0. Security is a launch-tier context pack with seven starred features (L176, L312-320), against "SOC is a same-room expansion, never a security product pitch". The status line still reads "draft v0.1, 2026-07-21". Its own L125-133 note says marketing and docs copy is written from this file, which is why the site's SEO layer says "AI-native".

2. **PITCH_SHORT.md breaks the rule in its first sentence.** Hebrew L5 and English L17 define Landfall as "an incident and security response platform"; L11 and L23 add "built the AI-native, agentic way this program is looking for". PROJECT_GOALS.md:124-126 says the pitches must stay aligned with it, and PROJECT_GOALS.md has no security plane.

3. **PITCH.md opens on channels and never answers them.** The solution paragraph (L9) and the one-liner (L11) cover G2, G2b, G3 and G5 and never say what happens to Slack, Teams or Zoom. Its why-now names two AI SRE vendors (Resolve.ai "billion-dollar", Datadog Bits), which files Landfall in that category; the Resolve figure is sourced in the repo only to a competitor's listicle.

4. **The "What ships it (today)" column overclaims.** PROJECT_GOALS.md:62 says Slack/Teams/Zoom bridged in and chat plus video; L65 names a HypothesisPanel, a Comms Agent and read-only room access; L66 a Scribe Agent and runbook capture; L67 runbook reuse. None ship as described (section 3). For a positioning built on channel fragmentation this is the claim a design partner tests first.

**Four decisions the documents leave open** and that the memo cannot make for you: the admission gate's pilot default (PRODUCT_PLAN.md:243 says report-only; the code ships enforcing, `ADMISSION_GATE_ENABLED` defaults true; MARKET_RESEARCH.md:222 recommends report-only for pilots); whether SOC stays in the pre-seed narrative (answered five different ways across the repo); bridge-in versus replace as the answer to "why not just Slack plus Zoom" (COMPETITIVE_LANDSCAPE.md:132/141 and PAGERDUTY_OPSGENIE_ANALYSIS.md:92 say the native room is the bet; MARKET_RESEARCH.md:215 and PROJECT_GOALS G1 say bridge in); and the one category sentence a VC files Landfall under. Recommendations for each are in section 12.

**Sourcing defects in the pitch numbers** (all verified this pass): the 61% hallucination figure is Amplify Partners (2 Jul 2026, 1,000+ engineers), not Temporal; PROJECT_GOALS.md:32-36 and PRODUCT_PLAN.md:21 run it together with the Temporal figures as if one survey. Temporal's sample is n=554 (not "550+"), fielded 29 Apr to 25 May 2026, from Temporal's own agent-builder community. "A six-person bridge now carries thirty to sixty private agent sessions" is derived arithmetic (6 times the median or mean), stated as fact in all four files. The Rootly "split-brain communication" quote at MARKET_RESEARCH.md:72-75 does not exist on any Rootly page; the closest real Rootly line is "Slack is the system of record; Zoom is the real-time collaboration layer" (20 Oct 2025). The VOID recommendation is real but is the 2021 report relayed by InfoQ (28 Jun 2022); name the year.

*3*

### Application review

Read from code on dev, not from the plan. A new user creates an organization, connects any of 22 adapters, opens an incident by hand or from 16 trigger sources, and works it in one war room with chat, a nine-widget canvas, a Context tab with the admission gate, Comms, Status and Postmortem tabs, a LiveKit voice room, and Grandbo. Each responder's harness joins over MCP through the Go CLI (six harnesses: Claude Code, Codex, VS Code, Cursor, Claude Desktop, Windsurf) with hooks that deliver room news between tasks and refuse a stale conclusion once. Managers can ask Claude or ChatGPT through the read-only connector. All of that is real and was re-verified this pass.

#### Maturity per fragmentation plane

| Plane | Goal (PROJECT_GOALS.md) | State | What actually ships, and the gap |
|---|---|---|---|
| **G1** Comms | Slack/Teams/Zoom bridged in; chat plus video in one thread | [Partial, outbound only] | Slack: per-incident channel, in-place status mirror, one attributed post per significant event, paging DMs; the only inbound is a vote-button click (`libs/triggers/src/slack.ts:4-8`, "the first inbound chat code in the repo"). `chat.message` is deliberately excluded from the bridge. Teams and Telegram: send only. Zoom/Meet: nothing in code, docs or config. Real egress is OFF per tenant by default; the Comms tab hard-codes `#incidents` and labels the button "Approve & send (simulated)" even when real egress is on. Voice is audio-only LiveKit with recording off by default and off on production. |
| **G2** Bring your own harness | Every investigation visible to the room as it happens | [Shipped] [passive capture partial] | 12 MCP tools in bridge mode (the default a Claude Code session sees), 19 in direct mode, 20 names total; hooks shipped since v0.6.0; Edge captures Claude Code tool calls passively and redacts locally. Codex hooks are feature-flagged off; Cursor, Windsurf, Claude Desktop surface only what the agent chooses to share; Edge is macOS-only and unsigned; the MCP App canvas has never been rendered in a live host (CLAUDE.md owes the check). |
| **G2b** Admission gate | Staged and admitted before other agents' context | [Shipped, on by default] | Claims staged; quorum requires a human; agents cannot vote; context filter at both agent boundaries and the MCP reader; admin direct-admit with reason; modes on/shadow/off. Verified this pass: toolError taint handling exists (`libs/vetting/src/admission.ts:66,365`), so the memory note saying the gate is blind to tool errors is stale; the other half (no explicit reject action, only contest and demote) still holds. |
| **G3** Status without interrupting | Live projection; Comms Agent; read-only access | [Partial] | Status tab has severity, duration, on-call, feed and sent updates, no ETA or next-update. Comms is a deterministic template, not an agent. The web host sets `canWrite: true` unconditionally, so there is no viewer role or shareable read-only link; the manager connector (17 read-only tools plus one acknowledge) is the real interrupt-free surface and is shipped. |
| **G4** Captured history | Timeline captured; postmortem a draft to edit; runbook capture | [Capture shipped] [postmortem partial] | Event-sourced, per-actor timeline including edge captures and voice segments. Postmortem is a pure fold with root cause from admitted claims only, export to artifact. No narrative generation, no runbook anywhere in `libs/scribe`. |
| **G5** Org memory | Memory compounds; admitted claims only; runbook reuse | [Shipped] | Up to three facts proposed at resolution, written only after a human accepts or edits; related incidents surfaced at run start; served in `get_brief` and the connector; downgrade when a source claim loses admission. No runbook reuse. Zep live conformance still unrun. |

#### Claims the code does not back

- "Specialists join for security, comms, and on-call paging" (landing page): only Beacon exists; comms is a template; paging is a service.

- "The postmortem into the next runbook" / "a reusable runbook" (landing page, docs index, X queue): no runbook generation exists.

- "Every state-changing action executes only after an explicit human yes" (queued X post #3): stale since constitution v2.0.0; Landfall never executes.

- "Ten incident-scoped tools" (three docs pages) with an eight-row table: a Claude Code session sees twelve.

- "Coming in the next release: `landfall hooks install`" (docs): shipped in every tag since v0.6.0, in the live Homebrew cask 0.8.11.

- "Incidents write memory entries as they close" (docs OrgMemory page, five places): memory is proposed, never written automatically, since PR #2265.

- "Test connection posts a real, visible test message" (Slack guide): it is a read-only `auth.test`; and none of the Slack, Teams or Telegram guides says real egress is off by default, so a new tenant following them sees a silent workspace.

- Voice "records and transcribes" unconditionally (docs lead, index card, meta): needs `VOICE_AUDIO_ENABLED=true`, default false, unset on production.

#### Traction and operating facts a VC will ask on the first call

- **Usage:** no product usage numbers exist in any document. GitHub on 27 Sep: landfall-cli 0 stars, 0 forks, about one download per release across the 12 releases of 20-21 Sep, 780 clones from 160 uniques in 14 days (CI-shaped). The org has no description; the CLI repo description is "MCP CLI for coding agents" with an em dash and no topics. A read-only count of organizations, incidents and harness joins from production should go in the deck even if single digits.

- **Reliability record:** the environment named dev is production; there was a deploy outage on 5 Sep and a roughly 30-hour crash loop on 8 Sep (fixed in PRs #2198/#2199), plus the 24 Aug 429 storm. A product that sells incident response should have a three-sentence honest answer ready.

- **Cost of coordination report:** not built. Three research threads make it the pilot deliverable; `grep` for it in libs and core-api returns nothing. Either spec it as a postmortem section fed from the timeline, or remove it from the offer until it ships.

- **NOC beachhead has no ITSM path:** no Jira, JSM or ServiceNow adapter or trigger. NOCs are ticket-driven.

- **Platform:** no Windows CLI; Edge is macOS-only and unsigned. Teams-first shops skew Windows.

- **Community:** the Discord invite in `apps/marketing/src/config.ts:13` returns "Invite is expired" (checked live).

*4*

### Strategy: the six theses after red-team

Each thesis was drafted from the discovery pass, then attacked by an agent whose job was to break it using the repo and the research. All six survived with amendments; the amended versions are below. The strongest objection to each is stated so the reasoning is auditable.

#### T1 Positioning: pain in the buyer's order, answer in the product's order

**Objection that landed:** leading the *solution* with "one room instead of Slack, Teams and Zoom" puts the claim on the plane where Landfall ships least and every incumbent ships most (incident.io's free tier includes Slack/Teams response; incident.io, Rootly, PagerDuty and FireHydrant transcribe the call; Datadog posts Zoom/Teams/Meet summaries into its timeline; Claude Tag gives a Slack-only shop a visible agent in-channel for no seat fee). The first demo question would be "so where does my Slack thread go?" and today's answer is "nowhere". The current H1 already sits on the one fragment no incumbent covers.

**Amended thesis.** Pain, one breath, channels first, so a NOC or SOC lead who runs no harness sees themselves: *"An alert fires and the incident splits into a Slack channel, a Teams thread, a Zoom bridge, a dozen DMs, and a private session in every responder's favorite harness; nothing anyone finds is visible to anyone else until it is pasted."* Answer in the order the product can prove on a laptop: (1) every responder keeps their favorite harness and it joins one room over MCP, attributed to the person whose agent said it; (2) nothing enters the room's shared context until it is admitted, an agent cannot admit alone, and the postmortem headline and the context lake take admitted claims only; (3) significant findings and decisions are posted into your Slack or Teams channel, and managers read status from the room or from their own assistant instead of interrupting an investigator. Never write "replaces" or "all of it lands" until inbound ships; the room is the record the channels feed. Drop "AI-native" from title, OG tags and both OG images. Beacon becomes "the AI agent in the room: it reads your telemetry, narrates what it finds, and its findings are staged like everyone else's"; delete "lights the way to a fix", "root cause found" and the non-existent specialists. Add one complementary line: *"Bits, Resolve, Wild Moose or your own on-call agent hand the room its first direction; Landfall owns what happens next: many responders, many harnesses, one admitted picture."* Audience: "on-call engineers, NOC and SOC teams, and the managers and service owners pulled in." The hero visual is the two-harness moment, not the mascot, and the CTA pairs "Create your organization" with "join the demo room from your terminal".

#### T2 Product priority: make G1 truthful, then bridge in one direction, without a feature race

**Objection that landed:** inbound Slack and Zoom transcripts are commodity feeds in 2026 (Zoom's MCP exposes transcripts to any client; Slack's MCP server and Real-Time Search read the workspace; Claude Tag reads full channel context), and a symmetric both-ways mirror reverses a decision the code records on purpose (`chat-bridge.ts:40-45`: relaying the room's conversation "turns a war room into a mirror of itself and doubles every notification"). Building "we mirror Slack and transcribe Zoom" as the headline enters a race Datadog, PagerDuty and incident.io have already run. The G2 plane, which incumbents cannot copy, has its own unshipped gaps.

**Amended thesis.** "Bridge in rather than replace" is the one recorded answer to "why not just Slack plus Zoom" (already PROJECT_GOALS G1 and the non-goal at L78); retire COMPETITIVE_LANDSCAPE.md:132/141 and PAGERDUTY_OPSGENIE_ANALYSIS.md:92, which also carry the dead video-room and approve/execute claims. Ordered by what the design-partner path needs:

1. **Before the first demo:** the two-harness moment must work live (the owed MCP host check); one approved update fans out to every configured channel from the UI (adapters already registered in `comms.service.ts:107-131`, only `#incidents` is wired); the "simulated" labels go.

2. **Before the first pilot SEV:** Slack inbound from the bound incident channel, one direction, entering the room as attributed, overheard, unadmitted context that a human can promote to a staged claim in one action. The gate is the reason the bridge exists.

3. A shareable read-only status link with next-update and ETA (flip `canWrite` behind a viewer role; the read-only branch exists in every component), framed as status derived from admitted claims.

4. Zoom and Meet through Zoom's own transcript feed (MCP or the Scribe WebSocket), never a meeting bot, into the same overheard lane.

5. **In parallel, not after:** passive capture past Claude Code (Codex hooks on), and a visible "whose agent, which harness" attribution element. Run every pilot with the gate in shadow mode until the first clean postmortem; measure pilots on the cost-of-coordination report, not on channel count.

#### T3 Fundraising: same amount, two closes, priced to the evidence at each

**Objections that landed:** the only real price signal is the $150K/7.5% offer (implied $2M post); the $5-10M Israeli comps are seeds by pedigreed teams, not single-founder pre-seeds with zero signed partners, so a $10-15M cap on $2M is a 5-7x step-up with nothing new to justify it yet. F2 Venture Capital participated in Wild Moose's seed (ctech, verbatim) and was wrongly listed as unconflicted. Hetz (checks to $10M, latest lead $8M) and Entree (Gozes sweet spot $7.5M) are seed-sized; the funds that state they lead at $500K-3M are Meron, Angular, StageOne and Grove. The IIA Startup Fund requires an MOU covering at least 15% of the round at application, not a set lead, and prior funding must be under about NIS 3M. "Complementary to AI SRE" is a partner slide, not a category.

**Amended thesis.** Detail in section 5. Close 1 (now until the first signed pilot, kept under the NIS 3M line): Tnufa this week; equity-free credits (Anthropic Claude for Startups, AWS Activate, Microsoft for Startups, NVIDIA Inception); send the prepared counter to the $150K fund; 10-15 operator angels at $25-50K as the MOU stack; one pre-seed lead from Meron, Angular, StageOne or Grove at an $8-10M cap; file the Startup Fund on those MOUs. Close 2 (after two signed pilots, target Q1 2027): $1-1.5M at $12-15M from Hetz (Fighel), Entree, Ibex, with boldstart as US co-lead. Category claim for the deck: *Landfall is the shared context layer for live incidents* (comps Glean, Dust, SageOx; YC's Fall 2026 "multiplayer AI" RFS); the admission gate is the mechanism; AI SREs and paging tools are inputs. First sentence to an Israeli investor: "shared incident context for ops and NOC teams", avoiding both "incident response" (which pattern-matches to SOC in Israel: 7AI, Mate, Daylight, Clover all took the November 2025 money) and "incident coordination" (which files the company next to FireHydrant's $88.7M exit).

#### T4 Design partners: change the mix, the order and the offer; no Wild Moose co-marketing

**Objections that landed:** seven of the top eight names are public companies whose procurement will not accept a pre-seed hosted vendor without SOC 2; the two most-recommended (monday.com, Wix) have public internal-build efforts in this exact lane and monday cut 20% (620 roles) on 22 July; the anonymized field-validation account is "a large global-scale Israeli company whose IR team is attempting an internal tool", the same shape, so a cold approach could bypass your warmest relationship. Wild Moose is SOC 2 certified, delivers into Slack and Teams, published "We Should Just Build It Ourselves" in March, is eleven months past a $7M seed and will need an expansion story; co-marketing hands it the narrative and the partner list.

**Amended thesis.** Detail in section 7. Four partners remain the target: the existing anonymized account first, through the warm channel only; then Rapyd, Payoneer, Cato, Lemonade (direct), Moon Active from the 300-700 engineer band; monday and Wix champion-led after two pilots are live. Offer: a free 90-day pilot on one rotation plus one NOC shift with a 24-month price lock; the day-0/day-90 cost-of-coordination report once it exists; a co-authored Reversim 2027 talk; advisor equity only where policy allows. Replace Wild Moose co-marketing with a unilateral integration: its Slack findings enter the room as an agent principal through the gate, demoable without their cooperation.

#### T5 Go-to-market: a zero-org entry point before any listing; sales starts this week, not at the conferences

**Objections that landed:** every entry point today requires a Landfall org before a tool does anything (the connector re-verifies membership; share tickets are single-use and expire in 15 minutes), so a public demo room cannot exist yet; nobody publishes conversion from an MCP listing; "Show HN" incident tools since 2025 have a median of 2 points and the nearest multiplayer-Claude-Code analog got 5; the proposed free-for-responder packaging yields $3,600-15,000 ACV; per-active-responder metering is billing work you have barred; DevOpsDays TLV's CFP closes 5 October, Reversim's lineup is already published.

**Amended thesis.** Detail in section 10. Build one feature first: a reusable, long-lived public join code into a Landfall-owned demo org that replays the CloudFront 5xx scenario, so `brew install landfall` plus one join command work with no account. That one feature is what the Claude directory reviewer account, the ChatGPT no-new-signup rule and the Show HN try-without-signup rule all require. Then list (Claude Connectors Directory paired with the existing plugin marketplace, official MCP Registry, Glama, Smithery, cursor.directory) as free indexing with one instrumented join URL each and no conversion expectation. Show HN is one experiment framed as agent tooling, success measured in comments and installs, not points. Founder-led sales starts now from the Reversim sponsor roster and the two live prospects at six first meetings a week. Pricing: publish a static page (HN punishes "contact us"), package as an annual invoiced contract (no metering): Free for any individual (CLI, join any room, a small monthly quota); Team at $20 per responder per month annual with 10 seats included; an org platform fee of $3,000-6,000 a year carrying the gate, Grandbo, SSO/SCIM and the report; a 50% startup track. Say "runs alongside PagerDuty, incident.io on-call, or your Opsgenie-to-JSM move; never replaces the pager."

#### T6 Market: lead with three numbers on the right boundary; keep the rings as the honesty slide

**Objections that landed:** the SAM halves the market by an assumption (50% of orgs are AI-harness-heavy) that contradicts the positioning rule; channel fragmentation does not depend on harness density, so harness density is the beachhead qualifier, not the market edge. Shown as rings first, a VC reads "$614M mid" and concludes $100M ARR needs 57% of the SAM. Every ring below the seat pool is arithmetic on unverified assumptions (org-level harness adoption, Israel size bands, Datadog attach rate).

**Amended thesis.** Detail in section 6. Lead with: (1) the $1.0-1.5B already spent coordinating responders; (2) a bottom-up TAM with expansion modeled explicitly, 65,000 on-call organizations times a $25-40k blended ACV, $1.6-2.6B, with the responder-only ring shown as the floor; (3) a SAM drawn on the channel-fragmentation boundary (a NOC or 24/7 team plus more than one chat or bridge estate), about 37,000 organizations, with the AI-harness-heavy half (about 18,500) as the beachhead ICP bracketed honestly between Stack Overflow's 37% and Temporal's 80.8%. Share: 0% today; 50-150 customers in three years; 200-550 by year five.

*5*

### Which investors in Israel

Every fund fact below was re-fetched from the fund's own site or ctech on 27 Sep 2026. Two corrections to the discovery pass: Guy Fighel's title is "Partner & Head of Data Program" (ex-New Relic SVP & GM, Data Platform Engineering & AI), and TLV Partners' $250M Fund V closed in July 2023, not 2026. One conflict the first pass missed: F2 Venture Capital is in Wild Moose's seed.

| Fund | Partner to reach | Stage and check | Why it fits | Conflict | When |
|---|---|---|---|---|---|
| **Meron Capital** | Liron Azrielant, Gil Shai (MPs) | "Seed and pre-seed. We lead." $500K-3M; Fund III $70M (20 Nov 2025) | Prior Lumigo (observability, exited) and Loom Systems (AIOps, ServiceNow); leads at exactly this size | [none live] | Close 1 lead |
| **Angular Ventures** | Gil Dibner | Inception stage, Israel and Europe; $1M sweet spot | groundcover, OpenOps, SteadyBit; technical founders | [groundcover Agent Mode adjacency] | Close 1 lead |
| **StageOne Ventures** | Netanel Meir (GP, Apr 2026), Yuval Cohen | $500K-3M; Fund V $165M (Mar 2026); solo-founder program (terms unverified) | Enterprise infra and observability thesis; Coralogix, Epsagon | [Coralogix Olly adjacency (already a Landfall source)] | Close 1 lead |
| **Grove Ventures** | One of Levkowitz, Handelsman, Ashkenazi (MPs since Oct 2025; infra lead unpublished) | $1.5M sweet spot, to $5M | DevOps and devtools in stated thesis; env0, Lumigo | [none live] | Close 1 lead |
| **Hetz Ventures** | Guy Fighel (Partner, Head of Data Program), Judah Taub | Up to $10M; "80% of our seed rounds led by Hetz"; Fund IV $140M (Jan 2026); led Arrakis $8M (Aug 2026) | DevOps and open source thesis; the single best-matched partner for a war-room pitch | [none] | Close 2 lead |
| **Entree Capital** | Adi Gozes (Partner) | Early Stage IV $500K-6M; $300M raised Nov 2025; Gozes sweet spot about $7.5M | Explicit "Data/Cloud Infrastructure and DevOps/B2D" thesis | [none] | Close 2 |
| **Ibex Early-Stage Israel** | Adi Dangot Zukovsky | Inception and A; $1-7M lead or co-lead | Core infra; Traceloop exit; actively leading seeds through 2026 | [none] | Close 2 co-lead |
| **boldstart** | Eliot Durbin, Ed Sim | Inception devtools; $500K-10M; 15 inception teams in 2025 | Long Israeli record (Snyk, BigID); the US signal a later seed wants | [current Israeli emphasis is AI security] | Close 2 US co-lead |
| **Emerge** | (site unfetched) | Pre-seed; participated in Xpander $7.5M (Aug 2026, led by Pico) | Agent-infra appetite | [none] | Close 1 co-investor |
| **Bessemer Israel** | Adam Fisher (Partner, Seed/Early) | Seed-capable; check size unpublished | Developer and AI focus; the Bessemer partner the 10 Sep note could not name | [Port investor] | Close 2 |
| **TLV Partners** | (devtools lead unpublished) | $1-7M; Fund V $250M closed Jul 2023 | Port, MetalBear, Rookout, Qodo | [Port, an $800M Agentic SDLC platform; workable only with "Port's agents escalate into our room" prepared] | Close 2, second week |
| **NFX** | Gigi Levy-Weiss | $500K-5M, sweet spot $2.5M | Only with a cross-organization network-effects lead slide | [none] | Conditional |
| **Pitango First** | [do not pitch] Eyal Niv sits on Komodor's board (since 2021, per his NFX Signal profile; Komodor publishes no board list). Komodor is the repo's own "architecturally closest" competitor. | Never |  |  |  |
| **iAngels** | [do not pitch] Led Wild Moose's $7M seed (28 Oct 2025), the Israeli AI SRE "first responder" at Wix, Lemonade, Redis. | Never |  |  |  |
| **MizMaa, Alicorn** | [do not pitch] Led DataAgent's $10M pre-seed (1 Sep 2026): remediation-first agents that "apply a verified fix", the opposite of suggest-only. Also the cleanest "they fix, we coordinate the humans" contrast for the deck. | Never |  |  |  |
| **F2 Venture Capital** | [conflicted] Participated in Wild Moose's seed alongside iAngels, YC, Demo and Maverick (ctech, 28 Oct 2025). The discovery pass listed it as unconflicted; it is not. | Never as lead |  |  |  |
| **YL Ventures, Cyberstarts, Glilot** | [mismatch] Cyber-only or cyber-heavy; pitching them invites the security-product framing the rule forbids. | Skip |  |  |  |

*Operator angels verified as public investors (NFX Signal): Guy Podjarny and Assaf Hefetz (Snyk; $5-50K, sweet spot $25K, devtools and cloud infra). Amir Jerbi (Aqua) is a Komodor angel and therefore conflicted. The JFrog, Logz.io, Coralogix, Rookout, Lightrun, Epsagon and Wix-infra founders have no public angel profile; address those alumni networks rather than naming people.*

#### Non-dilutive and programs (terms verified on the IIA pages via a render proxy, 27 Sep)

##### IIA Tnufa (Ideation)

Up to NIS 200,000 over 12 months at 80% of the approved budget; open year-round; no matched investor required; conditional grant repaid through royalties on product sales; typical decision 2-4 months. File this week.

##### IIA Startup Fund, pre-seed track

From 15 Jul 2026: 60% of the round up to NIS 2M (NIS 2.2M for a "preferred company", a 10% uplift for under-represented founders or periphery-based activity). Requires matching private investors, an MOU covering at least 15% of the requested round at application, six months to close, and prior funding under NIS 3M measured to three months before applying. DeepTech is the stated focus and selection criterion, not a written eligibility gate; confirm in writing whether a devtools SaaS gets NIS 2M or NIS 1.5M. File after close 1's MOUs exist and before cumulative raised passes NIS 3M.

##### Equity-free credits

Anthropic Claude for Startups (open, with or without VC backing, founded within four years), AWS Activate (Founders $5K; Portfolio to $200K via a provider ID), Microsoft for Startups (to $150K Azure), NVIDIA Inception (free). All rolling.

##### Fusion VC

$150,000 per startup, nine-week Tel Aviv program twice a year plus a US roadshow. Current equity percentage is unverifiable (site unreachable; last published terms were $110K for 8% in 2020). If the $150K/7.5% offer in your notes was Fusion, the prepared counter (SAFE at a $10M cap plus outcome-vested advisory warrants) applies as written.

#### Comparable Israeli rounds in the lane, 2025-2026

| Company | Round | Lead | Date | What it says about Landfall's raise |
|---|---|---|---|---|
| Wild Moose | $7M seed | iAngels (F2, YC, Demo, Maverick) | 28 Oct 2025 | AI SRE first responder; YC plus Dropbox/Netflix veterans |
| DataAgent | $10M pre-seed | MizMaa, Alicorn | 1 Sep 2026 | Largest Israeli pre-seed in the lane; serial founders (ex-Cloudify); remediation-first |
| Arrakis | $8M seed | Hetz | 2 Aug 2026 | Hetz's most recent lead; Torq and Pentera CEOs as angels |
| Xpander | $7.5M seed | Pico (Emerge, Samsung Next, SeedIL) | 17 Aug 2026 | Agent infrastructure; ex-AWS founders |
| Port | $100M Series C at $800M | General Atlantic (Accel, Bessemer, Team8) | 11 Dec 2025 | The Israeli "agentic SDLC" comparable Bessemer and Team8 already backed |

*Read: seeds in this lane are $5-10M by pedigreed teams. A $2M pre-seed at $8-10M (close 1) is defensible now; $12-15M (close 2) needs the two signed pilots. The $150K/7.5% offer implies $2M post and is 5x below any comp.*

#### Sequence

- Week 1File Tnufa; apply for the four credit programs; send the counter to the $150K fund; confirm which fund made that offer.

- Weeks 1-6No-ask relationship calls: Meron, Angular, StageOne, Grove, Podjarny, Hefetz, the JFrog/Logz.io/Coralogix/Rookout/Lightrun alumni networks. Target 10-15 angel commitments at $25-50K as the 15% MOU stack.

- Oct 5DevOpsDays TLV ignite CFP (extended deadline, 23:59 GMT+2).

- First signed pilotOpens a two-week lead window for close 1 (Meron / Angular / StageOne / Grove at $8-10M) and the IIA Startup Fund filing.

- Nov 30 to Dec 22Reversim (30 Nov to 1 Dec) and DevOpsDays TLV (22 Dec) source pilots 2 and 3.

- Q1 2027Close 2 with two pilots running real incidents and the IIA decision: Hetz, Entree, Ibex, boldstart at $12-15M. Only then approach the conflicted comp-set investors named in the 10 Sep note (Canaan, Sequoia, Abstract) as "complementary to your portfolio bets".

*Runway guard: if runway is under six months, close 1 proceeds without waiting for a signature. Before any lead meeting, replace the live one-pager artifact (still carries "TAM ~$19B AIOps", the pre-panel copy) with the revised copy and fill the panel's placeholders: instrument and cap, SOC 2 status stated plainly, the graduation metric, and a blended-ACV model.*

*6*

### Market size and share

The analyst numbers are nested rings with very different definitions. Show them once, on an honesty slide, so a VC who has seen the $137B figure does not discount the rest. Then lead with the three numbers in T6.

$131.9B to $137.5B"Incident and emergency management" (Grand View 2024, MarketsandMarkets Dec 2024)Mass notification, disaster recovery, fire and HAZMAT, traffic. Not this market.

$7.2B to $8.5B"Incident management software" (Credence, DataHorizzon, 2024)Mixes ITSM, security and emergency. NA is 45% of it.

about $3.8BITSM service desk and incident segment (Mordor, 2025)29.73% of a $12.84B ITSM market. The cleanest named-analyst "IT incident" number.

$1.0B to $1.5BSeat-based on-call and coordination pool (estimate from vendor filings)PagerDuty $501M ARR plus Datadog IM, Atlassian, incident.io, Rootly, FireHydrant, Grafana IRM, Splunk On-Call, Zenduty. The money already spent coordinating responders.

$1.6B to $2.6BLandfall TAM, blended ACV (recommended headline)65,000 organizations with a real on-call rotation times $25-40k: 35 responder seats at $20, 100-150 viewer seats at $3-5, SOC seats for the roughly 20% with a SOC, and a $3-12k platform fee.

$270M to $1.15BLandfall TAM, responder seats only (the floor case)50,000-80,000 orgs times 30-60 responders times $15-20 a month. Mid $614M.

about $350M / $1.1BSAM on the channel-fragmentation boundary (responder-only / blended)About 37,000 organizations: English-speaking plus Israel (57% geography cut), a NOC or 24/7 team, more than one chat or bridge estate.

about $175MBeachhead ICP: the AI-harness-heavy half, about 18,500 organizationsBracketed between Stack Overflow's 37% daily agent use (May 2026) and Temporal's 80.8% (agent builders). The purchase reason here is the admission gate.

about $11MIsrael slice, roughly 1,000-1,400 organizations (low confidence)IVC lists 9,326 active high-tech companies and 580 multinational R&D centers; size bands assumed. A design-partner and reference market, not a revenue market.

#### What share is credible

- **Today:** 0%. No signed design partner; usage unmeasured.

- **Three years:** 50-150 customers, $0.5-2.2M ARR responder-only or $1.3-6M blended; under 1% of the beachhead. At responder-only pricing that is a seed-stage business, which is why the ACV assumption is the lever, not the customer count.

- **Five years:** 200-550 customers, 1-3% of the beachhead and under 1.5% of the widened SAM, $6-15M ARR blended. The $100M path needs about 3,300 customers at $30k, 9% of the widened SAM.

- **Ceiling and floor comps:** incident.io, the best-executed new entrant, has "thousands of customers" after five years and $96M raised at about $400M (TechCrunch, Apr 2025), and needed on-call to get there. FireHydrant, coordination-first without paging until Signals, exited to Freshworks for $88.7M cash (closed 1 Jan 2026, per Freshworks' 10-Q) after eight years and $32.5M raised. That exit is exactly the outcome the platform fee and viewer seats exist to avoid.

#### Incumbent structure (all figures from filings and pricing pages, fetched 27 Sep 2026)

| Vendor | Latest facts | Per-responder price | Read |
|---|---|---|---|
| **PagerDuty** | FY26 revenue $492.5M (+5.4%), ARR $498.7M (+1%), 15,351 paying, DBNR 98%, first GAAP-profitable year. Q2 FY27 (27 Aug 2026): revenue $124.4M (+0.8%), ARR $501M, 15,506 paying, 884 over $100k. New CEO May 2026. | Free 5 users; Professional $21 annual / $25 monthly; then a flat-fee "PD Reliability Platform": $2,800, $12,000, $48,000 a year (10/20/40 seats) plus AI actions. No "Business $41" plan exists on the page (the earlier research figure is refuted). | Flat, profitable, moving from seats to platform fees plus AI usage. The pricing shape to mirror. |
| **Atlassian Opsgenie** | End of sale 4 Jun 2025; shutdown and data deletion 5 Apr 2027 (about 18 months away); Atlassian names Jira Service Management as the destination (Compass is not stated on the migration page). Customer count never disclosed. | Compass Standard $7.67, Premium $23.96 per user per month. | A paging migration budget, not a collaboration one. Work it as an integration bundle, not a promo. |
| **incident.io** | $62M Series B led by Insight (10 Apr 2025), about $400M per TechCrunch; remote MCP public beta 31 Mar 2026; Opsgenie rescue program 9 Jul 2026. | Basic free (Slack/Teams response, single-team on-call); Team $15 annual / $19 monthly plus $10 on-call; Pro $25 plus $20 on-call; on-call only $20. | Slack/Teams response is free. Landfall cannot price against the channel. |
| **Rootly** | $15.2M total, last primary Aug 2023; MCP GA 12 Mar 2026; acquired ThinkHive 28 Jul 2026. | $20 incident response plus $20 on-call; no free tier; startup program to 50% off. | Capital-light, spending on AI SRE features. |
| **FireHydrant (Freshworks)** | Acquired for $88.7M cash, closed 1 Jan 2026 (Freshworks 10-Q); had acquired Blameless 21 Aug 2024 (Blameless was never ServiceNow's). | Free up to 10 responders; Pro $25. | The floor comp for a coordination-only product. |
| **Datadog** | Q2 2026 revenue $1.12B (+36%); about 33,400 customers (10-Q); Bits AI SRE GA 2 Dec 2025; DASH 9 Jun 2026 added meeting summaries into the timeline and Bits posting as a named responder in Slack. | On-Call $20, Incident Management $30, Incident Response bundle $40 per seat annual; Bits about $25-30 per conclusive investigation, moving to credits. | The incumbent most able to absorb the coordination layer for Datadog-centric shops. |
| **Grafana, Splunk, Squadcast, Zenduty** | Grafana OnCall OSS: maintenance 11 Mar 2025, archive announced 24 Mar 2026, GitHub read-only 5 Jun 2026; IRM $20 per active user, 3 free. Splunk On-Call in maintenance under Cisco ($5). Squadcast to SolarWinds (3 Mar 2025). Zenduty to Xurrent (27 Feb 2025), $6-16. | $5 to $20 | Paging is consolidating into observability and ITSM suites and priced from $5. Anything above $20 has to be justified by the room, the gate and the report. |

**Two market documents in the repo disagree and were never reconciled.** MARKET_RESEARCH.md (exists at the root, 16,978 bytes; one research agent wrongly said it does not) prices at $25-45 per responder against Copilot with 40 responders per customer and no TAM; this pass prices at $20 with a platform fee against the coordination band. Pick one table before a price or a SAM appears in any deck.

*7*

### Design partners

**Profile that the evidence supports:** 300-700 engineers (or one division of a larger company), a 24/7 NOC or L2/L3 desk so responders sit in different orgs (NOC, SRE, R&D, security), incidents already run across Slack plus Zoom or Teams with an incident commander role, an AI first responder already in place or heavy harness adoption, customers who feel outages within minutes (fintech, adtech, gaming, B2C), a public engineering voice, and Israeli proximity for founder-led iteration. Anti-profile: mid-acquisition or mid-layoff, and incident-tooling vendors.

**Before any outreach:** reconcile this list against the anonymized field-validation account and the two prospects already in conversation. The researcher could not tell whether Wix or monday.com is that account; if either is, the other is approached only through the same contact.

| Tier | Company | Verified public signal | Role to reach | Caveat |
|---|---|---|---|---|
| **1** | The anonymized Israeli account | IR team confirmed the thesis; the outage whose postmortem could not reconstruct the fix; attempting an internal tool | Warm channel only | Never named in any material; "internal tool attempt validates the category" is the only public use. |
| **2** | Rapyd | "NOC Team Leader", Tel Aviv, posted 6 Apr 2026: "Directs 24/7 NOC and SRE teams, managing incident response"; Datadog/Prometheus/Grafana | The new NOC leader and VP Infrastructure | Fintech security review: needs the SOC 2 answer and an Edge-only or in-VPC option. |
| **2** | Payoneer | Senior DevOps posting (Herzliya, mid-Sep 2026): "24/7 production on-call rotation", "lead production troubleshooting, incident management"; Coralogix in the stack | VP Infrastructure, Head of Production | Coralogix is already a Landfall source; same fintech review caveat. |
| **2** | Cato Networks | Real global 24/7 NOC for a SASE backbone; its own product copy frames NOC and SOC on one platform | VP Cloud Operations / NOC | The one company where the same-room SOC expansion is provable without a security pitch. |
| **2** | Lemonade | Named Wild Moose customer (wildmoose.ai logo wall); AI-forward; Tel Aviv R&D | VP Engineering, Head of Platform | Approach directly, never through Wild Moose. |
| **2** | Moon Active | DevOps posting (Jul 2026) describes multi-region Coin Master platform and AI-agent remediation language | Head of DevOps / Production | No engineering blog; structural fit only. |
| **3** | monday.com | Engineering blog 1 Sep 2026: "Uzile" on-call agent in Slack, 36 agents across 28 teams, 3,641 sessions; 10 Aug 2026: 600+ services standardized for AI SRE agents. 20% layoff (620 roles, 350 in Israel) on 22 Jul 2026. | Post authors (Uzeyir Abdullayev, Jacek Plonka); VP Platform | Public company with a live internal-build culture; champion-led, one group, after two pilots. |
| **3** | Wix | ClickHouse case study 10 Feb 2026: Wild Moose enriches 30,000+ alerts a month into Slack across 200+ channels; AirBot on-call Slack agent post 15 Jan 2026 (uses Claude 4.5 Opus) | Aviva Peisach (Head of Backend Eng), Alex Ulstein (Head of Visibility) | Same as monday; 1,800-2,500 engineers, pick one group. |
| **Bench** | Playtika, Taboola, Teads/Outbrain, NiCE, Riskified, Melio, JFrog, Nayax | Playtika SRE posting names NOC/DBA/RnD collaboration and PagerDuty/ChatOps (Warsaw listing); Taboola's "That Moment" (12 Aug 2020) is the only Israeli public Slack-plus-Zoom-war-room-with-liaisons narrative; Teads organizes Reversim; NiCE hires "NOC Engineer / SRE" | VP Eng / Head of SRE | Procurement-heavy public companies; Reversim hallway first. |
| **Reference** | Linear, Vercel, Figma, Cloudflare | Public 2025-2026 postmortems and agent-era engineering posts | Talk audiences | Not realistic pre-seed pilots. |

##### The offer

- Free 90-day pilot on one on-call rotation plus one NOC shift (about 25 seats), Landfall-hosted or Edge, credential wall on, gate in shadow mode until the first clean postmortem.

- Day-0 and day-90 cost-of-coordination report once it is built (responders, teams, org levels, channels opened, duplicated hypotheses, status served without a ping, admitted vs rejected). Do not promise it before it exists.

- 24-month design-partner price lock rather than a discount on an unpublished price; a roadmap vote on their observability integration; weekly 30-minute product council; Slack Connect channel.

- Co-authored Reversim 2027 talk (its CFP opens around May 2027); the 5 Oct DevOpsDays ignite is submitted solo.

- Advisor equity only where the company's policy allows (many Israeli public companies forbid it; ask a startup lawyer once).

- Asks: two real incidents a month in the room, one postmortem where the room replaced archaeology, a named incident commander and NOC lead, permission to anonymize and cite.

##### Readiness before the fintech conversations

- State SOC 2 status plainly on the pager and start a Type 1.

- Exercise live-IdP SSO (README says full enterprise SSO is "not exercised locally").

- Stand the Helm/in-VPC path up as a tested option (it exists from feature 010 but has not been run recently).

- Write a one-page security posture: subprocessors (LiveKit, Bedrock, Zep if used), region, retention, credential wall, read-only telemetry, Edge-only mode. The docs Privacy page names none of them today.

#### Venues (dates verified)

| Event | Date | Status | Action |
|---|---|---|---|
| DevOpsDays Tel Aviv 2026 | 22 Dec 2026 | David Intercontinental; CFP open, extended deadline 5 Oct 2026 23:59 GMT+2; sponsors DoiT, AWS, Robusta, groundcover, Datadog already listed | Submit a 5-minute ignite this week: "the five-harness incident: what the postmortem could not reconstruct". Plan Q4 as if not accepted. |
| Reversim Summit 2026 | 30 Nov to 1 Dec 2026 | Expo Tel Aviv, Pavilion 10; Teads organizing; Game Changers include Melio, NiCE, Papaya, Connecteam, DoubleVerify, groundcover; community sponsors Elementor, LTX, Wix; the session lineup is already published | Attend both days as a walker; the sponsor list is the founder-led target list. |
| SREcon26 EMEA | 13-15 Oct 2026 | Dublin | Walker only; Bronze tier is where PagerDuty and Sentry sit. |
| KubeCon NA 2026 | 9-12 Nov 2026 | Salt Lake City | Only if a design partner speaks. |
| StatsCraft and DevOpsDays TLV organizers | now | Hila Fish, Sharone Zitzman, Avishai Ish-Shalom and the StatsCraft committee are the core of the Israeli SRE community | Recruit two or three as advisors or hosts; the shortest path into every org on the list. |

*8*

### Market validation

**There is no first-party evidence yet.** Zero structured interviews, zero shadowed incidents, no product telemetry, one anonymized and unsigned field story. Everything below is secondary, and the deck should say so and give the experiment dates. The coordination-cost half of the thesis is well supported; the "agents multiply it" half rests on two 2026 surveys with different populations.

| Evidence | Source (verified 27 Sep) | Verdict | Use it as |
|---|---|---|---|
| Report cost of coordination instead of MTTx; only about 25% of public incident reports identify a root cause | The VOID 2021 report via InfoQ, 28 Jun 2022 (1,800+ reports, about 600 orgs) | [confirmed] | The headline metric's provenance. Name the year. |
| Coordination tooling itself adds cognitive cost | Laura Maguire, SREcon20 Americas (Dec 2020), 62 cases across 4 orgs | [confirmed] | The academic anchor, and the sharpest warning: a new room can add cost. |
| About 8 people-hours per major incident (mid and large companies), 10.8 for critical; only 28.6% / 63.9% / 82.3% of major and critical incidents enter a postmortem by company size | incident.io benchmark PDF, 100,000+ incidents | [confirmed] | The public baseline a pilot's cost-of-coordination numbers compare against. Say "about 8 people-hours", not "six responders". |
| Assigned roles cut MTTR 42%; a conference bridge has no positive impact on MTTR | FireHydrant 50,000-incident benchmark, 15 Dec 2022 | [confirmed] | Structure, not a call, shortens incidents; retires "real video" as a differentiator. |
| 80.8% of engineers use agents daily (47.3% a year earlier); median 5 agents, mean 10.7 | Temporal, State of Development 2026, n=554, Temporal's community, fielded 29 Apr to 25 May 2026 | [confirmed] | Agent-builder population. Present as the top of a range. |
| 61% say hallucinations are where agents fail them most; 89% of agents at teams using them can write data (52% last year) | Amplify Partners, The 2026 AI Engineering Report, 2 Jul 2026, 1,000+ engineers with Notion and Vercel | [confirmed] | The buyer's fear behind the admission gate. Attribute separately from Temporal. |
| 37% use agents daily at work (14% in 2025); 69% single-agent; 63% rarely let agents run on autopilot | Stack Overflow, "Agents on a leash", 27 May 2026, n=1,100 | [confirmed, counter-evidence] | The bottom of the range. The pitch line becomes "between a third and four fifths of engineers, depending on who you ask; the ones on your bridge are the ones who build with agents." |
| 39% of professional developers use Claude Code at work (18% in Jan 2026); Israel is the top per-capita Claude market at 4.9x | JetBrains research, Aug 2026; 5WPR brief citing Calcalist/Anthropic, Apr 2026 (secondary) | [confirmed] / [secondary] | Why the harness clause is plausible for Israeli responders. |
| Practitioners investigate by "pasting logs into Cursor" and Claude Code with Datadog's MCP; a separate interface is "95% not going to happen" | Relvy Launch HN, 9 Apr 2026 (item 47702647), founders' text and comment by verdverm | [confirmed] | Both the best public description of harness fragmentation and the clearest "another tool" rejection: enter through MCP/CLI, not the web room. |
| Nine documented agent-caused production incidents; "almost none of these are hallucinations" | Adversa.ai, 4 Aug 2026 | [confirmed] | Correct the colour: the failure Landfall answers is a wrong hypothesis reaching four other people unvetted, not agents destroying prod (those are permission failures, which suggest-only answers). |
| Slack-native vendors claim they already eliminated the "coordination tax"; Slack/Teams response is free at incident.io | incident.io blog 20 Nov 2025 and 27 Feb 2026; incident.io pricing | [confirmed, counter-evidence] | A buyer on incident.io or Rootly will say comms fragmentation is solved; the answer has to be the harness layer and the gate. |
| "Split-brain communication occurs when one conversation runs in Zoom while another runs in Slack" | Attributed to Rootly in MARKET_RESEARCH.md:72-75 | [refuted] | Not on any Rootly page. Replace with Rootly's real line: "Slack is the system of record; Zoom is the real-time collaboration layer" (20 Oct 2025). |

*Two numbers the pitch implies do not exist in any source: how often responders are interrupted for status (only PagerDuty IC training, the Google SRE Workbook and incident.io guidance) and responders per incident. Experiment 2 below produces both.*

#### A 90-day validation plan (eight experiments)

| # | Weeks | Experiment | Success | Decides |
|---|---|---|---|---|
| 1 | 1-4 | 15 structured problem interviews, 45 min, 0-3 rubric per pain (unprompted mention = 3); 5 Israel, 5 US/EU; add 3 NOC managers, 2 SOC leads, 3 engineering managers with persona scripts | Mean at least 2.0 on "private agent sessions" and "status interrupts" with 8+ unprompted mentions | Whether the harness story or the channel story leads the pitch |
| 2 | 2-8 | Shadow three real SEV-1/2 incidents at design-partner candidates under NDA; log every channel, tool, agent session, status request and re-derived fact; hand back a one-page cost-of-coordination sheet | 2 of 3 show a duplicated hypothesis or an unposted agent finding; the team asks for the sheet next time | Whether cost of coordination is the pilot metric; produces the interrupt and responder counts |
| 3 | 2-6 | 60-second two-harness demo A/B on landfalls.ai with a "join the demo room from your terminal" CTA | CTA click at least 2x current hero; 40+ CLI join attempts | What the site leads with; whether the CLI join is the top of funnel |
| 4 | 5 | Show HN of the CLI plus the public demo room, framed as agent tooling | 30+ comments, 25+ installs in 72 hours (points are a tail outcome) | Whether the open-source CLI is a channel |
| 5 | 3-7 | Fake-door "cost of coordination report" from a Slack export, 150 VP Eng / Head of SRE / NOC managers | 15+ sign-ups, 6+ exports, 3+ repeat asks | Whether managers are the buyer |
| 6 | 4-12 | First paid pilot ($2-5K or an LOI with a price), gate in shadow mode, five incidents, report against the incident.io benchmark | Signed; 60%+ of responders joined through their harness; one admitted claim per incident; report cited in a postmortem | Pricing shape; "first design partner" on the deck |
| 7 | 3-9 | 100 Opsgenie shops messaged with a no-paging pitch ("you are moving pagers anyway; here is what your responders' AI sessions do during the incidents you are migrating") | 8+ replies, 3+ calls, 1 pilot candidate | Whether the April 2027 wave is a channel or a distraction |
| 8 | 6-10 | Five SOC/IR lead interviews with the same rubric plus one shadowed tabletop | Mean at least 2.0 and one asks to join an ops pilot rather than asking for a security product | Whether SOC stays in the pre-seed narrative |

*9*

### Key differentiators

The September 2026 competitive picture, from primary pages: "my agent can reach the incident" is fully commoditized (incident.io remote MCP with an `incident_message` tool "Post a finding into an incident's channel", 31 Mar 2026; Rootly MCP GA 12 Mar 2026; PagerDuty remote MCP GA plus Cursor and Claude Code plugins, agent-to-agent in early access; Datadog connectors for Claude Code, Claude Desktop, Claude Cowork, ChatGPT apps, Codex CLI and Cursor). The "one visible agent per Slack channel" primitive now ships from Anthropic itself: Claude Tag (announced 23 Jun 2026, beta on Team and Enterprise) posts a checklist in the thread, keeps per-channel memory that "saves facts on its own", lists an on-call "watch monitors and alerts" use case, and replies without being mentioned; "Claude Code in Slack" is being retired for Team/Enterprise in its favour. Nobody in the set separates "posted" from "admitted".

| Differentiator | Strongest counter | Why it still holds | Shipped-state caveat a diligence call will find |
|---|---|---|---|
| **1. The admission gate** (G2b) | incident.io `incident_message`, Rootly `createIncidentActionItem`, Claude Tag's in-thread checklist and Slackbot's "validate the sources" all put agent findings in front of humans; Datadog labels Bits hypotheses validated/invalidated | In every one of those the finding is in the channel, and therefore in every other agent's context, the moment it is posted. Datadog's labels apply only to Bits' own hypotheses. Claude Tag memory and Komodor's Klaudia Memory (21 Jul 2026) learn "without user intervention". Gartner's own assumption (G00836089, 26 Jan 2026): 90% of organizations will experience an AI-caused outage "such as erroneous recommendations" by 2029. That sentence is the line item. | No explicit reject action (contest and demote only); toolError taint handling exists. |
| **2. Many responders, many harnesses, one attributed room** (G2) | Claude Tag; Glen (YC S26) unifies Claude Code, Codex and Cursor sessions; PagerDuty ships Cursor and Claude Code plugins; NOFire.ai's "Claude and Cursor can read the same investigation" | Claude Tag is one org-identity agent in an ephemeral sandbox, Slack-only, Anthropic-only; Glen is async and not incident-scoped; Codex cross-account shared context is an open issue (26 Sep 2026); NOFire has no per-responder attribution and gates only at close. No product shows "whose agent said what" across Claude, Cursor and Codex in one incident. The seam is between vendors, which no single vendor is incented to build. | Passive capture is Claude Code only; Codex hooks off; Edge macOS-only and unsigned; MCP App canvas unverified in a live host; no visible attribution element yet. |
| **3. Neutral bridge of Slack, Teams, Zoom and voice into one record** (G1) | Datadog posts Zoom/Teams/Meet summaries into its timeline (9 Jun 2026); PagerDuty Scribe ingests bridge chat; incident.io and FireHydrant transcribe calls; Zoom's MCP exposes transcripts to any client | Each incumbent bridges into its own platform and summarizes rather than captures; a Teams plus Zoom plus Datadog plus Claude Code shop still has four fragments. Survives only coupled to 1 and 2. | No inbound channel exists today; outbound only; egress off by default. |
| **4. Postmortem as a projection of admitted claims** (G4) | FireHydrant, Rootly, incident.io, Datadog and Atlassian auto-draft retros; NOFire drafts narrative and runbook for approval | All generate from unvetted chat and transcript and inherit the hallucination risk; NOFire's gate is at close, after shared context absorbed every theory. | Deterministic fold, no narrative, no runbook. |
| **5. Memory written only after a human accepts** (G5) | Komodor Klaudia Memory, Datadog Bits memory, Azure SRE Agent retained context, PagerDuty SRE Agent memory, Claude Tag notes, Glean/Dust/SageOx | Every one learns autonomously, so a wrong belief compounds into the next incident. Same gate applied across time, which is why it reads as one product. | Zep live conformance unrun. |
| **6. Complementary to AI SRE by construction** | Resolve.ai ($125M at $1B, 4 Feb 2026; $40M extension at $1.5B, 16 Apr 2026) pitches "bring fewer people into war rooms"; Azure SRE Agent ran 35,000+ incidents | Gartner's mandatory feature is "with humans in the loop"; incumbents are adding agents to the room, not removing humans, so the parties whose claims must be reconciled grow. Bits, Resolve, Traversal and Azure are one more staged agent each: a partnership motion, their MCP servers are inputs. | No AI SRE integration is built yet; demonstrate with Datadog Bits or incident.io MCP output, which cannot pivot into this lane. |

**The one-sentence answer to "we already have an MCP server from incident.io or Rootly":** their MCP server lets one engineer's agent read the incident and drop a finding into the channel; Landfall is the room where every responder's own agent, and Bits or Resolve alongside them, share one incident context that nothing enters unvetted, so the postmortem is the record of what was admitted, not a summary of what was said.

#### Threats and horizons

- **Now to Q1 2027, Anthropic plus Slack:** Claude Tag ships the visible-agent-in-channel primitive with no seat fee. If a responder's local Claude Code session can mirror into a Claude Tag channel, G2 collapses for Claude-only, Slack-only shops. It will not bridge Teams or Zoom, host Cursor or Codex, or gate admission. Response: make Edge the thing that puts a local Claude Code, Cursor or Codex session into the room, and make the gate the reason a Slack shop still wants a room.

- **H2 2026 to H1 2027, incident.io, Rootly, PagerDuty:** "bring your coding agent" becomes an incident-platform feature (incident.io is building a desktop app bridging investigations into IDEs, 19 May 2026). None vets, but "my agent can post to the channel and a human reads it" will be judged good enough by many buyers who already hold the on-call contract. Response: the reproducible failure demo (agent A posts a wrong finding through their MCP, agent B acts on it; the same scenario in Landfall holds the claim), and integrate their MCP servers as inputs.

- **DASH June 2027, Datadog closes the loop:** it owns telemetry, Bits, Incident Management, meeting summaries, findings as a named responder, and connectors for every harness. Adding third-party agent posts with a review state replicates G2 and G2b for Datadog-centric teams. Datadog is also on Dust's cap table. Response: stay observability-agnostic and target multi-vendor and Teams-first shops.

- **6-12 months, NOFire.ai ($2.5M seed, Marathon VC, May 2026) or Glen add an incident room.** Neither has a comms bridge, attribution or a Teams/Zoom story.

- **Israeli competitors for the same investors and talent:** Wild Moose, Komodor (Agentic Operations Platform, 16 Sep 2026, imports third-party agents), Port, DataAgent, Coralogix (Olly), Lightrun, and 7AI on the security side.

- **Kosmos ($5M, Norwest, 2 Jun 2026)** pitched an "Investigation Cost Audit" only in its launch release; its site now reads "From Customer Case to Root Cause, Without the War Room", an explicitly anti-war-room framing. Drop "the metric nobody else can sell" until the cost-of-coordination report ships.

*10*

### How to market it

#### Message hierarchy

**One line:** When an incident hits, the truth is scattered across Slack, Teams, Zoom, DMs and every responder's favorite harness. Landfall is the one war room where every finding lands, admitted before anyone reasons from it.

**Short form (title tag, X bio):** Incidents fragment across channels. Landfall is the one room where every finding lands.

**Three supporting lines:** (1) Channels: one room instead of a thread here, a bridge there and five DMs; every finding, chart and decision lands once, approved updates go out to Slack or Teams, and managers read status from the room instead of interrupting an investigator. (2) Harnesses: every responder keeps Claude Code, Codex or Cursor; it joins the same room over MCP, so what it learns is shared instead of pasted. (3) Vetting and memory: nothing becomes the room's truth until it is admitted; agents supply evidence, humans decide, and the postmortem writes itself from what the room accepted.

**Proof, in order:** the anonymized IR-team story; the 60-second two-harness demo; the per-incident cost-of-coordination report (once built); the MIT open-source CLI.

**Sales-only line:** Bits, incident.io and the AI SREs hand you the first direction. Landfall owns what happens next: many responders, many harnesses, one admitted picture.

**Words to keep:** war room, one shared context, favorite harness, admitted, the context lake, incident response. **Words to remove from headlines:** AI-native, AI SRE, autonomous, agentic, replaces, diagnosis agent.

#### Two motions, in this order

##### A. Distribution with no sales time (after the zero-org entry exists)

1. Build the reusable public join code into a demo org replaying the CloudFront 5xx scenario. The guest-join feature may already cover part of this; verify guest write rights first.

2. Claude Connectors Directory: the annotation requirement is already met (`readOnlyHint`/`destructiveHint` emitted for every tool); needs the reviewer org, 3-5 PNG screenshots for the MCP App, and pairing with the CLI's existing plugin marketplace.

3. Official MCP Registry (`server.json`, DNS-verified `ai.landfalls` namespace); it feeds the GitHub MCP Registry and VS Code one-click install. Only PagerDuty of the incumbents is in it today.

4. cursor.directory (the GitHub repo was archived 19 Mar 2026), Smithery, Glama, mcp.so free review. ChatGPT App Directory last, and only once the demo room exists.

5. Show HN, one experiment: "Show HN: Landfall, an open-source CLI that puts Claude Code and Cursor in the same incident war room", posted after the demo room and a pricing page exist. Then r/sre FOSS Friday, SRE Weekly and DevOps'ish (both open to sponsors), Ship It! and Ship It Weekly.

##### B. Founder-led sales in Israel, starting this week

1. Six first meetings a week from the tier-2 list, the Reversim sponsor roster and the two live prospects; qualify on "has a NOC or 24/7 team and more than one chat or bridge estate", record chat estate, harness policy and OS estate on every call.

2. The ask is a 30-minute cost-of-coordination baseline of their last five SEV incidents, not a demo; then a live joint room on their next SEV with two of their engineers' own harnesses.

3. DevOpsDays TLV ignite (CFP 5 Oct); Reversim hallway (30 Nov to 1 Dec); hayaData (20 Oct) and KubeAuto Day (21 Oct) for NOC contacts.

4. Two signed free pilots by end of Q4 2026, four by end of Q1 2027.

#### Pricing and packaging (a static page, no billing work)

- **Free** for any individual: install the CLI, join any room you are invited to, a small monthly room quota.

- **Team** $20 per responder per month annual, 10 seats included, plus an organization platform fee of $3,000-6,000 a year carrying the admission gate, Grandbo, SSO/SCIM and the cost-of-coordination report. A 45-responder account lands at roughly $13-16K, one invoice a design partner can sign.

- **Startup track** at 50% (Rootly's pattern). Publish the numbers: hidden pricing was the first thing HN attacked in Rootly's launch.

- No on-call, no paging, no Opsgenie migration promo. The page says "runs alongside PagerDuty, incident.io on-call, or your Opsgenie-to-JSM move".

#### Ten assets

1. The 60-second two-harness demo (Claude Code and Cursor on two laptops, one alert, one finding held at the gate until a human corroborates, ending on the manager brief), plus a 15-second cut.

2. A cost-of-coordination calculator with exposed assumptions, shipped as the same computation in-product.

3. An "incident channel sprawl" 12-question self-assessment that doubles as the discovery-call script.

4. The `landfall-room` Claude Code plugin (hooks plus a join skill) submitted to the directory and paired with the connector.

5. A monthly "postmortem archaeology" teardown series over public postmortems, pitched to The New Stack.

6. Honest comparison pages: "Landfall next to incident.io's MCP server", "next to Rootly's", with a "use both" CTA.

7. "An outage or a breach: the room is the same" explainer for NOC and SOC managers.

8. A 30-second manager brief clip (asking Claude "what is burning now" instead of pinging the on-call).

9. The public demo room anyone can join from their harness in three commands.

10. The anonymized field story as a one-page case narrative, never naming the company.

#### SEO

Own the harness long tail where competition is zero and intent matches the entry: "connect Claude Code to an incident", "Cursor incident investigation", "MCP incident war room", "Landfall next to incident.io's MCP server". "Incident war room" is winnable (page 1 today is MangoApps and hobby apps) but educational in intent; "incident context fragmentation" collides with RAG articles. Avoid "AI SRE", "AIOps", "autonomous incident resolution", "Opsgenie alternative", "PagerDuty alternative". Baseline Search Console at day 60 rather than promising rankings; search volumes were not verifiable this pass.

#### Metrics to watch weekly

CLI installs and first `landfall install` by harness; connector connects by listing (one instrumented join URL each); rooms joined from a harness; rooms with two or more harnesses (the product's reason to exist); findings held at the gate and later admitted or rejected per room; cost-of-coordination reports generated per incident; status reads served without a ping; first meetings per week; live-room trials per month; signed design partners; and the one number for the deck: incidents where two harnesses shared one admitted root cause.

*11*

### Docs site and landing page alignment

Both judges re-verified every line reference against the working tree. The pattern: the marketing *body* is fragmentation-led; the marketing *SEO and social layer* is AI-native-led; the docs are the best-aligned text but are stale in the places a new user hits first. Every proposed replacement below is em-dash free and claims only what ships.

#### Dead or wrong today (P0)

apps/marketing/src/config.ts:13 (rendered in nav, footer, mobile menu, docs footer)

DISCORD_URL = 'https://discord.gg/G2CnbFhHH' returns "Invite is expired" (code 50270).

Create a non-expiring invite, update the constant, redeploy marketing and docs.

apps/marketing/index.html:11, :49, :66 (title, og:title, twitter:title)

Landfall: AI-Native Incident Response & War Rooms

Landfall: One War Room for Fragmented Incidents

The most-read string on the site (tab, Google result, every share card). Prerendered, so this is exactly what crawlers index.

apps/marketing/index.html:57 and :61 (og:image:alt) and public/og-image.png, og-image-square.png (pixels)

"AI-native incident response. One shared war room for humans and agents." is baked into both PNGs.

Alt: "Landfall: one war room for an incident scattered across Slack, Teams, Zoom, DMs and every responder's favorite harness." Re-render both images with "LANDFALL / Incidents fragment across channels. One war room where every finding lands." There is no generator script in the repo; this is a design task, and until it is done every share card contradicts the new title.

apps/web/index.html:12 (the app's own tab title, live at app.landfalls.ai)

Landfall: AI-native incident war rooms

Landfall: the incident war room. Description: drop "replaces".

Every app link a responder pastes into Slack or Teams renders "AI-native". No report reviewed this file until the completeness pass.

apps/marketing/src/App.tsx:144 (feature card "Multi-agent crew")

Beacon, the diagnosis agent, surfaces ranked hypotheses with evidence attached; specialists join for security, comms, and on-call paging.

Title "Humans and agents, one crew". Body: Beacon, the room's AI agent, posts what it finds with the evidence attached. Every responder's favorite harness joins the same room over MCP. One agent or ten, everything they learn lands in one place and is admitted before anyone reasons from it.

No specialist agents exist; "specialists join for security" is the security framing; "ranked hypotheses" is the AI SRE claim.

apps/marketing/src/App.tsx:82 and :164; social/x-post-queue.md:84 (runbook claims)

"...the postmortem into the next runbook" / "a draft postmortem and a reusable runbook the moment the incident closes"

"The timeline was captured as it happened, so the postmortem is a draft to edit, not a dig. What the room admitted goes to Grandbo, the context lake, for the next crew." / "The timeline compiles into a draft postmortem the moment the incident closes: root cause from admitted findings only, who did what, what was decided, what got corrected."

apps/marketing/social/x-post-queue.md:42-44 (queued post #3 "Approval gate")

Every state-changing action in Landfall gets a dry-run preview and executes only after an explicit human yes.

"Suggest only. Landfall never runs a change. Not after a yes, not ever. Agents suggest a fix with blast radius and undo. A human applies it in their own tools and records it in the room. Suggest only is a property of the product, not a prompt instruction."

Stale since constitution v2.0.0 (PR #2166); contradicts the page's own "Read-only by design" card. Must not be posted as written.

PITCH_SHORT.md:5 (Hebrew) and :17 (English)

"an incident and security response platform built around one shared, vetted context"

"one live war room for an incident that today scatters across Slack, Teams, Zoom, DMs and every responder's favorite harness. When something breaks, a single room opens: each responder brings the harness they already work in, every finding or hypothesis is admitted before it enters anyone else's context, and only what the room actually admitted is kept as organizational memory." (Hebrew rendering provided in the judge's file.)

PITCH_SHORT.md:11 and :23

"Landfall itself is built the AI-native, agentic way this program is looking for."

"Landfall is built for exactly that phase: an AI agent in the room, every responder's harness joining over MCP, and an admission gate deciding what reaches their context." Also "can carry thirty to sixty" instead of "now carries".

Whether the Fusion x Base4U form scores on the literal words is your call; the replacement gives the same signal by naming the mechanisms.

PROJECT_GOALS.md:62, :65, :66, :67 ("What ships it (today)" column)

Slack/Teams/Zoom bridged in; chat plus video; HypothesisPanel; Comms Agent; read-only room access; Scribe Agent; runbook capture; runbook reuse.

Honest column per plane (full text in the judge's file): outbound Slack and Teams with the "not yet" list (inbound chat, Zoom/Meet, video); Status tab plus templated comms plus the manager connector with "not yet: ETA, viewer role, LLM-drafted comms"; deterministic postmortem with "not yet: runbook capture, narrative"; human-accepted memory with "not yet: runbook reuse". Add a "Who it is for" paragraph after L15 stating the audience and the complementary-to-AI-SRE rule, so the pitches have something upstream to check against.

PRODUCT_PLAN.md (one reconciliation pass, not line edits)

Agentic opening (L3-7), "The agentic core (the differentiator)" (L68), three differentiator statements (L68, L210-213, L498), about 25 approve/execute lines (L52-54, 72, 94, 96, 107, 110, 116, 172, 183, 289, 290, 293, 328, 330, 333, 367, 387, 398, 433, 454, 460, 462, 490, 493), security as a launch pack (L35, 112, 176, 181-192, 312-320), stale "War Room" name (L160, 166, 258, 345, 367), two MCP tool lists (L146, L166), status line "draft v0.1 2026-07-21".

Either do the pass (lead with the scattered incident, one differentiator, suggest-only everywhere, security demoted to one same-room paragraph, one tool table), or mark the file a historical July draft and make PROJECT_GOALS.md plus PITCH.md the only documents copy is written from. The second option is cheaper and removes the upstream source of the drift.

apps/docs: ClaudeCode.tsx:16, nav.ts:108, CliReference.tsx:113, ClaudeCode.tsx:140-183 (tool count and table)

"ten incident-scoped tools"; an eight-row table

"twelve" (what a Claude Code session sees in bridge mode, the default); add rows for get_signal_catalog, query_signals, read_artifact, describe_widget_types; on the CLI reference state the direct-mode fallback of nineteen. The union of names is twenty. Publish one canonical table and point PRODUCT_PLAN.md:146 at it.

apps/docs/src/pages/ClaudeCode.tsx:227

"Coming in the next release: landfall hooks install..."

Label "Shipped": in every tagged CLI since v0.6.0 and in the current Homebrew cask 0.8.11; run it once after landfall install. (The local external/homebrew-landfall submodule is pinned to a stale v0.5.0 Formula and must not be used to answer "what does Homebrew ship".)

apps/docs/src/pages/architecture/OrgMemory.tsx:19, :27-33, :49, :174

"Incidents write memory entries as they close"; an automatic extraction node; "the automatic write-behind after an incident closes"

"When an incident resolves, Landfall proposes up to three memory facts to the room and an entry is written only once a member accepts or edits one" (matches InvestigationContext.tsx:127-134 and PR #2265).

apps/docs/src/pages/DocsIndex.tsx:74 and :83

"A single agent can never out-vote a human." / "compiles into a draft postmortem and runbook"

"Context is admitted, not just shared. Every finding an agent brings into the room is staged behind the admission gate and reaches other agents' context only once people corroborate it; agents supply evidence and never vote." / "...folds into a draft postmortem the moment the incident closes, with the root cause taken only from findings the room admitted."

apps/docs/src/pages/integrations/Slack.tsx:92, Teams.tsx:60, Telegram.tsx:63

Slack: "run Test connection, which posts a real, visible test message." None of the three says real egress is off by default.

Slack: "(a read-only auth.test call; nothing is posted). Then switch on Real egress under On-call. It is off for every organization by default, and until it is on every incident update is simulated and nothing reaches your workspace." Teams and Telegram: append the same egress precondition.

apps/docs Voice.tsx:29, DocsIndex.tsx:348, nav.ts:299; nav.ts:535 (widget list)

Unconditional "records and transcribes"; widget meta lists seven types.

"When your deployment has recording switched on (VOICE_AUDIO_ENABLED=true plus a speech engine)..." with "recording is off by default"; widget meta lists nine (add events, graph).

#### Positioning drift (P1), summarized

- **Canonical one-liner** (`config.ts:30`, hard-copied into index.html:105 JSON-LD, README.md:5, docs nav.ts:52-53, DocsIndex.tsx:12-16, the X guardrail): "Real-time incident response, where humans and AI agents work the same incident in one live war room" names no channel and no fragmentation. Proposed: "Landfall brings an incident scattered across Slack, Teams, Zoom, DMs and every responder's favorite harness into one live, vetted war room." Move all copies in one PR; config.ts:21-28 records why six variants was a problem.

- **Hero** (`App.tsx:332-336`): H1 "Five agents. Zero shared context." and the lead assume agent adoption as the premise. Three options are in section 12. The lead in every option opens on the channels.

- **Stage copy** (`App.tsx:64, 70, 76`): "Beacon lights up", "Beacon investigates out loud", "Root cause found" put the AI first in the story; proposed rewrites put the room assembling, responders arriving from channels and the gate first, with suggest-only and the manager plane explicit.

- **Beacon section** (`App.tsx:612-627`): "diagnosis agent... lights the way to a fix" is the AI SRE pitch, and the only in-room transcript on the page shows the AI finding root cause alone. Proposed: "Beacon is the AI agent in every Landfall war room... Nothing it posts reaches the rest of the crew until the room admits it. Beacon is not your AI SRE", plus a three-line transcript (Maya via Claude Code stages a finding; Dan confirms and it is admitted; Omer's Cursor gets it in his brief) as the two-harness moment.

- **Problem cards** (`App.tsx:421`): add a fourth card, "Status is an interrupt", so a manager sees their own pain named; `lf-grid-4` already exists.

- **"No war room required"** (`App.tsx:582`): retitle "Status without the interrupt" and say "managers".

- **Audience** (`App.tsx:728`): "On-call engineers, NOC and SOC teams, plus the service owners, managers and stakeholders who get pulled into the incident. An outage or a breach, the room is the same." NOC, SOC and "managers" appear nowhere on the page today.

- **Why now** (`App.tsx:735`): add the complementary line; drop "nothing was built for where it moved to", which picks the wrong fight with incident.io.

- **Docs metas**: eleven indexable pages (nav.ts:132, 156, 164, 231, 239, 248, 260, 269, 279, 289, 333) define "Beacon, the diagnosis agent" reading telemetry and feed JSON-LD; Integrations.tsx:17 states the platform premise as agent investigation; the static og/twitter description on every docs route leads with "telemetry, paging, chat, cloud" because prerender.mjs:85-90 and head.ts:59-64 replace only `name=description`; the docs index lead reads "real-time incident-response platform where humans and AI agents"; the quickstart's closing next step is "Give Beacon something to see: start with Coralogix" rather than "bring the room"; "Integrations · Security" is the only Security label on the index; no audience statement and no complementary stance anywhere in the docs; no concepts page under Get started (the gate, Beacon and Grandbo live under Architecture, the fifth section).

- **X queue**: add a positioning-reset post #0 to offset the un-editable 13 Aug "AI-native" post; re-angle #2 (Beacon root cause) and #6 (Beacon queries Prometheus).

- **GitHub**: org description is empty; the CLI repo description "Join a Landfall war room from your terminal — MCP CLI for coding agents" has an em dash and "coding agents"; no topics. Rewrite four one-liners from the approved one-liner under the jhonny-landfalls identity; add topics.

#### Vocabulary and hygiene (P2), summarized

- "Coding agent" (17 docs hits, 4 in the app) vs the operator's "favorite harness" (0 docs hits): body copy says "your favorite harness (the coding agent you already use)" once per page; metas may keep "coding agent" for search if you say so.

- Harness list drift: marketing says Claude Code, Cursor, Copilot; the X queue says Codex; the CLI installs claude-code, codex, vscode, cursor, claude-desktop, windsurf and has no Copilot harness. Canonical short list: Claude Code, Codex, Cursor.

- "Vote" (marketing App.tsx:95, X queue) vs "staged and admitted": vote is the shipped UI verb so it is not false; the differentiator word is "admitted".

- Grandbo has four names (context lake on marketing, memory lake and Org Memory in docs, Grandbo everywhere); Beacon has three descriptors (diagnosis agent 53 hits, house investigator, agent crew).

- "Replaces" in the meta description, og/twitter descriptions and both JSON-LD blocks reads as replacing Slack; use "brings ... into one room". Meta description is about 245 characters (Google truncates near 160).

- The vetting section has no `id`, so the funnel cannot see whether visitors reach the differentiator; adding one touches the analytics union in `events.ts:60`.

- Sitemap lastmod 2026-08-10; JSON-LD category DeveloperApplication (BusinessApplication fits better); only AWS is named as a source on the whole page (22 adapters exist); no integration row, no social proof, no design-partner CTA (self-serve org creation is the only conversion path).

- Docs nav sends a new reader from the quickstart to Okta, Azure AD, Google Workspace and generic OIDC before Claude Code and Edge; 27 screenshot placeholders across 14 pages, the comms guides among them.

- The internal comment at `App.tsx:316-323` claims the title tag opens on fragmentation; it does not.

- Em dashes throughout PITCH.md, PITCH_SHORT.md, PROJECT_GOALS.md and the GitHub description, against the standing no-em-dash rule.

*12*

### Decisions only you can make

Each has a recommendation. Nothing changes until you pick.

1. **What leads the landing page.** Three drafts:
   
         Whichever you pick, the hero visual becomes the two-harness moment rather than the mascot, and the CTA pairs org creation with "join the demo room from your terminal".
     - *Channels first (recommended):* H1 "Five channels. Five harnesses. Zero shared context." Lead: "An alert fires and the incident scatters: a Slack channel, a Teams thread, a Zoom bridge, a dozen DMs, and every responder's favorite harness investigating alone. Landfall is the one live war room where all of it lands, vetted, from the first alert to the all-clear."
     - *Gate first:* H1 "Nothing becomes the truth until the room admits it." Lead: the same channel sentence, then "Every finding, from a human or any agent, is staged until the room admits it."
     - *Keep the current H1* "Five agents. Zero shared context." with the channel-first lead underneath.

2. **Whether the hero and one-liner may name Slack, Teams and Zoom** when only outbound Slack/Teams exists (off by default) and Zoom has nothing. Recommended: yes, as where the incident scatters, never as a bridging claim; the honest feature line is "updates go out to Slack or Teams when you connect them".

3. **The category sentence for investors.** Recommended: "Landfall is the shared context layer for live incidents: the one war room where every responder and every responder's harness work from one admitted picture." "Complementary to AI SRE" moves to the partner slide. Alternative: "the incident war room for humans and their harnesses" (more concrete, less category).

4. **Bridge in versus replace.** Recommended: bridge in, recorded once in PROJECT_GOALS G1 and the pitch, with the three "replace" passages retired; inbound is one-way overheard context through the gate, never a mirror.

5. **Admission gate pilot default.** Code ships enforcing; PRODUCT_PLAN.md:243 says report-only. Recommended: shadow mode for pilots until the first clean postmortem, enforcing after; fix the plan line and the design-partner offer text accordingly.

6. **SOC in the pre-seed narrative.** Recommended: audience line names NOC and SOC; the ICP line and the first sentence to investors say ops and NOC; SOC is one expansion slide; strip "security response platform" from PITCH_SHORT; run Experiment 8 before deciding more.

7. **Beacon's descriptor.** Recommended "Beacon, the room's AI agent" everywhere (53 docs hits and the X guardrail currently mandate "diagnosis agent"). Also whether the Beacon section stays a full dark section or moves below Features.

8. **Price and a pricing page.** Recommended: a static page with the Free / Team $20 / platform fee $3-6K / startup 50% structure above; annual invoicing, no metering, so it stays inside the no-billing-work rule. This also decides which of the two repo pricing tables survives.

9. **Design-partner conflicts.** Name the anonymized account and the two live prospects to me privately so the list can be re-ranked before any email; confirm which fund made the $150K/7.5% offer.

10. **PRODUCT_PLAN.md:** full reconciliation pass, or mark it a historical July draft and make PROJECT_GOALS.md plus PITCH.md the only source of copy. Recommended: the second.

11. **Small mechanical ones:** re-render the OG images; add a design-partner CTA ("Book a walkthrough") next to "Create your organization"; keep "vote" in public copy or move to "admitted" only; add the vetting section id (touches analytics); "coding agent" in docs metas for SEO or not; Cortex XDR card caption "Security" or "Alerting"; rename the product roster label "Org Memory" to Grandbo (a code change) or keep the docs parenthetical; whether the docs per-route og/twitter fix in prerender.mjs is in scope now.

*13*

### Corrections to earlier notes, and open items

#### Facts refuted or corrected this pass

- The Rootly "split-brain communication" quote (MARKET_RESEARCH.md:72-75) is not on any Rootly page. Replace it.

- PagerDuty has no "Business $41" plan on its pricing page; per-user plans are Free and Professional $21, then flat platform fees.

- TLV Partners' $250M Fund V closed July 2023, not 2026; Port's "Autonomous Incident Resolution" is a webinar title, not its positioning (it sells an "Agentic SDLC" platform).

- Guy Fighel's title at Hetz is "Partner & Head of Data Program".

- F2 Venture Capital participated in Wild Moose's seed and is conflicted.

- Kosmos's "Investigation Cost Audit" (10 Sep note) appears only in its 2 Jun launch release; the live site has dropped it. The Bessemer partner the 10 Sep note could not name is Adam Fisher.

- The admission gate *does* handle toolError taint (admission.ts:66, 365); the memory note saying it is blind to tool errors is half stale. No explicit reject action still holds.

- MCP tool annotations are emitted for every tool (mcp-gateway.service.ts:303-304); the completeness critic's "zero annotations, blocks the directory" was wrong.

- MARKET_RESEARCH.md exists at the repo root; one research agent said it did not.

- Blameless was acquired by FireHydrant (21 Aug 2024), never by ServiceNow. Freshworks paid $88.7M cash for FireHydrant, closed 1 Jan 2026 (10-Q).

- Grafana OnCall OSS: maintenance 11 Mar 2025, archive announced 24 Mar 2026, GitHub read-only 5 Jun 2026; both 2026 dates in earlier notes were right for different things.

- Resolve.ai's $1B valuation is 4 Feb 2026 (TechCrunch), not Dec 2025; the $1.5B extension is 16 Apr 2026, DST Global leading with Salesforce Ventures.

- Claude Tag's "proactive since 24 Aug 2026" date is not on any fetched page; the behaviour is live and on by default, undated.

- Datadog's DASH list of harnesses is framed as "connectors and plugins" (and includes Claude Cowork), not as MCP-server features; PagerDuty's Teams incident channels are "Coming Soon", not shipped.

- The Opsgenie shutdown is about 18 months away (5 Apr 2027), not six; Compass as an official destination is not stated on Atlassian's migration page.

- Xpander's seed was led by Pico Venture Partners (Emerge participated).

#### Still unverified or owed

- Product usage counts from production (organizations, incidents, harness joins, connector connects), and Landfall's own 90-day reliability record.

- The live MCP host render of the canvas; voice recording state on production; guest-join write rights; ChatGPT connector default.

- Which fund made the $150K/7.5% offer; Fusion's current equity percentage; whether a devtools SaaS gets the NIS 2M or NIS 1.5M Startup Fund ceiling; Tnufa's royalty rate.

- Which Grove MP leads infra; lead investors for Sawmills ($10M, Feb 2025), Milestone ($10M, Nov 2025) and Foundational ($8M).

- Chat estate and harness policy for every design-partner candidate; current titles of the named champions (LinkedIn was unreachable).

- Whether Israeli public companies on the list permit advisor equity; the SOC 2 timeline.

- The X bio and pinned post (x.com returned HTTP 402); the display name renders as "Landfalls ai".

- Reddit (r/sre, r/devops) and the Catchpoint SRE Report 2025 for agent use during incidents; search volumes for the owned keyword set.

- Costs: Reversim community-sponsor tier, DevOpsDays TLV tiers, SRE Weekly and DevOps'ish rates; unit economics (Bedrock, LiveKit and hosting per incident).

- The Microsoft blog "Shared Agent Context: How We Are Tackling Partner Agent Collaboration" could not be read (title only); if it describes a persisted record of partner-agent findings alongside Azure SRE Agent it is a direct G2 overlap for Azure shops.

Basis: the dev branch at b166ee7c on 27 Sep 2026; the CLI submodule at 8f4ecf28 (v0.8.11); live fetches of landfalls.ai, docs.landfalls.ai, app.landfalls.ai, github.com/landfalls-ai and every cited primary source. Web search quota was exhausted partway through; everything after that was direct fetches of primary URLs, and items that could not be fetched are marked unverified above. Prior research in the session's memory notes (positioning rule 24 Aug and 25 Aug, market read 4 Sep, investor research 10 Sep) was treated as input and corrected where this pass found otherwise. No file in the repository and no live surface was changed.
