# Competitor and standards research: business implications of technical incidents

**Date**: 2026-10-17. **Scope**: how mature platforms turn a technical incident into a business statement, the documented mechanics behind it, known failure modes, and what Landfall should add next on top of the business-process impact feature (`spec.md`, `research.md`, `data-model.md` in this directory).

**Method and honesty rules.** Every claim cites a source key that resolves in the Sources list at the end. Primary vendor documentation was preferred. Where only a search-engine snippet, a changelog, a blog or a community thread was available, the source is marked `[secondary]`, `[changelog]`, `[blog]` or `[community]`. Vendor marketing claims are marked `[marketing]`. Quotes are limited to one short phrase per source. "Unverified" means I looked and could not confirm from a primary source, not that the capability is absent.

---

## 1. Capability matrix

Legend: **Y** documented, **P** partial (exists in a weaker or adjacent form, explained), **N** looked and found nothing, **?** unverified. Source keys in brackets.

| Capability | Datadog | PagerDuty | incident.io | Rootly | FireHydrant | Atlassian (Statuspage / JSM / Compass) | ServiceNow | Splunk ITSI | Dynatrace | New Relic | Grafana |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Impact level per component | Y on status pages, 4 levels + maintenance [D4]; incident impacts are free text with no level [D1] | P: business service is binary Impacted/Operational, shows highest priority [P2][P4][P9] | Y: no impact / degraded / partial / full per component [I1] | ? (component statuses pushed to Statuspage.io by workflow [R2] `[changelog]`) | Y: customizable conditions, defaults Unavailable / Degraded / Bug / Operational [F1] | Y: 5 component statuses [A1] | Y: impact tree 100% down / 60% / 40% / 20% [S1] | Y at KPI level: Normal / Low / Medium / High / Critical [SP1] | ? | ? | ? |
| Time-bounded impact (start/end) | Y: impact records with required `start_at`, optional `end_at` [D1]; customer impact duration measure [D3] | ? (no impact window found; only incident timestamps) | Y: manual "Impact started at" timestamp [I7]; per-component impact periods on status page incidents [I1] (API detail via search only) | ? (timestamp editing page exists [R6] `[secondary]`) | ? | ? | ? | ? | P: impact counted "during the problem timeframe" [DT3] `[blog]` | ? | ? |
| RTO or recovery clock | P: live elapsed customer-impact duration, no target [D2] | N | P: RTO held as a synced catalog attribute [I11], duration metrics between timestamps [I7]; no clock against a target found | ? | P: tier 0-5 only [F3] | ? | Y: BIA computes RTO, RPO and recovery tier [S2][S3]; live clock during an incident not found | N | N | N | N |
| Business-service health score | P: SLO status and burn indicator [D5] | P: binary [P2] | P: uptime % per component [I3] | ? | N | N (Compass scorecards measure engineering standards, not incident health [A5]) | P: severity on impact tree [S1] | Y: 0-100 weighted score [SP1] | ? | P: SLO compliance and remaining budget [NR1] | P: SLO burn rate [G1] |
| Business KPI or revenue signal vs baseline | ? | P: "Impact Metrics" time series per business service [P7] `[blog]`; Business Impact report is responder cost, not revenue [P1] | N | N | N | N | N | P: any KPI can be business-shaped [SP1] | Y: business events (`bizevents`) with KPI attributes such as order amount [DT2][DT5] | ? | ? |
| Stakeholder subscription and notification | Y: notification rules send automatically on severity/service match [D7]; status page subscribers [D4] | Y: business-service and incident subscriptions, silent subscription [P3][P5] | Y: per-user auto-subscribe rules [I14]; component-level status page subscriptions [I5] | P: subscriber notification through Statuspage workflow [R2] `[changelog]` | ? | Y: component subscriptions, Business plan and up [A2] `[secondary]` | ? | ? | ? | ? | ? |
| Status page automation | P: templates and maintenance auto-transitions; incident linkage not described [D4] | Y: impacted business services set from priority threshold; every status update posts to the internal page [P2][P3] | Y: workflow step creates/updates a public status page incident, auto-resolve, notify toggle [I2]; internal page auto-publish rules [I6] | Y: auto component updates [R2] `[changelog]` | P: post to status page from `/fh update` [F4] | Y: per-component email automation, UP/DOWN [A3] `[secondary]` | ? | ? | ? | ? | Y: Statuspage incident created on "declared" or "changes" triggers [G3] |
| Blast-radius graph | P: auto-detected and declared dependencies in Software Catalog [D6] | Y: Service Graph of technical and business services [P4] | P: catalog relationships navigable in workflows and queries, no graph view found [I9] | ? | P: functionality-to-service links [F3] | ? | Y: service maps and impact tree [S1] | P: service dependencies feed health [SP1] | Y: affected entities count, called blast radius [DT1] | ? | ? |
| Post-incident calibration or learning | P: generated postmortem, analytics measures [D2][D3] | P: analytics only [P1] | P: follow-ups with SLA policies [I12], AI suggested follow-ups [I17] | P: conditional retrospectives [R4] | ? | ? | N | ? | N | ? | ? |
| Catalog import or sync | Y: APM and USM auto-detection, schema files [D6] | P: dependencies via REST, Terraform, ServiceNow [P4] | Y: catalog importer, Backstage, Notion (hourly) [I11][I16] | P: ServiceNow CMDB as catalog [R5] `[changelog]` | Y: provider ingestion, YAML, API, Terraform [F3][F6] | Y: JSM services import into Compass [A5] | Y: native CMDB [S1] | ? | P: Smartscape topology enrichment [DT2] | ? | ? |
| Executive or non-technical view | Y: internal status pages [D4] | Y: internal status page, mobile dashboard, stakeholder licences [P2][P9] | Y: internal status page aimed at non-technical stakeholders [I6] | P: private page per service [R3] | ? | Y: public Statuspage [A1] | ? | ? | P: business impact tile with affected real users [DT1][DT3] | ? | ? |
| Forecasting or priority matrix | P: burn-rate indicator, red above 6 [D5] | P: per-business-service priority threshold [P6] | N (severities have descriptions, no matrix [I13]) | ? | Y: severity matrix, component x condition [F2] | Y: incident impact derived by rule chain [A1] | Y: priority lookup impact x urgency [S4] | ? | ? | P: remaining budget over 1/7/28 days [NR1] | Y: multi-window burn-rate thresholds [G1] |

