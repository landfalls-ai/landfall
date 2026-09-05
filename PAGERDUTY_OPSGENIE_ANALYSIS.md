# PagerDuty & Opsgenie Feature Analysis — Adoption Priorities for Landfall

**Date:** 2026-08-03 · **Status:** proposal for roadmap discussion
**Method:** feature inventory of PagerDuty (Operations Cloud, Spring 2026) and Opsgenie
(feature-frozen, EOL 2027-04-05), cross-checked against an audit of what Landfall's
code actually does today (`libs/oncall`, `libs/integrations`, `libs/comms`,
`libs/triggers`, trigger gateway, Prisma schema).

---

## 1. Strategic context

Two facts shape every priority below:

1. **Opsgenie is dying.** Atlassian stopped accepting new Opsgenie customers in June
   2025 and shuts the service down on **April 5, 2027** — schedules, escalation
   policies, routing rules and history are deleted. Atlassian's own migration path is
   Jira Service Management, which many engineering-led teams do not want. Every
   Opsgenie shop must choose a new home in the next ~20 months. **This is a live
   customer-acquisition window**, and every feature that lowers the cost of landing an
   Opsgenie refugee compounds.

2. **PagerDuty is moving up-stack toward Landfall.** The Spring 2026 Operations Cloud
   release pushes an "SRE Agent" as a virtual responder inside escalation policies and
   a "full incident lifecycle in Slack" ChatOps posture. PagerDuty is becoming an
   *agentic incident platform*, not just a pager. Landfall should **not** race it on
   paging plumbing (buy-over-build, Constitution §14.4); it should own the thing
   PagerDuty doesn't have — the consolidated multi-human/multi-agent room with vetted
   shared context — and interoperate with paging tools underneath.

**Posture: integrate first, replace later.** Near-term features make Landfall the best
room *on top of* PagerDuty/Opsgenie. One P2 bet (native on-call) positions Landfall to
*absorb* the Opsgenie exodus where teams want out of paging tools entirely.

## 2. What Landfall already has (audited, not assumed)

| Area | Today |
|---|---|
| PagerDuty read | `GET /oncalls` roster lookup only (read-only, `libs/integrations/src/pagerduty-adapter.ts`); no schedules/escalation-policies/incidents read, no Events API |
| Opsgenie | **verify-only** (`GET /v2/account`); no alert create, no on-call read, no webhook |
| Paging | Slack DM/channel drafts through the feature-009 **draft → human approve → send** gate; idempotent per resolution round; default-off simulation posture |
| Alert ingest that opens incidents | Datadog webhook + CloudWatch/SNS only (`POST /triggers`); **no PagerDuty or Opsgenie inbound webhook exists** |
| Escalation / ack | **None.** No ack model, no timers, no "page secondary if no response in N min" |
| Native schedules | **None.** Zero schedule/rotation/override/escalation-policy models in the schema |
| Other notify channels | Teams & Telegram adapters are **verify-only stubs**; SMTP email exists but only for invites/reset; no SMS/voice/push |
| Stakeholder comms | Event-sourced draft→approve→send status updates; internal exec status view; **no public status page** |
| Presence | War-room join-state per responder (`joined-present`/`not-joined`) — something neither PD nor Opsgenie has |

## 3. Prioritized adoption list

Effort: **S** ≤ 1 week · **M** ≈ 2–4 weeks · **L** = quarter-scale.
Every item names the value-proposition pillar it amplifies:
**[Assembly]** instant assembly · **[Context]** consolidated vetted context · **[Trust]** human-in-the-loop/auditability.

### P0 — build now (close the loop the product already implies)

