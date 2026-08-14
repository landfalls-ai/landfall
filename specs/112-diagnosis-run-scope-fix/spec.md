# Feature Specification: Stop Zombie Investigations & Make Live CloudWatch Scope Real

**Feature Branch**: `112-diagnosis-run-scope-fix`
**Created**: 2026-08-14
**Status**: Draft
**Input**: User description: "Fix two confirmed bugs in the diagnosis agent's live-investigation path, found while investigating live incident 019fffb7-4c34-7600-9cb0-8ced449976bb (Landfall 36, a real Datadog-triggered core-api log-volume alert on dev): (1) uncancellable zombie runs — a timed-out investigation keeps running and writing to the incident forever; (2) the live CloudWatch resource scope is hardcoded to the CloudFront-5xx demo scenario for every organization, so a real incident can't be investigated with real CloudWatch data. Preserve the existing security invariant that scope is never derived from alert/chat text, and keep the demo/eval harness passing. Stop after the plan — no tasks/implementation yet."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - An abandoned investigation actually stops (Priority: P1)

An investigator (human or the platform's own agent) opens an incident and the investigation agent starts working it. The agent gets stuck — it can't make progress within its time budget and gives up. Today, "gives up" is a lie: the investigation keeps silently running in the background, keeps querying external telemetry providers, and keeps appending new activity to the incident's shared timeline indefinitely — observed live for over 20 minutes with no end in sight, and no way for anyone to stop it except restarting the whole platform. Investigators watching the room see a "LIVE" / "investigating" state that is not true, and the incident's history fills with noise from a run nobody can see is dead.

**Why this priority**: This is active, ongoing harm with no operator-facing recovery path today — it wastes external-provider capacity indefinitely, corrupts the incident record with unbounded noise, and misrepresents incident state to every viewer. It also blocks anyone from getting a clean re-investigation, since a second attempt piles on top of the zombie rather than replacing it.

**Independent Test**: Force an investigation to exceed its time budget and confirm that, within a short bounded window afterward, it produces no further activity of any kind — no further external queries, no further timeline writes — and the incident's displayed state reflects that the run has actually ended, not stayed "live" forever. Fully testable without the second story.

**Acceptance Scenarios**:

1. **Given** an investigation has exceeded its time budget and given up, **When** any time passes afterward, **Then** the investigation performs no further external telemetry queries and appends no further events to the incident.
2. **Given** an investigation has given up, **When** an investigator looks at the incident, **Then** what they see reflects that the run has ended, not an indefinitely "live"/"investigating" state.
3. **Given** an incident whose investigation has given up (or is still genuinely in progress), **When** someone starts a new investigation on that same incident, **Then** the system behaves predictably — it does not end up with two investigations concurrently writing to the same incident.

---

### User Story 2 - A real organization's investigation actually sees its real infrastructure (Priority: P1)

An organization connects its own AWS account (CloudWatch) so the investigation agent can read real metrics and logs during an incident. An alert fires — for example, a log-volume spike naming a specific real log group — and opens an incident. The investigation agent correctly infers what it should check, but is refused: the only CloudWatch resources it is ever allowed to query are a fixed set of six example values (a fake CloudFront distribution, fake log group paths) that belong to Landfall's own built-in demonstration scenario and have no relationship to this organization's actual infrastructure. With nothing real available, the agent falls back to repeatedly querying the one demo metric it is allowed to see, producing zero relevant findings — regardless of what actually happened.

**Why this priority**: This defeats the product's core promise for any organization using its most common cloud connection (AWS/CloudWatch) — the investigation cannot become more useful no matter how good the underlying model is, because it is structurally blocked from ever seeing that organization's real signals. Every other connected telemetry source already avoids this trap; CloudWatch is the sole, acknowledged exception.

**Why this priority**: Both P1 stories are independently the most severe defects found; this one is what actually makes an incident investigable rather than merely well-behaved.

**Independent Test**: For an organization that is not the built-in demo organization, connect AWS/CloudWatch and start an investigation naming a resource that is real for that organization but is not one of the six built-in demo example values. Confirm the agent is able to query it (subject to it actually existing and being a legitimate read), rather than being refused purely because it isn't on the fixed demo list. Fully testable without the first story.

**Acceptance Scenarios**:

1. **Given** an organization (not the built-in demo/evaluation organization) has connected AWS/CloudWatch, **When** its investigation agent queries a real, existing resource belonging to that organization's own AWS account, **Then** the query is not refused merely because the resource isn't one of the six hardcoded demo values.
2. **Given** the built-in guided-demo walkthrough and its automated evaluation scenario, **When** they run exactly as before, **Then** they continue to pass with no behavior change.
3. **Given** any investigation on any organization, **When** the investigation's queryable scope is determined, **Then** it is still derived only from that organization's own recorded connection configuration — never from the wording of an alert or a chat message.

---

### User Story 3 - A second investigation attempt doesn't make things worse (Priority: P3)

An investigator, seeing an incident stuck showing "investigating" with no progress, tries the obvious fix: start the investigation again. Today this silently starts a second, fully independent run on top of whatever the first one is doing (dead or alive), doubling the noise and confusion rather than giving the investigator a clean restart.

**Why this priority**: A real but secondary concern — it compounds Story 1's problem rather than being a new failure mode of its own, and a well-behaved Story 1 (abandoned runs actually stop) substantially reduces how often this matters.

**Independent Test**: Start a second investigation on an incident that already has one actively in progress and confirm the result is a single, well-defined outcome (e.g., a clear refusal, or a clean replacement) rather than two investigations concurrently writing to the same incident.

**Acceptance Scenarios**:

1. **Given** an incident already has an investigation actively in progress, **When** a second investigation is started on it, **Then** the system produces one well-defined outcome, never two investigations running and writing concurrently.

---

### Edge Cases

- What happens if the investigation engine has no natural point at which it can be interrupted mid-step (e.g., it is waiting on a slow external call when its time budget expires)? The run must still reach a final, non-live state within a short bounded window — it cannot be allowed to keep working just because the exact instant of interruption was inconvenient.
- What happens when an organization has AWS/CloudWatch connected but has not yet made any resource discoverable or relevant (e.g., a brand-new connection)? The investigation should behave the same as it already does for any other connected-but-empty source — an honest "nothing here yet," not an error.
- What happens to the built-in demo/evaluation scenario if it is ever run against a non-demo organization by mistake? It must not leak its fixed example resources into that organization's real investigations.
- What happens if two people (or the platform's own agent and a person) both try to start an investigation on the same incident within moments of each other? Exactly one well-defined outcome results, per Story 3.
- What happens to an investigation that was already abandoned when its incident is later closed or reopened? It must not resume or resurrect activity.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST ensure that once an investigation run has exceeded its time budget and given up, it performs no further external telemetry queries.
- **FR-002**: System MUST ensure that once an investigation run has given up, it appends no further events to the incident's timeline.
- **FR-003**: System MUST bring an abandoned investigation run to a final, definite stopped state within a short, bounded window after it gives up — never indefinitely.
- **FR-004**: System MUST reflect an investigation's true current state (in progress vs. ended) to anyone viewing the incident — a run that has ended must not continue to display as live/in-progress indefinitely.
- **FR-005**: When a new investigation is started on an incident that already has one in progress, system MUST produce one well-defined outcome (refuse, or cleanly supersede the existing run) — it MUST NOT allow two investigations to run concurrently against the same incident.
- **FR-006**: For an organization that has connected AWS/CloudWatch, the set of resources its investigation may query MUST be derived from that organization's own real, connected configuration — never unconditionally from a fixed example scenario unrelated to that organization.
- **FR-007**: The built-in guided-demonstration walkthrough and its automated evaluation scenario MUST continue to behave exactly as before this change, with no regression.
- **FR-008**: An investigation's queryable scope MUST continue, in every case, to be derived solely from the organization's own server-recorded configuration — never influenced by the content of an alert or a chat message (this is a security requirement, not merely a correctness one, and MUST NOT be weakened by this change).
- **FR-009**: A real (non-demo) organization with AWS/CloudWatch connected MUST be able to have its investigation reach resources relevant to its own incident to a degree comparable to what organizations already get from every other kind of connected telemetry source.

### Key Entities

- **Investigation Run**: One attempt by the investigation agent to work an incident. Has a status (in progress / concluded / given up / stopped), a start time, and a time budget after which it must give up. Belongs to exactly one incident.
- **Organization Telemetry Connection**: A telemetry/cloud source (e.g. AWS/CloudWatch, Datadog, Coralogix) an organization has connected, and the resources reachable through it.
- **Demo/Evaluation Scenario**: The fixed, built-in reference environment (and its example resources) used for the guided product walkthrough and for automated correctness checks — distinct from any real organization's own environment.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An investigation that exceeds its time budget produces zero further activity (no external queries, no timeline writes) within 15 seconds of giving up — verified in 100% of tested cases (today: observed continuing for 20+ minutes with no bound).
- **SC-002**: Zero investigations remain displayed as "live"/"in progress" more than 15 seconds after they have actually given up.
- **SC-003**: For a non-demo organization with AWS/CloudWatch connected, an investigation naming a real, existing resource belonging to that organization succeeds in querying it in 100% of tested cases, rather than being refused purely for not matching the fixed demo list.
- **SC-004**: The built-in guided-demo walkthrough and its automated evaluation scenario complete successfully with zero regressions after this change.
- **SC-005**: Starting a second investigation on an incident that already has one in progress never results in two investigations concurrently writing to that incident's timeline, in 100% of tested cases.
- **SC-006**: No investigation's queryable scope changes based on the wording of an alert or chat message, in 100% of tested cases (unchanged from today — a non-regression guarantee).

## Assumptions

- "Given up" / "abandoned" continues to mean the run's own existing configured time budget was exceeded (today roughly two minutes); changing that budget's value is out of scope.
- A user-facing manual "stop this investigation" control is a reasonable future enhancement but is **not** required to satisfy this feature — the requirement is that giving up must actually mean the work stops, whether that happens automatically via the time budget or would also be usable by a future manual control.
- For non-demo organizations, making CloudWatch's queryable resources real may reasonably reuse the same general mechanism already used for every other connected telemetry source (a single generic queryable slot resolved at query time) rather than requiring a new real-time AWS resource-discovery browsing experience — deeper discovery-driven enumeration is a reasonable future enhancement, not required here.
- Actually connecting a live Datadog source for any specific organization is an operator action requiring real Datadog credentials and is explicitly out of scope for this feature (not a code change).
- Datadog integration documentation is already complete and is explicitly out of scope for this feature.
- "The built-in demo/evaluation organization" refers to whichever organization/environment the existing guided-demo walkthrough and automated evaluation scenario already run against today; this feature does not change which one that is.
