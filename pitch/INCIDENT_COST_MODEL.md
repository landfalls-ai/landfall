# The Cost of a Fragmented Incident (and what Landfall saves)

*2026-08-28. A parameterized model of what incident fragmentation costs a customer per
year, built around the four costs the operator named: context switching during the
incident, the manager status tax, postmortem archaeology, and the missing context for the
next investigation. Companion calculator: `pitch/LandfallIncidentCostModel.xlsx` (blue
cells are inputs; every output is a live formula).*

*Status: internal working model. Verify the cited benchmarks before using any number in
external material; the defaults are deliberately conservative and every one is a lever in
the spreadsheet.*

## The frame

Landfall's savings are not "AI fixes your outage". They are the recovery of two things the
fragmented status quo burns: **engineering hours** (Tier 1, defensible bottom-up) and
**downtime minutes** (Tier 2, bigger but assumption-sensitive). Keep the tiers separate in
any pitch: Tier 1 survives due diligence arithmetic on its own; Tier 2 is the upside
argument.

## Anchor benchmarks (external)

- Recovering focus after an interruption takes ~23 minutes (Gloria Mark, UC Irvine;
  widely cited from her observational studies).
- Downtime costs: ITIC 2025 puts the median for 1,000+ employee enterprises at ~$9,000
  per minute ($540k/hour); mid-market (200 to 1,000 employees) averages ~$2,400 per
  minute; Splunk/Cisco's downtime report averages ~$15,000 per minute for large
  enterprises; New Relic's 2025 Observability Forecast puts high-impact outages at a
  median ~$2M per hour.
- Repeat incidents: industry estimates put the repeat-incident rate at 35 to 50 percent
  of all incidents; a healthy benchmark is under 5 percent.
- Fully loaded engineer cost: ~$120/hour is a common planning number for US teams
  (roughly $240k/year fully loaded); set your own.

## The model (defaults for a mid-market team, ~15 incidents/month, 5 responders each)

Engineer cost $120/hr ($2/min); manager $150/hr; incident duration 90 min.

### Tier 1: engineering hours burned by fragmentation

**1. Context switching and duplicated investigation during the incident.**
Five responders in five private AI sessions duplicate hypotheses, re-derive each other's
findings, and hop between Slack, Zoom, dashboards and their agent. Assume 30 percent of
responder time in an incident is duplication or switching loss (each refocus alone costs
~23 minutes).
Formula: responders x duration x waste share x $/min x incidents/mo
Default: 5 x 90 x 0.30 x $2 x 15 = **$4,050/month, ~$49k/year**
What removes it: one shared live context (BYOA visibility, corroborated findings), so a
hypothesis is chased once and a finding is read, not re-derived.

**2. The manager status tax.**
Each status request interrupts the investigator deepest in the problem: ~5 minutes to
answer plus ~23 minutes to refocus (~28 min), several times per incident, and the manager
spends their own time chasing and relaying a snapshot that is stale on arrival.
Formula: (interrupts x 28 min x eng $/min + manager relay min x mgr $/min) x incidents/mo
Default: (4 x 28 x $2 + 45 x $2.50) x 15 = **$5,047/month, ~$61k/year**
What removes it: Status Without the Interrupt; managers read impact, hypothesis, fixes and
ETA from the room, and the brief drafts itself.

**3. Postmortem archaeology.**
The timeline is reconstructed from Slack scrollback, recordings and private AI
transcripts. Assume 4 postmortems/month at 4 hours each, with 60 percent of the effort
being reconstruction rather than analysis.
Formula: postmortems/mo x hours x archaeology share x $/hr
Default: 4 x 4 x 0.60 x $120 = **$1,152/month, ~$14k/year**
What removes it: the event-sourced timeline compiles itself into the postmortem draft;
what remains is the analysis, which is the valuable part.

**4. The missing-memory tax (the second investigation).**
35 to 50 percent of incidents are repeats, and the crew starts from zero because last
time's context evaporated. Assume 35 percent repeat rate and that full context would make
a repeat 40 percent faster.
Formula: repeat rate x incidents/mo x responders x duration x $/min x speedup
Default: 0.35 x 15 x 5 x 90 x $2 x 0.40 = **$1,890/month, ~$23k/year**
What removes it: incident memory; the next crew starts where the last one finished.

**Tier 1 total: ~$12,100/month, ~$146k/year** of pure engineering payroll burned on
coordination waste, before counting a single minute of downtime.

### Tier 2: downtime leverage

The same fragmentation stretches MTTR: duplicated hypotheses, the un-run check, the
interrupted investigator. If one shared room removes even 10 minutes of MTTR on the two
downtime-visible (sev-1) incidents a month, at the mid-market $2,400/minute:
Formula: sev1/mo x minutes saved x downtime $/min
Default: 2 x 10 x $2,400 = **$48,000/month, ~$576k/year**
At the ITIC enterprise median ($9,000/min) the same 10 minutes is ~$2.2M/year.

### Roll-up (defaults)

| Cost of fragmentation | Per month | Per year |
|---|---|---|
| Context switching + duplicated investigation | $4,050 | $48,600 |
| Manager status tax | $5,047 | $60,570 |
| Postmortem archaeology | $1,152 | $13,824 |
| Missing memory (repeat incidents) | $1,890 | $22,680 |
| **Tier 1: engineering waste** | **$12,139** | **$145,674** |
| Tier 2: downtime (10 min MTTR on sev-1s, mid-market $/min) | $48,000 | $576,000 |
| **Total value at stake** | **$60,139** | **$721,674** |

Against ~30 responder seats at any plausible per-responder price, the value at stake is
one to two orders of magnitude above the subscription. Even Tier 1 alone pays for the
product several times over.

## Lines this buys the pitch (pick, do not stack)

- "A mid-market team burns roughly $150k/year of engineering payroll on incident
  fragmentation: duplicated investigations, status interruptions, postmortem archaeology,
  and repeat incidents that start from zero. That is before counting a single minute of
  downtime."
- "Every status request costs ~28 minutes of investigator focus. Landfall makes status a
  read, not an interrupt."
- "35 to 50 percent of incidents are repeats; today each one starts from zero. Incident
  memory makes the second investigation start where the first one ended."
- "Ten minutes off MTTR on one sev-1 per month is worth ~$290k/year at mid-market
  downtime rates. One shared context is where those minutes come from."

## Sources (verify before external use)

- Gloria Mark interruption research: https://www.informatics.uci.edu/forbes-brain-based-tips-for-sharpening-your-focus-gloria-mark-cited (and coverage such as https://blog.oberien.de/2023/11/05/23-minutes-15-seconds.html)
- ITIC 2025 hourly cost of downtime survey and 2025/2026 downtime roundups: https://virima.com/blog/it-downtime-cost-statistics-what-outages-actually-cost-in-2025 , https://www.dotcom-monitor.com/blog/what-is-the-cost-of-downtime/ , https://gatling.io/blog/the-cost-of-downtime
- New Relic 2025 Observability Forecast (high-impact outage cost): via the downtime roundups above
- Repeat-incident rate estimates and postmortem practice: https://opsera.ai/knowledge-base/incident-analysis/repeat-incident-rate/ , https://medium.com/@coding_with_tech/your-incident-postmortem-process-is-probably-making-your-team-worse-heres-the-data-3092c9005ad2
