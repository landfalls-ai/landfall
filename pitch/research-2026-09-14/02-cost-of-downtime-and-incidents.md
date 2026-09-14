# 02 — The cost of downtime and of incident response itself (money, hours, people), 2024–2026

Research date: 2026-09-14. Method per `STANDARDS.md`: every figure below was checked against the primary page/PDF where one could be opened; confidence is HIGH only when that primary source was actually read. Web-search budget for this session ran out partway through, so a few items are marked as could-not-verify rather than guessed.

---

## 1. Cost of an hour / a minute of downtime

### ITIC Hourly Cost of Downtime (2024) — HIGH
- **Who:** Information Technology Intelligence Consulting (ITIC), "a research and consulting firm based in suburban Boston", founded 2002; principal analyst Laura DiDio. Reports are sponsored/co-branded (e.g., Calyptix). It is a self-reported **web survey**, not audited financials.
- **Method (2024, 11th annual):** "polled over 1,000 firms worldwide from November 2023 through mid-March 2024" — "an independent Web survey".
- **Findings (exact wording, Part 1, Sept 3 2024):** "the average cost of a single hour of downtime now exceeds $300,000 for over 90% of mid-size and large enterprises"; headline: "41% of Enterprises Say Hourly Downtime Costs $1 Million to Over $5 Million". Part 2 (Sept 10 2024): "97% of large enterprises with more than 1000 employees say that on average, a single hour of downtime per year costs their company over $100,000".
- **History:** 2022: 91% > $300k, 44% > $1M (n=1,300); 2021: 91%/44% (n=1,200); 2020: 40% $1M–5M+ (n=1,000). The needle has barely moved in five years — it is a stable benchmark, not a trend.
- **2025 / 2026 editions:** No 2025 or 2026 Hourly Cost of Downtime post exists on itic-corp.com as of today (the 2026 ITIC survey listed is on workplace harassment). The "$9,000/minute median for 1,000+ employees; $2,400/minute mid-market" figures attributed to "ITIC 2025" circulate on Calyptix pages (HTTP 403 to us) and SEO roundups — **LOW**, do not cite as ITIC 2025 until the primary post is found.
- **Caveat for the pitch:** ITIC asks respondents to *estimate*; the >$300k line therefore means "90% of respondents believe one hour costs their firm >$300k".

### Uptime Institute Annual Outage Analysis 2025 and 2026 — HIGH
- **Who/method:** Uptime Intelligence (Uptime Institute research arm). Combines the Global Data Center Survey, the Data Center Resiliency Survey and a database of publicly reported outages ("In 2024, we collected details of 119 outages"; 893 since 2016). Sample sizes per question are printed on each chart (n=768 for the outage-in-past-3-years question; n=397 for human-error causes; n=97 for cause of most recent impactful outage). The report itself warns: "Data relating to outages should be treated skeptically."
- **2025 edition (May 2025, exec summary PDF opened):** "More than half (54%) of the respondents to Uptime's 2024 annual survey say their most recent significant, serious or severe outage cost more than $100,000, with one in five saying that their most recent outage cost more than $1 million." "For the fourth consecutive year ... overall outage frequency and the general level of reported severity continue to decline." 53% of operators had an impactful outage in the past three years (78% in 2020, 69% 2021, 60% 2022, 55% 2023). "Only 9% of reported incidents in 2024 were classified as serious or severe." "Outages from IT and networking issues increased in 2024, totaling 23% of impactful outages." Human factor: "In 2025, the proportion of human error-related outages caused by failure to follow procedures rose by 10 percentage points compared with 2024" (58% "Data center staff failing to follow procedure", 45% "Incorrect staff processes/procedures", n=397); "four in five (80%) operators believe that better management and processes would have prevented their organization's most recent downtime incident." Press release (May 6 2025) adds: "Nearly 40% of organizations have suffered a major outage caused by human error over the past three years, with 85% of these incidents stemming from staff failing to follow procedures or from flaws in the processes and procedures themselves."
- **2026 edition (press release, May 13 2026):** 57% say their most recent major outage cost more than $100,000; "for the second year in a row, one in five say their most recent impactful outage cost more than $1 million"; "For the fifth consecutive year, outage rates on a per-site basis are declining. However, the pace of improvement has slowed"; ~1 in 10 report serious/severe impact; "failures to follow established procedures remain the leading driver of human error-related outages"; fiber/connectivity outages rising and "more likely to result in extended disruptions".
- **Note:** Uptime's population is data-center operators; "human error" here is largely facilities procedure, not software change failure. Still the best independent, non-vendor cost distribution available.