Standards reference points: ITIL impact x urgency matrix [STD5] `[secondary]`, ISO 22301 clause 8.2.2 BIA [STD4] `[secondary]`, SRE multi-window burn rate and error budget policy [STD1][STD2], NIST SP 800-34 MTD/RTO/RPO [STD3].

**Reading of the matrix.** Nobody verifiably does what Landfall's v1 does: a deterministic reverse walk from technical items to named business processes, with an explicit observed versus at-risk split. The incumbents either (a) make a human pick the affected component and its level (incident.io, FireHydrant, Statuspage, Datadog impacts) or (b) propagate automatically from technical health with no epistemic label (PagerDuty business services, ServiceNow impact tree, Dynatrace). The gaps in Landfall against the field are: graded impact levels, time-bounded impact windows, a recovery target clock, stakeholder subscriptions, a standing non-technical status view, and any post-incident calibration (which nobody verifiably does well either).

---

## 2. Mechanics worth copying

### M1. Graded impact per component, with a worst-wins aggregation

- **Levels.** incident.io: No impact, Degraded performance, Partial outage, Full outage [I1]. Statuspage adds Under Maintenance and calls the top level Major Outage [A1]. Datadog: Operational, Degraded Performance, Partial Outage, Major Outage, plus Maintenance [D4]. FireHydrant ships Unavailable, Degraded, Bug, Operational and lets admins rename, add and reorder; the order is reused in forms and in the severity matrix [F1].
- **Aggregation across incidents.** incident.io sets each incident's levels "based on this incident alone" and aggregates across open incidents; a No impact on one incident never clears another incident's level [I1]. Datadog: when several notices affect one component, highest impact wins in the order Major, Partial, Degraded, Maintenance, Operational [D4].
- **Display over time.** incident.io shows the worst current impact while ongoing, grey when ongoing but mitigated, and after resolution the worst impact per calendar day [I4].
- **Roll-up to one incident-level label (Statuspage, first match wins)** [A1]: all operational → None; all major → Critical; all partial → Major; any major → Major; any partial → Minor; all or any degraded → Minor; otherwise any maintenance → Maintenance. A manual impact override replaces the computed value [A1].
- **Uptime.** incident.io counts only Full and Partial outage as down; Degraded and Maintenance count as up; a group is up only if every member is up [I3]. Datadog matches: Major and Partial count as downtime, Degraded and Maintenance do not [D4].
- **Deterministic port.** A closed, ordered enum `none < degraded < partial < full`, aggregation = max over standing (non-withdrawn) reports, a fixed first-match rule chain for the incident-level label. No model, no clock.

### M2. Time-bounded impact windows and derived durations

