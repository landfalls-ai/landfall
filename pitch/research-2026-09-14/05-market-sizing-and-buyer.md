# 05 — Market sizing (bottom-up) and who buys / champions incident tooling

Research date: 2026-09-14. Method per `STANDARDS.md`: every figure names the primary source and the URL actually opened; confidence is HIGH (primary opened), MEDIUM (reputable secondary), LOW (vendor claim / could not open). Access notes: reddit.com and old.reddit.com are blocked from this environment; G2, Gartner Peer Insights, TrustRadius and Grand View Research returned HTTP 403; PeerSpot and Hacker News (Algolia API + item pages) were reachable and are used instead. Web-search budget ran out after ~200 queries, so a handful of items are flagged "not verified" rather than guessed.

---

## Part A1 — Bottom-up sizing worksheet (responder seats, not AIOps TAM)

The logic: Landfall sells seats to people who are *in the response loop* of a software incident (responders + the managers who get pulled in), at a price anchored to what incident.io / Rootly / PagerDuty already charge per user per month. Each input below is sourced; the multiplication is the founder's, and the two assumption rows are marked as such.

| # | Input | Value | Source (opened) | Confidence |
|---|---|---|---|---|
| 1 | Professional developers worldwide | **36.5M** professional (47.2M total incl. amateurs), Q1 2025 | SlashData, "Global developer population trends 2025": "the number of professional developers grew significantly—by 70%—from 21.8 million to 36.5 million" (bottom-up method: GitHub/SO accounts, employment stats, 29 survey waves of 10k+ devs). https://www.slashdata.co/post/global-developer-population-trends-2025-how-many-developers-are-there | HIGH |
| 2 | US software developers (SOC 15-1252) | **1,687,890** employed, May 2025 (1,656,880 in May 2023) | BLS OEWS Table 1, May 2025 (https://www.bls.gov/news.release/ocwage.t01.htm); BLS OES May 2023 page (https://www.bls.gov/oes/2023/may/oes151252.htm). Note: the often-quoted "1.9M" is the OOH projections series, which bundles QA analysts and testers: "1,905,400" jobs in 2025, "+10 percent 2025–2035" (https://www.bls.gov/ooh/computer-and-information-technology/software-developers.htm). Use 1.69M for developers proper. | HIGH |
| 3 | Share of developers in dedicated ops roles | SO 2025 (n=43,560 for the role question): "DevOps engineer or professional" **2.3%**, "Site reliability engineer" **0.1%**, "Cloud infrastructure engineer" 1%, "Engineering manager" 2.4%, "Senior executive" 1.3%. SO 2024 (n=58,950): DevOps specialist 1.7%, SRE 0.5%, Cloud infra 1.1%, Manager 2.1%. | https://survey.stackoverflow.co/2025/developers ; https://survey.stackoverflow.co/2024/developer-profile | HIGH (the 2025 SRE 0.1% looks like a relabelled category — cite 2024's 0.5% alongside it) |
| 4 | Share of reliability practitioners who are on call | "Do you participate in any on-call rotation?" 2025: **Yes 55%, I participate only in escalations 22%, No 23%** (2024: 55/20/25). Incidents responded to in last 30 days: Zero 14%, 1–5 40%, 6–10 23%, 11–20 13%, 21–50 6%, >50 4%. | Catchpoint, *The SRE Report 2025* (n=301, July–Aug 2024, 68% North America), pp.14, 41. PDF: https://resources.catchpoint.com/hubfs/Website%20Assets%20-%20Briefs,%20EBooks,%20etc/The%20SRE%20Report%202025%20Catchpoint.pdf | HIGH for the sample; the sample is SRE-heavy, so it is an upper bound for "all developers" |
| 5 | Managers are in the loop too | "Higher-level managers are just as involved, if not more, in incidents. Perhaps it's because managers get called into most calls and postmortems for each of their direct reports." By rank, share with zero incidents in 30 days: IC 19%, team lead 18%, 1 mgmt level 13%, 2 mgmt levels 7%. | Catchpoint SRE Report 2025, p.42 (same PDF) | HIGH |
| 6 | On-call ownership | "In nearly 70% of organizations, each team is responsible for their own on-call rota"; "Over 40% of participants were not compensated for on-call" | incident.io on-call survey (n=200+, June 2022) https://incident.io/blog/uncovering-the-mysteries-of-on-call | HIGH (small, old sample) |
| 7 | Share of *all* developers who are ever on call | **Not found** in any 2024–2026 representative survey (searched SO, JetBrains, incident.io, PagerDuty, Catchpoint). Working assumption for the worksheet: 30–50% of professional developers at companies with production services; treat as an explicit assumption on the slide. | — | LOW (assumption) |
| 8 | Price anchor per responder seat | incident.io: Team "$19/user/month (monthly)" / "$15/user/month (annual)", Pro "$25/user/month", On-call add-on "+$10" / "+$20", On-call only "$20/user/month", free Basic tier. Rootly: Incident Response "$20 per user/mo", On-Call "$20 per user/mo", up to 50% off for <100-employee startups, "pay what you can" <25 employees. PagerDuty: Free "up to 5 users", Professional "$25" ($21 annual), Business "$49" ($41 annual), Enterprise custom; "Stakeholder License" sold as an add-on. | https://incident.io/pricing ; https://rootly.com/pricing ; https://www.pagerduty.com/pricing/ | HIGH |
| 9 | Incident volume anchor | "Our customers address over 900 million incidents, process billions of events, and run millions of workflows each year" | PagerDuty FY2026 10-K https://www.sec.gov/Archives/edgar/data/1568100/000156810026000012/pd-20260131.htm | HIGH |
| 10 | Number of US firms by size (the account universe) | 2022 SUSB (released 4/10/2025): total firms 6,395,635; **500+ employees: 21,041**; **1,000+: 10,641**; 5,000+: 2,262; 20,000+: 546. (Breakdown: 500–749: 6,974; 750–999: 3,426; 1,000–1,499: 3,412; 1,500–1,999: 1,777; 2,000–2,499: 1,091; 2,500–4,999: 2,099; 5,000–9,999: 1,124; 10,000–19,999: 592; 20,000+: 546.) Information sector (NAICS 51): 89,332 firms. | US Census Bureau, SUSB 2022, `us_naicssector_large_emplsize_2022.xlsx` https://www2.census.gov/programs-surveys/susb/tables/2022/ | HIGH |
| 11 | Companies with "200+ engineers" | No public count exists; the closest citable proxy is firms with 1,000+ employees (10,641 US) and the vendor-disclosed account bases in A2 (Datadog ~32,700 customers, PagerDuty 15,351 paid). Worldwide firm counts by size were not found in a citable form this session. | — | LOW |

**Worked example (founder's arithmetic, sources above):** 36.5M professional developers × 30–50% in a production on-call loop (row 7, assumption) = 11–18M potential responder seats worldwide; US only: 1.69M × 30–50% = 0.5–0.85M. At a blended $15–25/user/month (row 8) that is $2–5B/yr of worldwide seat revenue for the *response layer specifically* — an order of magnitude below the AIOps/observability TAMs in A3, which is the point: it is the defensible number. Add manager/stakeholder seats (row 5: managers are as involved as ICs; PagerDuty sells a separate "Stakeholder License") as a multiplier the founder can argue for, not assume.

Cross-check from the top: PagerDuty's $498.7M ARR over 15,351 paid customers ≈ $32k per customer; 861 customers >$100k. If Landfall's wedge is the 10,641 US firms with 1,000+ employees at a PagerDuty-like $30k, that is ~$320M — a realistic SAM, not a TAM.

---

## Part A2 — Vendor public metrics (customers, penetration, scale)

| Vendor | Metric | Exact wording / number | Source | Conf. |
|---|---|---|---|---|
| PagerDuty | Paid customers | "15,351 as of January 31, 2026, compared to 15,114 in the prior year"; "more than 35,000" free + paid ("approximately 14% growth") | Q4 FY26 release https://www.pagerduty.com/newsroom/pagerduty-announces-fourth-quarter-full-year-fiscal-2026-financial-results/ | HIGH |
| PagerDuty | >$100k ARR | "grew 1% to 861 as of January 31, 2026" | same | HIGH |
| PagerDuty | Enterprise penetration | "Nearly half of the Fortune 500, half of the Forbes AI 50, and approximately two-thirds of the Fortune 100 rely on PagerDuty" | FY26 10-K (URL above) | HIGH |
| PagerDuty | Retention | Dollar-based net retention "98% as of January 31, 2026, compared to 106% in the prior year" | Q4 FY26 release | HIGH |
| Datadog | Customers | "approximately 32,700 customers in over 160 countries" (Dec 31, 2025) | FY25 10-K https://www.sec.gov/Archives/edgar/data/1561550/000162828026008819/ddog-20251231.htm | HIGH |
| Datadog | >$100k ARR | "about 4,310 customers with ARR of $100,000 or more, an increase of 19% from 3,610" — ~90% of ARR | Q4 FY25 release https://www.globenewswire.com/news-release/2026/02/10/3235171/0/en/Datadog-Announces-Fourth-Quarter-and-Fiscal-Year-2025-Financial-Results.html | HIGH |
| Datadog | Fortune 500 | "48% of the Fortune 500 are Datadog customers" (Q4 call, Feb 10 2026) | Yahoo Finance call highlights https://finance.yahoo.com/news/datadog-q4-earnings-call-highlights-204952273.html | MEDIUM |
| incident.io | Scale | "The platform has powered over 250,000 incidents"; "Nearly two-thirds of incident.io customers have adopted On-call in just one year"; $62M Series B (Apr 10 2025), total >$96M | Insight Partners https://www.insightpartners.com/ideas/incident-io-raises-62m-to-build-ai-agents-that-resolve-incidents-with-you/ | HIGH (investor page) |
| incident.io | Customer count | Not disclosed on any primary page opened (homepage, pricing, AI platform, Clay dossier). Secondary roundups repeat "10,000+ responders at over 600 companies" (Series-A-era wording) and Getlatka's "$9M est. ARR" — both unverifiable. Homepage names Zendesk ("modernized incident response across 1,200+ engineers"), Netflix, Etsy, Skyscanner, Vanta, Linear, Airbnb, Square, HashiCorp. | https://incident.io | LOW for counts; vendor claim for logos |
| Rootly | Funding / customers | $12M Series A (Aug 2023, Renegade, Gradient, XYZ), $15.3M total; homepage logos incl. Brex, DoorDash, Figma, Nvidia, Replit, Dropbox, Okta, Cisco; "1/2 the price" vs PagerDuty. No customer count disclosed. PitchBook lists a July 2026 M&A with "ThinkHive" (not verified). | https://rootly.com ; TechCrunch https://techcrunch.com/2023/08/10/incident-response-management-platform-rootly-secures-12m/ | MEDIUM / LOW |
| Atlassian Opsgenie | EOL | End of sale June 4, 2025; "Existing customers will be able to continue to use Opsgenie without interruption until April 5th, 2027"; migration to Jira Service Management Cloud with "120 days of parallel access". Customer base size: **not disclosed**. incident.io engineer on HN (2025-03-07): "loads of our customers have had deprecation/migration warnings for a year or so now… they tend to move to us". | https://www.atlassian.com/software/opsgenie ; HN https://news.ycombinator.com/item?id=43287710 | HIGH (dates) / LOW (base) |

---

## Part A3 — Analyst-number spread (why the founder refuses to quote a TAM)

| Firm / report | Headline | Definition problem | Source | Conf. |
|---|---|---|---|---|
| Mordor Intelligence, Incident & Emergency Management | "USD 157.27 billion in 2025 to USD 167.66 billion in 2026", USD 230.86B by 2031, 6.61% CAGR | Scope is "natural or man-made emergencies" (mass notification, CBRNE detection, traffic management); "excludes standalone cyber incident response software". Nothing to do with software incidents. | https://www.mordorintelligence.com/industry-reports/incident-and-emergency-management-market | HIGH |
| Grand View Research, Incident & Emergency Management | USD 131.92B (2024) → USD 218.04B (2033), 6.2% CAGR; largest segment "emergency/mass notification systems" | Same public-safety scope | https://www.grandviewresearch.com/industry-analysis/incident-emergency-management-market-report (403 on open; figures from search summary) | MEDIUM |
| MarketsandMarkets, AIOps Platform | "USD 32.4 billion by 2028 from USD 11.7 billion in 2023, to grow at a CAGR of 22.7%" | "using AI and machine learning to automate tasks traditionally performed manually by IT operators" — an automation category, not a collaboration one | https://www.marketsandmarkets.com/Market-Reports/aiops-platform-market-251128836.html | HIGH |
| Grand View Research, AIOps Platform | USD 36.07B by 2030 | — | https://www.grandviewresearch.com/industry-analysis/aiops-platform-market (403) | LOW |
| The Business Research Company, AIOps | $11.08B (2025) → $14.44B (2026), 30.2% CAGR | Different base by 3× vs M&M for the same year-ish | https://www.thebusinessresearchcompany.com/report/aiops-global-market-report | LOW |
| Gartner, Observability Platforms (via Network World, Aug 2025 MQ coverage) | "Gartner projects the market will grow to $14.2 billion by 2028" | Platforms only; the 2025 MQ leaders: Chronosphere, Datadog, Dynatrace, Elastic, Grafana Labs, IBM Instana, New Relic, Splunk | https://www.networkworld.com/article/4032218/... | MEDIUM |
| Precedence / ResearchNester / Verified Market Reports, "observability tools & platforms" 2025 | $11.80B / $28.5B / $2.81B for the *same* 2025 | Three firms, one year, a 10× spread | from search summaries (not opened) | LOW |
| Mordor Intelligence, Enterprise Collaboration | "USD 73.41 billion in 2026 … USD 135.96 billion by 2031", 13.12% CAGR; excludes consumer messaging and email | Includes Slack/Teams/Zoom — the channels Landfall consolidates, not competes with | https://www.mordorintelligence.com/industry-reports/enterprise-collaboration-market | HIGH |
| Gartner AIOps market size | **Not verified** — no Gartner press release with a dollar AIOps figure was found; vendor blogs cite Gartner numbers without links. Do not quote. | — | — |

Pitch framing: the "incident management" TAMs are about hurricanes and mass-notification sirens; the AIOps TAMs are about automation; the observability TAMs disagree with each other by 10× for the same year. None of them counts the thing Landfall sells — a seat for a human (and their agent) in the response loop — so the bottom-up worksheet in A1 is the only honest number.

---

## Part A4 — Public-company anchors (one table)

| Company | Period | Revenue / scale | Guidance | Source | Conf. |
|---|---|---|---|---|---|
| Datadog | FY2025 (Dec) | "Revenue was $3.43 billion, an increase of 28% year-over-year"; Q4 $953M (+29%) | FY2026 "Revenue between $4.06 billion and $4.10 billion" | GlobeNewswire Q4 FY25 release (URL in A2) | HIGH |
| PagerDuty | FY2026 (Jan 31 2026) | "$492.5 million, an increase of 5.4% year over year"; ARR "$498.7 million" (+1%) | FY2027 "$488.5 million – $496.5 million" (flat-to-down) | pagerduty.com Q4 FY26 release | HIGH |
| Atlassian | FY2026 (Jun 30 2026) | "Total revenue was $6,572 million for fiscal year 2026, up 26% from $5,215 million"; "Subscription ARR was $6,606 million … up 23%"; "350,000+ customers worldwide" | FY27 Subscription ARR growth "approximately 18.0%" | Q4 FY26 earnings release PDF https://s206.q4cdn.com/270053503/files/doc_financials/2026/q4/TEAM-Q4-2026-Earnings-Release.pdf | HIGH |
| Slack (Salesforce) | FY2023 last disclosed; FY2027 CEO estimate | Last SEC breakout ~$1.5B (year ended Jan 31 2023); Benioff, Mad Money, Apr 1 2026: "We're anticipating about $3 billion in revenue this year with Slack." | — | https://finance.yahoo.com/markets/stocks/articles/salesforce-ceo-benioff-slack-revenue-111146809.html | MEDIUM (not in filings) |
| Zoom | FY2026 (Jan 31 2026) | "Total revenue for the fiscal year was $4,868.8 million, up 4.4%"; "Enterprise revenue was $2,934.1 million, up 6.5%"; "4,468 customers contributing more than $100,000" | FY2027 "between $5.065 billion and $5.075 billion" | SEC 8-K EX-99.1 https://www.sec.gov/Archives/edgar/data/1585521/000158552126000026/zm-20260225ex991.htm | HIGH |
| ServiceNow | FY2025 (Dec) | Subscription revenues "$12,883" million (+21%); total "$13,278" million; cRPO "$12.85 billion" (+25%); "603 customers with more than $5 million in ACV"; "Now Assist net new ACV in Q4 2025 more than doubled". **ITOM is not broken out** in any filing. | 2026 subscription "$15,530 – $15,570" million | SEC 8-K EX-99.1 https://www.sec.gov/Archives/edgar/data/1373715/000137371526000005/erq4fy25.htm | HIGH |
| Dynatrace | FY2026 (Mar 31 2026) | Total revenue "$2,018" million (+19%); ARR "$2,054" million | FY27 ARR "$2,382 – $2,402" million | https://ir.dynatrace.com/news-events/press-releases/detail/425/... | HIGH |
| Cisco (Splunk + ThousandEyes) | Q3 FY2026 (Apr 25 2026) | "Observability $269" million for the quarter, "$820" million for nine months (+~3%); Splunk not separately disclosed | — | SEC 10-Q https://www.sec.gov/Archives/edgar/data/0000858877/000085887726000078/csco-20260425.htm | HIGH |

Read-across for the pitch: the incumbent response layer (PagerDuty) is flat at ~$0.5B with NRR below 100%, while the channels an incident actually runs in (Slack ~$3B, Zoom $4.9B, Atlassian $6.6B) and the data layer (Datadog $3.4B growing 28%) are 6–13× larger and growing. The response layer is small because it has been priced as a pager, not as the room.

---

## Part B1 — Buyer / Champion / User (evidence from named case studies and reviews)

Observed distribution across 22 named quotes (vendor case studies + PeerSpot reviews): **Director/Head/VP of Engineering, SRE, Infrastructure or Reliability = 11**; **Staff/Senior SRE, DevOps or Cloud engineer = 7**; **Engineering Manager = 3**; **CTO / Head of Technology = 2** (both at small or mid-size companies: Picnic had 106 employees). No CIO, no procurement, no "IT Ops Manager" title appeared in the software-company stories; that title appears only in PagerDuty's enterprise IT stories (REA Group "Global Infrastructure and Architecture Manager") and in Traversal's Fortune-50 F&B "Director of IT Operations".

| Role in the deal | Titles observed | Evidence (person, title, company, link) | Conf. |
|---|---|---|---|
| **Economic buyer / sponsor** | Director or Head of SRE / Reliability / Infrastructure; VP Engineering; CTO at <500-person companies | Nils Pommerien, Director, SRE, Airbnb — "If I could point to the single most impactful thing we did to change the culture at Airbnb, it would be rolling out incident.io and democratizing incident response." https://incident.io/ai-platform · Adrián Moreno Peña, VP of Engineering, SumUp — "reduction of that cognitive overload" (same page) · Chris Inch, Director of Engineering, Wealthsimple — "ad hoc Slack coordination and partial automation were no longer enough. We needed a real incident management system" — evaluated PagerDuty expansion, Datadog IR, Rootly, FireHydrant, incident.io https://rootly.com/customers/wealthsimple · Jim Bachesta, Senior Director of Reliability Engineering, Avalara — "the incident process in place was manual and incidents were not tracked as consistently as I wanted" https://firehydrant.com/customer-stories/consistency-in-a-complex-environment/ · Daniel Gebler, CTO, Picnic (106 employees) https://www.pagerduty.com/customer/picnic/ · Yasin Quareshy, Head of Technology, TUI https://www.pagerduty.com/resources/customer-stories/case-studies/how-tui-and-bukuwarung-stay-ahead-of-disruption/ · Maxime Fouilleul, Head of Infrastructure & Operations, BlaBlaCar (Cleric's own case study says he "championed" it) https://cleric.ai/resources/case-studies/how-the-worlds-leading-community-based-travel-network-is-transforming-incident-response-with-ai | HIGH (vendor pages, so the *titles* are reliable; the outcomes are vendor claims) |
| **Champion (bottom-up)** | Staff SRE, SRE & Incident Manager, Engineering Manager of an on-call team | Hank Jacobs, Staff Site Reliability Engineer, Netflix — wanted something "an engineer across Netflix could pick it up, could run with it and didn't need explicit training" (incident.io) · Sam Burke, SRE and Incident Manager, Backblaze — "it's easy for miscommunication to occur, especially when multiple incidents could happen simultaneously" https://firehydrant.com/customer-stories/how-backblaze-slashed-mitigation-time-by-91-with-firehydrant/ · Ben Cordero, Staff SRE, Snyk (FireHydrant) · Matthew Iselin, Engineering Manager – SRE, Security, Replit (Rootly) · Anna Roussanova, Engineering Manager, Zendesk — "If you took incident.io away tomorrow, we'd really struggle" https://incident.io · Alex Danilychev, Engineering Manager – Ads, DoorDash — "fewer people pulled into the investigation" https://resolve.ai/customers/doordash · Damien Bertau, Engineering Manager, SRE Team, BlaBlaCar (Cleric) | HIGH (titles) |
| **User** | On-call engineers, SREs, DevOps engineers | PeerSpot incident.io reviewers (7 reviews, 4.1/5): Technical Lead, SRE, Sr Cloud Engineer, Head of DevOps ×2, DevOps Engineer ×2; company sizes 11–50 to 1,001–5,000 https://www.peerspot.com/products/incident-io-reviews · PeerSpot PagerDuty (92 reviews: 20 small, 21 mid, 51 large enterprise): Cloud DevOps Engineer, Senior SRE (IBM), Manager OTT Platform (Synamedia) https://www.peerspot.com/products/pagerduty-reviews · Braedon Gough, SRE, Pleo — "saves us hours per incident when considering the need for us to write up the incident, root cause and actions, communicate it to wider stakeholders" (incident.io) | HIGH |
| **AI-SRE buyers (for contrast)** | Skews one level up: SVP Eng, Head of SRE, Director of IT Ops, "Senior Technology Executive" | Traversal: DigitalOcean "Senior Technology Executive" (38% MTTR reduction, "3,600 engineering hours saved annually" — note a secondary roundup misquotes this as 36,000), Cloudways SVP & GM Managed Hosting, Fortune-50 F&B "Director of IT Operations", crypto exchange "Head of SRE" https://traversal.com · Cleric: "Priya Sawant, Senior Vice President of Engineering", "Affaf Ahtisham, Head of Engineering", "Amina Odžak, Head of Product Quality & Security" (companies unnamed) https://cleric.ai · Resolve AI: Shahrooz Ansari, DoorDash — "we pull fewer engineers into war rooms, on-call is materially better" https://resolve.ai | LOW–MEDIUM (vendor testimonials, several anonymised) |

**Who owns the budget (survey evidence, limited):** Grafana Labs Observability Survey 2025 (n=1,255): observability spend averages **"17% of total compute infrastructure spend"**, most common answer 10%; "CTO/C-level" is the top level rating observability critical (33%), VP-level 16%; 38% run a centralized support model, 18% embed experts in product teams. https://grafana.com/observability-survey/2025/ · Grafana 2026 (n=1,363, Oct 1 2025–Jan 6 2026): "77% of respondents say they've saved time or money through centralized observability"; "50% of organizations plan to spend more on observability next year"; "65% citing cost as an important tool selection criteria—the most common response"; 95% say AI must demonstrate its reasoning; **26% cite "too much manual input of required context" as the primary barrier to AI**; SREs are the largest respondent group (23%). https://grafana.com/press/2026/03/18/... and https://grafana.com/observability-survey/ · New Relic 2025 Observability Forecast (n=1,700, Apr–May 2025; 65% practitioners / 24% management / 11% executives): "median number of tools used today is four", "27% decrease in the average number of observability tools per organization from 2023 to 2025", **"52% of organizations plan to consolidate observability tools onto a unified platform in the next 12-24 months"**, high-impact outages "median cost of $2 million USD per hour". https://newrelic.com/press-release/20250917 · PagerDuty 2026 State of AI-First Operations (n=1,000 leaders/ITDMs/senior devs): "77% plan to increase operational resilience budgets"; 68% lose >$300k/hour; developer burnout cited by 42%. https://www.pagerduty.com/newsroom/2026-state-of-ai-first-operations/ · **Not found:** any 2024–2026 survey that names the *title* that owns the incident-tooling budget (Gartner/451/ESG). Say "no public survey answers this; our case-study sample says Director/Head of SRE or VP Eng".

**PLG / bottom-up motion evidence:** PagerDuty 10-K: "self-service, product-led growth motion for all customers with a focused direct sales effort for enterprise customers"; "Our land-and-expand business model drives viral adoption and natural expansion as teams experience value and extend PagerDuty to new users, use cases, and products"; free plan "up to 5 users"; >35,000 free+paid vs 15,351 paid (a ~44% paid share). Datadog 10-K: "a land-and-expand business model centered around offering products that are easy to adopt and have a very short time to value". incident.io: free "Basic" tier; its engineer on HN (2025-05-17): "when we first started the majority of our customers bought us for incident management and used PagerDuty as their on-call provider… We've since built on-call directly into our product and we've had loads of those customers migrate entirely into us, dropping PagerDuty… The biggest customers we're onboarding now tend to buy us as their sole on-call and incident management tool" https://news.ycombinator.com/item?id=44013354. Rootly: 50% startup discount, "pay what you can" under 25 employees. **Sales-cycle length and ACV: not publicly disclosed** by incident.io, Rootly or FireHydrant (searched press, Insight, Clay, PitchBook summaries); the only hard ACV anchor is PagerDuty's ~$32k ARR per paid customer (derived) and 861 customers >$100k.

---

## Part B2 — User pain quotes (Hacker News; Reddit unreachable from this environment)

Two HN threads are themselves the evidence that this pain is widely felt: **"Dead Air on the Incident Call"** (Dan Slimmon, 2024-03-19, 132 points, 97 comments, https://news.ycombinator.com/item?id=39751636) and **"War rooms vs. deep investigations"** (rachelbythebay, 2025-02-23, 256 points, 80 comments, https://news.ycombinator.com/item?id=43148683).

| # | Quote (verbatim) | Who / when | URL |
|---|---|---|---|
| 1 | "One of my biggest roles was chasing off the lookie-loos and fending off the VPs and CIO (usually by telling them to GTFO of the war room but then going to give them an update away from the team with what we knew and what I thought)." | sokoloff, 2023-04-02, on "Managers, stop distracting employees" | https://news.ycombinator.com/item?id=35415845 |
| 2 | "The manager and incident commander should be on their own call, with at most a liaison that checks in with the people actually doing the work every 30 minutes. … The people doing the work should be left the fuck alone." | observationist, 2024-03-19, "Dead Air on the Incident Call" | https://news.ycombinator.com/item?id=39756710 |
| 3 | "It is practically impossible to debug complex scenarios, especially when you need intuition and your subconscious mind involved, while being pestered with questions." | Twirrim, 2024-03-19, same thread | https://news.ycombinator.com/item?id=39755373 |
| 4 | "Meanwhile, stakeholders not directly participating in response receive updates from the incident commander via a separate (usually Slack) channel. Managing that communication is _also_ part of the IC role, whether directly or by delegation." | throwanem, 2024-03-19, same thread | https://news.ycombinator.com/item?id=39755743 |
| 5 | "I'm in an ops team so probably add 5-10 channels per day for new incidents I'm in or others in my team are on." | slyall, 2025-10-01, "Organize your Slack channels by 'How Often', not 'What'" | https://news.ycombinator.com/item?id=45433157 |
| 6 | "By having one channel you can leave that open and can be up to speed on the overarching state easily." | lbotos, 2025-10-01, same thread | https://news.ycombinator.com/item?id=45434260 |
| 7 | "I was tired of spending 90 minutes writing postmortems after every incident, only for the action items to be forgotten by next week. … At my previous job we had the same database connection pool exhaustion incident three times in six months. The fix was in the postmortem action items every time. Nobody ever did it." | SoloShipper, 2026-03-01 (Show HN post) | https://news.ycombinator.com/item?id=47209953 |
| 8 | "The hardest part isn't usually fixing the bug—it's writing the post-mortem report for the leadership 2 hours later while you're exhausted." | devrimozcay, 2026-02-22 | https://news.ycombinator.com/item?id=47114682 |
| 9 | "If I had a nickle every time I heard the equivalent of 'close enough often enough' on root-cause analysis bridge calls during prod outages..." | AdieuToLogic, 2026-01-18 | https://news.ycombinator.com/item?id=46664551 |
| 10 | "Having all of them made it trivial for the LLM to start with an alert, search the codebase for the alert source and then review the Prom stack for additional info." (MCPs for Loki, Prometheus, Grafana, incident.io, GitHub, custom inventory) | alexpotato, 2026-09-04, "Ask HN: Who is using MCP in production?" | https://news.ycombinator.com/item?id=49567658 |
| 11 | "Very useful; i particularly like sending an agent to debug an alert across slack/honeycomb/incident.io/materialize db" | jitl (Notion), 2026-09-04, same thread | https://news.ycombinator.com/item?id=49563683 |
| 12 | "you can't just throw a bunch of data at a regular LLM and have it 'do SRE things'. It needs more structured context" | jedberg, 2026-01-29, "Benchmarking OpenTelemetry: Can AI trace your failed login?" | https://news.ycombinator.com/item?id=46816502 |
| 13 | "I don't think that you will be able to add Claude as the Dev-On-Call to your pagerduty schedule." | gengstrand, 2026-03-26 | https://news.ycombinator.com/item?id=47533663 |
| 14 | "The best feature that incident.io offers is postmortem creation automatically using the AI which reads data from the Slack channel." / "I spent about two days on a very complicated setup" | PeerSpot incident.io reviewers (SRE, DevOps titles), 2025–26 | https://www.peerspot.com/products/incident-io-reviews |

Quotes 10–12 are the "each responder brings their own agent session" evidence: engineers are already wiring their own agents into alerts and incident tools ad hoc, per person, with no shared context — which is exactly the fragmentation Landfall consolidates.

---

## Best lines for a pitch

1. "Our customers address over 900 million incidents … each year" — PagerDuty FY2026 10-K. (And PagerDuty's revenue guide for FY2027 is *down*: $488.5–496.5M vs $492.5M — the pager is not where the value is.)
2. "Higher-level managers are just as involved, if not more, in incidents. Perhaps it's because managers get called into most calls and postmortems" — Catchpoint SRE Report 2025 (n=301). Managers are seats, not spectators.
3. 55% of reliability practitioners are in an on-call rotation and a further 22% join only on escalation — 77% are in the loop — Catchpoint SRE Report 2025, p.14.
4. "52% of organizations plan to consolidate observability tools onto a unified platform in the next 12-24 months" — New Relic 2025 Observability Forecast (n=1,700). Consolidation intent is funded.
5. 26% of respondents say the main barrier to AI in operations is "too much manual input of required context"; 95% say AI must show its reasoning — Grafana Labs Observability Survey 2026 (n=1,363). Shared, vetted context is the product.
6. "The people doing the work should be left the fuck alone." — HN, "Dead Air on the Incident Call" (132 points, 97 comments). Status projection for managers without interrupting investigators is a felt need, in the users' own words.
7. There are 10,641 US firms with 1,000+ employees (Census SUSB 2022); at PagerDuty's ~$32k per paid customer that is a ~$320M serviceable US market before a single stakeholder seat is sold.

## Things searched for and NOT verified
- A representative "% of all developers who are on call" (SO/JetBrains do not ask it; incident.io's and Catchpoint's samples are self-selected reliability people).
- A Gartner dollar figure for AIOps; Gartner's own observability-platform market size (only Network World's "$14.2 billion by 2028" paraphrase).
- incident.io / Rootly / FireHydrant customer counts, ACV or sales-cycle length (nothing on any primary page; the "600 companies / 10,000 responders" and "$9M ARR" figures are secondary and unverifiable).
- Opsgenie's customer base size (Atlassian never disclosed it).
- ServiceNow ITOM revenue (not broken out in any filing).
- Any survey naming the title that owns the incident-tooling budget.
- Reddit r/sre and r/devops threads (domain blocked here); G2 and Gartner Peer Insights reviewer-title distributions (HTTP 403) — PeerSpot used as the substitute.
- The claim "Traversal saved DigitalOcean 36,000 hours" is a secondary misquote; the vendor page says 3,600.

## Sources (URLs opened)
- https://www.slashdata.co/post/global-developer-population-trends-2025-how-many-developers-are-there
- https://www.bls.gov/news.release/ocwage.t01.htm
- https://www.bls.gov/oes/2023/may/oes151252.htm
- https://www.bls.gov/ooh/computer-and-information-technology/software-developers.htm
- https://survey.stackoverflow.co/2025/developers
- https://survey.stackoverflow.co/2024/developer-profile
- https://resources.catchpoint.com/hubfs/Website%20Assets%20-%20Briefs,%20EBooks,%20etc/The%20SRE%20Report%202025%20Catchpoint.pdf
- https://www.catchpoint.com/press-releases/the-sre-report-2025-highlighting-critical-trends-in-site-reliability-engineering
- https://incident.io/blog/uncovering-the-mysteries-of-on-call
- https://www2.census.gov/programs-surveys/susb/tables/2022/ (file us_naicssector_large_emplsize_2022.xlsx)
- https://www.pagerduty.com/newsroom/pagerduty-announces-fourth-quarter-full-year-fiscal-2026-financial-results/
- https://www.sec.gov/Archives/edgar/data/1568100/000156810026000012/pd-20260131.htm
- https://www.pagerduty.com/pricing/
- https://www.pagerduty.com/newsroom/2026-state-of-ai-first-operations/
- https://www.globenewswire.com/news-release/2026/02/10/3235171/0/en/Datadog-Announces-Fourth-Quarter-and-Fiscal-Year-2025-Financial-Results.html
- https://www.sec.gov/Archives/edgar/data/1561550/000162828026008819/ddog-20251231.htm
- https://finance.yahoo.com/news/datadog-q4-earnings-call-highlights-204952273.html
- https://www.insightpartners.com/ideas/incident-io-raises-62m-to-build-ai-agents-that-resolve-incidents-with-you/
- https://incident.io ; https://incident.io/pricing ; https://incident.io/ai-platform
- https://www.clay.com/dossier/incidentio-funding
- https://rootly.com ; https://rootly.com/pricing ; https://rootly.com/customers ; https://rootly.com/customers/wealthsimple
- https://techcrunch.com/2023/08/10/incident-response-management-platform-rootly-secures-12m/
- https://firehydrant.com/customer-stories/ ; .../consistency-in-a-complex-environment/ ; .../how-backblaze-slashed-mitigation-time-by-91-with-firehydrant/
- https://www.pagerduty.com/customer/picnic/ ; https://www.pagerduty.com/customer/rea-group/ ; https://www.pagerduty.com/customer/jeppesen/ ; https://www.pagerduty.com/resources/customer-stories/case-studies/how-tui-and-bukuwarung-stay-ahead-of-disruption/
- https://www.atlassian.com/software/opsgenie
- https://s206.q4cdn.com/270053503/files/doc_financials/2026/q4/TEAM-Q4-2026-Earnings-Release.pdf
- https://www.sec.gov/Archives/edgar/data/1585521/000158552126000026/zm-20260225ex991.htm
- https://www.sec.gov/Archives/edgar/data/1373715/000137371526000005/erq4fy25.htm
- https://ir.dynatrace.com/news-events/press-releases/detail/425/dynatrace-reports-fourth-quarter-and-full-year-fiscal-2026-financial-results
- https://www.sec.gov/Archives/edgar/data/0000858877/000085887726000078/csco-20260425.htm
- https://finance.yahoo.com/markets/stocks/articles/salesforce-ceo-benioff-slack-revenue-111146809.html
- https://www.mordorintelligence.com/industry-reports/incident-and-emergency-management-market
- https://www.mordorintelligence.com/industry-reports/enterprise-collaboration-market
- https://www.marketsandmarkets.com/Market-Reports/aiops-platform-market-251128836.html
- https://www.networkworld.com/article/4032218/in-crowded-observability-market-gartner-calls-out-ai-capabilities-cost-optimization-devops-integration.html
- https://grafana.com/observability-survey/2025/ ; https://grafana.com/observability-survey/ ; https://grafana.com/press/2026/03/18/grafana-labs-4th-annual-observability-survey-reveals-a-field-at-a-crossroads-ai-economics-complexity-and-the-enduring-power-of-open-source/
- https://newrelic.com/press-release/20250917
- https://traversal.com ; https://resolve.ai ; https://resolve.ai/customers/doordash ; https://cleric.ai ; https://cleric.ai/resources/case-studies/how-the-worlds-leading-community-based-travel-network-is-transforming-incident-response-with-ai
- https://www.peerspot.com/products/incident-io-reviews ; https://www.peerspot.com/products/pagerduty-reviews
- Hacker News items: 35415845, 39756710, 39755373, 39755743, 45433157, 45434260, 47209953, 47114682, 46664551, 49567658, 49563683, 46816502, 47533663, 44013354, 43287710; stories 39751636, 43148683 (via https://hn.algolia.com/api/v1/search)
