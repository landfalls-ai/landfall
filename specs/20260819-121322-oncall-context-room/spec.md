# Feature Specification: On-Call Context In The Room — Schedules & Handoff Awareness

**Feature Branch**: `20260819-121322-oncall-context-room`
**Created**: 2026-08-19
**Status**: Draft
**Input**: User description: "On-call context in the room — schedules & handoff awareness (GitHub epic #193, stories #212 + #213). Extend the PagerDuty adapter beyond GET /oncalls with read-only GET /schedules and GET /escalation_policies. Surface current/next on-call and a shift-hands-off-during-incident warning in the war room, with a durable timeline event when a handoff actually occurs. Feed the same facts into the manager brief as recorded facts (feature 042 pattern)."

## Clarifications

### Session 2026-08-19

This feature is being executed autonomously end-to-end (operator directive: run specify→clarify→plan→tasks→analyze→implement→PR without pausing for interactive confirmation). The ambiguity scan below was performed and resolved by the implementing agent rather than an interactive stakeholder Q&A; both questions were genuinely open (no existing spec/code answers them) but low-risk to decide unilaterally with a documented, conservative default.

- Q: The `Organization.onCallHandoffWarningMinutes` column already exists (unimplemented prior work) and is nullable. Is adding an org-admin settings UI to set this value in scope for this feature? → A: Out of scope. This feature reads the column with a fixed default (30 minutes) when unset; a settings UI to let an admin change it is a separate, later concern — keeps this feature's scope to "read PagerDuty + surface it," matching the epic's own "Effort: S" sizing.
- Q: When an incident's service resolves to more than one PagerDuty schedule (a multi-level escalation policy where more than one level is itself schedule-backed), does the room show one merged current/next or a per-schedule breakdown? → A: One merged picture, consistent with the existing `GET /oncalls` behavior (`pagerduty-adapter.ts`'s `readOnCall` already de-dupes by user across every returned on-call, keeping the most senior role per person). "Current" is the de-duped responder set from the earliest escalation level; "next"/handoff-warning is the earliest upcoming shift boundary across whichever schedules feed that level — the single most time-urgent fact, not an exhaustive per-schedule list.

### Session 2026-08-19 (post-plan, senior design review)

The mandatory senior design review (constitution v1.3.0) found that the plan as first drafted had no reachable path to any of this feature's surfaces at all: there is no incident→service→escalation-policy mapping anywhere in the platform today (verified against live source — `model Incident` has no service field, and the existing `resolveOnCall` read has no real caller). This is a genuine design fork the review correctly refused to close unilaterally; it is closed here, autonomously, per the operator's standing authorization for this pipeline to run specify→...→PR without an interactive pause.