### Splunk + Oxford Economics, "The Hidden Costs of Downtime" (2024) — HIGH (Cisco/Splunk press release opened; report itself is gated)
- **Method:** "2,000 executives from Forbes' Global 2000 companies", "53 countries", "10 industries"; technology, finance and marketing executives. Released at .conf24, June 2024 (Oxford Economics page dated 23 Jul 2024).
- **Exact wording:** "the total cost of downtime for Global 2000 companies to be $400B annually, or 9 percent of profits"; per company "$200 million per year" (Oxford page); lost revenue "$49M annually"; regulatory fines "$22M per year"; missed SLA penalties "$16M"; ransomware/extortion "$19M annually"; "it can take 75 days for that revenue to recover"; stock price "drop by as much as 9 percent after a single incident" taking "an average of 79 days to recover"; "56 percent of downtime incidents are due to security incidents ... 44 percent stem from application or infrastructure issues"; "Human error is the number one cause"; "41 percent of tech executives ... customers are often or always the first to detect downtime"; resilience leaders' "mean time to recover (MTTR) from application or infrastructure-related downtime is 28 percent faster".
- **Correction to the brief:** the $49M is the *direct lost-revenue* slice; the all-in per-company figure is $200M. The report gives relative MTTR (28% faster), not absolute MTTD/MTTR minutes.

### Splunk (Cisco) + Oxford Economics, "The Hidden Costs of Downtime 2026" — HIGH (Cisco newsroom, May 19 2026)
- **Method:** "2,000 executives from Global 2000 companies", "20 countries" (APAC, EMEA, NA, LATAM), hybrid CATI + online. Note: 53 countries in 2024 vs 20 in 2026 — the "50% increase" is not strictly like-for-like.
- **Exact wording:** "aggregate cost of unplanned downtime for Global 2000 companies has surged to $600 billion annually" — "a 50% increase in just two years"; "$300 million a year — or over $900,000 every hour" per organization; "average cost of downtime has reached $15,000 per minute"; "$95 million in lost revenue annually"; "average 3.4% drop in stock price following a downtime event"; ransomware "$40 million on average"; fines "average of $51 million per organization"; **"Only 38% of technology executives report consistently identifying the root cause"**; 47% say "customers are often or very often the first to detect" issues.

### New Relic Observability Forecast 2024 and 2025 — HIGH
- **2024 (report chapter "Outages, downtime, and cost" opened):** "median hourly cost of high-business-impact outages: $1.9 million"; "62% ... at least $1 million per hour of downtime"; median MTTD 37 min and MTTR 51 min for high-impact outages (134 h / 141 h *annual* medians across all impact levels); "38% experienced high-business-impact outages at least weekly", "12% ... daily"; median 232 outages/yr all levels; **median 30% of engineering time addressing disruptions (~12 h/week)**, "29% ... at least half their time"; median annual downtime 77 h; "45% ... using 5+ tools for observability"; only 6% single-tool (secondary). Multi-tool orgs: $2.0M/h vs $1.1M/h single-tool (chapter "Strategy and organization", MEDIUM — seen in search excerpt only). Sample size for 2024 not confirmed on the pages we could open (2023 and 2025 editions were n=1,700).
- **2025 (press release Sept 17 2025 opened):** "survey of 1,700 IT and engineering teams and leaders in 23 countries", April–May 2025, "65% practitioners, 11% executives and 24% in management". "high-impact outages carrying a median cost of $2 million USD per hour", "approximately $33,333 for every minute systems remain down"; "annual median cost of high-impact IT outages ... is $76 million USD per year"; **"engineers are spending 33% of their time fighting fires or addressing disruptions"**; "The median number of tools used today is four tools per organization"; "52% of organizations plan to consolidate observability tools"; full-stack observability: MTTD 28 min (7 min faster), 23% weekly high-impact outages vs 40% without; overall MTTD 42 min / MTTR 58 min (press-release excerpt via search, MEDIUM).

