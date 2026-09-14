# 01 — The cost of context switching, interruptions and duplicated work

Research stream for the Landfall pitch. Written 2026-09-14. Every figure carries the source
actually opened, a verbatim quote, the stated method, and a confidence grade per `STANDARDS.md`
(HIGH = primary opened; MEDIUM = reputable secondary; LOW = unverified / vendor). Primary PDFs
were downloaded and text-extracted (files `mark2005.txt`, `mark2008.txt`, `solingen1998.txt`,
`iqbal2007.txt`, `meyer2017.txt`, `parnin2011.txt`, `rubinstein2001.txt`, `atlassian2024.txt`,
`pagerduty2024.txt`, `catchpoint2025.txt` in this directory) so quotes are from the papers, not
from roundups.

## 1. Headline: what is actually true about "23 minutes"

| Claim in circulation | What the primary source says | Verdict |
|---|---|---|
| "It takes 23 min 15 s to get back to a task after an interruption (Mark, Gudith & Klocke, CHI 2008)" | The 2008 paper never contains the number 23. It is a lab experiment (n=48, 81% German students, e-mail task, interruptions every 2 min by phone/IM). Result: interrupted subjects finished **faster** — 20.31 / 20.60 min vs 22.77 min baseline — "with no difference in quality", but "people in the interrupted conditions experienced a higher workload, more stress, higher frustration, more time pressure, and effort." | **Misattributed.** Cite 2008 for *stress*, not for *time*. |
| Same figure attributed to a paper at all | The only printed origin is Gloria Mark's Gallup Business Journal interview (8 June 2006): "it was resumed, on average, in 23 minutes and 15 seconds, which I guess is not so long." Her CHI 2005 field study (24 information workers, 700+ hours of observation) actually reports: "When people did resume work on the same day, it took an average length of time of **25 min. 26 sec** (sd=54 min. 48 sec.)" — and "before resuming work, our informants worked in an average of 2.26 working spheres." Only "77.2% of interrupted work was resumed on the same day." In 2023 she says "it takes about 25 and a half minutes." | The honest citation is **"~25 min, Mark et al. CHI 2005"**, with the caveat that it is *elapsed time before returning*, during which people did other work — not 25 minutes of lost productivity. |

Confidence HIGH (both papers and the Gallup transcript opened). Independent traces reach the same
conclusion (oberien.de 2023: "I wasn't able to find a primary printed source"; BigGo 2025-08-24).

## 2. Knowledge-worker attention and switching — the canonical numbers

| Finding (verbatim) | Source / method | Conf. |
|---|---|---|
| "people spend about 11 minutes in a working sphere before switching"; "57.1% of all informants' working sphere segments were interrupted" | Mark, Gonzalez & Harris, *No Task Left Behind?*, CHI 2005. 24 workers, 3 days each, timed to the second. | HIGH |
| "the average amount of time that people spent on any single event before being interrupted or before switching was about three minutes"; "people interrupted themselves about 44% of the time" | Mark, Gallup Business Journal interview, 2006 | HIGH |
| Attention on any screen: "about two and a half minutes" (2004) → "75 seconds" (2012) → "47 seconds" (last 5–6 years); "it takes about 25 and a half minutes to pick up that original interrupted project" | Mark interview, University of California news, 11 May 2023, summarising the logging studies behind *Attention Span* (2023) | HIGH for the quote; the underlying studies are described in the book, not a single paper |
| "For all tasks, the participants lost time when they had to switch from one task to another. As tasks got more complex, participants lost more time." / "Meyer has said that even brief mental blocks created by shifting between tasks can cost as much as 40 percent of someone's productive time." | APA, *Multitasking: Switching costs*, 20 March 2006, describing Rubinstein, Meyer & Evans, *JEP:HPP* 27(4), 2001 | HIGH |
| The 2001 paper itself: "Task alternation yielded switching-time costs that increased with rule complexity but decreased with task cuing." No percentage of productive time appears anywhere in it. | Rubinstein, Meyer & Evans 2001 (APA PDF, full text opened) | HIGH |

**Verdict on "40%":** it is an APA-reported *statement by Meyer*, not a result of the 2001
experiments, which measured switch costs in reaction time on lab tasks. Say "up to 40%, per
Meyer as quoted by the APA (2006)", never "per Rubinstein et al. 2001".

