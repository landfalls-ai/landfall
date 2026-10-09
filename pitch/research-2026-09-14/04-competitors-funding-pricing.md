# 04 — Competitive landscape, funding, M&A and pricing (as of 2026-09-14)

Method: every figure below was checked against a page opened on 2026-09-14 (WebFetch) or, where
the primary was unreachable (JS-rendered pricing pages, 403/503), against a named secondary. The
web-search budget for this session ran out mid-stream, so a few items are marked *could not open*.
Confidence: **HIGH** = primary opened; **MEDIUM** = reputable secondary or SEC-derived mirror;
**LOW** = vendor marketing / unverified / not opened. Vendor MTTR claims are quoted only as claims.

Headline findings (details below):

1. **The "split-brain" quote Landfall attributes to Rootly is incident.io's** (blog, 8 Jan 2026). Fix before it goes on a slide.
2. **Every Group-1 vendor now ships its own investigation agent and an MCP server.** incident.io (Investigations + MCP on Team plan and up), Rootly (AI SRE + Apache-2.0 MCP, GA 2 Apr 2026), FireHydrant (MCP since Jul 2025), PagerDuty (SRE Agent early access Q2 2026; local MCP archived 4 Sep 2026 in favour of a hosted remote MCP), Datadog (Bits Investigation GA 2 Dec 2025). "Your agent can reach the incident record" is table stakes.
3. **Nobody hosts the voice/video bridge.** All of them integrate Zoom/Meet/Teams and transcribe it (incident.io Scribe, Rootly AI Scribe, FireHydrant AI transcripts, Harness AI Scribe, Datadog Zoom/Teams). The live room is still Slack + a Zoom link.
4. **Nobody vets what enters shared context.** Still true after re-checking every product page opened here.
5. **Consolidation is real and cheap:** FireHydrant $88.7M (closed 1 Jan 2026), Deductive AI ~$70M cash (closed 21 Aug 2026, per Elastic's 10-Q; press said "up to $85M"), Jeli $29.7M, Squadcast/Blameless/ThinkHive undisclosed. Investigation agents are being bought by platforms; coordination tools are selling for <$100M.
6. **PagerDuty is flat, not for sale (verifiably):** FY26 revenue +5.4%, ARR +1%, NRR 98%; Q2 FY27 revenue +0.8%; FY27 guide *below* FY26 revenue; CEO replaced 11 May 2026. The "PE interest" story is from January 2024.
7. **Resolve AI is at $1.5B (Apr 2026), not $1B (and not Dec 2025).**
8. **Datadog lists Incident Response at $40/seat/month** — the highest per-seat incident price found, and a better ceiling anchor than the $19–20 in `MARKET_RESEARCH.md`.

---

## (a) Master tables

### Group 1 — Incident coordination ("the Slack-channel room")

| Company | Latest funding / status | Sells (their words) | Own investigation agent? | Responder's own agent (Claude Code / Cursor / Codex / Copilot)? | Live voice/video? | Unit of work | List price (per user/mo) | Conf. |
|---|---|---|---|---|---|---|---|---|
| **incident.io** | $62M Series B, 10 Apr 2025, led by Insight Partners; Index, Point Nine; ">$96M in total". Valuation not disclosed ($400M is secondary chatter). | "AI agents that resolve incidents with you" | **Yes** — "Investigations: Agentic root cause analysis"; "tests hypotheses with an adversarial agent" | **Yes via MCP** — "MCP" listed on Team/Pro/Enterprise; Investigations "can hand off to coding agents… anything connected via MCP". Named clients not listed. | No native. "Scribe" (Pro+) transcribes calls; live call routing / phone trees are for paging. | Incident (Slack/Teams channel) | Basic Free; Team $15 annual / $19 monthly (+$10 on-call); Pro $25 (+$20 on-call); Enterprise custom; On-call-only $20 | HIGH (pricing, blog); MEDIUM (MCP date) |
| **Rootly** | ~$15.3M total (Tracxn; primary blocked). Acquired **ThinkHive** 28 Jul 2026 (terms undisclosed). | "AI-native on-call and incident management platform" | **Yes** — "Where AI SRE agents and fast-moving teams resolve incidents together"; AI SRE priced "contact" | **Yes** — open-source MCP server (Apache-2.0), "for Cursor, Windsurf, Claude, and other MCP clients"; Claude Code, Codex, Gemini CLI listed; ~218 tools; **GA 2 Apr 2026** | No native. Zoom auto-created per incident, auto-recorded; "AI Scribe Meeting Bot" in Essentials | Incident | Incident Response Essentials **$20**; On-Call Essentials **$20**; AI SRE and Enterprise: contact | HIGH (pricing, GitHub, blog); MEDIUM (funding total) |
| **FireHydrant** (Freshworks) | Acquired by **Freshworks**: announced 15 Dec 2025, **closed 1 Jan 2026, $88.7M cash incl. $4.3M cash acquired** (Freshworks 10-Q, Q1 2026). Acquired Blameless 21 Aug 2024 (undisclosed). | "AI-powered Incident Management software" | **No autonomous investigation.** "FireHydrant AI – summaries, meeting transcripts, triage, retros, follow ups", Enterprise only | **Yes** — MCP server user guide 22 Jul 2025: "manage incidents, alerts, and retrospectives directly through AI assistants like Claude or Cursor" | No native; meeting transcripts (Enterprise) | Incident | Free; Pro **$25/responder/mo billed annually**; Enterprise custom | HIGH (pricing, blogs); MEDIUM (10-Q via StockTitan mirror) |
| **PagerDuty** (NYSE: PD) | Public. FY26 (to 31 Jan 2026): revenue **$492.5M +5.4%**, ARR **$498.7M +1%**, NRR **98%** (106% prior), 861 customers >$100k. Q2 FY27 (27 Aug 2026): revenue **$124.4M +0.8%**, ARR **$501M**, NRR 98%. FY27 guide **$488.5–496.5M** (below FY26). CEO **John DiLullo replaced Jennifer Tejada 11 May 2026**; CFO Eric Prengel 22 Jun 2026. **No take-private found**; Bloomberg "PE interest, ~$2.4B EV" story is **11 Jan 2024**. | "Operations Cloud"; "the essential control plane for AI operations" (CEO) | **Announced, not GA** — Spring 2026 release (12 Mar 2026): "SRE Agent" as "virtual responder", "deeply integrate into the team's roster and escalation policies"; early access Q2 2026; fully autonomous responder early access H2 2026 | **Yes** — Mar 2026 ecosystem: Cursor, GitHub Copilot, Claude plugin, "30-plus AI partners"; official local MCP (Apache-2.0; Cursor, VS Code, Claude Desktop) **archived 4 Sep 2026 → hosted Remote MCP Server** | No native; Zoom meetings created by response plays | Incident / alert (agent sits on escalation policy) | Free (5 users); Professional **$21 annual / $25 monthly**; Business **$41 / $49**; Enterprise custom; "PagerDuty Advance" AI Actions bundled (1k/5k/20k) | HIGH (IR releases, 8-K, pricing, newsroom, GitHub) |
| **Atlassian** (JSM / Opsgenie / Compass) | Public. **Opsgenie end of sale 4 Jun 2025; end of support 5 Apr 2027**; customers directed to JSM ("alerting and on-call features are now available in Jira Service Management"). | JSM: "Service Collection" | Not found (Rovo/Atlassian Intelligence drafts; no autonomous investigation page opened) | Not verified this session | No native; Slack/Teams/Zoom integrations | Ticket/incident | **Could not open** — pricing page is JS-rendered; licensing page says "pricing is progressive… volume discounts" | HIGH (Opsgenie dates); LOW (pricing) |
| **Blameless** | Acquired by FireHydrant 21 Aug 2024, price not shared; FireHydrant "secured additional funding" in the deal | — | — | — | — | — | — | HIGH |
| **Jeli** | Acquired by PagerDuty: announced 2 Nov 2023, completed 15 Nov 2023, **$29.7M** | Incident analysis | — | — | — | — | — | MEDIUM (MarketScreener) |
| **Transposit** | **Shut down** ("A Heartfelt Farewell"); "Harness will be licensing the product and technology developed at Transposit". $50.4M raised historically. | — | — | — | — | — | — | HIGH (site); MEDIUM (raise) |
| **Zenduty → Xurrent IMR** | Now "Xurrent IMR (Formerly Zenduty)"; ~$2.2M raised pre-deal; deal date not found | On-call + incident | No | Not verified | No | Alert/incident | Starter **$6**; Growth **$16**; Enterprise custom | HIGH (pricing); LOW (deal) |
| **Squadcast** | Acquired by **SolarWinds**, announced 3 Mar 2025, terms undisclosed (not "SquadCast" the podcast tool — name collision) | "on-call alerting and incident response" | — | — | — | — | — | HIGH |
| **Grafana IRM / OnCall** | Grafana Labs (private). **OnCall OSS: maintenance 11 Mar 2025, archived 24 Mar 2026** → Grafana Cloud IRM | "Incident Response and Management" | Grafana Assistant (not verified as autonomous) | Grafana MCP exists (not opened) | No | Alert/incident | Pro: **$19/mo platform fee incl. 3 active IRM users, then $20/active IRM user** | HIGH |
| **Datadog Incident Management** | Public. | "One platform from alert to incident resolution" | **Yes** — Bits Investigation (see Group 2) | Datadog MCP server exists (not opened here) — LOW | No native; "Zoom to launch video calls for incidents"; "Microsoft Teams to create channels and video meetings" | Incident / alert | **Incident Response $40/seat annual ($58 on-demand)**; Incident Management $30 ($43.20); On-Call $20 ($29); AI Credits $500/500 (annual), $1.30/credit; Bits Investigate ≈6.5 credits ≈ **$6.50–8.45 per investigation** | HIGH (price list, docs) |
| **ServiceNow** (ITOM / Now Assist) | Public. No published pricing. | ITSM/ITOM; "AI Agents for ITSM" on top tier | Yes (claimed) | Not verified | No | Ticket | Now Assist ITSM **$38–42/user/mo list** (VendorBenchmark, Feb–May 2026) | LOW |
| **Microsoft Teams** | — | Collaboration; Copilot "Intelligent Meeting Recap" | No incident product | n/a | **Yes — it *is* the bridge** | Channel/meeting | Copilot $30 add-on (below) | LOW |

### Group 2 — AI SREs / autonomous investigation

| Company | Latest funding | Sells | Own agent | Your agent? | Voice/video | Unit | Pricing | Conf. |
|---|---|---|---|---|---|---|---|---|
| **Resolve AI** | **$125M Series A at $1B, 4 Feb 2026** (Lightspeed; Greylock, Unusual, Artisanal, A*); **$40M extension at $1.5B, 16 Apr 2026** (DST Global + Salesforce Ventures); ">$190M" total; customers Coinbase, DoorDash, MongoDB, MSCI, Salesforce, Zscaler | "AI for running and operating software in production" | Yes (multi-agent) | Not mentioned | No | Alert/incident | Not public | HIGH |
| **Traversal** | **$48M seed + Series A**, out of stealth 18 Jun 2025; Sequoia led seed, Kleiner Perkins led A; NFDG, Hanabi; DigitalOcean, Eventbrite, Cloudways | "The AI SRE agent for the enterprise – it autonomously troubleshoots, remediates, and even prevents…"; ">90% accuracy on hundreds of high-impact incidents" (claim) | Yes | Not mentioned | No | Alert/incident | Not public | HIGH |
| **Cleric** | **$5.5M seed led by Vertex Ventures US, 9 Dec 2025; $9.8M total**; Zetta | "Prevent Production Incidents with AI Agents"; "reads by default" with write access opt-in | Yes | Not mentioned | No (Slack) | Alert/change | Not public | HIGH |
| **NeuBird** (Hawkeye/Falcon) | **$19.3M, 6 Apr 2026, led by Xora Innovation**; Mayfield, M12, StepStone, Prosperity7; ~$64M total; Falcon engine Apr 2026 | Autonomous AI SRE agents; "90% MTTR reduction" (claim) | Yes | Not mentioned | No | Alert | Not public | MEDIUM |
| **Datadog Bits Investigation** (ex "Bits AI SRE") | GA **2 Dec 2025**: "tested against more than 2,000 customer environments", "Tens of thousands of investigations have run to date". 5 Mar 2026: "2x faster", 3–4 min typical; shares to Slack/Teams, opens Incident Response; "MCP-powered tools"; `bits.md` config | Autonomous investigation on alert | Yes | MCP-powered tool calls (Datadog-side) | No | Alert | ≈6.5 AI credits/investigation (above) | HIGH |
| **Komodor** (Klaudia) | **$90M raised**; Tel Aviv + SF; "3X more ARR" since Klaudia (25 Feb 2026); **Klaudia Memory 21 Jul 2026**; "Representative Vendor in the 2026 Gartner Market Guide for AI SRE Tooling" (via NeuBird roundup) | AI SRE for Kubernetes/cloud-native | Yes (multi-agent, Mar 2026) | Not mentioned | No | Alert/cluster | Not public | HIGH (funding, dates); MEDIUM (Gartner) |
| **Harness AI SRE** | Public-ish (private, late-stage). Licensed Transposit's tech. | "Incident response that starts with answers"; **Human-Aware Change Agent** (29 Jan 2026): "AI Scribe captures key decisions… from live conversations" in **Slack, Teams, and Zoom** | Yes | Not mentioned | No native; listens to Zoom | Incident | Not public | HIGH |
| **Azure SRE Agent** | Microsoft. GA 10 Mar 2026 (date from roundup; GA page body not retrievable). Pricing: **4 AAUs/agent-hour always-on** + active flow per 1M tokens: Claude Opus 4.6 100/500/10/125 AAU (in/out/cache-read/cache-write), GPT 5.3 Codex 35/280/3.5/0; doc example "Incident investigation ≈35.3 AAUs (Opus) / 11.7 (Codex)". **$/AAU not on the page** ("$0.10" is third-party). | "digital site reliability engineer" | Yes | n/a | No | Alert/task | Consumption (AAU) | HIGH (pricing doc); MEDIUM (GA date) |
| **Parity** (YC S24) | Seed (Lombardstreet). **The YC page for Parity now shows "CreativeMode — Lovable for Minecraft mods" with the same founders** (Spearman, Smith, Tsaw) → apparently pivoted; drop from the slide. | — | — | — | — | — | — | HIGH (YC page) |
| **Deductive AI** → **Elastic** | Seed $7.5M (CRV) Nov 2025. TechCrunch 17–18 Jun 2026: "up to $85 million", ~$1M ARR. **Elastic 10-Q: acquired 21 Aug 2026 "for cash consideration of approximately $70 million"**; PR 24 Aug 2026. | "AI-powered investigation platform" | Yes | — | — | Alert | — | HIGH (SEC, PR); MEDIUM (TC) |
| **Wild Moose** | **$7M seed, 28 Oct 2025, led by iAngels**; YC, F2, Maverick; NY HQ | AI "first responder"; RCA "in under one minute" (claim) | Yes | — | No | Alert | — | HIGH |
| **Cast AI** | $108M Series C Apr 2025 (G2VP, SoftBank VF2); **>$1B valuation 12 Jan 2026** (Pacific Alliance Ventures) — Kubernetes automation, adjacent not core | "Kubernetes automation platform" | Partial | — | — | Cluster | — | HIGH |
| **Sedai** | $20M Series B, 16 Jun 2025 (AVP); ~$35M total | "self-driving cloud" | Autonomous actions (not investigation) | — | — | Resource | — | MEDIUM |
| **Shoreline** → **NVIDIA** | Reported ~**$100M**, Jun 2024 (Bloomberg via SiliconANGLE) | Incident automation/runbooks | — | — | — | — | — | MEDIUM |
| **AutonomOps** | No funding disclosed on site | "Agentic AI SRE Platform"; "Agentic War Room"; "Incidents 91% faster" (claim) | Yes | — | No | Alert | 30-day trial; no list price | HIGH (site) / LOW (claims) |
| **RunWhen** | $3M seed (True Ventures); "5,000 sessions/year at $25K" | SRE agent orchestration, skills via MCP | Partial | Yes (MCP skills for any agent) | — | Session | $25K/yr | LOW (Bronto roundup) |
| **Causely** | $8.8M seed Jun 2023; ~$14M total | "causal AI" reliability layer | Partial | — | — | — | — | HIGH (seed) / MEDIUM (total) |
| Fixie | Not verified — omitted. | | | | | | | |

### Group 3 — Shared-context / "multiplayer agent" layers

| Company | Funding | Sells | Incident-scoped? | Vets claims? | Price | Conf. |
|---|---|---|---|---|---|---|
| **Dust** | **$40M Series B, 18 May 2026, co-led by Abstract + Sequoia; Snowflake Ventures + Datadog**; ">3,000 organizations", ">300,000 agents"; 51k MAU / zero churn 2025 / >$60M total (Sifted) | "a shared system where humans and agents can work together in parallel, with the same context, tools, and aligned goals" | No | No | Not on blog ("Contact sales") | HIGH / MEDIUM |
| **SageOx** | **$15M seed, 6 May 2026, led by Canaan**; A.Capital, Pioneer Square Labs, Founders' Co-op; Seattle | "shared context infrastructure for AI-native teams" (Team Context, Ledger of Work, Ox CLI) | No | No | n/a | MEDIUM (BusinessWire/GeekWire 403; Fenwick/pulse2/finsmes via search) |
| **Glen** | **YC Summer 2026** (not W26); founder Nikos Dritsakos; no priced round found | "Institutional Learning Layer for Every Agent in Your Company" — Claude Code, Codex, Cursor sessions + Slack, PRs, tickets, docs, call transcripts; "29% reduction in token spending, 21% faster" (Composio) | No | No | n/a | HIGH (YC page) |
| **Mosaic / Ocean** (YC S26) — *new, not in Landfall docs* | YC S26; ~2,000 installs, 37 orgs syncing (self-reported, 7 Sep 2026) | Real-time shared workspace syncing Claude Code / Codex / Cursor sessions; "Ocean" = shared memory across sessions | No | No | n/a | MEDIUM (Wavect review) |
| **Glean** | **$150M Series F at $7.2B, 10 Jun 2025, led by Wellington**; ~$770M total; disclosed ">$100M ARR" last fiscal year. **"$300M ARR May 2026, +89%" is a Sacra *estimate***. | Enterprise knowledge graph / agents | No | No (ranking) | Not public | HIGH (round) / MEDIUM (ARR) |
| **Endstack** | YC **Fall 2024**; Sam & Josh Park | "The complete, collaborative workspace for humans and agents" (cloud desktop) | No | No | n/a | HIGH |
| **mem0** | **$24M seed + Series A, 28 Oct 2025** (Basis Set led A; Kindred seed; Peak XV, GitHub Fund, YC); 41k stars, 14M downloads, 186M API calls Q3 2025 | Agent memory layer (plumbing) | — | — | — | HIGH |
| **Letta** | $10M seed, Sep 2024 (Felicis); no 2026 round found; "$70M post" in Landfall docs unverified | Agent memory | — | — | — | MEDIUM |
| **Zep** | YC W24; $0.5–2.3M (conflicting) | Temporal knowledge-graph memory | — | — | — | LOW |
| **Slack** (Salesforce) | — | Business+ **$15 annual / $18 monthly** (up from $12.50 — +20%, announced 17 Jun 2025); Pro $7.25 / $8.75; Enterprise+ contact. "Slackbot (personal AI agent)" on all plans. **Agentforce: $2/conversation, $500 per 100k Flex Credits, $125/user/mo add-on, $5/user/mo Agentforce User License** | Yes (channel) | No | | HIGH |
| **Microsoft 365 Copilot** | — | **$30/user/mo** annual, on top of a qualifying base licence; Copilot Business $21 (≤300 users) | Teams = bridge | No | | MEDIUM (MS pages 503; Learn confirms add-on + prerequisites) |
| **Zoom Workplace** | — | Pro **$14.16**; Business **$18.33** ($15.58 first year); AI Companion included in paid plans; Custom AI Companion +$12 | Yes (bridge) | No | | MEDIUM (tech.co, updated 8 Sep 2026; zoom.us JS-rendered) |
| **Google Workspace** | — | Starter **$7** ($8.40 flexible); Standard **$14** ($16.80); Plus **$22** ($26.40); Gemini bundled (add-ons discontinued) | Meet = bridge | No | | MEDIUM |

---

## (b) M&A / exit comps (last ~3 years)

| Date | Acquirer → Target | Price | What it says | Conf. |
|---|---|---|---|---|
| 9 Feb 2023 (closed 12 May 2023) | Francisco Partners → Sumo Logic | **$1.7B** ($12.05/sh, 57% premium) | Sub-scale observability goes private | MEDIUM (FP/SEC via search) |
| 19 Jul 2023 (closed Sep 2023) | Dell → Moogsoft | Undisclosed | AIOps correlation absorbed by infra vendor | HIGH (Dell PR) |
| 2023 (closed Nov 2023) | Francisco Partners + TPG → New Relic | **$6.5B** ($87/sh) | *Could not open primary this session* | LOW-MEDIUM |
| 2 Nov 2023 (closed 15 Nov 2023) | PagerDuty → Jeli | **$29.7M** | Incident-analysis point tool = sub-$30M | MEDIUM |
| 18 Mar 2024 | Cisco → Splunk | **~$28B** ($157/sh) | Observability platform scale | HIGH |
| Jun–Jul 2024 | NVIDIA → Shoreline | reported **~$100M** | Runbook automation | MEDIUM |
| 21 Aug 2024 | FireHydrant → Blameless | Undisclosed (+ new funding for FireHydrant) | Coordination consolidates | HIGH |
| 3 Mar 2025 | SolarWinds → Squadcast | Undisclosed | On-call + IR into observability | HIGH |
| 23 Apr 2025 | Datadog → Metaplane | Undisclosed | Data observability | HIGH |
| 5 May 2025 | Datadog → Eppo | reported **$220M** (Upstarts) | Experimentation | MEDIUM |
| 15 Dec 2025 → **closed 1 Jan 2026** | Freshworks → FireHydrant | **$88.7M cash** (incl. $4.3M cash acquired) | Well-known IR tool ≈ $85M net | MEDIUM (10-Q mirror) |
| 12 Jan 2026 | Pacific Alliance Ventures → Cast AI (strategic, >$1B val.) | undisclosed | K8s automation unicorn | HIGH |
| 24 Mar 2026 | Grafana OnCall OSS archived | — | On-call OSS → Cloud IRM | HIGH |
| 5 Apr 2027 (announced 2025) | Atlassian retires Opsgenie | — | On-call folded into JSM | HIGH |
| 28 Jul 2026 | Rootly → ThinkHive | Undisclosed | IR vendor buys agent-reliability | HIGH |
| 21 Aug 2026 (PR 24 Aug) | Elastic → Deductive AI | **~$70M cash** (10-Q); press "up to $85M", ~$1M ARR | AI-SRE seed startup ≈ 70× ARR | HIGH / MEDIUM |
| n.d. 2026 | Harness licenses Transposit tech; Transposit shuts | — | Coordination tool exits without an exit | HIGH |
| n.d. | Xurrent → Zenduty (now Xurrent IMR) | — | Long-tail on-call consolidation | LOW |
| Context | BigPanda: $190M at **$1.2B**, Jan 2022 (Advent, Insight); +$20M ext.; no exit | — | AIOps unicorn, stalled | HIGH / MEDIUM |

Read-across: platform buyers pay $70–90M for a coordination or investigation startup with ~$1M–low-8-figure ARR; the two >$1B outcomes in the category are pure-play investigation (Resolve $1.5B) and infra automation (Cast AI), both **not** coordination.

---

## (c) Pricing table (list, per user or seat per month, opened 2026-09-14 unless noted)

| Product | Price | URL |
|---|---|---|
| Slack Pro / Business+ | $7.25 / **$15** annual ($8.75 / $18 monthly) | slack.com/pricing |
| Zoom Workplace Pro / Business | **$14.16** / $18.33 (AI Companion included) | zoom.us/pricing (via tech.co) |
| Google Workspace Standard | **$14** ($16.80 flexible), Gemini included | workspace.google.com/pricing (via emailvendorselection) |
| incident.io Team / Pro | **$15** annual ($19 monthly) / **$25**; on-call +$10 / +$20 | incident.io/pricing |
| Rootly Incident Response / On-Call | **$20** / **$20**; AI SRE: contact | rootly.com/pricing |
| FireHydrant Pro | **$25**/responder, annual; AI Enterprise-only | firehydrant.com/pricing |
| PagerDuty Professional / Business | **$21** / **$41** annual ($25 / $49 monthly) | pagerduty.com/pricing |
| Grafana Cloud IRM | $19/mo base (3 users) + **$20**/active IRM user | grafana.com/pricing |
| Datadog Incident Response / Incident Mgmt / On-Call | **$40** / $30 / $20 per seat annual ($58 / $43.20 / $29 on-demand) | datadoghq.com/pricing/list |
| Datadog Bits Investigation | ≈6.5 credits ≈ $6.50 (annual bundle) – $8.45 (on-demand) per investigation | datadoghq.com/pricing/list |
| Xurrent IMR (Zenduty) Growth | $16 | zenduty.com/pricing |
| Microsoft 365 Copilot | **$30** add-on (annual); Business $21 | microsoft.com/microsoft-365-copilot (secondary for $) |
| Salesforce Agentforce | $2/conversation; $500/100k credits; **$125**/user add-on; $5/user licence | salesforce.com/agentforce/pricing |
| ServiceNow Now Assist ITSM | $38–42 list (not published) | vendorbenchmark.com (LOW) |
| Azure SRE Agent | 4 AAU/agent-hour + tokens (≈35 AAU per Opus investigation); $/AAU not published | learn.microsoft.com/azure/sre-agent/pricing-billing |
| Atlassian JSM | could not open (JS-rendered) | — |

Implication for the pitch: the $45/responder "collaboration frame" in `MARKET_RESEARCH.md §3` is **inside** the existing incident-tooling band once on-call is added (incident.io Pro + on-call = $45; Datadog Incident Response alone = $40). It is not a stretch price; it is the going rate for the room.

---

## (d) Competitor quotes on fragmentation (verbatim, URL opened)

1. **incident.io** — *Incident communication best practices: Keep stakeholders informed*, 8 Jan 2026, https://incident.io/blog/incident-communication-best-practices (HIGH)
   > "Split-brain happens when one conversation runs in Zoom while another runs in Slack without synchronization. Critical context gets lost and responders waste time re-establishing what's already been discussed."
   > "Limit war room participation to people actively resolving the incident. Anyone else may ask questions about why the incident happened, which creates distractions and wastes valuable time."
2. **Traversal** — *War Room*, AI SRE Glossary, https://www.traversal.com/glossary/war-room (HIGH)
   > "At its worst, it's a sprawling bridge where too many people watch one person investigate, decisions get made by social momentum rather than evidence, and the incident extends because the room never narrows."
3. **Rootly** — *Incident Response Communication Plans*, https://rootly.com/incident-response/communication (HIGH)
   > "Do not allow discussions to split across side channels, which creates confusion and inconsistency."
   Also *Slack vs Zoom Showdown*, 20 Oct 2025, https://rootly.com/sre/rootly-war-room-automation-slack-vs-zoom-showdown-for-sres: "Slack provides persistence, context, and structure, while Zoom provides speed and depth when live coordination is necessary."
4. **FireHydrant** — *The 7 Most Common Incident Mistakes*, 20 Nov 2025, https://firehydrant.com/blog/the-7-most-common-incident-mistakes-and-how-to-prevent-them/ (HIGH)
   > "Without structure, communication becomes noisy. Stakeholders ping responders directly, updates get missed, and teams waste precious time answering the same questions over and over."
5. **PagerDuty** — *During an Incident*, PagerDuty Incident Response guide, https://response.pagerduty.com/during/during_an_incident/ (HIGH)
   > "Too many people discussing at once can become overwhelming, so we should try to maintain a hierarchical structure to the call if possible."
6. **Datadog** — *What Is Incident Management?*, https://www.datadoghq.com/knowledge-center/incident-management/ (HIGH)
   > "Without incident management, responders often default to a patchwork of existing tools designed for non-incident work, creating more opportunities for miscommunication or mistakes."
   Product page: "Triage, escalate, coordinate, and remediate without switching tabs or rebuilding context across different tools."
7. **Harness** (the "agents listening to the bridge" thesis, in their words) — 29 Jan 2026, https://www.harness.io/blog/harness-ai-january-2026-updates (HIGH)
   > "The AI Scribe captures key decisions, timestamps, symptoms, and 'right before this happened…' moments from live conversations, filtering out unrelated chatter." (Slack, Teams, Zoom)
8. **Komodor** — *The War Room of AI Agents*, 11 Dec 2025 (HIGH)
   > "To solve real-world, full-stack production mysteries, you don't need a single superintelligent agent. You need a coordinated team of specialized agents working together."

Not found in any opened competitor page: an explicit admission that responders run their **own** AI agents privately during incidents. The closest are Glen ("query the original agent behind any code line") and Mosaic ("investigations… trapped in individual terminals" — reviewer's paraphrase, MEDIUM). Atlassian's handbook page could not be opened (nav-only render).

---

## (e) Corrections to Landfall's current docs

`COMPETITIVE_LANDSCAPE.md` (root) and `MARKET_RESEARCH.md` §1.3, §2–§4:

1. **§1.3 misattributes the "split-brain" quote to Rootly.** It is incident.io's (8 Jan 2026). Rootly's own line is the "side channels" sentence above. Fix wording *and* the source line in §Sources ("Rootly and Traversal published glossaries").
2. **Resolve.ai: "$1B valuation Dec 2025"** → $1B was **4 Feb 2026** (Series A $125M, Lightspeed); now **$1.5B** (16 Apr 2026, $40M, DST + Salesforce Ventures), >$190M raised.
3. **Deductive AI: "agreed June 2026, up to $85M"** → **closed 21 Aug 2026 for ~$70M cash** (Elastic 10-Q). Keep "~$1M ARR" only as TechCrunch-reported.
4. **FireHydrant: "closed Jan 2026"** → closed **1 Jan 2026**; $88.7M is *cash incl. $4.3M cash acquired* (Freshworks 10-Q).
5. **Glean: "$300M ARR (+89%)" stated as fact** → Sacra *estimate*; Glean has only disclosed ">$100M ARR" (Jun 2025). Series F is **Jun 2025**, not 2026.
6. **Glen: "YC 2026"** → **YC S26** (Summer 2026); founder Nikos Dritsakos; no priced round.
7. **Missing entrant:** **Mosaic/Ocean (YC S26)** — shared Claude Code/Codex/Cursor sessions, "investigations… trapped in individual terminals". Closest thing to Landfall's G2 in the market; add to §2 and §4.
8. **incident.io MCP "March 2026"** — date could not be re-verified (blog/docs 404); MCP is confirmed on the pricing page (Team and up) and on the Investigations page. **Rootly MCP GA is 2 Apr 2026** (Apache-2.0), FireHydrant MCP since **22 Jul 2025**, PagerDuty hosted remote MCP since **Sep 2026**. Reword to "every Group-1 vendor ships MCP".
9. **PagerDuty:** "ARR grew 1% in fiscal 2026" is right; add Q2 FY27 revenue **+0.8%**, ARR $501M, NRR 98%, **FY27 guidance below FY26 revenue**, and the **CEO change (11 May 2026)**. No take-private exists; if the deck says "PagerDuty exploring a sale", that is a Jan 2024 Bloomberg story.
10. **"Datadog's Bits investigations doubled quarter over quarter"** — could not be sourced (earnings transcripts not reachable). Use the GA release's "tens of thousands of investigations… more than 2,000 customer environments" instead.
11. **Gartner "under 5% in 2025 to 85% by 2029"** — could not be sourced. Only "Representative Vendor in the 2026 Gartner Market Guide for AI SRE Tooling" (Komodor, via NeuBird's roundup) was found. Do not put the 85% on a slide without the Gartner document ID.
12. **Cleric "explicitly observation + recommendation only (no writes)"** → now "reads by default", write access opt-in, "proposes fixes". Soften.
13. **Parity** appears pivoted (YC page = CreativeMode, same founders); **Transposit** shut down (Harness licensed the tech); **Zenduty** is Xurrent IMR; **Squadcast** went to SolarWinds (Mar 2025); **Grafana OnCall OSS** archived 24 Mar 2026. Remove or footnote.
14. **Pricing §3: "incident.io / Rootly $19–$20"** → incident.io Team $15 annual/$19 monthly (+$10 on-call), Pro $25 (+$20); Rootly $20 (+$20 on-call); FireHydrant $25; PagerDuty $21/$41; **Datadog Incident Response $40**. Use $40 as the ceiling anchor and note incident.io Pro+on-call = $45.
15. **"Slack Business $15 after a 20% rise in Jan 2026"** → rise announced **17 Jun 2025** ($12.50 → $15 annual); effective date not verified.
16. **Komodor** ($90M, Tel Aviv+SF, Klaudia Memory 21 Jul 2026) and **Rootly/ThinkHive** (28 Jul 2026) check out. **Harness** now sells "AI SRE" with an AI Scribe that listens to Slack/Teams/Zoom — this overlaps Landfall's "capture the bridge" story more directly than the July doc's "change-correlation" framing.
17. **§4 map row "incident.io / Rootly: MCP: one agent → one record"** is still accurate and is the sharpest wording; keep it, extend it to PagerDuty and FireHydrant.

---

## Best lines for a pitch

- "Split-brain happens when one conversation runs in Zoom while another runs in Slack without synchronization." — **incident.io**, 8 Jan 2026 (the $96M-funded incumbent describing the problem it hasn't solved).
- "A sprawling bridge where too many people watch one person investigate, decisions get made by social momentum rather than evidence." — **Traversal**, glossary.
- Every incident-coordination vendor now ships an MCP server (Rootly GA 2 Apr 2026, PagerDuty hosted Sep 2026, FireHydrant Jul 2025, incident.io on Team+): *one agent reaching one record is solved; many agents sharing one vetted record is not.*
- "Tested against more than 2,000 customer environments… tens of thousands of investigations" — **Datadog**, Bits GA, 2 Dec 2025: investigation is commoditising inside the telemetry vendors; the room is not.
- PagerDuty: revenue +0.8% YoY (Q2 FY27), NRR 98%, FY27 guided below FY26, CEO replaced May 2026 — the paging-era incumbent is not where the budget is going.
- Coordination tools are trading at $30–90M (Jeli $29.7M, FireHydrant $88.7M, Deductive ~$70M); the >$1B outcome in this space (Resolve $1.5B) is an agent, and every Group-3 shared-context company (Dust $40M, SageOx $15M, Glen, Mosaic) is **async and unvetted**.

## Could not verify (searched, not found or unreachable)

Atlassian JSM list prices (JS-rendered); incident.io MCP launch date and $400M valuation; "Bits investigations doubled QoQ"; Gartner 85%/2029; New Relic $6.5B primary (memory-consistent, not opened); Rootly total raised (Tracxn 403); SageOx primary PR (403 ×2); Microsoft Copilot official price page (503 ×3); Zenduty→Xurrent deal date; Letta "$70M post"; Datadog official MCP page; Fixie (omitted).

## Sources (opened unless marked)

- https://incident.io/pricing · https://incident.io/blog/incident.io-raises-62m · https://incident.io/ai-sre · https://incident.io/blog/incident-communication-best-practices
- https://rootly.com/pricing · https://rootly.com/ai-sre · https://github.com/Rootly-AI-Labs/Rootly-MCP-server · https://rootly.com/blog/rootly-mcp-goes-ga-up-to-95-less-tokens-used-daily-by-enterprises · https://rootly.com/blog/why-rootly-acquired-thinkhive · https://rootly.com/incident-response/communication · https://rootly.com/sre/rootly-war-room-automation-slack-vs-zoom-showdown-for-sres · https://docs.rootly.com/integrations/zoom/zoom
- https://firehydrant.com/pricing/ · https://firehydrant.com/blog/firehydrant-mcp-server-user-guide/ · https://firehydrant.com/blog/the-7-most-common-incident-mistakes-and-how-to-prevent-them/ · https://www.freshworks.com/press-releases/freshworks-to-deepen-its-it-service-and-operations-portfolio-with-acquisition-of-firehydrants-ai-native-incident-management-and-reliability-platform/ · https://www.stocktitan.net/sec-filings/FRSH/10-q-freshworks-inc-quarterly-earnings-report-a3f5948c8cdd.html (10-Q mirror) · https://firehydrant.com/blog/press-release-firehydrant-acquires-blameless-to-further-solidify-enterprise/ (via search)
- https://www.pagerduty.com/pricing/ · https://investor.pagerduty.com/news/news-details/2026/PagerDuty-Announces-Fourth-Quarter-and-Full-Year-Fiscal-2026-Financial-Results/default.aspx · https://investor.pagerduty.com/news/news-details/2026/PagerDuty-Announces-Second-Quarter-Fiscal-2027-Financial-Results/default.aspx · https://www.sec.gov/Archives/edgar/data/0001568100/000114036126020610/ef20072978_ex99-1.htm (CEO change 8-K) · https://www.pagerduty.com/newsroom/pagerduty-operations-cloud-spring-2026-release/ · https://www.pagerduty.com/newsroom/pagerduty-expands-ai-ecosystem-to-supercharge-ai-agents/ · https://github.com/PagerDuty/pagerduty-mcp-server · https://www.pagerduty.com/integrations/zoom/ · https://response.pagerduty.com/during/during_an_incident/ · https://www.techzine.eu/news/infrastructure/115235/pagerduty-sparks-acquisition-interest/ (Jan 2024) · Jeli $29.7M: MarketScreener (via search)
- https://www.atlassian.com/software/opsgenie/migration · https://www.atlassian.com/licensing/jira-service-management
- https://www.transposit.com/ · https://www.zenduty.com/pricing/ · https://www.solarwinds.com/company/newsroom/press-releases/solarwinds-acquires-squadcast-unifying-observability-and-incident-response · https://grafana.com/pricing/ · https://github.com/grafana/oncall
- https://www.datadoghq.com/pricing/list/ · https://www.datadoghq.com/about/latest-news/press-releases/datadog-launches-bits-ai-sre-agent-to-resolve-incidents-faster/ · https://www.datadoghq.com/blog/bits-ai-sre-deeper-reasoning/ · https://docs.datadoghq.com/service_management/incident_management/ · https://www.datadoghq.com/knowledge-center/incident-management/ · https://www.datadoghq.com/product/incident-response/ · https://www.datadoghq.com/blog/datadog-acquires-metaplane/ · https://techcrunch.com/2025/05/05/datadog-acquires-eppo-a-feature-flagging-and-experimentation-platform/
- https://resolve.ai/news/resolveai-raises-125-million-series-a · https://resolve.ai/news/Series-A-extension-and-Resolve-AI-Labs · https://www.traversal.com/blog/launch-announcement · https://www.traversal.com/glossary/war-room · https://vvus.com/news/announcing-our-investment-in-cleric/ · https://cleric.ai/ · https://www.tamradar.com/funding-rounds/neubird-ai-19-3m-agentic-sre (secondary) · https://www.globenewswire.com/news-release/2026/02/25/3244671/0/en/Komodor-Triples-Revenue-as-AI-Driven-Site-Reliability-Engineering-SRE-Reshapes-Cloud-Native-Operations.html · https://finance.yahoo.com/technology/ai/articles/komodor-expands-ai-sre-platform-130400602.html · https://komodor.com/blog/the-war-room-of-ai-agents-why-the-future-of-ai-sre-is-multi-agent-orchestration/ · https://neubird.ai/blog/top-ai-sre-tools (Gartner mention) · https://www.harness.io/products/ai-sre · https://www.harness.io/blog/harness-ai-january-2026-updates · https://learn.microsoft.com/en-us/azure/sre-agent/pricing-billing · https://azure.microsoft.com/en-us/pricing/details/sre-agent/ · https://www.ycombinator.com/companies/parity · https://ir.elastic.co/News--Events/news/news-details/2026/Elastic-Completes-Acquisition-of-Deductive-AI/default.aspx · https://www.sec.gov/Archives/edgar/data/0001707753/000170775326000054/estc-20260731.htm · https://www.digitalapplied.com/blog/elastic-acquires-deductiveai-ai-sre-2026-analysis (cites TechCrunch) · https://www.prnewswire.com/news-releases/wild-moose-emerges-from-stealth-with-7-million-seed-round-to-redefine-site-reliability-engineering-with-ai-302595845.html · https://cast.ai/press-release/cast-ai-valued-at-over-1-billion-with-the-launch-of-its-gpu-marketplace/ · Sedai BusinessWire 16 Jun 2025 (via search) · https://siliconangle.com/2024/06/19/nvidia-reportedly-acquires-incident-automation-startup-shoreline-100m/ · https://autonomops.ai/ · https://www.causely.ai/blog/causely-raises-8-8m-in-seed-funding-to-deliver-it-industrys-first-causal-ai-platform · RunWhen via https://bronto.io/resources/articles/ai-sre-landscape-2026-66-tools-evaluated (search)
- https://dust.tt/blog/series-b-multiplayer-ai · https://sifted.eu/articles/dust-series-b-40m (search) · SageOx: https://www.fenwick.com/insights/experience/fenwick-represents-sageox-in-15m-seed-funding, https://www.finsmes.com/2026/05/sageox-raises-15m-in-seed-funding.html (search; primaries 403) · https://www.ycombinator.com/companies/glen · https://wavect.io/blog/mosaic-yc-s26-shared-agent-sessions-review/ · https://news.crunchbase.com/venture/ai-powered-work-assistant-glean-valuation-jumps/ · https://sacra.com/c/glean/ · https://www.ycombinator.com/companies/endstack · https://mem0.ai/series-a · Letta: PR Newswire Sep 2024 (search) · Zep: Crunchbase/CB Insights (search)
- https://slack.com/pricing · https://slack.com/blog/news/june-2025-pricing-and-packaging-announcement · https://www.salesforce.com/agentforce/pricing/ · https://learn.microsoft.com/en-us/copilot/microsoft-365/microsoft-365-copilot-licensing · Copilot $30/$21: https://justinmckelvey.com/blog/microsoft-365-copilot-pricing (search, secondary) · https://tech.co/web-conferencing/zoom-pricing-guide · https://www.emailvendorselection.com/google-workspace-pricing/ · https://vendorbenchmark.com/blog/servicenow-ai-now-assist-pricing-benchmark
- https://newsroom.cisco.com/c/r/newsroom/en/us/a/y2024/m03/cisco-completes-acquisition-of-splunk.html · Sumo Logic: https://www.franciscopartners.com/media/sumo-logic-to-be-acquired-by-francisco-partners-for-17-billion (search) · https://www.dell.com/en-us/dt/corporate/newsroom/announcements/detailpage.press-releases~usa~2023~07~dell-technologies-announces-intent-to-acquire-moogsoft.htm · https://www.bigpanda.io/press-release/190million-funding-leader-of-aiops/