| # | Feature (origin) | What to build | Fit & value | Effort |
|---|---|---|---|---|
| 1 | **Inbound PagerDuty + Opsgenie webhooks** (both products' core) | Extend the existing trigger gateway (`POST /triggers` normalizer pattern) with PD Webhooks v3 (`incident.triggered`) and Opsgenie action webhooks, signature-verified, opening or attaching to a Landfall incident. | **[Assembly]** Today Landfall cannot be woken by the two most common paging tools — the "trigger → room in seconds" pillar has a hole in it. This is the single highest-leverage integration gap; the normalizer + ingest-token machinery already exists. | **S–M** |
| 2 | **Acknowledgement + escalation timer** (PD/Opsgenie escalation core) | An `oncall.page.acknowledged` timeline event (one-click from Slack DM or the room); a timer that, on no ack/join within N minutes, drafts the next-level page (secondary → other). Escalation chain read from PD escalation policy or a simple per-org fallback list. | **[Assembly][Trust]** Landfall pages people but never notices silence — the one behavior every on-call tool guarantees. Join-state presence + idempotent paging rounds already exist; this adds the timer and the ack event. Design note: the escalation *policy* is approved once by an admin as a **standing, audited pre-approval**, so automatic follow-up pages don't break Principle V (record this as a deliberate deviation-with-guardrail). | **M** |
| 3 | **Deep PagerDuty read: schedules + escalation policies** | Add `GET /schedules` + `GET /escalation_policies` to the adapter; show in the room: who is on call now, who is next, shift-change-during-incident warning ("primary hands off in 40 min"). | **[Context]** Read-only, cheap, and uniquely valuable *inside a live room* — PD shows this in PD; Landfall shows it where the incident is actually being worked. Handoff-during-incident is a classic context-loss moment the room can absorb. | **S** |

### P1 — this quarter (breadth + the migration wedge)

| # | Feature (origin) | What to build | Fit & value | Effort |
|---|---|---|---|---|
| 4 | **Bi-directional PagerDuty incident sync** | Create/ack/resolve the linked PD incident from the room (through the existing approval gate); write Landfall room link + status into PD notes. Opsgenie equivalent (alert ack/close) while it still lives. | **[Context][Trust]** Makes Landfall the *system of engagement* on top of the customer's system of record — the adoption path that doesn't ask anyone to rip anything out. Every write is propose-only + approved, consistent with the platform's whole posture. | **M** |
| 5 | **Real send paths for Teams & Telegram; email paging** (Opsgenie multi-channel notify) | Promote the two verify-only adapters to send-capable through the same draft→approve→send pipeline; add an email page template to the existing SMTP mailer. | **[Assembly]** Opsgenie's strength was notification breadth. Three channels are already 80% wired (adapters, secrets, approval pipeline exist); this is finishing, not building. Also the fallback when a tenant has no Slack. | **S** |
| 6 | **Heartbeats / dead-man's switch** (Opsgenie signature feature) | Per-tenant heartbeat endpoints (`POST /o/:slug/heartbeats/:name/ping`, interval config); a sweep that opens an incident when a heartbeat goes silent. | **[Assembly]** Beloved, small, and sticky — and Landfall already built the pattern for itself in feature 040 (self-monitoring gap detection). Generalizing it to tenants is a natural extension and an easy "Opsgenie parity" checkbox for migrating teams. | **S–M** |
| 7 | **Alert de-dup + maintenance windows** (PD Event Orchestration / Opsgenie routing, minimal slice) | Fingerprint-based dedup on inbound triggers (same alert re-fires → same incident, count bumped) and per-org suppression windows ("ignore staging every night 02–03"). | **[Trust]** The minimum noise control needed before webhook ingest (P0-1) can be left on confidently. Deliberately *not* the ML "AIOps" version — see §5. | **M** |

### P2 — strategic bets (decide, don't drift into)

| # | Feature (origin) | What to build | Fit & value | Effort |
|---|---|---|---|---|
| 8 | **Native on-call schedules, rotations, overrides + escalation policies** (the Opsgenie replacement) | Schedule/rotation/override/escalation models, calendar UI, timezone-correct rotation math — plus an **Opsgenie importer** (their REST export → Landfall schedules) shipped *before* the 2027-04-05 cutoff. | **[Assembly]** + revenue: this is the premium-tier bet that turns the Opsgenie exodus from an integration story into a landing story ("your rooms *and* your rotations"). It is also the largest build on this list and a partial departure from buy-over-build — do it only as a deliberate, spec'd decision (spec 048 candidate), gated on ≥3 design partners asking. The importer is worthless after April 2027; if this is greenlit, the clock matters. | **L** |
| 9 | **Public status page + subscribers** (PD Statuspage / Opsgenie stakeholder comms) | Public per-org status page fed by the existing approved stakeholder updates; email subscriber list. | **[Trust]** Commoditized (per `docs/strategy/COMPETITIVE_LANDSCAPE.md` — treat as table stakes, not a headline). Rides the comms approval pipeline cheaply, but it's undifferentiated surface area; sequence after P0/P1. | **M** |
| 10 | **Round-robin / live-call routing / SMS-voice notify** (PD advanced) | — | Telephony infrastructure (Twilio et al.) with real per-country compliance cost, serving the pillar PD already owns. Buy via the PD/Opsgenie integration instead (P0-1/P1-4 make their phone-paging trigger Landfall). Revisit only if P2-8 ships and customers demand full independence. | **L** |

## 4. What we get from each pillar (summary)

- **Assembly:** P0-1 + P0-2 close the loop from *any* alert source to a staffed room with escalation guarantees — the pillar's promise finally holds end-to-end.
- **Context:** P0-3 + P1-4 put on-call reality (who, who's next, handoff risk) and the paging system of record *inside* the room, where Landfall's vetting and brief can use them.
- **Trust:** every write stays behind the existing approval gate; escalation automation is a standing *pre-approval*, audited, revocable — a posture PD's "autonomous SRE agent" explicitly does not take, and our counter-position sells.

## 5. Reviewed and deliberately NOT adopted

- **AIOps ML event grouping / intelligent triage** (PD AIOps): building statistical noise-reduction is a multi-year platform in itself and PD's home turf. Landfall's dedup needs are covered by the deterministic P1-7 slice; the room's *human+agent vetting* is our answer to triage quality.
- **ITSM / customer-service operations** (PD CSOps, JSM): different buyer, different product. Out of scope.
- **Runbook automation / Automation Actions** (PD): Landfall already has approval-gated remediation (feature 007/027) with a stronger trust model; adopt nothing, map PD runbook *links* into remediation proposals if demand appears.
- **"Autonomous first-responder" agent** (PD SRE Agent direction): explicitly counter-positioned. Landfall agents investigate loudly in the room and never act unattended; that is the pitch, not a gap.
- **Full ChatOps lifecycle in Slack** (PD 2026): Landfall mirrors *to* Slack (feature 028) but the room is the product; rebuilding the room inside Slack would concede the core bet.

## 6. Suggested sequencing

```
Now ──────────────► Quarter ───────────────► Decide by 2026-Q4
P0-1 PD/OG webhooks   P1-4 bi-directional PD    P2-8 native on-call + OG importer
P0-2 ack + escalate   P1-5 Teams/Telegram/email      (needs design-partner signal;
P0-3 deep PD read     P1-6 heartbeats                 importer dead after 2027-04-05)
                      P1-7 dedup + windows       P2-9 public status page
```

## Sources

- [PagerDuty Operations Cloud Spring 2026 release](https://www.pagerduty.com/newsroom/pagerduty-operations-cloud-spring-2026-release/)
- [PagerDuty AIOps documentation](https://support.pagerduty.com/main/docs/aiops)
- [Atlassian: Migrate from Opsgenie](https://www.atlassian.com/software/opsgenie/migration)
- [incident.io: How to migrate from Opsgenie](https://incident.io/blog/how-to-migrate-opsgenie-playbook)
- Landfall code audit (2026-08-03): `libs/oncall`, `libs/integrations/src/{pagerduty,opsgenie,teams,telegram}-adapter.ts`, `libs/comms`, `libs/triggers`, `apps/core-api/src/{oncall,triggers,selfmon,comms}`, `libs/persistence/prisma/schema.prisma`