- **Datadog.** An impact is `{description (required), start_at (required), end_at (optional), fields}` with created/modified and the creating user [D1]. The getting-started guide suggests backdating start to the first customer report and setting the end at resolution; the Impact section shows elapsed duration live [D2]. The incident object carries `customer_impacted`, `customer_impact_start`, `customer_impact_end`, and a scope required when impacted is true [D8] `[secondary]`.
- **Datadog measures** [D3]: Customer Impact Duration (from the impacts), Time to Detect = earliest impact → detected, Time to Repair = detected → last impact, Time to Resolve = declared → resolved, Time to Internal Response = detected → declared. `detected` is when the triggering resource was created, else the declaration time. Overrides change analytics only, never the recorded timeline [D3].
- **incident.io rules** [I7]: default timestamps include "Impact started at" (manual). Custom timestamps are manual or set the first/last time an incident enters/leaves a status; "first" keeps its value, "last" moves forward. Manual values are never overwritten by automation. A duration metric = end − start in whole seconds; paused time excluded by default; if either end is missing, or end ≤ start, the incident simply has no value. Optional validation blocks saving out-of-order timestamps; at resolution it only warns [I8].
- **Standards.** NIST SP 800-34: MTD is the total outage the owner will accept for a business process; RTO is how long a system resource can be down before unacceptable impact on processes and the MTD; RTO must normally be shorter than MTD; RPO is data-loss tolerance and is not part of MTD [STD3]. ISO 22301 8.2.2 asks for impacts assessed over time and prioritized resumption timeframes [STD4] `[secondary]`.
- **Deterministic port.** An impact window per (incident, process) = earliest standing start → latest end, each attributed to a member. Durations are pure arithmetic on recorded timestamps. Missing or inverted ends produce "no value", never a guess.

### M3. Recovery targets and tiers, computed rather than typed