Other widely-used aggregate numbers:

| Finding | Source / method | Conf. |
|---|---|---|
| "Employees are interrupted every two minutes during core work hours—275 times a day—by meetings, emails, or chats." "The average worker receives 117 emails daily"; "153 Teams messages per weekday"; "48%… say their work feels chaotic and fragmented." **Caveat in Microsoft's own footnote:** "The two-minute figure reflects the average time between pings during an eight-hour workday. The 275 is based on the 24-hour day", computed for "the top 20% of users by ping volume received." | Microsoft WorkLab, *Breaking down the infinite workday*, 17 June 2025. Edelman DxI survey n=31,000 in 31 markets (6 Feb–24 Mar 2025) + M365 telemetry. | HIGH (but quote the caveat) |
| Workers "toggled roughly 1,200 times each day"; "just under four hours a week reorienting"; "9% of their annual time at work"; "After 65% of switches, users toggled to yet another app less than 11 seconds later" | Murty, Dadlani & Das, HBR, Aug 2022 (opened via the AAPL republication; HBR page paywalled). 137 users, 20 teams, 3 Fortune-500 firms, 5 weeks, back-office roles. | MEDIUM-HIGH |
| "employees are forced to switch between up to 35 job-critical applications nearly once a minute – or more than 1,100 times every day"; "28 percent higher error rate" for >30 apps | Pega press release, 4 Dec 2018; ~5M hours of desktop telemetry, operational-support staff (not engineers) | HIGH quote / vendor data |
| 13,123 knowledge workers, 8 countries: US employees "change through an average of 13 apps… 30 times per day"; "26% of employees say app overload makes them less efficient" | Asana *Anatomy of Work 2021* via CIO Dive (primary report gated) | MEDIUM |
| "36 minutes a day switching… roughly 9.5 minutes… to return to a productive workflow"; "wasting 59 minutes every day trying to find information" | Qatalog + Cornell Ellis Idea Lab *Workgeist* 2021, 3×1,000 US/UK remote workers. Report is no longer hosted (language.work redirects); 59-min figure verified in VentureBeat 11 Jun 2021; the 36/9.5 figures only in secondary roundups. | MEDIUM (59 min) / LOW-MEDIUM (9.5 min) |
| "searching and gathering information" = 19% of the interaction worker's week | McKinsey Global Institute, *The social economy*, 2012 (page returned 503/403; figure confirmed via Martin White's chronology, which also notes the 19% is "IDC and McKinsey analysis" with no separable method). **"1.8 hours/day" is a derivation, not in the report**; 19% of a 40-h week is 1.5 h/day. | MEDIUM |
| "time spent by managers and employees in collaborative activities has ballooned by 50% or more"; at many companies "around 80% of their time in meetings or answering colleagues' requests" | Cross, Rebele & Grant, *Collaborative Overload*, HBR Jan–Feb 2016, 300+ organisations | MEDIUM (secondary quote; HBR paywalled) |
| "69% of developers lose 8 or more hours each week to inefficiencies"; "$18.5M lost each year" per 1,000 developers at $100K | DX / Abi Noda, *State of Developer Experience 2024*, 19 Jul 2024, n=900 developers | MEDIUM (vendor survey, primary opened) |

## 3. Developer-specific evidence (the numbers a CTO will recognise)