### Gartner "$5,600 per minute" — VERDICT: retire it
- Origin: Andrew Lerner, Gartner blog, "The Cost of Downtime", **16 July 2014**. The URL `blogs.gartner.com/andrew-lerner/2014/07/16/the-cost-of-downtime/` now 301-redirects to gartner.com/en/insights — the post is **gone**. Secondary reconstruction (dev.to "deconstructing the famous numbers"): Lerner called it "an average with a large degree of variance" and cited a range of "$140,000 to $540,000 per hour" (~$2,300–$9,000/min). Note the Ponemon/Emerson 2010 data-center figure was **$5,617/min** — the Gartner number is almost certainly a rounded restatement of that older study, not Gartner primary research (inference, not confirmed). It is 12 years old, un-linkable, and unrevised: Gartner has published no public update ("$9,000/min" is Ponemon 2016, not Gartner).

### Ponemon / Emerson Network Power (now Vertiv), "Cost of Data Center Outages" 2016 — HIGH (Vertiv release opened)
- 63 US **data centers** that had an outage in the prior 12 months; cost per minute $5,617 (2010) → $7,908 (2013) → **$8,851 (2016)**; average cost per outage $505,502 → $690,204 → $740,357 (+38% since 2010); max $2,409,991; "UPS system failure ... No. 1 cause ... one-quarter of all such events". This measures **facility (power/cooling) outages of a data center**, not an application incident. Vertiv/Ponemon later published a broader "data center downtime survey" but no per-minute refresh we could open. 10 years old — do not present as current.

### PagerDuty cost-of-incident numbers — HIGH (newsroom pages opened) but vendor-commissioned
- **"Cost of incidents" study (June 27 2024):** Censuswide, "500 IT leaders and decision-makers from companies with 1,000+ employees across the United States, United Kingdom, and Australia", May 31–June 6 2024. "$4,537 per minute"; average resolution "175 minutes"; "~$794,000" per incident; "25 high-priority/priority incidents" a year → "~$19.8 million per organization"; customer-facing incidents "increased 43%"; "90% of IT leaders" say outages "reduced customer trust"; **38% of incident responders' time on manual processes**; toil ≈ $700k/yr; ≈ $1.9M annual incident-response staff spend.
- **2025 State of Digital Operations (Jan 22 2025):** "more than 1,100 operations leaders"; 53% of CIOs/CTOs see agentic AI as core; no new cost figures.
- **2026 State of AI-First Operations (Mar 17 2026, n=1,000):** "more than two thirds (68%) lose more than $300,000 per hour during IT incidents"; "34% lose at least $500,000 per hour"; "8% lose more than $1 million per hour"; incidents contribute to "developer burnout (42%)", "reducing productivity (48%)", "damaging brand reputation (52%)".
- Note the 68% > $300k/h (PagerDuty 2026) vs 90% > $300k/h (ITIC 2024): different populations, but a useful reminder that ITIC sits at the high end.

---

## 2. Cost of incident response itself: people, hours, coordination

