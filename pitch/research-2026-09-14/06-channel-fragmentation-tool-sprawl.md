# 06 — Communication-channel fragmentation and tool sprawl

Research stream for the Landfall positioning "an incident is a consolidation problem, not an
investigation problem": the data that shows a modern responder already lives across too many
surfaces before the pager goes off, and that an incident multiplies that. Compiled 2026-09-14
under `STANDARDS.md`. Every figure below was checked against the source named; confidence is
per-row. Vendor figures are never upgraded.

Legend: **HIGH** = primary source opened (page or PDF) and the quote is verbatim from it;
**MEDIUM** = reputable secondary (press coverage, or vendor page quoting its own report) — the
primary could not be opened; **LOW** = could not verify / marketing / attribution unclear.

## 1. Verified-figures table

### 1a. SaaS / app sprawl per company

| Figure | Exact quote | Source (opened) | n / method | Year | Conf. |
|---|---|---|---|---|---|
| **93 apps** per Okta customer; **231** for ≥2,000 employees | "we're seeing a jump to 93 this year, up 4% from 89 a year ago. Large companies with ≥ 2000 employees lead the way, with an impressive average of 231 apps each." | Okta, *Businesses at Work 2024* (PDF) | "more than 18,800 global customers"; data 1 Nov 2022 – 31 Oct 2023 | 2024 | HIGH |
| **101 apps** per company | "The average number of apps each company uses reached 101 this year, cracking the major milestone of 100 after years of flat growth." | Okta, *Businesses at Work 2025* (newsroom article) | anonymized OIN customer data, "thousands of customers" | 2025 | HIGH |
| (2026 edition exists, no app-count on landing page) | — | Okta, *Businesses at Work 2026* landing page | — | 2026 | LOW (not extracted) |
| **305 SaaS apps** per company (avg); **$55.7M**/yr avg spend; **$20.6M** median | "The average company manages 305 SaaS applications." / "Organizations spend an average of $55.7M annually on SaaS." | Zylo, *2026 SaaS Management Index* (report page + Zylo stats page) | "40M+ SaaS licenses under management", "$75B+ SaaS and Cloud spend" | 2026 | HIGH (vendor telemetry, own report) |
| **$19.8M**/yr wasted licenses; utilization 47%→54% | "license utilization went from 47% in 2024 to 54%—a 13% improvement. This improvement drove a 5.3% reduction in license waste from $20.9M to $19.8M." | Zylo, 2026 SMI via Zylo statistics page | same | 2026 | HIGH |
| **$21M**/yr wasted; **$4,830** SaaS spend per employee; 152 apps (SMB) vs **660 apps** (10k+ employees) | "Organizations are wasting an average of $21M annually on unused SaaS licenses, a 14.2% increase year-over-year." / "SaaS spend now averages $4,830 per employee, a 21.9% increase year over year" / "large enterprises (10,000+ employees) spend an average of $284M and use 660 apps" | Zylo, *2025 SaaS Management Index* press release (16 Jan 2025) | "over 40M SaaS licenses and $40B in SaaS spend under Zylo's management" | 2025 | HIGH |
| Productiv / BetterCloud State of SaaSOps | — | landing pages 404'd | — | — | NOT VERIFIED |

### 1b. Apps per worker and the cost of switching