| Finding (verbatim) | Source / method | Conf. |
|---|---|---|
| "only 10% of the sessions have programming activity resume in less than 1 min after an interruption, only 7% of the programming sessions involve no navigation to other locations prior to editing"; "In about 30% of sessions, the edit lag is over 30 min." | Parnin & Rugaber, *Resumption strategies for interrupted programming tasks*, Software Quality Journal 19:5–34, 2011. 10,000 sessions, 86 programmers (Eclipse + VS), survey of 414. | HIGH |
| "A programmer takes between 10-15 minutes to start editing code after resuming work from an interruption."; "A programmer is likely to get just one uninterrupted 2-hour session in a day." | Parnin, *Programmer Interrupted*, ninlabs blog, 18 Jan 2013 — the popular summary; the 10–15 min line is the author's reading of the edit-lag distribution above, not a sentence in the paper. | HIGH (blog) — cite as Parnin 2013 |
| "each [interrupt] requires approximately 20 minutes for occurrence and handling combined… three to five interrupts per day. Thus developers spend roughly 1 to 1.5 hours per day on interrupts, which consume 15–20 percent of their total time." Recovery time "proved too difficult to measure"; they adopt DeMarco's "at least 15 minutes". "If more than 10 interrupts occur during a day, the time between the interrupts becomes too short to accomplish product development work." | van Solingen, Berghout & van Latum, *Interrupts: just a minute never is*, IEEE Software 15(5), 1998. GQM measurement at Schlumberger and Ericsson R&D groups. | HIGH |
| Developers "spend very little time in each [activity] before switching… (0.3 to 2 minutes)"; only ~21% of time coding; e-mail 14.5%; "an average of 2.5 short breaks away from their computer per hour" | Meyer, Barton, Murphy, Zimmermann & Fritz, *The Work Life of Developers*, IEEE TSE 43(12), 2017. 20 developers, 4 companies, ~11 days each, logged. | HIGH |
| 27 users, 2,267 hours over 2 weeks: after an e-mail alert "the average time to return to any suspended application… was 9 minutes and 33 seconds"; IM: "8 minutes"; "For 40.8%… of the email alerts, users responded immediately (<15s), leaving on average 3… task windows suspended"; 71% of IM alerts answered immediately. | Iqbal & Horvitz, *Disruption and recovery of computing tasks*, CHI 2007 (Microsoft Research) | HIGH |
| 17 developers, 4,910 tasks, survey of 132: "self-interruptions (i.e. voluntary task switchings) are more disruptive than external interruptions" | Abad, Karras, Schneider, Barker & Bauer, EASE 2018 (arXiv 1805.05508) | HIGH (abstract) |
| n=20, three tasks × six interruption types with wristband physiology: interruptions "significantly extended the time needed for code review"; "interruptions in code writing led to higher stress measures" | Ma, Leach & Huang, *Breaking the Flow*, ICSE 2024 (Distinguished Paper) via RDEL #75 | MEDIUM |

Not verified: a "GitLab 2026 DevSecOps: ~7 hours/week lost to toolchain fragmentation" line
appears in roundups; the GitLab page returned 403. Treat as LOW. No incident.io "State of
On-Call 2024/2025" report could be found; Uplevel's "10.3 hours/week" could not be located.

## 4. Incidents: coordination cost, people pulled in, on-call

