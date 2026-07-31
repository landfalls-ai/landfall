# Feature Specification: Landfall Monitors Its Own Infrastructure

**Feature Branch**: `040-self-monitoring-alerts`
**Created**: 2026-07-31
**Status**: Draft
**Input**: User description: "We should have implemented alerts, and the alerts basically need to be monitored by Landfall itself."

## User Scenarios & Testing *(mandatory)*

Feature 039 gave the platform's own AWS environment real alerting for the first time — a daily log-ingest alarm per environment, riding the SNS topic 035 already created for budget alerts. Today those alarms land in one operator's email inbox and nowhere else. Meanwhile Landfall *is* an incident-response platform: it opens a war room, runs an investigator agent, materializes a dashboard, and writes a postmortem. The gap is obvious and slightly absurd — when Landfall's own infrastructure misbehaves, the platform built to handle exactly that situation never hears about it.

This feature closes that loop. An alarm on Landfall's own infrastructure becomes an incident *inside Landfall*, in the operator's own organization, using the multi-source trigger ingest that already exists (feature 011). The team gets the product's full response machinery — timeline, investigator, canvas, postmortem — pointed at the platform itself, and every incident is simultaneously a live exercise of the product.

This is deliberately **dogfooding, not a customer-facing feature**. It monitors *Landfall's own* deployment. It is not a general "ingest your CloudWatch alarms" integration for tenants; that would be a different, larger feature with per-tenant credentials and configuration.

Two hard truths shape the design and are addressed head-on below: a system cannot reliably report its own death, and an alert channel that cries wolf gets muted. Neither is solved by wishing.

### User Story 1 - An infrastructure alarm opens a real incident in Landfall (Priority: P1)

As the operator, I want an alarm on Landfall's own infrastructure to automatically open an incident in my Landfall organization, carrying what fired and why, so the platform's own response machinery engages without me forwarding an email to myself.

**Why this priority**: This is the entire ask. Without it there is nothing to dogfood and the alarms remain inbox-only.

**Independent Test**: Publish a test alarm notification to the platform's alert topic and confirm exactly one incident appears in the operator's organization, titled and described from the alarm, with the alarm's own data on the timeline.

**Acceptance Scenarios**:

1. **Given** an infrastructure alarm transitions into its alarm state, **When** the notification reaches Landfall, **Then** an incident is created in the operator's organization whose title identifies the alarm and whose timeline carries the alarm name, the metric, the threshold, the environment, and the time it fired.
2. **Given** an incident already exists for an alarm that has not yet returned to normal, **When** that same alarm notifies again, **Then** no duplicate incident is created.
3. **Given** an alarm returns to its OK state, **When** the notification reaches Landfall, **Then** the corresponding incident is updated to reflect recovery — and is **not** silently closed, because a human still decides when an incident is genuinely resolved.
4. **Given** a notification arrives that did not originate from the platform's own alert channel, **When** it is received, **Then** it is rejected and no incident is created.

---

### User Story 2 - The ingest path cannot be used to forge incidents (Priority: P1)

As the operator, I want the endpoint that receives these alerts to be safe to expose publicly, so that adding self-monitoring does not hand anyone on the internet a way to inject incidents, exhaust the budget, or probe the platform.

**Why this priority**: This is the one genuinely new trust boundary the feature introduces, and it must ship with US1 rather than after it. An unauthenticated incident-creating endpoint on a public host is a serious liability.

**Independent Test**: Send unsigned, wrongly-signed, replayed, and malformed payloads to the endpoint and confirm every one is rejected without creating an incident, while a genuine signed notification succeeds.

**Acceptance Scenarios**:

1. **Given** a payload that is not authenticated as originating from the platform's own alert channel, **When** it is submitted, **Then** it is rejected and nothing is created.
2. **Given** a genuine notification that has already been processed, **When** the identical notification is delivered again, **Then** it does not produce a second incident.
3. **Given** a flood of requests to the endpoint, **When** they exceed a sane rate, **Then** they are throttled rather than being allowed to create unbounded work or cost.
4. **Given** a malformed or unexpected payload shape, **When** it is received, **Then** it is rejected cleanly without a crash and without a partially-created incident.
5. **Given** any rejected request, **When** it is rejected, **Then** the rejection is recorded so a pattern of probing is visible rather than silent.