| Figure | Exact quote | Source (opened) | n / method | Year | Conf. |
|---|---|---|---|---|---|
| **11 apps** per desk worker (6 in 2019); 40% above average; 5% use 26+ | "The average number of applications a desk worker uses is 11, compared to six applications in 2019." / "Forty percent of digital workers are using more than the average number of applications and 5% of workers use 26 or more applications at work." | Gartner press release (10 May 2023), read via IDM.net.au reprint (gartner.com 403'd) | 4,861 full-time digital workers, orgs ≥100 employees, US/UK/India/China, Sep–Nov 2022 | 2023 | MEDIUM (verbatim reprint of Gartner release) |
| **47%** can't find the information they need | "47% of digital workers struggle to find information or data needed to effectively perform their jobs." | same | same | 2023 | MEDIUM |
| **4 communication apps** per worker; 20% use 6+; **68% toggle up to 10×/hour**; **32 days/yr** lost | "workers today are using an average of four apps, with 20 percent of workers using six or more." / "Sixty-eight percent of workers toggle between apps up to 10 times an hour" / "Sixty-nine percent of workers waste up to an hour each day navigating between myriad communications apps, amounting to a waste of 32 days per year." / "66 percent of workers want a single communications platform" | RingCentral press release "App Overload Is Creating Chaos at Work" (5 Mar 2018) | 2,000 knowledge workers US/UK/AU, CITE Research | 2018 | HIGH (vendor survey, primary opened) |
| **10 apps, 25 switches/day** | "workers on average switch between 10 apps 25 times per day, resulting in disconnected communications, inefficiency and more work about work." | Asana *Anatomy of Work Index*, quoted in Computerworld (15 Feb 2022); Asana's own 2023 landing page says "10 apps used per day" and n = "9,615 global knowledge workers" | 9,615 knowledge workers (2023 edition) | 2022/2023 | MEDIUM (Asana investor release 503'd twice) |
| **60%** of time on "work about work"; **25%** of 16+-app users miss messages | "60% of knowledge worker time is spent on pointless labor like duplicated work, nonessential meetings, and juggling digital collaboration tools." / "25% of knowledge workers who use 16 or more apps report missing messages and actions due to their app switching. This proportion drops to 15% in workers who use six to 15 apps and just 8% in workers using fewer than six." | UNLEASH coverage of Asana AoW 2023 (22 Jun 2023) | as above | 2023 | MEDIUM |
| **~1,200 toggles/day**, **~4 h/week** reorienting, 65% of switches < 11 s apart | "An analysis of 137 employees across 20 teams over a period of up to five weeks revealed that people switch between apps and websites around 1,200 times per day." / "almost four hours of reorientation time every week" / "65% of these switches are followed by another within less than eleven seconds." | HBR, Murty, Dadlani & Das, "How Much Time and Energy Do We Waste Toggling Between Applications?" (29 Aug 2022) — HBR page is paywalled (byline/date confirmed); figures verbatim from Tresorit and Conclude summaries | 137 employees, 20 teams, 3 Fortune 500 firms, up to 5 weeks of instrumented data (Soroco) | 2022 | MEDIUM (HBR existence + date HIGH; numbers via secondary) |
| **59 min/day** hunting for information in apps; 43% switch too much; (**9.5 min** to regain flow — secondary only) | "Employees are wasting 59 minutes every day trying to find information hidden within different apps." / "43% said they spend too much time each day switching between different work software" | Qatalog × Cornell Ellis Idea Lab "Workgeist", via VentureBeat (11 Jun 2021) | 3 surveys × 1,000, US/UK remote workers, Gallup-style, 31 Mar 2021 | 2021 | MEDIUM; the 9.5-min figure is LOW (not in the VentureBeat text) |
| Interrupted **every 2 minutes** (**275×/day**); **117 emails**, **153 Teams messages** per day | "employees using Microsoft 365 are interrupted every 2 minutes by a meeting, email, or notification" / "The average worker receives 117 emails daily—most of them skimmed in under 60 seconds." / "The average worker receives 153 Teams messages per weekday." | Microsoft WorkLab, *Work Trend Index special report: Breaking down the infinite workday* (17 Jun 2025) | 31,000 workers, 31 markets (Edelman DxI, 6 Feb–24 Mar 2025) + M365 telemetry to 15 Feb 2025 | 2025 | HIGH |
| WTI 2026 exists | "Agents, human agency, and the opportunity for every organization" (5 May 2026) | Microsoft WorkLab index page | — | 2026 | not extracted (no interruption stats on the index page) |
| **25%** of time searching for answers | "Atlassian's survey of 12,000 knowledge workers and 200 executives found that leaders and teams waste 25% of their time just searching for answers." | Atlassian, *State of Teams 2025* page | 12,000 workers + 200 executives | 2025 | HIGH |

