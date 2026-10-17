# Feature Specification: Follow-ups and Jira Ticket Trace

**Feature Branch**: `20261017-120818-jira-follow-ups`
**Created**: 2026-10-17
**Status**: Implemented (PR pending) <!-- Draft → Planned → Implemented (PR #N) → Superseded by <spec>. Update this
line when the feature merges; a spec left at Draft after shipping is worse than no status at all,
because it reads as unbuilt work. See specs/README.md. -->
**Input**: User description: "Jira follow-ups: action items captured from an incident, confirmed by a human, pushed to Jira, with the ticket link and status flowing back into the incident, and still-open follow-ups surfaced when a similar incident recurs." Operator decision 2026-10-17: Jira first. GitHub: stories #621 and #622 and epic #2033. This spec supersedes epic #614's "one-way push only" line: the operator's plan asks for status to flow back.

## Context

What the room commits to doing after an incident is the context that gets lost most completely. It lives in chat lines, in a postmortem paragraph and in people's memory. Weeks later, the same failure comes back and nobody knows the fix was never made.

**What exists today, verified against `dev` at 9646b9b2:**

- **Org-level improvement recommendations.** The second brain's learning review writes these (`Improvement`, migration 0070): title, kind, priority, open/done/dismissed, a free-text owner and a free-text tracker link. They are model-proposed, org-wide and mutable rows, not incident events. Nothing pushes them anywhere.
- **No action-item concept in the postmortem.** The postmortem (`libs/scribe`) has none (story #621).
- **No Jira code anywhere.**
- **Related-incident retrieval.** The room already finds similar past incidents (`related.suggested`), but says nothing about what those incidents left undone.

This feature adds:

1. **Follow-ups**: incident-scoped action items, recorded as timeline events.
2. **A Jira connection**: a human can push a follow-up to Jira with one deliberate click.
3. **Ticket trace**: the Jira key, link and status show on the follow-up and on the timeline.
4. **Recurrence surfacing**: still-open follow-ups from related past incidents are shown when a similar incident opens.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Record the incident's follow-ups (Priority: P1)

After an incident, a responder opens the postmortem and sees a Follow-ups section. It offers candidates already recorded for this incident: remediation suggestions that were never applied, and the improvements the learning review recommended for it. The responder accepts the ones that matter, edits the wording, adds their own, and assigns an owner from the incident's participants. Each follow-up has a status: open, in progress, done, or dropped.

**Why this priority**: Without a durable record of what was promised, there is nothing to push, trace or enforce. This is story #621 and the foundation of everything else.

**Independent Test**: On a resolved incident with one unapplied suggestion and one learning-review improvement, open the postmortem. Accept one candidate, add one by hand, assign an owner, and mark one done. Reload: all of it is there, and each change appears on the incident timeline with who made it.

**Acceptance Scenarios**:

1. **Given** a resolved incident with an unapplied remediation suggestion, **When** a member opens its postmortem, **Then** the suggestion is offered as a follow-up candidate, and nothing becomes a follow-up until a person accepts it.
2. **Given** a member adds a follow-up by hand with a description and an owner chosen from the incident's participants, **When** they save, **Then** the follow-up appears with the owner's display name (never an internal id), and the timeline records its creation by that member.
3. **Given** an existing follow-up, **When** a member changes its status, owner or description, **Then** the change is recorded on the timeline with who made it and when, and earlier history is kept.
4. **Given** a candidate that was accepted or dismissed, **When** the postmortem is reopened, **Then** that candidate is not offered again.
5. **Given** an incident that is still open, **When** a member adds a follow-up from the war room, **Then** it works the same way. Follow-ups are not restricted to closed incidents.

---

### User Story 2 - Push a follow-up to Jira (Priority: P2)

An organization admin connects Jira once: site address, account email, API token and a default project. Landfall verifies the connection before saving it. From then on, any member can click "Create in Jira" on a follow-up. Landfall creates the issue in the configured project and shows the issue key as a link on the follow-up and on the timeline.

**Why this priority**: The team's real work queue is in Jira. A follow-up that never reaches it is still a promise in the wrong place. This is story #622.

**Independent Test**: With Jira connected (or the local Jira mock), click "Create in Jira" on a follow-up. An issue key such as `OPS-123` appears as a link, the timeline records who created it, and clicking again does not create a second issue.

**Acceptance Scenarios**:

1. **Given** an admin enters a Jira site, email, token and project, **When** they save, **Then** Landfall verifies the credential and the project before storing anything, and shows a clear error if either fails.
2. **Given** a connected Jira, **When** a member clicks "Create in Jira" on a follow-up, **Then** exactly one Jira issue is created with the follow-up's description, a link back to the incident, and the owner in the description, and the follow-up shows the issue key as a link.
3. **Given** a follow-up already linked to a Jira issue, **When** anyone clicks again or retries, **Then** no second issue is created.
4. **Given** Jira is not connected or writing is disabled, **When** a member views a follow-up, **Then** the action explains what is missing instead of failing silently.
5. **Given** the push fails at Jira, **When** the member clicks, **Then** they see the failure reason. The follow-up stays unlinked and can be retried.
6. Nothing is ever pushed to Jira without a person's click on that specific follow-up.

---

### User Story 3 - Ticket status flows back (Priority: P3)

Once linked, the follow-up shows the Jira issue's current status (to do, in progress, done), refreshed periodically. When the Jira issue is done, the follow-up is marked done, and the timeline records that it was closed in Jira.

**Why this priority**: This is the "trace" half. A follow-up that silently drifts from its ticket is a second source of truth, which is worse than none.

**Independent Test**: Link a follow-up to a mock Jira issue, move the mock issue to Done, and wait for the next refresh. The follow-up shows Done, and the timeline records "Closed in Jira (OPS-123)".

**Acceptance Scenarios**:

1. **Given** a linked follow-up, **When** the Jira issue's status changes, **Then** the follow-up shows the new status within one refresh interval.
2. **Given** the Jira issue reaches a done status, **When** the refresh runs, **Then** the follow-up becomes done, and the timeline records it as closed in Jira.
3. **Given** the Jira issue is deleted, or becomes unreadable with the stored credential, **When** the refresh runs, **Then** the follow-up shows "ticket unavailable" and keeps its last known status. Nothing is deleted.
4. **Given** a member marks a linked follow-up done in Landfall, **Then** Landfall does not change the Jira issue. Status flows from Jira to Landfall only.

---

### User Story 4 - Unfinished follow-ups resurface when it happens again (Priority: P4)

A new incident opens, and the room suggests a similar past incident. Next to that suggestion, the room shows the past incident's follow-ups that are still not done, with their owners and Jira links. Responders see straight away that the fix from last time was never finished.

**Why this priority**: This closes the loop the whole feature exists for. It ranks last only because it depends on P1, and gets richer with P2 and P3.

**Independent Test**: Incident A has an open follow-up. Incident B opens with the same symptoms, and the related-incident card suggests A. The card lists A's open follow-up with its owner and link.

**Acceptance Scenarios**:

1. **Given** a related past incident with open or in-progress follow-ups, **When** the room shows the related-incident suggestion, **Then** it lists those follow-ups (description, owner, status, Jira link) under that incident.
2. **Given** all of a related incident's follow-ups are done or dropped, **Then** nothing extra is shown.
3. Only follow-ups from the same organization are ever shown.

---

### Edge Cases

- **Owner leaves the organization.** The follow-up keeps the owner's display name, and the name is labelled as no longer a member.
- **Candidate already covered.** A candidate whose text matches an existing follow-up is not offered twice.
- **Concurrent edits.** Two members editing the same follow-up both land on the timeline in order. The latest change wins for display.
- **Jira rate limits or outages.** Refresh skips that tick, and the follow-up keeps its last known status, marked with the time it was last checked.
- **Jira credential revoked.** Push fails with a clear message, refresh marks the connection unhealthy on the integrations page, and nothing else breaks.
- **Practice and demo incidents.** Follow-ups work. "Create in Jira" is not available there.
- **Very long descriptions.** Descriptions are bounded in length. The Jira summary is a single line, and the full text goes into the description.
- **Untrusted text.** Follow-up text is user-authored and rendered as text only, never as markup, both in Landfall and in what is sent to Jira.

## Requirements *(mandatory)*

### Functional Requirements

**Follow-ups (US1)**

- **FR-001**: Members MUST be able to create, edit (description, owner, status) and drop follow-ups on any incident they can access. Statuses are open, in progress, done and dropped.
- **FR-002**: Every follow-up change MUST be recorded as an event on the incident's timeline with the acting person and time. Current follow-up state is derived from those events.
- **FR-003**: The system MUST offer candidates from the incident's own recorded content: remediation suggestions not recorded as applied, and improvements recommended for this incident. Candidates become follow-ups only when a member accepts them. A dismissed candidate is not offered again. No model is used to produce candidates.
- **FR-004**: An owner MUST be chosen from people associated with the organization or the incident, and MUST be shown by display name, never an internal identifier.
- **FR-005**: Follow-ups MUST appear in the existing postmortem page and as lines on the incident's room timeline. No separate tasks screen is introduced.

**Jira connection and push (US2)**

- **FR-006**: An admin MUST be able to connect Jira Cloud with a site address, account email, API token, default project key and issue type. The token is stored only in the secret store, and the credential and project are verified before saving.
- **FR-007**: Writing to Jira MUST be separately enabled per organization. A connected but write-disabled Jira can still be read for status.
- **FR-008**: Creating a Jira issue MUST happen only when a member explicitly requests it for one follow-up, and MUST pass through the platform's one outbound approval gate, recorded as that member's approval. No automatic or batch push exists.
- **FR-009**: Each follow-up MUST be linked to at most one Jira issue. Repeated or concurrent requests MUST NOT create a second issue.
- **FR-010**: The created issue MUST contain the follow-up description, the owner's display name, and a link to the incident. It MUST NOT contain internal identifiers other than in the link.
- **FR-011**: The Jira issue key and link MUST be recorded on the timeline and shown on the follow-up.

**Status flow-back (US3)**

- **FR-012**: The system MUST periodically read the status of every linked follow-up whose issue is not yet done, using read-only access.
- **FR-013**: A status change read from Jira MUST be recorded on the timeline. A done status in Jira MUST mark the follow-up done.
- **FR-014**: Landfall MUST NOT change a Jira issue after creating it.
- **FR-015**: An unreadable or missing issue MUST be shown as unavailable, keeping the last known status.

**Recurrence (US4)**

- **FR-016**: When the room suggests related past incidents, it MUST include each one's follow-ups that are not done or dropped, with description, owner, status and Jira link.
- **FR-017**: All follow-up reads, writes and refreshes MUST be confined to the organization that owns the incident.

**Integration completeness**

- **FR-018**: The Jira integration MUST have a docs-site setup guide, appear on the shared integrations architecture page, and be runnable locally with no real Jira account, against a mock.

### Key Entities

- **Follow-up**: an action item belonging to one incident. It has a description, an owner display name, a status, a source (manual, suggestion or improvement, with a reference), an optional Jira link (key, URL, last known status, last checked time), and a full change history on the timeline.
- **Follow-up candidate**: a derived, never-stored offer built from the incident's unapplied suggestions and its improvements, minus those already accepted or dismissed.
- **Jira connection**: the organization's Jira site, account email, secret token, default project, issue type and write-enabled flag.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A member can turn an incident's recorded suggestions into owned follow-ups, and push one to Jira, in under 2 minutes from opening the postmortem.
- **SC-002**: Across repeated, concurrent and retried push requests in testing, no follow-up is ever linked to more than one Jira issue.
- **SC-003**: A Jira status change is reflected on the follow-up within 15 minutes.
- **SC-004**: In testing, 100% of open follow-ups on a suggested related incident are shown in the new incident's related-incident suggestion, and none from another organization ever is.
- **SC-005**: Every follow-up state shown can be traced to timeline events naming who or what changed it.
- **SC-006**: The whole flow (connect, push, status refresh) runs end to end locally against a Jira mock, with no real account.

## Assumptions

- Jira Cloud with API-token basic authentication (account email plus token) is the first supported mode. Jira Data Center and OAuth are later.
- One Jira connection per organization, with one default project, in this feature. A per-follow-up project choice is later.
- The refresh interval is 10 minutes, so status lags by up to one interval plus Jira's own latency.
- Done in Jira means the issue's status category is done, not a specific status name, so custom workflows work.
- Follow-ups have no due dates or reminders in this feature.
- The candidate list uses records Landfall already holds. Free-text extraction from chat is out of scope, because it would need a model or guesswork.

## Out of Scope

- Linear, Asana, ServiceNow and monday.com adapters (#2032).
- Changing a Jira issue after creation: closing, commenting, reassigning.
- Jira webhooks; polling is used instead.
- A ticket-context read plugin for agents (the #2033 mention is undefined).
- Org-wide follow-up dashboards and reminders.