| Finding (verbatim) | Source | Conf. |
|---|---|---|
| "Those already involved face a quandary: bringing newcomers 'up to speed' takes attention away from ongoing diagnosis and repair, yet failure to do so creates serious problems." "Each anomaly response involved joint activity coordinating their efforts to understand the events underway." | STELLA report, SNAFUcatchers workshop (Woods, Cook, Allspaw et al.), March 2017 | HIGH |
| "new responders coming into an audio bridge or ChatOps channel need to ask for a briefing, and the updating disrupts the flow of activity."; "Working both *in* and *on* the incident forces attention to be divided"; "You have resources available but are unable to make them useful. Concurrently, their attempts to become useful are counterproductive."; case: "In less than seven minutes, eight hypotheses… had been proposed"; "a response squad of 10"; "High costs of coordination could undermine the ability to keep pace with the evolving demands of the anomalous situation." | Maguire, *Managing the Hidden Costs of Coordination*, ACM Queue 17(6) 2019 / CACM 63(4) Apr 2020 | HIGH |
| Dissertation basis: "62 cases of incident response across 4 organizations of varying scale and complexity"; findings that "existing models can undermine speedy resolution" and "tooling has additional costs of coordination, even when it's intended to reduce them" | Maguire PhD, Ohio State 2020 (*Controlling the cognitive costs of coordination in large-scale distributed software systems*); abstract via USENIX SREcon20 Americas; InfoQ 13 Mar 2020 | HIGH (abstract) |
| "Hypothesis exploration and planning interventions are collaborative processes across distributed parties"; "pressure to resolve the situation builds even when uncertainty persists." | Grayson, *Cognitive Work of Hypothesis Exploration During Anomaly Response*, ACM Queue 2019 (note: Grayson, not Woods, is the author) | HIGH |
| The unmanaged incident: "She wasn't in a position to think about the bigger picture… because the technical task at hand was overwhelming."; "Mary was far too busy to communicate clearly. Nobody knew what actions their coworkers were taking."; "The incident commander's most important responsibility is to keep a living incident document." | Google SRE Book, ch. 14 *Managing Incidents* | HIGH |
| "70% reported" it easy to get stakeholders involved; "Coordination across departments is also a source of frustration, plaguing 17% of respondents"; devs: ill-defined processes 19%; "lack of full visibility across IT infrastructure remains the largest pain point"; 2023 saw "an increase in frustration around communication during incidents"; chat is now the most-used medium. | Atlassian *State of Incident Management 2024*, CITE Research, n>500 US, **91% IT / 9% dev, 74% managers/directors** | HIGH quote; skewed sample |
| "the average incident takes nearly three hours to resolve (175 minutes)"; "$4,537 per minute"; "nearly $794,000" per incident; "25 high-priority/priority incidents in the last 12 months"; "Organizations on average spent $1.9 million on incident responders… responders spending 38% of their time dealing with manual incident response processes… cost of toil can reach $700,000 per year." | PagerDuty, Censuswide survey n=500 IT leaders (US/UK/AU, 31 May–6 Jun 2024) | LOW-MEDIUM (vendor; self-reported dollar estimates) |
| Median time on operational work rose "from 25%… to 30%"; "40% of respondents… handled between 1-5 incidents in the past 30 days"; 23% 6–10; "Fourteen percent of respondents said stress levels were higher after incidents"; chart p.43: stress increases during incidents Sometimes/Often/Always ≈ 37/22/24% (labels inferred from extracted text). **The "nearly 70% of SREs cite on-call stress as a contributor to burnout" line attributed to this report does not appear in it** — the word "burnout" is absent. | Catchpoint *SRE Report 2025*, n=301, Jul–Aug 2024 | HIGH (report opened) |
| "Over 40% of participants were not compensated for on-call"; top challenges "Disrupted personal life (30%)… Dealing with issues without sufficient context or knowledge (24%)… Lack of sleep (12%)… False alerts (10%)" | incident.io, *Uncovering the mysteries of on-call*, 28 Jun 2022, >200 respondents | MEDIUM (vendor survey, opened) |
| "20% say they often or always start a 'war room' with members of many teams until an issue is resolved" | Splunk *State of Observability 2025* (n=1,855) as quoted by Runframe; Splunk page 404 | LOW |

**Gap, stated plainly:** no source gives a measured split of responder time between coordination
and diagnosis, nor an average number of people per incident. Maguire's cases (a "response squad
of 10"; 8 hypotheses in 7 minutes) and STELLA are qualitative. "The bridge call with 30 people"
is folklore; do not put a number on it. Rootly on-call burnout survey and any "% considering
leaving because of on-call" figure could not be found in a primary source.

## 5. Worked example — one 90-minute incident, 5 responders, 4 status interruptions

Formula: **Cost (engineer-hours) = R × D/60 + I × k × (h + r)/60**, where R = responders,
D = incident duration (min), I = status interruptions, k = responders each interruption reaches,
h = handling minutes per interruption, r = re-immersion (resumption) minutes.

| Input | Value | Basis |
|---|---|---|
| R = 5, D = 90 min, I = 4 | assumed | **Assumption** (scenario given). PagerDuty 2024 says the average incident is 175 min, so 90 is conservative. |
| k | 1 (lead only) … 5 (broadcast in the channel/bridge) | **Assumption**; Maguire: briefing requests in "an audio bridge or ChatOps channel" disrupt "the flow of activity" for everyone present. |
| h | 3–5 min | **Assumption**, deliberately below van Solingen's measured ~20 min occurrence+handling because a status ping is shorter than a typical interrupt. |
| r | 10–15 min | Parnin 2013 reading of Parnin & Rugaber 2011 (10% resume <1 min; ~30% >30 min). Cross-checks: Mark 2005 ≈25 min elapsed; Iqbal & Horvitz 2007 ≈8–9.5 min diversion; DeMarco/van Solingen ≥15 min. |