| Metric | Figure | Source | Year | Confidence |
|---|---|---|---|---|
| Engineering time spent on disruptions | median **30%** (~12 h/wk); 29% ≥ half their time | New Relic Observability Forecast 2024 | 2024 | HIGH |
| Same, next year | **33%** "fighting fires or addressing disruptions" | New Relic 2025 (n=1,700, 23 countries) | 2025 | HIGH |
| Toil share of SRE work | median **30%**, up from 25% | Catchpoint SRE Report 2025 (n=301, Jul–Aug 2024) | 2025 | HIGH |
| Repetitive low-value work | ~50% of respondents spend **34%** of time on it | Catchpoint SRE Report 2026 (n=418, Jan 2026) | 2026 | HIGH |
| Responder time that is manual | **38%**; toil ≈ $700k/yr/org | PagerDuty cost-of-incidents study (n=500) | 2024 | HIGH (vendor) |
| War rooms | **20%** "often or always start a war room with members of many teams" | Splunk State of Observability 2025 (n=1,855, 9 countries) | 2025 | HIGH |
| Alert load | 43% "spend too much time responding to alerts"; 73% had outages from ignored/suppressed alerts | Splunk State of Observability 2025 | 2025 | HIGH |
| Incident volume per responder | 40% handled 1–5 incidents in last 30 days; 23% 6–10 | Catchpoint SRE Report 2025 | 2025 | HIGH |
| On-call stress → burnout | "nearly 70%"; 28% more stressed *after* resolution | Catchpoint SRE 2025 via Rootly's summary | 2025 | MEDIUM (not in press release we opened) |
| Unplanned work | 62% of NA IT pros spend >100 h/yr on it; 81% say it blocks key objectives | PagerDuty State of Unplanned Work (n=509) | 2020 | HIGH but old |
| Developer maintenance time | "more than 17 hours a week dealing with maintenance issues, such as debugging and refactoring" (17.3 h mean; 13.5 h tech debt; 3.8 h bad code); "~$300 billion Global GDP loss from developer inefficiency annually" | Stripe + Harris Poll, The Developer Coefficient, Sept 2018, "thousands of C-level executives and developers across six countries" | 2018 | HIGH but old, and about *maintenance*, not incidents |
| Who financially models downtime | only **22%** "financially model the cost of downtime or degradation in ways that inform decisions"; 26% check reliability work against NPS/revenue | Catchpoint SRE Report 2026 | 2026 | HIGH |
| Root cause found | only **38%** of tech execs "consistently identifying the root cause" | Splunk/Oxford Hidden Costs 2026 | 2026 | HIGH |
| Public postmortems naming a root cause | "Only about 25% of reports utilize an RCA or, at a minimum, explicitly identify a root cause" (1,800 reports, ~600 orgs) | VOID Report 2021 (via InfoQ, Jun 2022) | 2021 | HIGH (secondary quoting primary) |

**People per incident, time-to-assemble, number of tools *during an incident*:** no 2024–2026 survey publishes these. The VOID explicitly says to measure them ("track data such as how many people and teams were involved, at what level in the organization were they, how many chat channels were opened up, and which tools were used" — Nash, InfoQ Feb 2023) and calls the aggregate the **"cost of coordination"** — which nobody reports. Nearest proxies: New Relic median **4 observability tools** (2025), 45% with 5+ (2024); Catchpoint "between 2–10 monitoring or observability tools" (2025); incident.io's own guide estimates "10–15 minutes" of channel/coordination setup per incident (vendor estimate, LOW). That gap is itself the pitch: the industry measures MTTR, which the VOID shows is statistically meaningless, and does not measure the thing Landfall reduces.

### The VOID (Verica Open Incident Database) — what it actually says
- 2021 report: 1,800+ public incident reports, ~600 organizations; 53% resolved within 2 hours; ~25% identify a root cause; recommends "SLOs and cost of coordination data" instead of MTTx.
- 2022 report (Dec 2022, "second annual"): "MTTR has too much variance in the underlying data to be a measure of system reliability" (Courtney Nash); simulation: "reducing incident duration by 10% did not cause a reliable reduction in the calculated MTTR, regardless of sample size"; incident duration and severity are not correlated; database grew 400% in a year.
- 2024 report (Feb 22 2024, "Exploring the Unintended Consequences of Automation in Software"): 10,000+ reports; ~75% of automation-involved incidents still required human intervention (InfoQ podcast, Apr 2024 — MEDIUM). Now run independently by Courtney Nash. **No 2025 or 2026 edition found.** thevoid.community pages render empty to our fetcher; BusinessWire releases returned 403.