---

### User Story 3 - Honest handling of the cases where self-monitoring cannot work (Priority: P2)

As the operator, I want the system to be explicit about the situations where it structurally cannot alert on itself, so that I do not develop false confidence that silence means health.

**Why this priority**: Depends on US1 existing. It is lower priority than the loop itself but is what separates a genuine safety improvement from a comforting illusion — and the failure modes are already known, not hypothetical.

**Independent Test**: Take the platform offline, cause a condition that would normally raise an alarm, and confirm the operator still learns about it through a channel that does not depend on Landfall running.

**Acceptance Scenarios**:

1. **Given** the platform itself is down or unreachable, **When** an alarm fires, **Then** the operator is still notified through the pre-existing channel that does not depend on Landfall being up.
2. **Given** the budget guard has stopped the environment's compute, **When** alarms fire during that period, **Then** they are not lost silently — the operator learns of them by a means that does not require the stopped environment.
3. **Given** the platform is reachable again after a period of unavailability, **When** an operator reviews the alert history, **Then** it is discoverable that alerts occurred while Landfall could not record them, rather than that window appearing healthy.

---

### Edge Cases

- **The self-monitoring paradox.** If the outage takes Landfall down, Landfall cannot open an incident about it. The existing email path must therefore remain the primary, always-on channel; Landfall-as-recipient is strictly *additional*. This feature must never be used to justify removing the independent channel.
- **The budget guard makes this worse, not better.** 035 installs a Budget Action that stops the environment's compute at 100% of the cap — so the alarm most likely to matter fires exactly when the platform receiving it has been shut off.
- **Alert noise poisons the incident list.** Feature 039's first hour on live surfaced core-api emitting an OTel export failure with a full stack trace every ~30 seconds. A naive alarm-to-incident bridge over a noisy signal would produce a wall of junk incidents and train the operator to ignore the product's own incident list.
- **Recursion.** Incidents created by this feature themselves generate logs and activity, which can influence the very metrics being alarmed on. The loop must not be able to feed itself.
- **A flapping alarm** that oscillates between alarm and OK must not produce an incident per transition.
- **Retry semantics.** The alert channel may deliver the same notification more than once by design; duplicate delivery must be a non-event.
- **Which incidents are these?** They are real incidents in the operator's own organization and will appear in that organization's metrics and postmortems. Whether they should be excluded from product metrics the way the feature-036 demo incident is needs a deliberate answer rather than an accident.

## Clarifications

### Session 2026-07-31 — planning-phase decisions (AGENT-MADE, PENDING HUMAN REVIEW)

The spec was operator-approved with several questions deliberately left to planning. Every answer
below was made by the implementing agent under an autonomous-run instruction and is **pending human
review**. Each is cross-referenced to the decision that justifies it; the same list appears in
`plan.md`'s "Decisions needing review" table.

- **Q: Is feature 011's ingest token sufficient for a cloud-provider-signed public webhook?**
  **A: No — it is replaced for this endpoint, not layered on** (research.md D1). Two independent
  reasons: SNS cannot set an `Authorization` header, so the token would have to live in the URL
  where feature 039 now writes Caddy access logs to CloudWatch; and a bearer token proves knowledge
  of a string, not *origin*, which is what FR-005 requires. Authentication is AWS SNS message
  signature verification plus an exact topic-ARN pin. Feature 011's `POST /triggers` is untouched;
  this feature reuses its entire downstream incident-seeding pipeline, its CloudWatch normalizer
  and its audited-rejection pattern.
- **Q: What is the episode key that makes repeat/recovery/flap produce one incident (FR-003/013)?**
  **A: `alarmKey` = the alarm's `AlarmArn`, and an episode ends on *human resolution*, not on the
  alarm returning to OK** (research.md D6.2). Delivery replay (FR-006) is a *separate* key: the SNS
  `MessageId`. Concurrency is serialized by a Postgres transaction-scoped advisory lock.