### 1c. Observability / ops tool sprawl

| Figure | Exact quote | Source (opened) | n / method | Year | Conf. |
|---|---|---|---|---|---|
| **4.4 observability tools** avg (median 4), down from 6; **52%** plan to consolidate | "The average number of observability tools per organization has declined by 27% over two years, from 6 to 4.4." / "the median number of tools used today is four tools per organization" / "52% of organizations plan to consolidate observability tools onto a unified platform in the next 12-24 months." | New Relic, *2025 Observability Forecast* (blog + press release 17 Sep 2025) | 1,700 IT/engineering leaders and practitioners, 23 countries, ETR, Apr–May 2025 | 2025 | HIGH |
| **$2M/hour**, **$76M/yr** median cost of high-impact outages; FSO teams detect **7 min faster** (MTTD 28 min) | "High-impact outages carrying a median cost of $2 million USD per hour, or approximately $33,333 for every minute systems remain down." / "The annual median cost of high-impact IT outages for businesses surveyed is $76 million USD per year." | same | same | 2025 | HIGH (self-reported survey medians) |
| **8 observability technologies** per company; **39%** say complexity is the #1 obstacle | "Companies use an average of eight observability technologies." / "39% say complexity/overhead is their biggest observability obstacle." / "71% of all respondents are using both Prometheus and OpenTelemetry in some capacity" | Grafana Labs, *Observability Survey 2025* | 1,255 community/event respondents (self-selected) | 2025 | HIGH |
| **10 monitoring/observability tools**; **85%** say tool count adds complexity; **79%** want a unified platform | "organizations use 10 different observability or monitoring tools to manage applications, infrastructure, and user experience" / "85% of technology leaders say the number of tools, platforms, dashboards, and applications they rely on adds to the complexity" / "79% of organizations are currently using or planning to adopt a unified platform" | Dynatrace blog, *The state of observability in 2024* | report gated; n not on the blog (Dynatrace's own press materials state 1,300 CTO/CIO-level leaders — NOT verified here) | 2024 | MEDIUM |
| **87%** of NetOps teams rely on multiple, unintegrated tools | "87% of network operations teams relying on multiple tools, often without meaningful integration" | Network World, "Tool sprawl hampers enterprise observability efforts" (6 Oct 2025) citing BlueCat/EMA | 250 IT stakeholders | 2025 | MEDIUM |
| Splunk *State of Observability 2025*: n = 1,855 | "1,855 observability professionals" | Splunk campaign page | — | 2025 | tool-count NOT on page; not verified |
| Chronosphere / Honeycomb tool-sprawl surveys; Gartner consolidation intent | — | not reached (search budget exhausted) | — | — | NOT VERIFIED |

### 1d. Incident-specific fragmentation

| Figure / claim | Exact quote | Source (opened) | n | Year | Conf. |
|---|---|---|---|---|---|
| Responders are expected to be on **both** a call and a chat, and the room overloads | "If you wish to participate however, you should join both." / "Disjointed discussions in the chat room are ultimately distracting." / "Too many people discussing at once can become overwhelming, so we should try to maintain a hierarchical structure to the call if possible." / "If you are not an SME, try to filter any discussion through the primary SME for your service." | PagerDuty Incident Response documentation, "During an Incident" (response.pagerduty.com) | practice doc, not a survey | current | HIGH (verbatim, primary) |
| Call etiquette: two surfaces per participant | "If you intend on participating on the incident call you should join both the call, and Slack." | PagerDuty IR docs, "Call Etiquette" | — | current | HIGH |
| PagerDuty *State of Digital Operations 2025* | Report opened (PDF); it contains **no** "responders per incident" or "channels per incident" figure. Methodology: "survey of 1,100 IT and business leaders … director-level and above … at least $500 million USD in annual revenue", 6–23 Nov 2024. Only adjacent line: 'Managing disparate "islands" of automation has become a significant hurdle for early adopters'. | PagerDuty PDF | 1,103 | 2025 | HIGH that the figure does **not** exist there |
| incident.io *State of On-Call* 2024/2025 | — | every URL tried 404'd; search budget exhausted before a working URL was found | — | — | NOT VERIFIED — do not cite until opened |
| "50-person incident bridge" | — | no citable source found | — | — | NOT VERIFIED; use only as anecdote |

### 1e. Cost of knowledge fragmentation

| Figure | Exact quote | Source (opened) | n | Year | Conf. |
|---|---|---|---|---|---|
| **28 hours/week** on email, searching, collaborating; **20–25%** potential productivity gain | "28 hours Time each week spent by knowledge workers writing e-mails, searching for information, and collaborating internally" / "20–25% Potential improvement possible in knowledge worker productivity" | McKinsey Global Institute, *The social economy* (Jul 2012) — full report PDF and article 503'd on every attempt; quote via digitalwellbeing.org + corporate-eye summaries of MGI's own exhibit | MGI analysis | 2012 | MEDIUM |
| 28% email / 19% searching / 14% internal comms / 39% role-specific | widely repeated breakdown of the same MGI exhibit | could not open the exhibit | — | 2012 | LOW until the PDF is opened (the 28 h ≈ 61% of a 46-h week is consistent with 28+19+14 = 61%, so it is plausible, not verified) |
| **$5.7M/yr per 1,000 knowledge workers**; find info "only half of the time" | "Knowledge workers find the information they need only half of the time; such inefficiencies amount to more than $5.7 million per year lost in wasted productivity." | Coveo blog on IDC *The Knowledge Quotient* (18 Jun 2014); Earley Information Science summary: "almost 9 hours per week searching for information and another 8 hours analyzing it" | IDC survey (reported n = 2,155 — NOT seen in an opened primary) | 2014 | MEDIUM |
| "2.5 hours/day / 30% of the day searching" | attributed to IDC | appears only in secondary roundups; **not** in the two IDC-adjacent pages opened. Earley's "almost 9 hours per week" ≈ 1.8 h/day, which contradicts 2.5 h/day. | — | — | LOW — treat "2.5 h/day" as unsupported |
| **5.3 h/week** waiting for or recreating knowledge; **$47M/yr** for a large US business; **42%** of knowledge unique to one person; **60%** find vital info hard/impossible to get; **81%** frustrated | "The average employee spends 5.3 hours per week waiting for assistance or insights from coworkers." / "The average large US business loses $47 million in productivity each year as a direct result of inefficient knowledge sharing." / "42 percent of institutional knowledge is unique to the individual." / "60 percent of respondents found it difficult, very difficult, or nearly impossible to obtain information vital to their job." | Panopto × YouGov, *Workplace Knowledge and Productivity Report*, PR Newswire release (17 Jul 2018) | 1,001 US workers, orgs ≥200 employees, ≥5 yrs experience | 2018 | HIGH (vendor survey, primary opened) |
| Coveo Relevance Report; Glean workforce report | — | not reached | — | — | NOT VERIFIED |

### 1f. Meeting / bridge cost

| Figure | Exact quote | Source (opened) | n | Year | Conf. |
|---|---|---|---|---|---|
| **$80K**/employee/yr invested in meetings, **$25K (31%)** of it on skippable ones; want to decline 31%, decline 14%; **18 h/week** in meetings | "the average organization invests over $80,000 in meetings per employee, per year." / "there is a potential 'wasted' investment of over $25,000 per employee, per year." / "Employees report they want to decline 31%, but actually decline only 14% of meetings." / "On average, employees have 17.7 meetings (totaling 18 hours) per week." | Otter.ai × Steven G. Rogelberg (UNC Charlotte), *The Cost of Unnecessary Meeting Attendance* (PDF) | 632 employees, 20+ industries, summer 2022, median 50-h week; cost = self-reported hours × self-reported hourly rate | 2022 | HIGH |
| **$101M**/yr for a 5,000-person org | "companies of 5,000 that savings rises to over $100M" (summary) — table in the PDF shows $101m; note the Key Takeaways page in the same PDF says "an estimated $10 million" — an internal inconsistency in the source; the press release says "over $100M" | same PDF + Otter.ai blog | same | 2022 | HIGH for $80K/$25K; MEDIUM for the $101M line (inconsistent inside the report) |
| Meetings ineffective **72%** of the time; **78%** have so many meetings they can't do their work; **80%** would be more productive with fewer | "Meetings are ineffective 72% of the time" / "78% of people we surveyed say they're expected to attend so many meetings, it's hard to get their work done" / "80% of respondents say they'd be more productive if they spent less time in meetings" | Atlassian, "Workplace Woes: Meetings" (Atlassian blog) | 5,000 knowledge workers, 4 continents (coverage dated Jul 2024) | 2024 | HIGH |
| "$37B/yr lost to unnecessary meetings in the US" | — | could not trace to a primary; it predates the Rogelberg work (it circulates from a 1990s MCI "Meetings in America" study) | — | — | LOW — do not attribute to Rogelberg/Otter |

### 1g. Automation bias — "a confident wrong answer spreads through the room"

| Finding | Exact quote | Source (opened) | n | Year | Conf. |
|---|---|---|---|---|---|
| **Two-person crews are no better than individuals** at catching automation errors | "Is this tendency toward 'automation bias' (the use of automation as a heuristic replacement for vigilant information seeking and processing) ameliorated when more than one decision maker is monitoring system events? … Teams and solo performers were equally likely to fail to respond to system irregularities or events when automated devices failed to indicate them, and to incorrectly follow automated directives when the[y] contradicted other system information." | Skitka, Mosier, Burdick & Rosenblatt, "Automation bias and errors: are crews better than individuals?", *Int. J. Aviation Psychology* 10(1):85–97, PMID 11543300 (abstract via Europe PMC) | lab study, 2-person crews vs solo | 2000 | HIGH |
| Internalized **accountability** is what makes people double-check the automation | "those pilots who reported an internalized perception of 'accountability' for their performance and strategies of interaction with the automation were significantly more likely to double-check automated functioning against other cues and less likely to commit errors" | Mosier, Skitka, Heers & Burdick, "Automation bias: decision making and performance in high-tech cockpits", *Int. J. Aviation Psychology* 8(1):47–63, PMID 11540946 (Europe PMC) | glass-cockpit pilots | 1997 | HIGH |
| The canonical "misuse = over-reliance" framing | Parasuraman & Riley, "Humans and Automation: Use, Misuse, Disuse, Abuse", *Human Factors* 39(2):230–253. Semantic Scholar: 4,594 citations. Misuse = "overreliance on automation, which can result in failures of monitoring or decision biases." | existence + citation count HIGH (Semantic Scholar API); the quoted definition is from a search summary, abstract itself paywalled | review | 1997 | MEDIUM for the quote |
| LLM **explanations increase reliance on wrong answers**; sources reduce it | "Explanations increase reliance on both correct and incorrect responses" / with a wrong LLM answer "accuracy is lower when an explanation is provided (M=17.2% vs. 21.8%)" / "Sources increase appropriate reliance on correct LLM answers … while decreasing overreliance on incorrect LLM answers." | Kim, Vaughan, Liao, Lombrozo, Russakovsky, CHI 2025, arXiv 2502.08554 | Study 2: n = 308 | 2025 | HIGH |
| People **over-rely on confidently-stated wrong advice** and get *more* confident after wrong reliance decisions | "Users may over-rely on LLM advice that is confidently stated but wrong" / "while interventions reduce over-reliance, they generally fail to improve appropriate reliance. Furthermore, people became more confident after making wrong reliance decisions" | Bo, Wan & Anderson, "To Rely or Not to Rely?", CHI 2025, arXiv 2412.15584 | 400 participants, randomized | 2025 | HIGH |
| Explanations don't fix over-reliance; cognitive forcing does | "People supported by AI-powered decision support tools frequently overrely on the AI: they accept an AI's suggestion even when that suggestion is wrong." / "Adding explanations to the AI decisions does not appear to reduce the overreliance and some studies suggest that it might even increase it." | Buçinca, Malaya & Gajos, "To Trust or to Think", CSCW 2021, arXiv 2102.09692 | 3 conditions, online | 2021 | HIGH |
| Over-reliance defined (17-author position paper) | "when users rely on LLMs beyond their warranted capabilities, accepting incorrect outputs or inappropriately delegating decisions"; overreliance is a "sustained share of undesirable AI incidents over the past decade" (1,339 incidents analysed) | Ibrahim et al., "Measuring and Mitigating Overreliance to Build Human-Compatible AI", arXiv 2509.08010v2 (Oxford/Cambridge/Princeton/Stanford/OpenAI/Apple…) | incident-database analysis | 2025–26 | HIGH |

## 2. How these combine into an incident

The pitch arithmetic must only use verified inputs; assumptions are labelled **[A]**.

**Baseline before the pager fires (verified):** a responder already uses **11 apps** (Gartner 2023),
**4 of them communication apps** (RingCentral 2018), is interrupted **every 2 minutes** and receives
**153 Teams messages + 117 emails a day** (Microsoft 2025), and their org runs **4.4–10 observability
tools** (New Relic 2025 / Grafana 2025 / Dynatrace 2024) on top of **101–305 SaaS apps** (Okta 2025 /
Zylo 2026).

**Surfaces an incident adds (verified as practice, not as a survey count):** PagerDuty's own response
guide requires every participant to be on **both** the call and the chat, and warns that "too many
people discussing at once can become overwhelming". So the *minimum* shared surface count per incident
is N_shared = 2 (bridge + channel); realistic N_shared = 4 **[A]** (bridge, incident channel, the
ticket/status page, the DM threads that always spawn). Nobody publishes a survey number for this —
say so in the room rather than invent one.

**Private surfaces (the new part):** each responder now also has a private AI session (Copilot,
Claude, ChatGPT, an IDE agent). With M responders that adds **M private contexts** that no one else can
see. Using M = 8 **[A]**, K = 1 agent per responder **[A]**:

- Total contexts where incident knowledge can live: N_shared + M×K = 4 + 8 = **12** (vs. 2–4 a
  decade ago).
- Pairwise reconciliation burden: every responder must reconcile their own private context with
  M−1 = 7 others' *unseen* findings plus 3 other shared surfaces — **10 places to check** before they
  can trust "what we know". Each switch costs reorientation (HBR 2022: ~4 h/week at ~1,200
  toggles/day; Qatalog: 59 min/day just locating information).
- Cost clock (verified median): **$33,333/minute** for a high-impact outage (New Relic 2025). Every
  10-minute "wait, which channel did they say that in?" detour is **$333K [derived]**. Full-stack
  observability buys 7 minutes of detection (New Relic) — channel consolidation competes on the same
  axis: minutes of reconciliation removed, not minutes of investigation automated.
- The trust failure mode (verified): two-person crews are **no better than one** at catching a
  wrong automated cue (Skitka et al. 2000); LLM explanations make people **more** likely to accept
  a wrong answer (Kim et al. CHI 2025); people become **more confident** after wrong reliance
  decisions (Bo et al. CHI 2025). Eight private AI sessions × 1 confident wrong hypothesis each,
  pasted into a Slack channel nobody re-verifies, is the mechanism — sources (not explanations)
  reduce it (Kim et al.), which is exactly what an admission gate with provenance is.
- Manager overhead (verified inputs, assumed shape): with meetings ineffective 72% of the time
  (Atlassian) and $25K/employee/yr already burned on skippable ones (Rogelberg/Otter), the
  "exec joins the bridge for status" pattern is the incident-shaped instance of that waste.
  Projected status without joining the bridge removes it; the $ per exec-hour is org-specific
  **[A — do not quote a number]**.

Do **not** claim: "responders per incident" (no published figure found), "50-person bridge" (anecdote
only), "2.5 hours/day searching" (unsupported), "$37B unnecessary meetings" (untraceable).

## 3. Best lines for a pitch

1. "The average worker receives 117 emails daily … 153 Teams messages per weekday" and is
   "interrupted every 2 minutes" — Microsoft Work Trend Index, *Breaking down the infinite
   workday*, June 2025 (n = 31,000). *Then the pager fires.*
2. "The average number of apps each company uses reached 101 this year" — Okta *Businesses at
   Work 2025*; Zylo 2026: "The average company manages 305 SaaS applications."
3. "Too many people discussing at once can become overwhelming" and every participant must "join
   both the call, and Slack" — PagerDuty's own incident-response guide. *That was before each
   responder brought a private AI.*
4. "Teams and solo performers were equally likely … to incorrectly follow automated directives" —
   Skitka, Mosier et al., 2000. *A second pair of eyes does not catch a confident wrong answer;
   provenance does.*
5. "Explanations increase reliance on both correct and incorrect responses" — Kim et al., CHI 2025;
   "people became more confident after making wrong reliance decisions" — Bo et al., CHI 2025.
6. "High-impact outages carrying a median cost of $2 million USD per hour, or approximately
   $33,333 for every minute" — New Relic 2025 Observability Forecast (n = 1,700). *Consolidation
   is measured in minutes of reconciliation, not minutes of investigation.*
7. "42 percent of institutional knowledge is unique to the individual" — Panopto/YouGov 2018.
   *The postmortem is written by whoever remembers; a projected timeline remembers for them.*

## 4. Things searched for and NOT verified (state this in diligence)

- incident.io *State of On-Call* 2024/2025 — could not open any URL; do not cite yet.
- PagerDuty *State of Digital Operations 2025* — opened in full; contains no responders-per-incident
  or channels-per-incident figure. Anyone citing one from it is wrong.
- McKinsey 2012 28%/19%/14% breakdown — MGI PDF/article returned 503 on four attempts; only the
  "28 hours per week" and "20–25%" lines are confirmed via summaries.
- IDC "2.5 hours a day" — not in the IDC-adjacent pages opened; the IDC-derived figure that *is*
  verifiable is "$5.7 million per year" per 1,000 knowledge workers (2014).
- "$37B/yr unnecessary meetings" — not Rogelberg's; untraceable to a primary.
- Qatalog "9.5 minutes to refocus" — in search summaries only, not in the VentureBeat text opened.
- Gartner "tool consolidation intent", Chronosphere/Honeycomb sprawl surveys, Slack/Salesforce
  State of Work, Coveo Relevance Report, Glean workforce report, Splunk tool counts, Productiv,
  BetterCloud — not reached (session search budget exhausted; landing pages 404).
- Dynatrace 2024 methodology (n = 1,300 CxOs) — stated in Dynatrace press materials, not on the
  blog page opened.

## 5. Sources (URLs actually opened)

- https://www.okta.com/newsroom/articles/businesses-at-work-2025/
- https://www.okta.com/sites/default/files/2024-04/Okta-2024_Businesses_at_Work.pdf
- https://www.okta.com/reports/businesses-at-work/ (2026 landing page)
- https://zylo.com/news/2025-saas-management-index
- https://www.prweb.com/releases/2025-saas-management-index-reveals-first-increase-in-average-saas-spend-in-three-years-amid-rising-vendor-costs-and-rapid-ai-adoption-302351642.html
- https://zylo.com/reports/2025-saas-management-index/ (serves the 2026 SMI)
- https://www.zylo.com/blog/saas-statistics
- https://idm.net.au/article/0014315-47-digital-workers-struggle-find-information-gartner (Gartner release reprint)
- https://www.ringcentral.com/whyringcentral/company/pressreleases/report_app_overload_is_creating_chaos_at_work_and_costing_businesses_billions.html
- https://www.hrdive.com/news/app-overload-may-cost-employers-32-days-of-productivity-each-year/518325/
- https://www.cio.com/article/221924/solving-the-communications-signal-to-noise-ratio.html
- https://www.computerworld.com/article/1617789/asana-launches-asana-flow-to-power-intelligent-work-prioritization.html
- https://www.unleash.ai/company-culture/news/asana-anatomy-of-work-productivity
- https://asana.com/resources/anatomy-of-work (2023 landing page)
- https://hbr.org/2022/08/how-much-time-and-energy-do-we-waste-toggling-between-applications (byline/date only)
- https://www.tresorit.com/blog/how-context-switching-hurts-productivity-and-puts-your-data-at-risk
- https://conclude.io/blog/context-switching-is-killing-your-productivity/
- https://venturebeat.com/business/qatalog-people-waste-59-minutes-every-day-trying-to-find-data-in-apps/
- https://www.microsoft.com/en-us/worklab/work-trend-index/breaking-down-infinite-workday
- https://www.microsoft.com/en-us/worklab/work-trend-index/
- https://www.atlassian.com/blog/state-of-teams-2025
- https://www.atlassian.com/blog/workplace-woes-meetings
- https://www.reworked.co/collaboration-productivity/atlassian-found-meetings-are-unproductive-heres-what-needs-to-change/
- https://newrelic.com/blog/observability/top-trends-in-observability-the-2025-forecast-is-here
- https://newrelic.com/press-release/20250917
- https://www.apmdigest.com/5-key-takeaways-2025-observability-forecast
- https://www.networkworld.com/article/4067370/tool-sprawl-hampers-enterprise-observability-efforts.html
- https://grafana.com/observability-survey/2025/
- https://www.dynatrace.com/news/blog/the-state-of-observability-in-2024/
- https://www.splunk.com/en_us/campaigns/state-of-observability.html
- https://www.pagerduty.com/assets/2025/state-of-digital-operations-2025.pdf
- https://response.pagerduty.com/during/during_an_incident/
- https://response.pagerduty.com/before/call_etiquette/
- https://digitalwellbeing.org/speed-summary-mckinsey-report-the-social-economy-unlocking-1-3-trillion/
- https://www.corporate-eye.com/main/the-untapped-value-of-the-social-economy/
- https://www.coveo.com/blog/idc-report-unified-search-text-analytics-are-proven-drivers-of-km-success/
- https://www.earley.com/insights/knowledge-quotient-how-leading-enterprises-are-getting-greater-value-information-assets
- https://www.prnewswire.com/news-releases/inefficient-knowledge-sharing-costs-large-businesses-47-million-per-year-300681971.html
- https://public.otter.ai/reports/The_Cost_of_Unnecessary_Meeting_Attendance.pdf
- https://otter.ai/blog/one-third-of-meetings-are-unnecessary-costing-companies-millions-and-no-one-is-happy-about-it
- https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=%22automation%20bias%22%20AND%20AUTH%3ASkitka&format=json&resultType=core (PMID 11543300, 11540946)
- https://api.semanticscholar.org/graph/v1/paper/search?query=Humans+and+automation+use+misuse+disuse+abuse+Parasuraman+Riley
- https://arxiv.org/html/2502.08554 (Kim et al., CHI 2025)
- https://dl.acm.org/doi/10.1145/3706598.3714097 (Bo et al., CHI 2025)
- https://arxiv.org/abs/2102.09692 (Buçinca et al.)
- https://arxiv.org/html/2509.08010v2 (Ibrahim et al.)