- **ServiceNow BIA** [S2]: an admin defines impact categories (for example legal, reputation, regulatory). Each category has ratings Low (1), Moderate (2), High (3), each with a Disruption Duration and a Tolerable flag. Per category, tolerable downtime = the next rating above the highest tolerable one, or the template's Maximum RTO (example: one month) if all are tolerable. **BIA RTO = the lowest tolerable downtime across categories.** The RTO maps to a recovery tier; if no tier fits, RTO cannot be computed. RPO = highest response score, mapped to a timeframe by score thresholds [S2].
- **Tiers** [S3]: 4 to 6 tiers (Mission Critical, Business Critical, Essential, Non-essential, ...), assigned automatically by the nearest tier maximum; timeframe options Immediately, 1, 4, 8, 24, 72 hours, 1 week, 2 weeks.
- **RTO gap** [S6]: the dependency assessment shows a business requirement (example: 72 hours) next to the related item's committed RTO (example: one month). A ServiceNow product reply says no business rules enforce the gap [S5] `[community]`.
- **Deterministic port.** Landfall already stores `criticality_tier` 1-4 and `rto_minutes`. Two cheap derived checks: (a) tier consistency (RTO falls inside the tier's band) and (b) RTO gap: a process whose RTO is shorter than the RTO of a resource on its dependency path. Both are static graph checks with no incident needed.

### M4. Business-service impact from supporting services, thresholds and sticky human overrides

- **PagerDuty** [P6][P2]: a business service lists supporting services (technical or business). It shows **Impacted** when an open incident with an assigned priority sits on a supporting service; default is any priority, optionally only at or above a chosen priority. Incidents without a priority never appear automatically. Responders can add an impacted business service by hand regardless of threshold. If a person removes an upstream service, re-association does not re-mark it: the removal is remembered [P2]. When several incidents hit one service the highest priority is shown [P9]. The dashboard refreshes every 30 seconds [P2]. PagerDuty advises leaving non-critical technical services off the mapping [P6].
- **ServiceNow** [S1]: child-to-parent impact is 100% by default (parent takes the worst child). Cluster members contribute influence = required influence / member count (three members needing 90% for Major means all three must be Major). Redundant path elements lower severity one level (Critical → Major). CIs in maintenance or with an active change are excluded, recursively to parents.
- **Deterministic port.** The redundancy and threshold ideas are the useful part: a per-link `criticality` (hard or soft dependency) so a soft link yields `at-risk-low` or is excluded, and a sticky "not affected" mark by a member that later evidence of the same kind cannot silently overturn. Landfall's `humanCorrected` rule already has this spirit.

### M5. Stakeholder communication: subscribe early, send deliberately

- **PagerDuty** [P3][P5]: subscribing does not notify ("silent subscription"); a responder publishes an update when there is something worth saying. Users subscribed to a business service are added to any incident that impacts it. Updates are not automatic by default: ad hoc, a workflow step, a resolution note, or the API. AI drafts still need a human to send. Full and Limited Stakeholders cannot send. An update reaches the internal status page only if an impacted business service is selected. Admins can default-subscribe all users to a business service; team-derived subscriptions cannot be removed per user [P5].
- **incident.io** [I2][I5][I14]: the status page workflow step sets components, one shared starting impact (can be an expression, for example severity → impact), name, status, message, auto-resolve on internal resolution (sets components operational), and a Notify subscribers yes/no for housekeeping updates. One internal incident maps to exactly one status page incident, so two workflows update the same one [I2]. Subscribers can pick specific components [I5]. Users define their own auto-subscribe rules [I14].
- **Statuspage** [A2][A3][A6]: component subscribers are notified only when an incident lists their component; component status changes alone notify nobody; there is no way to pick individual subscribers. Email automation is ignored while an incident on that component is open, so a human-run incident outranks automation.
- **Datadog** [D7]: notification rules auto-send on matching severity, services, status or root cause; all fields must match, values within a field are OR; optional renotify on state change. This is the one design here that sends with no per-message human step.
- **Deterministic port.** Per-process subscriptions (owner by default), silent until a human approves a drafted update; the draft is built only from the established, observed set that already feeds the forwardable paragraph.

### M6. SLO burn as observed evidence of business impact

- **Formulas.** Datadog: error budget remaining = 100 × (current − target) / (100 − target); targets must be below 100% [D5]. SRE workbook: burn rate = error rate / (1 − SLO); budget consumed = burn rate × window / period [STD1].
- **Recommended alerts** [STD1]: page at 14.4× over 1 h with a 5 min confirm window (2% budget), page at 6× over 6 h with 30 min (5%), ticket at 1× over 3 d with 6 h (10%). Short window = 1/12 of long; both must exceed. Grafana ships the same pairs plus 3× over 2 h/24 h, labels fast burns `critical` and slow burns `warning` [G1]. Datadog's indicator uses a rolling 2 h window: red above 6, yellow 1-6 [D5].
- **Policy.** One incident consuming more than 20% of the four-week budget requires a postmortem with a P0 action [STD2].
- **Exclusions.** Datadog status corrections exclude maintenance, deployments or out-of-hours windows, with categories and count limits [D5].
- **Deterministic port.** A process can be bound to an SLO (Landfall has `libs/slo`, feature 032). A fast-burn crossing on a bound SLO during the incident becomes `observed` evidence of kind `slo-burn`, with the multiple and window shown. It stays a working theory unless an administrator marked the binding as authoritative for that process.

### M7. Severity or priority suggested from component and condition

- **FireHydrant** [F2]: rows are catalog components, each condition maps to a severity; at incident start the highest matching severity wins; components added mid-incident do not change severity; a declared severity that disagrees with the matrix produces a warning.
- **ServiceNow** [S4]: priority from an ordered impact x urgency lookup table; priority is read-only on the form by default and only admins change the rules.
- **ITIL** [STD5] `[secondary]`: a 3x3 impact x urgency grid mapping to priority 1-5; the resolution targets differ by source, so they are local policy, not a standard.
- **Deterministic port.** A suggested severity = lookup(max tier among established observed processes, max impact level), shown as a suggestion with a mismatch note. Never sets severity.

### M8 (reference only). Weighted health score

- **Splunk ITSI** [SP1]: score = Σ(contribution × importance) / Σ(importance) over KPIs with importance 1-11; contributions Normal 100, Low 70, Medium 50, High 30, Critical 0; Info and importance 0 excluded; importance 11 is a floor: if that KPI is critical, the service is critical. Worked example: (100×10 + 70×7 + 30×5)/22 = 74.53. The same page is internally inconsistent on whether dependent services feed the score [SP1], and users report scores not aggregating as expected [SP2] `[community]`. Not recommended for Landfall now: a single number hides the observed versus at-risk distinction that is Landfall's main trust property.

---

## 3. Known failure modes and complaints

1. **False-positive impact inference.** Dynatrace users report the impact section listing applications and services that were not affected, such as a high-traffic service with zero failures [DT4] `[community]` (seen via search; the forum returned 403 to direct fetch). ServiceNow needs cluster influence and a redundancy rule precisely because naive worst-child propagation over-reports [S1], and its impact calculation is reported as unsupported for the Business Service class in one release [S1] `[secondary]`. PagerDuty tells admins to omit non-critical services so their incidents do not mark the business service impacted [P6]. Landfall's at-risk label is the right defence; the walk still lacks a soft-dependency notion.
2. **Stale or unmatched catalogs.** incident.io: an alert attribute that does not exactly match a catalog entry leaves the field empty "you won't see an error", and nobody is paged from that path [I9]. A deleted Notion column leaves a frozen attribute in the catalog [I11]. A 75% CMDB-initiative failure figure is widely attributed to Gartner, but I could not find the original [unverified]. Vendor audits report large shares of stale CIs [V1] `[marketing]`. Compass catalog and scorecards are moving into another product [A5], which shows catalogs themselves churn.
3. **Notification fatigue.** PagerDuty built silent subscription explicitly to limit fatigue [P3]. incident.io added a Notify subscribers = No option for housekeeping updates [I2]. Statuspage cannot target a subset of subscribers; the workaround is more granular components [A6] `[community]`. Datadog's auto-send rules [D7] are the pattern most likely to produce noise.
4. **Money figures nobody trusts.** PagerDuty's only built-in cost is responder time at a default $50 per hour, explicitly an estimate [P1]. Its headline "nearly $800,000" per customer-facing incident comes from its own survey with no published method [P10] `[marketing]`. Dynatrace computes revenue only from real business events a customer instruments [DT2], which is the defensible version. This supports Landfall's rule of no currency unless the customer supplies the number.
5. **Counter-intuitive roll-up rules.** Statuspage maps "one component in major outage among several" to Partial System Outage at page level and Major (not Critical) at incident level [A1]; the article is also inconsistent in naming [A1]. ServiceNow's BIA RTO uses the first non-tolerable rating in alphanumeric order even when a later one is shorter [S2]. Datadog's own pages disagree on a caption for Time to Repair [D3] `[secondary]`. Lesson: publish the rule table in the product and test it.
6. **Out-of-order or missing timestamps.** incident.io added ordering validation because edits and reopen cycles produce negative or misleading durations [I8]. Its metrics return no value rather than zero when a timestamp is missing [I7].
7. **Business-service reporting gaps.** A PagerDuty community answer says dashboard trend metrics cannot be filtered by business service [P8] `[community]`.
8. **Gap logic left to humans.** ServiceNow shows process RTO next to dependency RTO but, per its own product team, enforces nothing [S5] `[community]`.

---

## 4. Ranked recommendations for Landfall

Constraints applied to every item: deterministic, no model call in impact computation, tenant-scoped, only established facts reach forwardable text, working theories labelled, nothing auto-sends without human approval, no currency unless the customer supplied it.

**1. Impact windows and a recovery-target clock per process.**
- *What*: each `process.impact_reported` gains optional `startedAt` (backdatable, default the report time) and a later `process.impact_ended` (or `endedAt` on a follow-up report). The brief shows "Checkout affected since 14:02 (recovery target 30 min, target time 14:32)". After resolution: impact duration per process and whether the RTO was met.
- *Mechanics copied*: Datadog `start_at`/`end_at` [D1][D3], incident.io manual-precedence and "no value when missing or inverted" [I7], ordering validation [I8], NIST RTO vs MTD [STD3].
- *Determinism note*: show absolute times (start, start + RTO), never "N minutes left", so identical state still gives byte-identical output. A live countdown can live in the UI only.
- *Extends*: `process.impact_reported`, `business_process_profiles.rto_minutes`, the brief's Business impact section and the `w-business-impact` widget. *New*: the window projection and one end event.
- *Trust*: the clock is established only when the underlying report is; at-risk processes show their RTO but no clock.

**2. Graded impact level on member reports, with worst-wins aggregation.**
- *What*: optional `level: degraded | partial | full` on a report; existing reports without a level render as "level not stated" rather than being upgraded to `full`. Per process, standing level = max over standing reports. Optional incident-level business label via a published first-match rule chain.
- *Mechanics copied*: incident.io levels and per-incident aggregation [I1][I4], Statuspage rule chain [A1], Datadog precedence [D4], FireHydrant customizable conditions [F1].
- *Extends*: the report event and the `observed` label. *New*: the enum and the roll-up table (publish it in the UI to avoid failure mode 5).

**3. SLO-bound processes: burn-rate as `observed` evidence.**
- *What*: an administrator binds a process to one or more SLOs. A fast-burn crossing (14.4× / 1 h with 5 min confirm, or 6× / 6 h with 30 min) on a bound SLO during the incident adds evidence of kind `slo-burn` with the multiple and windows. Labelled working theory unless the binding is marked authoritative by an administrator, in which case it can be established.
- *Mechanics copied*: SRE workbook windows and formula [STD1], Grafana severity labels [G1], Datadog remaining-budget formula and status corrections [D5]; after resolution, "this incident consumed X% of the budget", with the 20% postmortem trigger [STD2].
- *Extends*: `libs/slo` (feature 032) and `AffectedProcess.evidence` (which already reserves a `claim` kind). *New*: the process-to-SLO binding (a `measured_by` link, or a profile field) and the evidence rule. This is the first non-human path to `observed` that is still deterministic, and it addresses research.md R4's admitted gap that only member reports make a process observed.

**4. Post-incident calibration and a Business impact section in the postmortem (Phase 2 made concrete).**
- *What*: at resolution compute, per process: predicted (at-risk) and observed, impact window, level, workaround used. Then a deterministic confusion count per link over time: predicted-and-hurt, predicted-not-hurt, hurt-not-predicted ("unmapped impact"). Links whose predicted-not-hurt count crosses a threshold are proposed for review as soft dependencies; never auto-deleted.
- *Mechanics copied*: Datadog customer impact duration and detect/repair split [D3], incident.io follow-ups with SLA policy [I12], PagerDuty's remembered human removal [P2]. Nobody in this survey verifiably calibrates dependency links from outcomes; this is a genuine differentiator.
- *Extends*: the second-brain learning cycle (`libs/org-memory`), the scribe postmortem (`libs/scribe`), and `libs/follow-ups` (Jira follow-ups, spec `20261017-120818-jira-follow-ups`) for "add workaround to runbook" or "confirm link" tasks. *New*: the per-link outcome counters and the unmapped-impact insight.

**5. Per-process stakeholder subscriptions with draft-and-approve updates.**
- *What*: subscribe people or teams to a process (owner auto-subscribed). When a process becomes established-and-observed, Landfall drafts an update from the same established set as the forwardable paragraph; a human approves each send. Silent by default.
- *Mechanics copied*: PagerDuty silent subscription, business-service subscriptions, human or workflow send [P3][P5]; incident.io component subscriptions and notify toggle [I2][I5]; Statuspage "only incidents notify" [A2].
- *Extends*: the handoff brief and notification channels (specs `20261017-103618-handoff-brief`, `20260911-103440-notification-channel-breadth`), `libs/oncall`. *New*: the subscription table (tenant-scoped, RLS) and the draft surface. *Check*: the 2026-10-17 roadmap note that rule-based notifications auto-send conflicts with this research brief's "nothing auto-sends" constraint; resolve whether an administrator-approved rule counts as approval before building.

**6. RTO gap and tier-consistency checks on the catalog (no incident needed).**
- *What*: flag a process whose RTO is shorter than the RTO of a resource on any dependency path, and an RTO outside its tier band. Shown to administrators on the catalog, not in briefs.
- *Mechanics copied*: ServiceNow dependency assessment and tiers [S6][S3]; ServiceNow itself leaves enforcement to people [S5], so a deterministic check is a small win.
- *Extends*: the reverse walk in `libs/architecture-map/src/impact.ts` (run forward from each process). *New*: optional `rto_minutes` on technical elements (or reuse the profile table for any element).

**7. An org-level "business status" view across open incidents.**
- *What*: one read-only page listing every process with its standing level across all open incidents (worst wins), linking to rooms. At-risk shown separately and labelled.
- *Mechanics copied*: PagerDuty internal status page [P2], incident.io internal page and auto-publish rules [I6], Datadog internal pages [D4].
- *Extends*: `BusinessImpactService` and the manager connector. *New*: cross-incident aggregation, still read-only and tenant-scoped.

**8. Suggested severity from tier x level (suggestion only).** FireHydrant matrix and mismatch warning [F2], ServiceNow ordered lookup [S4]. Extends `criticality_tier` and the report level from item 2. New: an org-editable lookup table. Never sets severity.

**9. Catalog import with provenance and staleness.** incident.io importer and Notion sync (hourly, read-only, opt-in columns) [I11][I16], FireHydrant ingestion [F6], JSM-to-Compass import [A5]. Imported processes enter as `unconfirmed` with source = the external system and a last-synced time; an administrator can mark a source authoritative. Extends `architecture_sources` and the existing confirm flow. Out of scope for this spec (FR-019), so a later phase.

Not recommended now: a weighted health score (M8) and any revenue estimate not supplied by the customer (failure mode 4).

---

## 5. Could not verify

- incident.io's per-component impact time periods on status page incidents: seen only in a search summary of the API reference; the fetched page was empty.
- PagerDuty Impact Metrics configuration, baselines and thresholds: only a blog post and a staff community reply; no support article found.
- PagerDuty's general propagation algorithm through multi-level business-service dependencies; docs show only an example and display depth (two levels).
- Rootly native status-page impact behavior and catalog fields: only changelogs and marketing pages; core docs not found.
- FireHydrant condition-to-status-page mapping, impact timeline recording, and auto-reset on resolve.
- Atlassian Compass relationships as a blast-radius graph, and any JSM business-impact field.
- ServiceNow live RTO clock during an incident, stakeholder notification mechanics, and the Business Service class impact limitation (seen in a search summary for one release only).
- Dynatrace: how affected users are counted beyond "potentially affected real users"; any revenue view in problems; the community complaint thread (403).
- New Relic business or customer impact features beyond SLM; Grafana IRM severity mapping into Statuspage components.
- ISO 22301 and ISO/TS 22317 exact wording (paywalled; secondary sources only). ITIL matrix values (secondary sources disagree; ITIL publishes no fixed targets). NIST SP 800-61 was not reviewed.
- The Gartner CMDB failure-rate figure: widely repeated, original not found.

---

## Sources

Datadog
- [D1] Create an incident impact (API): https://docs.datadoghq.com/api/latest/incidents/create-an-incident-impact/
- [D2] Getting Started with Incident Management: https://docs.datadoghq.com/getting_started/incident_management
- [D3] Incident Management Analytics: https://docs.datadoghq.com/incident_response/incident_management/analytics (caption mismatch noted via https://docs.datadoghq.com/incident_response/incident_management/analytics_and_reporting/ `[secondary]`)
- [D4] Status Pages: https://docs.datadoghq.com/incident_response/status_pages/
- [D5] Service Level Objectives: https://docs.datadoghq.com/service_management/service_level_objectives/
- [D6] Software Catalog: https://docs.datadoghq.com/service_catalog/customize and https://docs.datadoghq.com/software_catalog/manage `[secondary]`
- [D7] Notification rules: https://docs.datadoghq.com/incident_response/incident_management/incident_settings/notification_rules `[secondary]`
- [D8] Incident object fields: https://docs.datadoghq.com/api/latest/incidents/get-the-details-of-an-incident/ `[secondary]`

PagerDuty
- [P1] Business Impact Insights: https://support.pagerduty.com/main/docs/business-impact-insights
- [P2] Internal Status Page: https://support.pagerduty.com/docs/status-dashboard
- [P3] Communicate with Stakeholders: https://support.pagerduty.com/docs/communicate-with-stakeholders
- [P4] Service Graph: https://support.pagerduty.com/docs/service-graph
- [P5] Business Service Subscriptions: https://support.pagerduty.com/main/docs/business-service-subscription
- [P6] Business Services: https://support.pagerduty.com/docs/business-services
- [P7] Analytics beyond MTTA/MTTR (Impact Metrics): https://www.pagerduty.com/blog/announcements/analytics-beyond-mtta-mttr/ `[blog]`
- [P8] Dashboard by business services: https://community.pagerduty.com/ask-a-product-question-2/dashboard-by-business-services-653 `[community]`
- [P9] Mobile Status Dashboard: https://support.pagerduty.com/docs/mobile-status-dashboard `[secondary]`
- [P10] 2024 H2 product launch press release: https://www.pagerduty.com/newsroom/2024-h2-productlaunch/ `[marketing]`

incident.io
- [I1] Publishing incidents to status pages: https://docs.incident.io/status-pages/publishing-incidents
- [I2] Automatically publishing to your status page: https://docs.incident.io/status-pages/auto-publishing
- [I3] How we calculate uptime: https://docs.incident.io/status-pages/uptime-calculation
- [I4] Status Pages incident severity: https://docs.incident.io/status-pages/severity
- [I5] Status page subscriptions: https://docs.incident.io/status-pages/subscriptions
- [I6] Publishing to internal status pages: https://docs.incident.io/status-pages/internal-publishing
- [I7] How incident.io measures incidents: https://docs.incident.io/insights/how-we-measure-incidents
- [I8] Incident timestamps: https://docs.incident.io/admin/incident-timestamps
- [I9] Relationship mapping and automation: https://docs.incident.io/catalog/relationship-mapping
- [I10] What data should I bring into Catalog: https://docs.incident.io/catalog/what-data
- [I11] Sync Notion databases into Catalog: https://docs.incident.io/catalog/notion
- [I12] Follow-up policies: https://docs.incident.io/post-incident/follow-up-policies
- [I13] Severities: https://docs.incident.io/incidents/severities
- [I14] Subscribing to incidents: https://docs.incident.io/incidents/subscribing
- [I16] Backstage and catalog importer (listed in the help-center index, not opened): https://docs.incident.io/catalog/backstage, https://docs.incident.io/catalog/catalog-importer
- [I17] AI suggested follow-ups (listed, not opened): https://docs.incident.io/ai/follow-ups

Rootly
- [R2] Automate component status updates on Statuspage.io: https://assets.rootly.com/changelog/2023-08-17-automate-component-status-updates-on-statuspage-io `[changelog]`
- [R3] Public and private status pages: https://docs.rootly.com/public-and-private-status-pages `[secondary]`
- [R4] Retrospectives: https://docs.rootly.com/retrospectives `[secondary]`
- [R5] ServiceNow CMDB as Rootly catalog: https://rootly.com/changelog/servicenow-cmdb-is-now-your-rootly-catalog `[changelog]`
- [R6] Updating incident timestamps: https://docs.rootly.com/updating-incident-timestamps `[secondary]`

FireHydrant
- [F1] Service Catalog Conditions: https://docs.firehydrant.com/docs/conditions
- [F2] Severity Matrix: https://docs.firehydrant.com/docs/severity-matrix
- [F3] Service Catalog Basics: https://docs.firehydrant.com/docs/service-catalog-basics
- [F4] Impacted Components: https://docs.firehydrant.com/docs/marking-impacted-components
- [F6] Automatic Service Ingestion: https://docs.firehydrant.com/docs/ingesting-via-api `[secondary]`

Atlassian
- [A1] Top-level status and incident impact calculations: https://support.atlassian.com/statuspage/docs/top-level-status-and-incident-impact-calculations
- [A2] Enable component subscriptions: https://support.atlassian.com/statuspage/docs/enable-component-subscriptions/ `[secondary]`
- [A3] Email automation: https://support.atlassian.com/statuspage/docs/get-started-with-email-automation/ `[secondary]`
- [A4] JSM affected services API: https://developer.atlassian.com/cloud/incidents/rest/api-group-affected-services/ `[secondary]`
- [A5] Import components from JSM (and move to DX): https://support.atlassian.com/compass/docs/import-components-from-jira-service-management/ `[secondary]`
- [A6] Notify a subset of subscribers: https://community.atlassian.com/forums/Statuspage-questions/How-to-notify-a-subset-of-subscribers/qaq-p/1947959 `[community]`

ServiceNow
- [S1] Alert impact calculation (Yokohama): https://www.servicenow.com/docs/r/Tm19yM2Ui3~uN9XFBacppg/XZ156OxHta9TMEfPIYoGIg
- [S2] Calculating RTO and RPO: https://www.servicenow.com/docs/r/UUPLjuAXTo4SlQO8Ml6ZjQ/Bf75EOxe~uRLwGATnnvrjg
- [S3] RTO, RPO, and recovery tiers: https://www.servicenow.com/docs/r/Z61H6JNUJXKe8NNPQzK7MQ/Wh5z_rJqnZ6TQ6Pxiu8CoA
- [S4] Define priority lookup rules: https://www.servicenow.com/docs/r/zurich/it-service-management/incident-management/def-prio-lookup-rules.html `[secondary]`
- [S5] BIA dependency assessment thread: https://www.servicenow.com/community/grc-forum/business-continuity-management-bia-dependency-assessment/m-p/2699203 `[community]`
- [S6] Create a business impact analysis (RTO gap example): https://www.servicenow.com/docs/r/DDKNGuzcS_gt6P_P4KM3Dg/odntQaZBuiK~WZ6SLQZrjw `[secondary]`

Splunk
- [SP1] Set KPI importance values in ITSI: https://help.splunk.com/en/splunk-it-service-intelligence/splunk-it-service-intelligence/visualize-and-assess-service-health/5.0/create-kpis/set-kpi-importance-values-in-itsi
- [SP2] Health scores not aggregating as expected: https://community.splunk.com/t5/Splunk-ITSI/Why-are-the-ITSI-Service-Health-scores-not-aggregating-as/td-p/371487 `[community]`

Dynatrace
- [DT1] Impact analysis: https://docs.dynatrace.com/docs/shortlink/impact-analysis
- [DT2] Business analytics semantic dictionary: https://docs.dynatrace.com/docs/discover-dynatrace/references/semantic-dictionary/model/business-analytics `[secondary]`
- [DT3] Problem view metrics and context: https://www.dynatrace.com/news/blog/identify-issues-immediately-with-actionable-metrics-and-context-in-dynatrace-problem-view/ `[blog]`
- [DT4] Business impact analysis incorrectly evaluating impacted entities: https://community.dynatrace.com/t5/Alerting/Business-impact-analysis-is-incorrectly-evaluating-impacted/m-p/119765 `[community]`
- [DT5] Extract metrics from business events: https://www.dynatrace.com/news/blog/extract-metrics-from-business-events-to-increase-the-value-of-business-analytics/ `[blog]`

New Relic
- [NR1] Consume service level management: https://docs.newrelic.com/docs/service-level-management/consume-slm/ `[secondary]`

Grafana
- [G1] Configure burn rate notifications: https://grafana.com/docs/grafana-cloud/observe-and-act/alert-and-measure-reliability/slo/set-up/configure-burn-rate-notifications/ `[secondary]`
- [G2] IRM incident best practices: https://grafana.com/docs/grafana-cloud/alerting-and-irm/irm/guides/best-practices/incidents/ `[secondary]`
- [G3] IRM Statuspage integration: https://grafana.com/docs/grafana-cloud/alerting-and-irm/irm/integrations/dev-and-operations/statuspage/ `[secondary]`

Standards
- [STD1] Google SRE Workbook, Alerting on SLOs: https://sre.google/workbook/alerting-on-slos/
- [STD2] Google SRE Workbook, Example error budget policy: https://sre.google/workbook/error-budget-policy/
- [STD3] NIST SP 800-34 Rev. 1, section 3.2.1: https://nvlpubs.nist.gov/nistpubs/Legacy/SP/nistspecialpublication800-34r1.pdf
- [STD4] ISO 22301 clause 8.2.2 summary: https://www.cyberday.ai/requirement/iso-22301-8-2-2-business-impact-analysis `[secondary]`
- [STD5] ITIL incident priority checklist: https://wiki.en.it-processmaps.com/index.php/Checklist_Incident_Priority `[secondary]`

Other
- [V1] Stale CMDB audit figures: https://virima.com/blog/servicenow-workflow-failures-stale-cmdb `[marketing]`