- **Q: Where does the enumerated alarm allow-list (FR-014) live?**
  **A: A frozen, checked-in TypeScript constant** at `apps/core-api/src/selfmon/alarm-allowlist.ts`,
  with a mandatory `noiseNote` per entry — not an environment variable, so adding an alarm requires
  a commit, a diff and a review (research.md D7). Initial set: the two `*-log-ingest-daily` alarms
  and the budget **100%** notification only; budget 50%/80% deliberately excluded as cry-wolf.
  Emergency stop is `SELFMON_ENABLED=false`, not editing the list.
- **Q: Which organization owns these incidents, and are they excluded from product metrics the way
  feature 036's demo incident is?**
  **A: The operator's existing organization** (`SELFMON_ORG_SLUG`), and **partially excluded via a
  new, orthogonal marker** — *not* 036's `synthetic` flag (research.md D11). `synthetic` means "this
  never happened", which would be false here and would hide these from postmortems. A new
  `selfMonitoring` projection field means: excluded from product-usage metrics and MTTR benchmarks,
  but **included** in the incident list (with a badge) and in postmortems.
- **Q: How is the loop prevented from self-feeding (FR-012)?**
  **A: Four independent brakes** (research.md D9): the upstream alarm's 24h period; episode dedup;
  an explicit circuit breaker of 3 new incidents per `alarmKey` per rolling 24h; and aggregated
  rejection logging, which closes the second-order loop where a *forged-request flood* inflates log
  ingest and fires the very alarm being ingested.
- **Q: How is the self-monitoring paradox handled (FR-010/FR-011, US3)?**
  **A: Three mechanisms, and an explicit statement of what remains unsolvable** (research.md D12).
  The email subscription stays and is pinned with `prevent_destroy`. SNS **delivery-failure
  feedback** logs every failed delivery to CloudWatch *outside* Landfall and alarms to a **separate,
  HTTPS-free topic** so the gap detector cannot feed itself. A 15-minute in-app sweep reconciles
  CloudWatch `DescribeAlarmHistory` against Landfall's own timeline and records
  `selfmon.gap.detected`, with `GET .../coverage` exposing `sweepStale` so silence is
  distinguishable from health. **Not solved**: nothing inside Landfall records anything in real time
  while Landfall is down — and 035's Budget Action stops compute exactly when the most important
  alarm fires. FR-011 is therefore satisfied *retrospectively*, not in real time.
- **Q: Endpoint identity — secret in the URL, or a fixed public path?**
  **A: A fixed, publicly known path `POST /triggers/aws-sns`, with no secret in the URL**
  (research.md D2). A capability URL would leak into Caddy access logs and SNS subscription
  attributes; the cost-ordered check pipeline provides the cheap scanner pre-filter for free.
- **Q: Rate limiting (FR-007)?**
  **A: Three existing layers** — Caddy 60/10s per IP (already site-scoped, no Caddyfile change),
  the global `@nestjs/throttler` 300/60s, and a new `@Throttle({ limit: 30, ttl: 60_000 })` on the
  controller (research.md D10). Known limitation: throttler storage is per-replica in-memory, the
  same posture as every other throttled route in this repo.
- **Q: Signature algorithm version?**
  **A: Require `SignatureVersion 2` (RSA-SHA256) and reject v1**, which requires setting
  `signature_version = 2` on the SNS topic in Terraform **before** creating the HTTPS subscription
  (research.md D3.3). SHA-1 is not acceptable for a new trust boundary.