- Q: Given there is no incident→service mapping, how does this feature's room/brief surfaces get an escalation-policy id to resolve against at all? → A: An org-level default. Add one optional field, `escalationPolicyIds`, to the existing PagerDuty integration's connection config (`configSchema`) — an admin sets it once per org, and every open incident in that org uses it, rather than the (structurally more correct but out-of-scope-for-this-epic's-sizing) alternative of threading PagerDuty's own service id through the incident-trigger pipeline. See plan.md's "CLOSED DECISION" section for the full reasoning and the accepted documentation trade-off (FR-012/FR-013 below).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - See who is on call, and who is next, without leaving the room (Priority: P1)

A responder working an open incident wants to know, without switching to PagerDuty, who is currently on call for the affected service and who takes over next, so they know who else to loop in and whether the person they are talking to is about to be relieved.

**Why this priority**: This is the whole premise of the epic ("the room cannot answer who's next") and requires the least new machinery — it only needs the two new read-only PagerDuty calls plus a straightforward room view. Every later story depends on this data existing.

**Independent Test**: With a PagerDuty-configured org and an open incident linked to a service with a schedule, open the incident room and confirm current-on-call and next-on-call (with the next shift's start time) are shown, sourced from a live `GET /schedules` lookup, with names/initials rendered per the feature-024 identity rules (never a raw PagerDuty user id).

**Acceptance Scenarios**:

1. **Given** an open incident linked to a service whose escalation policy resolves to a PagerDuty schedule with current coverage, **When** a responder opens the incident room, **Then** the room shows the current on-call responder's name and the next responder's name with the next shift's start time.
2. **Given** a service whose schedule currently has no one rostered (a gap), **When** the room loads on-call context, **Then** the room honestly shows "no one currently on call" rather than omitting the section or fabricating a responder.
3. **Given** PagerDuty is not configured for the org, or the org has not set a default escalation policy, **When** the room loads, **Then** the on-call context section is omitted (not shown as an error), consistent with how other optional integration surfaces already degrade.

---

### User Story 2 - Get warned before the on-call person changes mid-incident (Priority: P2)

A responder wants to be warned that the primary on-call is about to hand off to someone else while the incident is still open, so the handoff doesn't silently drop context, and wants a durable record in the room's timeline when the handoff actually happens.

**Why this priority**: This is the specific "classic context-loss moment" the epic calls out. It depends on Story 1's schedule data already being resolved, so it is sequenced after it, but it is the differentiated, uniquely-in-the-room value (PagerDuty itself doesn't warn you a shift is about to change while you're mid-incident with someone).

**Independent Test**: With an open incident and a schedule whose next shift boundary falls within a configurable warning window of "now", confirm the room shows a "primary hands off in NN minutes" warning; advance past the boundary while the incident is still open and confirm a room timeline event records the handoff (outgoing/incoming names, when it happened) exactly once.

**Acceptance Scenarios**:

1. **Given** an open incident and a schedule whose current shift ends within the org's configured handoff-warning window (default if unset), **When** the room loads on-call context, **Then** a "primary hands off in NN minutes" warning is shown naming the outgoing and incoming responder.
2. **Given** the shift boundary computed in Scenario 1 passes while the incident is still open, **When** the system next re-checks the schedule, **Then** exactly one durable, room-visible timeline event is appended recording the handoff (never duplicated on a repeated check, never fabricated if the schedule lookup fails).
3. **Given** the incident is resolved/closed before the shift boundary is reached, **When** the shift later changes, **Then** no handoff event is appended for that incident (the warning and the recorded handoff are both scoped to *incidents open at the time*).

---

### User Story 3 - See on-call facts in the manager brief (Priority: P3)

A manager reading the deterministic incident brief (feature 042) wants the same current/next on-call and handoff facts available there, as a recorded fact rather than a model-written summary, so the brief stays trustworthy and doesn't need a separate on-call lookup.

**Why this priority**: Pure consumption of Story 1/2's already-resolved facts through an existing, well-established mechanism (feature 042's allow-list `BriefInput`/`recordedFact`) — additive and lowest-risk, so it is sequenced last.

**Independent Test**: Request the manager brief for an incident that has resolved on-call/schedule data; confirm the brief's on-call section renders the same current/next/handoff facts already shown in the room, via the `recordedFact()` path (never phrased by a model), and confirm a brief for an incident with no such data renders byte-identical to today's brief (no empty/broken section).

**Acceptance Scenarios**:

1. **Given** an incident with a resolved current/next on-call schedule lookup, **When** the manager brief is generated, **Then** it includes a recorded-fact on-call section naming the current and next responder and, if applicable, the handoff warning/record.
2. **Given** an incident with no schedule data available (PagerDuty not configured, or the org has no default escalation policy set), **When** the manager brief is generated, **Then** it renders exactly as it did before this feature — no empty heading, no placeholder text.

### Edge Cases

- A schedule spans a time zone / DST boundary: shift start/end times are compared and rendered consistently (UTC, matching the rest of the room's convention) rather than trusting a naive local-time diff.
- The PagerDuty API call for schedules or escalation policies fails or times out: the room and brief show an honest "lookup failed" state (mirroring the existing `lookup-failed` outcome already used for `GET /oncalls`), never a stale or fabricated roster.
- An escalation policy has multiple levels with multiple people at the same level: all named responders at the earliest level are treated as "primary" for room-surface purposes, matching the existing `GET /oncalls` role-mapping convention.
- Two incidents are open concurrently against the same service: the handoff-during-incident check and the resulting timeline event are computed and recorded independently per incident (an incident's timeline is its own source of truth).
- A shift changes and changes back within the same short window (a fast override): the handoff record still captures each boundary crossing that occurred while the incident was open, since the incident timeline is an append-only log of what was actually true at each check, not a single current-state snapshot.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST read PagerDuty schedules (`GET /schedules`, filterable by a time horizon) through the same fail-closed, org-scoped credential path already used for the existing on-call read, and MUST NOT ever write to PagerDuty.
- **FR-002**: The system MUST read PagerDuty escalation policies (`GET /escalation_policies`) through the same fail-closed credential path, resolving policy levels to named responders, and MUST NOT ever write to PagerDuty.
- **FR-003**: For an open incident in an org with a default escalation policy configured (there is no per-incident/per-service mapping in the platform today — FR-012 below is how an org supplies this), the system MUST resolve the current on-call responder(s) and the next scheduled responder(s), each with the shift's start/end time, from that escalation policy / schedule.
- **FR-004**: The war-room UI MUST display the current and next on-call responder for the org's configured default escalation policy, using existing display-name/initials rules (never a raw PagerDuty id).
- **FR-005**: When a resolved schedule's next shift boundary falls within the org's configured handoff-warning window of "now" (reading the existing `onCallHandoffWarningMinutes` org setting, falling back to a fixed 30-minute default when unset — no new settings UI is introduced by this feature), the room MUST show a "primary hands off in NN minutes" warning naming the outgoing and incoming responder.
- **FR-006**: When a shift boundary actually passes while its incident is still open, the system MUST append exactly one durable, room-visible timeline event recording the handoff (outgoing responder, incoming responder, and when it occurred), idempotently — a repeated check for the same boundary MUST NOT append a duplicate.
- **FR-007**: A handoff MUST NOT be recorded for an incident that is no longer open at the time the boundary is reached.
- **FR-008**: When no PagerDuty on-call/schedule data is available for an incident (integration not configured, no default escalation policy set for the org, or a failed lookup), the on-call room section MUST be omitted or shown as an honest failure state — never a fabricated or stale roster.
- **FR-009**: The manager brief MUST expose the same current/next on-call and handoff facts as recorded facts (i.e. through the existing deterministic, allow-listed brief-assembly mechanism), never as free text composed by a model.
- **FR-010**: A manager brief for an incident with no resolved on-call/schedule data MUST render identically to a brief generated before this feature (no broken or empty section).
- **FR-011**: All new PagerDuty reads MUST be injectable/fakeable in tests the same way the existing `GET /oncalls` read is, so no test makes a real network call.
- **FR-012** *(added post-plan, senior design review, 2026-08-19 — closes the reachability gap)*: The PagerDuty integration's connection configuration MUST accept one new optional setting, an org-level default set of escalation policy id(s), so an org can make its own on-call context reachable without any per-incident/per-service mapping (which the platform does not have today). Unset MUST behave exactly like "PagerDuty not configured" for this feature's purposes (FR-008).
- **FR-013** *(added post-plan, senior design review, 2026-08-19)*: The PagerDuty integration's public docs-site setup guide MUST be updated to describe the new optional escalation-policy-id setting and where to find a policy's id in PagerDuty's own UI. **Recorded, honest gap**: this update is text-only for this pass — the constitution's stronger bar of an *annotated screenshot* for this one field is not met, because capturing it needs a live PagerDuty test-account browsing session this implementation pass does not have access to (every existing screenshot on that page is a real capture, and none is fabricated for this feature). Tracked as a follow-up, not silently dropped.

### Key Entities *(include if feature involves data)*

- **Schedule Resolution**: The result of one on-call-schedule lookup for a service/incident — current shift, next shift (each with responders and start/end time), or an honest "no coverage"/"lookup failed" outcome. Never omits a shift that exists; never invents one that doesn't.
- **Escalation Policy (resolved)**: A PagerDuty escalation policy's levels, each resolved to the named responder(s) currently assigned to it — read-only, feeds both the room/brief surface here and the separate escalation-chain mechanism already anticipating this data.
- **Handoff Warning**: A derived, non-persisted view — the outgoing and incoming responder for a shift boundary that falls inside an open incident's window, and how many minutes remain.
- **Handoff Record**: A durable, timeline-recorded fact that a shift boundary actually occurred while an incident was open — capturing outgoing/incoming responder identity (name + id) and when it happened, appended at most once per boundary.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A responder opening any incident room, in an org that has PagerDuty connected with a default escalation policy configured (FR-012), can see who is currently on call and who is next within the same page load that shows the rest of the incident context — no separate lookup, no manual API call, no tab switch. *(Revised post-plan, senior design review 2026-08-19 — resolved by closure (A) in plan.md's CLOSED DECISION section: the original wording implied a per-incident/per-service resolution the platform has no mechanism for; this wording matches what FR-012 actually delivers.)*
- **SC-002**: When a shift boundary falls inside an open incident's active window, a responder sees a handoff warning before the handoff occurs, with the correct outgoing/incoming names and a countdown accurate to the minute.
- **SC-003**: Every handoff that actually occurs during an open incident produces exactly one durable, visible room timeline event — zero duplicates, zero silently dropped handoffs, across repeated checks.
- **SC-004**: 100% of manager briefs generated for incidents with resolved on-call data include the same current/next/handoff facts shown in the room, with zero instances of the brief inventing a responder or time not present in the underlying schedule resolution.
- **SC-005**: Manager briefs for incidents without on-call data are byte-identical to their pre-feature output — this feature introduces zero regressions to the existing brief.

## Assumptions

- **CORRECTED (senior design review, 2026-08-19), then closed the same day:** there is no incident→service→escalation-policy mapping anywhere in the platform today. Verified against live source: `model Incident` has no service field; `resolveOnCall`'s `serviceRef` is a caller-supplied request-body string whose only caller is its own controller method; `apps/web` never calls it; and `IncidentTriggeredPayload` carries no PagerDuty service id even for a PagerDuty-opened incident (`entity.id` is a service *name*). This feature does not build that mapping (out of scope for the epic's "Effort: S" sizing — see plan.md's CLOSED DECISION section for the rejected alternative that would). Instead, "the service the open incident maps to" in this spec's earlier language now means: **the org's single default escalation policy** (FR-012), the same set for every open incident in that org, not a per-incident/per-service resolution.
- The org-level handoff-warning window is configurable per organization (a column for this already exists on the `Organization` model from prior, unimplemented work on this same epic) with a sensible fixed default (30 minutes) when unset.
- "Next on-call" means the next shift on the same schedule the current responder is on, not a prediction across an entire multi-schedule escalation policy's future levels.
- Handoff detection runs as part of the same periodic/on-demand schedule-resolution check the room's on-call section already needs to render — no new independent polling infrastructure is introduced beyond what's needed to notice a boundary has passed for an open incident.
- This feature is read-only end to end: nothing here creates, modifies, or acknowledges anything in PagerDuty, consistent with the adapter's existing "never writes" posture.
- Two overlapping prior specs already exist in this repository for parts of this scope (`specs/058-pd-schedules-escalation`, merged to `dev` as design docs only with no implementation, and `specs/059-oncall-room-surface`, an unmerged and now-stale branch of which two tasks already landed on `dev` directly: schedule/handoff types in `libs/oncall/src/types.ts`, and the `Organization.onCallHandoffWarningMinutes` column). This feature supersedes both as the actual implementation vehicle and builds on what has already landed rather than re-deriving it.
