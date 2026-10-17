# Feature Specification: Routing Rules and Automatic Paging

**Feature Branch**: `feat/oncall-routing-autopage`
**Created**: 2026-10-17
**Status**: Implemented (PR pending) <!-- Draft → Planned → Implemented (PR #N) → Superseded by <spec>. Update this
line when the feature merges; a spec left at Draft after shipping is worse than no status at all,
because it reads as unbuilt work. See specs/README.md. -->
**Input**: Operator direction 2026-10-17: "add routing rules and auto-paging" after native on-call (`specs/20261017-130858-native-oncall`).

## Context

With native on-call, an organization owns its schedules and escalation policies. Paging still starts with a person clicking "Page on-call" and approving each message. In the middle of the night that click is the gap. The alert arrives, the room opens, and nobody is woken until someone notices.

This feature adds two things:
- **Routing rules.** An ordered list per organization that looks at each new alert and chooses an escalation policy and an urgency, optionally only within support hours.
- **Automatic paging.** When the chosen urgency is high, Landfall pages the policy's first step by itself, and the existing escalation timer takes over from there.

**What exists today**, verified on the native on-call branch:
- Alerts open incidents through one ingest path, with dedup by external reference, maintenance-window suppression and severity proposals.
- On-call is resolved on request.
- Initial pages are drafted for a human to approve. Escalation pages are sent under an admin's standing approval.
- There is no urgency concept and no routing.

**Constitution**: an automatic first page is sent with no human approval of that message. That is a new accepted deviation from Principle V. The operator directed it, and it is recorded in the constitution with its own named rule, an admin opt-in and an off switch.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A 3 a.m. alert wakes the right person without anyone clicking (Priority: P1)

A Datadog alert for `checkout-api` fires at 03:10 with priority P1. A rule says "Datadog, severity sev1 or sev2, service checkout → Platform policy, high urgency". The incident opens, Landfall pages the Platform policy's step 1 on-call engineer by Slack DM (or email), and the room shows "Paged automatically by rule 'Checkout critical'". If nobody acks within step 1's wait, the existing timer escalates to step 2.

**Why this priority**: This is the whole reason for the feature: no human in the loop before the first responder is woken.

**Independent Test**: With auto-paging approved and a rule matching a test alert, send the alert. The incident opens, exactly one page per step-1 responder is sent, and the room shows the rule. With no ack, step 2 is paged after step 1's wait.

**Acceptance Scenarios**:

1. **Given** approved auto-paging and a high-urgency matching rule, **When** a new alert opens an incident, **Then** step 1's responders are paged automatically within one minute, and the room records which rule decided it.
2. **Given** the same alert repeats or recovers on the already-open incident, **Then** nobody is paged again.
3. **Given** two matching rules, **Then** the first in order wins.
4. **Given** no rule matches, **Then** the catch-all rule decides. With no catch-all, nothing is paged automatically, and the room says so.
5. **Given** the rule's policy step 1 has nobody on call, **Then** that is recorded, and the existing escalation continues to the next step.

---

### User Story 2 - Admins write and test rules (Priority: P1)

An admin opens On-call → Routing, adds rules with conditions (alert source, severity, incident category, service, alert state, alert tags), picks a policy and an urgency, orders the rules, and sets a catch-all. They paste a sample alert into "Test rules" and see which rule would match and what it would do, before turning anything on.

**Why this priority**: Rules are useless if admins cannot express and verify them. Shipped with US1.

**Independent Test**: Create three rules and a catch-all, reorder them, and test sample alerts: each lands on the expected rule. Edits are audited.

**Acceptance Scenarios**:

1. **Given** an admin, **When** they create, edit, reorder, disable or remove a rule, **Then** it is saved, and the change is audited.
2. **Given** a sample alert, **When** the admin runs "Test rules", **Then** they see the matching rule, policy, urgency and whether support hours would hold or skip it. Nothing is paged.
3. **Given** a non-admin member, **Then** they can view the rules but not change them.

---

### User Story 3 - Automatic paging is an explicit, revocable admin decision (Priority: P1)

Automatic paging is off until an admin approves it for the current set of rules. Any change to the rules or to a policy they route to withdraws the approval, and automatic paging stops until it is re-approved. While it is off, incidents still open and people can still page by hand. The room says the alert was not paged automatically, and why.

**Why this priority**: This is the safety boundary that makes the constitution deviation acceptable.

**Independent Test**: With rules but no approval, an alert opens an incident and the room says "Not paged automatically: not approved". Approve, and the next alert pages. Edit a rule, and the next alert is not paged until approval is given again.

**Acceptance Scenarios**:

1. **Given** no valid approval, **When** an alert opens an incident, **Then** nothing is sent, and the room records the reason once.
2. **Given** an admin approves, **Then** the approval names them and the time, and covers exactly the rules and policies as they are now.
3. **Given** any rule or routed-policy edit, **Then** the approval stops covering it, and the On-call tab shows "needs re-approval".
4. **Given** the platform off switch is set, **Then** no automatic page is sent anywhere, whatever the approvals.

---

### User Story 4 - Urgency and support hours (Priority: P2)

Low-urgency alerts should not wake anyone. A rule can say urgency low (no automatic page; the room shows the routing decision), high (page now), or dynamic (high when the alert is critical or in alarm, otherwise low). A rule can also have support hours, for example weekdays 08:00 to 18:00 Europe/London. Outside those hours it either holds the page until the window opens, or skips to the next rule.

**Why this priority**: Prevents alert fatigue. Ranked below the core because high urgency with no hours already delivers US1.

**Independent Test**: A low-urgency match pages nobody and records the decision. A dynamic rule pages for a critical alert but not for a warning. A hold rule outside hours pages at the window's start if the incident is still open, and pages nobody if it was resolved first. A skip rule outside hours falls through to the next rule.

**Acceptance Scenarios**:

1. **Given** low urgency, **Then** no one is paged automatically, and the room shows the routing decision.
2. **Given** dynamic urgency, **Then** an alert whose severity is sev1 or sev2, or whose state is alarm or critical, is treated as high, and others as low.
3. **Given** a hold rule outside its hours, **Then** the page is sent when the window next opens, unless the incident has been resolved by then.
4. **Given** a skip rule outside its hours, **Then** evaluation continues with the next rule.

---

### Edge Cases

- **Alert storms.** Each organization has a cap on automatic paging rounds per 10 minutes, 10 by default. Past the cap, alerts are routed but not paged, and the room records "rate limit reached". Each incident gets at most one automatic round.
- **Duplicates.** A repeated or recovered alert on an open incident never pages again.
- **Practice, demo and self-monitoring incidents** never page automatically.
- **Human-declared incidents** (manual, investigation, vendor-status, heartbeat and Buzz reactions) are not routed. A person declared them and can page by hand.
- **PagerDuty and Opsgenie alerts.** For alerts arriving from PagerDuty or Opsgenie, the vendor already pages its own people, so Landfall does not page them again automatically. Landfall never writes to PagerDuty or Opsgenie automatically.
- **Missed events.** If the instant reaction is missed, a periodic check catches any new incident that was never routed, within two minutes.
- **Unreachable responder.** When a responder has no reachable channel, it is recorded as today.
- **Alert recovered before a held page fires.** The held page is still sent if the incident is open. A person can resolve the incident to stop it.

## Requirements *(mandatory)*

### Functional Requirements

**Rules (US2)**

- **FR-001**: Admins MUST be able to create, edit, reorder, enable or disable, and remove routing rules, each with:
  - a name;
  - conditions: source, severity, category, service/entity, alert state and tags. All listed conditions must match, and any listed value within a condition matches.
  - an action: an escalation policy and an urgency of high, low or dynamic;
  - optional support hours: a time zone, day and time windows, and hold or skip outside them.
  - Exactly one optional catch-all comes last.
- **FR-002**: Rules MUST be evaluated in order, first match wins, after maintenance-window suppression and dedup. Only for newly opened incidents from automated sources, excluding PagerDuty and Opsgenie.
- **FR-003**: A "Test rules" action MUST show the outcome for a sample alert without paging anyone.
- **FR-004**: Every rule change MUST be audited.

**Automatic paging (US1, US3)**

- **FR-005**: When the routing decision is high urgency and automatic paging is approved, the system MUST page the chosen policy's first step without human approval of each message. It uses the existing delivery path (Slack DM, otherwise email) and the existing outbound gate, under a named system rule.
- **FR-006**: The chosen policy MUST then be followed step by step: an empty first step is skipped and recorded, and later steps escalate after each step's wait, using the same skips and repeat as native on-call. The auto-paging approval is the authority for every step of a routed policy.
- **FR-007**: Every routing decision MUST be recorded on the incident timeline with the rule, policy, urgency and outcome: paged, held, low urgency, not approved, rate-limited, no match, excluded or failed.
- **FR-008**: Automatic paging MUST require a current admin approval covering the exact rules and routed policies. Any change withdraws it. The On-call tab shows its status, with approve and revoke for admins.
- **FR-009**: A platform off switch MUST stop all automatic paging without a deploy.
- **FR-010**: Practice, demo, synthetic and self-monitoring incidents MUST never be paged automatically. Repeats and recoveries MUST never re-page.
- **FR-011**: The system MUST cap automatic rounds per organization per 10 minutes, and allow one automatic round per incident.
- **FR-012**: A missed instant reaction MUST be caught by a periodic check within two minutes.

**Urgency and hours (US4)**

- **FR-013**: Low urgency MUST NOT page anyone. Dynamic urgency MUST resolve as defined in US4.
- **FR-014**: Support hours MUST be evaluated in the rule's time zone, with DST handled. Hold sends at the next window opening if the incident is still open. Skip continues evaluation.

**Governance**

- **FR-015**: The constitution MUST record automatic paging as an accepted deviation from Principle V with its named rule, its limits and its off switch, before the feature ships.
- **FR-016**: The docs MUST explain rules, testing, urgency, support hours, the approval and the off switch.

### Key Entities

- **Routing rule**: order, name, enabled, conditions, action (policy, urgency), support hours, catch-all flag.
- **Routing decision**: a timeline record per incident, with the rule, policy, urgency, outcome and, when held, the release time.
- **Auto-paging approval**: who approved it, when, and the version of the rules and policies it covers.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: For an approved, high-urgency match in an organization with real messaging enabled, the first responder is paged within 60 seconds of the alert, with no human action. Without real messaging, the room shows the simulated page.
- **SC-002**: Across tested repeats, recoveries, concurrent processing and missed instant reactions, no incident ever gets more than one automatic round.
- **SC-003**: An admin can write a rule, test it against a sample alert and approve auto-paging in under 5 minutes.
- **SC-004**: No automatic page is ever sent for an unapproved rule set, a practice, demo or self-monitoring incident, or while the off switch is set, in testing.
- **SC-005**: Organizations without routing rules see no behaviour change.

## Assumptions

- Routing applies to native-on-call organizations and to PagerDuty-sourced organizations for non-PagerDuty alerts. In both, the pages are Landfall's own Slack and email pages, never a PagerDuty write.
- Alert tags are captured from the alert at ingest (a small, capped set of key/value pairs), never the raw payload.
- Urgency is decided once, when the incident opens. A warning that becomes critical on a repeat does not page.
- Sources that cannot be deduplicated (Opsgenie, Sentry, Coralogix) open one incident per delivery, so the per-organization cap is their brake.
- If a monitor notifies PagerDuty directly as well as Landfall, a PagerDuty-sourced organization can page the same person twice. Route only one of them.
- The default org cap is 10 automatic rounds per 10 minutes.
- "Within one minute" relies on the instant reaction. The periodic check is the safety net.

## Out of Scope

Paging through PagerDuty or Opsgenie automatically, SMS, voice and push, per-rule rate limits, regex conditions, cancelling a held page when the alert recovers, round-robin, and team targets.