### Repeat-incident rate
- The oft-quoted "35–50% of incidents are repeats" has **no locatable primary source** — treat as unsupported.
- The one rigorous number: Anandayuvaraj et al., "FAIL: Analyzing Software Failures from the News Using LLMs", ASE 2024 (2,457 failures from 137,427 news articles, 2010–2022): "Most of the incidents (85%) in our database were recurring incidents where a similar incident reoccurs across multiple organizations (53%) and/or recurring at one organization (77%)." HIGH, but it is *news-reported* failures with LLM-assigned similarity, not internal ticket data — quote with that caveat.
- Adjacent, safer: Splunk 2026's 38% root-cause-found and VOID's 25% — if the cause is unknown most of the time, recurrence follows.

### Postmortem cost/time
- **No primary benchmark exists** for hours per postmortem. Google SRE Workbook (postmortem-culture chapter) says only "quality postmortems take time to write" and gives no hours. Pragmatic Engineer's 2021/22 survey of "more than 50 teams" reports a 36–48-hour target to publish and that review meetings get "an hour, at most" for multiple incidents. Vendor guides give 60–120-minute meetings and 24–72-hour windows (LOW, unsourced). The "36% of teams spend 5–10 hours/week on incident reports and post-mortems" line seen in search snippets could not be traced to any report — do not use.

---

## 3. SOC side, one row only — IBM/Ponemon Cost of a Data Breach 2026 — HIGH (report PDF opened)
21st annual; 602 breached organizations, March 2025–February 2026, 17 industries, 16 countries; released July 29 2026. "The global average breach cost climbed 12% over last year, reaching a record USD 4.99 million." US: "a record USD 11.5 million ... more than twice the global average and up 13% over last year." "The mean time organizations took to identify and contain a breach rose to 247 days, a slight 2.5% uptick that reversed a five-year decline" (≈183 to identify + 64 to contain, per secondary). 2025 global average was ≈ $4.4M (derived from the 12%; IBM 2025 reported $4.44M).

---