- Base engagement: 5 × 1.5 h = **7.5 engineer-hours**.
- Low case (only the lead answers, h=3, r=10): 4 × 1 × 13/60 = **0.9 h** (+12%).
- Mid case (everyone reads and re-orients, h=3, r=10): 4 × 5 × 13/60 = **4.3 h** (+58%).
- High case (everyone, h=5, r=15): 4 × 5 × 20/60 = **6.7 h** (+89%).
- Sanity bound: with 4 interruptions in 90 min, the gap between pings (~22 min) is barely longer than one recovery — exactly van Solingen's ">10 interrupts a day… too short to accomplish product development work" regime compressed into an incident.
- Dollars: at an **assumed** fully-loaded $100/engineer-hour (DX 2024 uses $100K salary, i.e. ~$50/h base), the interruption overhead alone is **$90–$670 per incident**; at PagerDuty's 25 priority incidents/year that is ~$2K–$17K/year of pure re-orientation cost per team — small next to the $794K/incident downtime claim, which is why the pitch should lead with *time-to-resolution and stress*, not payroll.
- Unquantified but cited: onboarding each late joiner ("bringing newcomers up to speed takes attention away from ongoing diagnosis", STELLA 2017) and the 2008 lab finding that interrupted people finish faster but with significantly higher stress after only 20 minutes.

## 6. Best lines for a pitch

1. "Bringing newcomers 'up to speed' takes attention away from ongoing diagnosis and repair, yet failure to do so creates serious problems." — STELLA report, SNAFUcatchers (Woods/Cook/Allspaw), 2017.
2. "New responders coming into an audio bridge or ChatOps channel need to ask for a briefing, and the updating disrupts the flow of activity." — Laura Maguire, ACM Queue 2019, from 62 incident cases in 4 organisations.
3. "Only 10% of the sessions have programming activity resume in less than 1 min after an interruption." — Parnin & Rugaber, Software Quality Journal 2011, 10,000 sessions / 86 programmers.
4. "Interrupted work may be done faster, but at a price" — "more stress, higher frustration, more time pressure, and effort" after only 20 minutes. — Mark, Gudith & Klocke, CHI 2008.
5. "Mary was far too busy to communicate clearly. Nobody knew what actions their coworkers were taking." — Google SRE Book, *Managing Incidents*.
6. "Employees are interrupted every two minutes during core work hours." — Microsoft Work Trend Index, June 2025 (n=31,000 + telemetry; quote the 8-hour basis, not "275").

## 7. Misattributions and unsupported figures found