- **Q: Build or adopt the signature verifier?**
  **A: Adopt `sns-validator`** (AWS's own JS validator), wrapped to add the region-anchored cert-URL
  host allow-list, the v2 requirement, the topic-ARN pin, the freshness window and a bounded cert
  cache — with a documented ~40-line `node:crypto` fallback so the dependency stays replaceable
  (research.md D4).
- **Q: The known OTel noise on live dev.**
  **A: A hard, blocking prerequisite** (research.md D13). core-api emits an OTel export failure with
  a full stack trace every ~30s — ~5 MB/day against dev's 34 MB/day log-ingest alarm threshold
  (~15% of the budget). Fixing/silencing it, re-measuring over 24 clean hours, and re-tuning
  `daily_ingest_alarm_bytes` all block enablement; otherwise the feature's first output is a junk
  incident, which is the SC-006 failure mode on day one.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST create an incident in the operator's organization when an alarm on Landfall's own infrastructure enters its alarm state.
- **FR-002**: The created incident MUST carry, on its timeline, the alarm identity, the metric and threshold that triggered it, the affected environment, and the time it fired — enough for a responder to act without leaving Landfall.
- **FR-003**: System MUST NOT create a second incident for an alarm that already has an open, unresolved incident from the same alarm.
- **FR-004**: System MUST record an alarm's return to a healthy state on the existing incident, and MUST NOT automatically close that incident on the basis of recovery alone.
- **FR-005**: System MUST authenticate that an incoming alert genuinely originated from the platform's own alert channel, and MUST reject anything that fails that check.
- **FR-006**: System MUST reject replayed notifications without creating duplicate incidents.
- **FR-007**: The ingest endpoint MUST be rate-limited.
- **FR-008**: System MUST reject malformed payloads without crashing and without leaving a partially-created incident.
- **FR-009**: System MUST record rejected ingest attempts so that probing is visible.
- **FR-010**: The pre-existing, Landfall-independent notification channel MUST remain active and MUST NOT be disabled or replaced by this feature.
- **FR-011**: System MUST make it discoverable when alerts occurred during a period in which Landfall was unable to record them.
- **FR-012**: Alerts generated by activity that this feature itself causes MUST NOT be able to trigger further incidents from the same cause — the loop must not self-feed.
- **FR-013**: A flapping alarm MUST NOT create an incident per state transition.
- **FR-014**: The set of alarms that open incidents MUST be explicitly enumerated, not "whatever arrives on the channel", so adding a noisy alarm is a deliberate act.
- **FR-015**: Incidents created by this feature MUST be identifiable as self-monitoring incidents, so they can be distinguished from customer-facing incidents in any later reporting.

### Key Entities

- **Infrastructure Alert**: A notification that a named alarm on Landfall's own deployment changed state, carrying the alarm identity, metric, threshold, environment, state, and timestamp.
- **Self-Monitoring Incident**: An ordinary Landfall incident, in the operator's organization, marked as originating from infrastructure self-monitoring, linked to the alarm that caused it.
- **Alert-to-Incident Link**: The association used to recognize that an alarm already has an open incident, so repeat and recovery notifications update rather than duplicate.
- **Enumerated Alarm Set**: The explicit list of alarms permitted to open incidents, with the noise characteristics of each considered before inclusion.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An alarm on Landfall's own infrastructure results in an incident inside Landfall without any human forwarding or re-entering it.
- **SC-002**: A responder can determine what fired, where, and against what threshold entirely from the incident, without opening the AWS console.
- **SC-003**: Repeat and recovery notifications for one alarm episode produce exactly one incident.
- **SC-004**: No unauthenticated, replayed, or malformed request to the ingest endpoint ever produces an incident, verified by attempting each.
- **SC-005**: With Landfall deliberately unavailable, an alarm still reaches the operator through the independent channel.
- **SC-006**: Over a representative period, the self-monitoring incidents that appear are ones the operator agrees were worth knowing about — the feature does not produce a list its own owner learns to ignore.

## Assumptions

- **Scope is Landfall's own AWS deployment** (the 035 environments), not a tenant-facing integration. Per-tenant alarm ingestion is explicitly out of scope.
- The alarms in question are the ones feature 039 and 035 already create (log-ingest volume, budget). Additional alarms are added deliberately under FR-014, not automatically.
- The operator's organization already exists in the target environment and is the owner of these incidents.
- The existing multi-source trigger ingest and its token mechanism (feature 011) are the intended foundation; this feature is expected to extend that path rather than build a parallel one. Whether the existing token model is sufficient on its own for a publicly-reachable, cloud-provider-signed webhook is a planning-level question.
- The independent email channel on the existing alert topic remains the source of truth for "did an alert fire", with Landfall as an additional consumer.
- **Known noise must be fixed before or alongside enablement**: the OTel exporter failure loop found on live dev during 039's rollout would otherwise be a prime source of junk incidents. Silencing or fixing that is a prerequisite for FR-014's alarm set being meaningful.
- Verification is against the `dev` environment; `prod` has still never been applied.