## 4. PagerDuty as the incumbent — corporate facts (all HIGH, investor/newsroom pages opened)
- **Scale claim:** "over 12 billion events and 952 million incidents annually" (PagerDuty Spring '26 release blog, Mar 12 2026) — vendor statement, MEDIUM for citation.
- **FY2026 (year ended Jan 31 2026, reported Mar 12 2026):** revenue **$492.5M, +5.4%** (implies FY2025 ≈ $467M — the founder's number is right); ARR **$498.7M, +1%**; GAAP net income $173.9M ("first full year of GAAP profitability"); non-GAAP operating income $121.1M (24.6% margin); FCF $102.7M; >35,000 customers, 15,351 paid, 861 with ARR >$100k (+1%); dollar-based net retention **98%**; FY2027 guidance **$488.5–496.5M** (i.e., flat to down).
- **CEO change:** John DiLullo became CEO **May 11 2026**; Jennifer Tejada (CEO since 2016) moved to Executive Chair.
- **Q2 FY2027 (Aug 27 2026):** revenue $124.4M (+0.8%), ARR $501M, NRR 98%, 15,506 paid customers, 884 >$100k; same day an 8-K disclosed a **~15% workforce reduction** (~172 people per secondary), $5.5–7.5M charges, "primarily from non-customer-facing roles".
- **Take-private:** none. Bloomberg reported acquisition interest in Jan 2024; company remains public (NYSE: PD) as of Sept 2026.
- Pitch framing: the category leader is at ~$500M ARR growing ~1% with 98% NRR — customers are not expanding on the pager; the budget line is open for what happens *after* the page.

---

## 5. Numbers the founder may safely use

| Figure | Source (year) | Confidence |
|---|---|---|
| >$300k/hour for >90% of mid-size & large enterprises; 41% say $1M–$5M+/hour (n>1,000, self-reported) | ITIC 2024 | HIGH |
| 57% of operators: last major outage cost >$100k; 1 in 5 >$1M (two years running) | Uptime Institute Annual Outage Analysis 2026 (2025: 54% / 1 in 5) | HIGH |
| 80% say their last outage was preventable with better management/processes; failure to follow procedure is the #1 human-error cause | Uptime 2025 | HIGH |
| $400B/yr for the Global 2000, $200M per company, $49M lost revenue, 75 days to recover revenue, 79 days for the stock | Splunk/Oxford Economics 2024 (n=2,000 execs) | HIGH |
| $600B/yr, $300M/company, >$900k/hour, $15,000/minute; only 38% consistently find root cause; 47% learn from customers first | Splunk/Oxford Economics 2026 (n=2,000, 20 countries) | HIGH |
| Median $2M/hour for a high-impact outage; $76M/yr median; engineers spend 33% of time on disruptions; median 4 tools | New Relic Observability Forecast 2025 (n=1,700) | HIGH |
| Median $1.9M/hour; 30% of engineering time (~12 h/week); 38% see high-impact outages weekly; MTTD 37 min / MTTR 51 min | New Relic 2024 | HIGH |
| ~$794k per major incident (175 min × $4,537/min); 25/yr → ~$19.8M; 38% of responder time is manual | PagerDuty 2024 (n=500, Censuswide) — say "PagerDuty-commissioned" | HIGH (vendor) |
| 68% lose >$300k/hour; 8% >$1M/hour; incidents drive developer burnout (42%) | PagerDuty 2026 State of AI-First Operations (n=1,000) | HIGH (vendor) |
| 20% often/always spin up a multi-team war room; 43% spend too much time on alerts | Splunk State of Observability 2025 (n=1,855) | HIGH |
| Only 22% financially model downtime cost; toil median 30% | Catchpoint SRE Report 2026 (n=418) / 2025 (n=301) | HIGH |
| "MTTR has too much variance in the underlying data to be a measure of system reliability"; measure cost of coordination instead; ~25% of public postmortems name a root cause | The VOID 2021/2022 (10,000+ reports by 2024) | HIGH via InfoQ/CSO quoting the report |
| 85% of news-reported software failures are recurrences (77% within the same org) | FAIL, ASE 2024 (n=2,457 failures) — cite the caveat | HIGH |
| Breach: $4.99M global, $11.5M US, 247 days to identify+contain | IBM/Ponemon 2026 (602 orgs) | HIGH |
| PagerDuty: $492.5M FY26 revenue (+5.4%), ARR $499M (+1%), NRR 98%, new CEO May 2026, 15% RIF Aug 2026 | PagerDuty filings/newsroom | HIGH |

## 6. Numbers to stop using
1. **"$5,600 per minute (Gartner)"** — 2014, blog deleted, never Gartner primary research, and probably a restatement of Ponemon 2010's $5,617/min.
2. **"$9,000 per minute (Gartner)"** — misattributed; it is Ponemon/Emerson 2016 ($8,851) and measures *data-center facility* outages of 63 US sites, 10 years ago.
3. **"ITIC 2025: median $9,000/min for 1,000+ employees"** — no ITIC primary post exists; only sponsor/SEO pages. Use ITIC 2024.
4. **"35–50% of incidents are repeats"** — unsourced. Use FAIL 2024 (85%, with caveat) or Splunk 2026 (only 38% find root cause).
5. **"Postmortems take 4–8 hours" / "36% spend 5–10 h/week on postmortems"** — no source. Say instead: nobody publishes this number; only 22% even model downtime cost (Catchpoint 2026).
6. **"$49M per company per year of downtime" as the headline** — it is the lost-revenue slice; the Splunk/Oxford all-in figure is $200M (2024) / $300M (2026).
7. **"Stripe: $300B of bad code"** — the $300B is *all* developer inefficiency; bad code is ~$85B, and it is 2018 and about maintenance, not incidents.
8. **incident.io "State of On-Call 2025/2026"** — no such report could be found (incident.io/state-of-on-call → 404); incident.io's "67% of alerts ignored" has no published dataset.
9. **MTTR as a proof metric** — the VOID's own finding; if the deck must show time, show *detection* (customers first: 41%→47%, Splunk 2024→2026) and *coordination*, not mean repair time.
10. **"23 minutes 15 seconds to refocus"** — Gloria Mark's office-interruption study; not an incident statistic, do not attach to responders.

## 7. Best lines for a pitch
- "Only 38% of technology executives report consistently identifying the root cause" of downtime — Splunk/Oxford Economics, *Hidden Costs of Downtime 2026* (n=2,000 Global 2000 executives).
- "Engineers are spending 33% of their time fighting fires or addressing disruptions" — New Relic, *2025 Observability Forecast* (n=1,700).
- "More than two thirds (68%) lose more than $300,000 per hour during IT incidents" — PagerDuty, *2026 State of AI-First Operations* (n=1,000).
- "Just 22% financially model the cost of downtime or degradation in ways that inform decisions" — Catchpoint, *The SRE Report 2026* (n=418).
- "MTTR has too much variance in the underlying data to be a measure of system reliability" — Courtney Nash, *The VOID Report 2022*; the VOID's proposed replacement is "cost of coordination": how many people, teams, channels and tools an incident consumed — exactly what a war room can measure and nobody does today.
- "Four in five (80%) operators believe that better management and processes would have prevented their organization's most recent downtime incident" — Uptime Institute, *Annual Outage Analysis 2025*.

## 8. Searched but could not verify
- ITIC 2025 and 2026 downtime editions (no primary post; Calyptix mirrors return 403).
- New Relic 2024 sample size (press release returned 403; chapter pages omit n).
- Catchpoint 2025 "nearly 70% on-call stress → burnout" (only in Rootly's summary, not the press release).
- VOID 2024 report text and any 2025/26 edition (BusinessWire 403, thevoid.community renders blank, verica.io 503).
- Gartner original post (deleted; Wayback blocked for this tool).
- Any survey of people-per-incident or time-to-assemble; any postmortem-hours benchmark; the "35–50% repeat" claim; incident.io "State of On-Call".
- IBM 2026 MTTI/MTTC split (183/64) — seen only in secondary; the 247-day total is primary.

## Sources (opened unless marked)
- ITIC 2024 Part 1: https://itic-corp.com/itic-2024-hourly-cost-of-downtime-report/ ; Part 2: https://itic-corp.com/itic-2024-hourly-cost-of-downtime-part-2/ ; tag page with 2020–2022 history: https://itic-corp.com/tag/hourly-cost-of-downtime/
- Uptime Institute Annual Outage Analysis 2025 exec summary (PDF): https://uptimeinstitute.com/uptime_assets/d7c049ef5b02a6e0a15540a3e5cb8fbf742c7fa54a1af6caeaaab32b7c15d443-GA-2025-05-annual-outage-analysis.pdf ; 2025 press release: https://uptimeinstitute.com/about-ui/press-releases/uptime-announces-annual-outage-analysis-report-2025 ; 2026 press release: https://uptimeinstitute.com/about-ui/press-releases/uptime-announces-annual-outage-analysis-report-2026 ; https://intelligence.uptimeinstitute.com/resource/annual-outage-analysis-2025
- Splunk/Oxford 2024 press release (Cisco newsroom): https://newsroom.cisco.com/c/r/newsroom/en/us/a/y2024/m06/conf24-splunk-report-shows-downtime-costs-global-2000-companies-400b-annually.html ; Oxford Economics page: https://www.oxfordeconomics.com/resource/the-hidden-costs-of-downtime-the-400b-problem-facing-the-global-2000/
- Splunk/Oxford 2026: https://newsroom.cisco.com/c/r/newsroom/en/us/a/y2026/m05/the-600-billion-wake-up-call-new-splunk-research-reveals-downtime-is-a-systemic-business-crisis.html ; https://www.oxfordeconomics.com/resource/the-hidden-costs-of-downtime-2026/
- New Relic 2024: https://newrelic.com/resources/report/observability-forecast/2024/state-of-observability/outages-downtime-cost ; https://newrelic.com/resources/report/observability-forecast/2024/state-of-observability ; 2025 press release: https://newrelic.com/press-release/20250917 ; 2025 report: https://newrelic.com/resources/report/observability-forecast/2025
- Gartner (dead link, 301 to gartner.com/en/insights): https://blogs.gartner.com/andrew-lerner/2014/07/16/the-cost-of-downtime/ ; secondary reconstruction: https://dev.to/webpixie/website-downtime-cost-deconstructing-the-famous-numbers-40mf
- Ponemon/Emerson 2016 (Vertiv): https://www.vertiv.com/en-emea/about/news-and-insights/news-releases/2016/emerson-network-power-study-says-unplanned-data-center-outages-cost-companies-nearly-$9000-per-minute/
- PagerDuty cost-of-incidents 2024: https://www.pagerduty.com/newsroom/study-cost-of-incidents/ ; https://www.pagerduty.com/resources/insights/learn/cost-of-downtime/ ; 2025 SoDO: https://www.pagerduty.com/newsroom/2025-state-of-digital-operations-study/ ; 2026: https://www.pagerduty.com/newsroom/2026-state-of-ai-first-operations/ ; Unplanned Work 2020: https://www.pagerduty.com/newsroom/time-critical-unplanned-work-new-report/ ; 952M incidents: https://www.pagerduty.com/blog/product/the-path-to-autonomous-operations-pagerduty-spring-26-release/
- PagerDuty corporate: FY26 results https://www.pagerduty.com/newsroom/pagerduty-announces-fourth-quarter-full-year-fiscal-2026-financial-results/ ; CEO https://www.pagerduty.com/newsroom/pagerduty-john-dilullo/ ; Q2 FY27 https://www.pagerduty.com/newsroom/pagerduty-announces-second-quarter-fiscal-2027-financial-results/ ; layoffs (secondary) https://finance.yahoo.com/markets/stocks/articles/play-pd-stock-pagerduty-lays-192358942.html
- Catchpoint SRE Report 2025: https://www.catchpoint.com/learn/sre-report-2025 ; https://www.catchpoint.com/press-releases/the-sre-report-2025-highlighting-critical-trends-in-site-reliability-engineering ; 2026: https://www.catchpoint.com/blog/sre-report-2026-what-surprised-us-what-didnt-and-why-the-gaps-matter-most ; Rootly summary (secondary): https://rootly.com/blog/sre-report-2025---key-takeaway
- Splunk State of Observability 2025: https://www.splunk.com/en_us/blog/observability/state-of-observability-2025.html
- The VOID via InfoQ/CSO: https://www.infoq.com/articles/analyzing-incident-data/ ; https://www.infoq.com/articles/incident-metrics-void/ ; https://www.csoonline.com/article/574243/mttr-not-a-viable-metric-for-complex-software-system-reliability-and-security.html ; https://www.infoq.com/podcasts/incident-management-void-report-courtney-nash/
- FAIL (ASE 2024): https://arxiv.org/abs/2406.08221 ; https://arxiv.org/html/2406.08221
- IBM Cost of a Data Breach 2026 (PDF): https://www-api.ibm.com/adobe/assets/urn:aaid:aem:21111142-1251-4369-86fb-57b82f5bb108/original/as/Cost%20of%20a%20Data%20Breach%20Report%202026.pdf ; press release: https://newsroom.ibm.com/2026-07-29-ibm-study-one-in-four-malicious-breaches-are-ai-enabled,-costing-companies-6-million-on-average
- Stripe Developer Coefficient 2018 (PDF): https://stripe.com/files/reports/the-developer-coefficient.pdf
- Postmortem time (secondary): https://blog.pragmaticengineer.com/postmortem-best-practices/ ; https://sre.google/workbook/postmortem-culture/ ; https://incident.io/blog/on-call-best-practices-guide-2026