1. **"23 min 15 s"** — from a 2006 Gallup interview, in no paper; CHI 2005 says 25 min 26 s elapsed (with 2.26 other tasks in between); CHI 2008 never mentions it and found interrupted tasks finished *faster*.
2. **"40% of productive time (Rubinstein et al. 2001)"** — APA 2006 attributes it to something "Meyer has said"; not in the 2001 paper.
3. **"Nearly 70% of SREs say on-call stress drives burnout (Catchpoint 2025)"** — not in the report.
4. **"275 interruptions a day"** — Microsoft computes it over 24 h for the top-20% most-pinged users.
5. **"1.8 hours/day searching (McKinsey 2012)"** — derived; the report says 19% of the week; the older "2.5 h/day" is IDC 2001's self-described estimate.
6. **"Iqbal & Horvitz: 11–16 minutes"** — actual return times 8–9.5 min plus a 5–8 min delay before responding.
7. **"van Solingen: 15–20 min per interrupt"** — measured ≈20 min occurrence+handling; recovery could not be measured (DeMarco's ≥15 min adopted).
8. **Parnin "10–15 minutes"** — blog paraphrase of the 2011 distribution; cite the blog.
9. **Grayson, not Woods**, wrote *Cognitive Work of Hypothesis Exploration* (ACM Queue 2019).

## Sources (opened unless marked)

- Mark, Gudith, Klocke, CHI 2008 — https://ics.uci.edu/~gmark/chi08-mark.pdf
- Mark, Gonzalez, Harris, CHI 2005 — https://ics.uci.edu/~gmark/CHI2005.pdf
- Gallup Business Journal interview, 2006 — https://news.gallup.com/businessjournal/23146/too-many-interruptions-work.aspx
- UC News, 11 May 2023 (47 s / 25.5 min) — https://www.universityofcalifornia.edu/news/cant-pay-attention-youre-not-alone
- oberien, "Interruptions cost 23 minutes 15 seconds, right?", 2023 — https://blog.oberien.de/2023/11/05/23-minutes-15-seconds.html
- APA, Multitasking: switching costs, 2006 — https://www.apa.org/topics/research/multitasking
- Rubinstein, Meyer, Evans 2001 — https://www.apa.org/pubs/journals/releases/xhp274763.pdf
- Parnin & Rugaber 2011 — https://chrisparnin.me/pdf/parnin-sqj11.pdf ; blog 2013 — https://blog.ninlabs.com/blog/programmer-interrupted/
- van Solingen et al. 1998 — https://www.interruptions.net/literature/Solingen-IEEE-98.pdf
- Iqbal & Horvitz 2007 — https://www.microsoft.com/en-us/research/wp-content/uploads/2016/11/CHI_2007_Iqbal_Horvitz-1.pdf
- Meyer et al. 2017 — https://gwern.net/doc/psychology/writing/2017-meyer.pdf
- Abad et al. 2018 — https://arxiv.org/abs/1805.05508
- ICSE 2024 Breaking the Flow (via RDEL) — https://rdel.substack.com/p/rdel-75-how-do-interruptions-impact ; https://dl.acm.org/doi/10.1145/3597503.3639079 (not opened)
- Microsoft WorkLab 2025 — https://www.microsoft.com/en-us/worklab/work-trend-index/breaking-down-infinite-workday
- HBR 2022 toggling (republication) — https://www.physicianleaders.org/articles/how-much-time-and-energy-do-we-waste-toggling-between-applications ; original https://hbr.org/2022/08/how-much-time-and-energy-do-we-waste-toggling-between-applications (paywalled)
- Pega 2018 — https://www.pega.com/about/news/press-releases/research-reveals-employees-switch-apps-over-1100-times-day
- Asana 2021 via CIO Dive — https://www.ciodive.com/news/app-switching-enterprise-asana-report/594233/
- Qatalog/Cornell via VentureBeat 2021 — https://venturebeat.com/business/qatalog-people-waste-59-minutes-every-day-trying-to-find-data-in-apps
- McKinsey 2012 (not opened, 503/403) — https://www.mckinsey.com/industries/technology-media-and-telecommunications/our-insights/the-social-economy ; Martin White chronology — https://www.linkedin.com/pulse/time-spent-searching-chronology-myth-some-recent-research-white
- Cross, Rebele, Grant HBR 2016 — https://hbr.org/2016/01/collaborative-overload (secondary quote)
- DX State of Developer Experience 2024 — https://newsletter.getdx.com/p/state-of-developer-experience-2024
- STELLA report 2017 — https://snafucatchers.github.io/
- Maguire, ACM Queue 2019 — https://queue.acm.org/detail.cfm?id=3380779 ; CACM 2020 — https://cacm.acm.org/magazines/2020/4/243646-managing-the-hidden-costs-of-coordination/fulltext ; USENIX SREcon20 abstract — https://www.usenix.org/conference/srecon20americas/presentation/maguire ; InfoQ 2020 — https://www.infoq.com/news/2020/03/costs-coordination-outages/
- Grayson, ACM Queue 2019 — https://queue.acm.org/detail.cfm?id=3380778
- Google SRE Book, Managing Incidents — https://sre.google/sre-book/managing-incidents/
- Atlassian State of Incident Management 2024 (PDF) — https://dam-cdn.atl.orangelogic.com/AssetLink/qe5386w6c841vkxka3108i43k7hisg3g/fl_keep_metadata/CSD-12265_Whitepaper_State_of_Incident_Managment_2024.pdf
- PagerDuty 2024 cost-of-incidents — https://www.pagerduty.com/newsroom/study-cost-of-incidents/ ; https://www.pagerduty.com/resources/insights/learn/cost-of-downtime/
- Catchpoint SRE Report 2025 (PDF) — https://resources.catchpoint.com/hubfs/Website%20Assets%20-%20Briefs,%20EBooks,%20etc/The%20SRE%20Report%202025%20Catchpoint.pdf
- incident.io on-call survey 2022 — https://incident.io/blog/uncovering-the-mysteries-of-on-call
- Howie guide (PagerDuty/Jeli) — https://howie-guide.pagerduty.com/
