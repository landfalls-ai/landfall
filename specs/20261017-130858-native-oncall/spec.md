# Feature Specification: Native On-Call (Schedules and Escalation Policies)

**Feature Branch**: `20261017-130858-native-oncall`
**Created**: 2026-10-17
**Status**: Implemented (PR pending) <!-- Draft → Planned → Implemented (PR #N) → Superseded by <spec>. Update this
line when the feature merges; a spec left at Draft after shipping is worse than no status at all,
because it reads as unbuilt work. See specs/README.md. -->
**Input**: Operator decision 2026-10-17: "we can implement on call". This resolves epic #202's decision gate (story #232: build) and answers PRODUCT_PLAN §12's open "build vs. buy for paging" question for on-call scheduling.

## Context

Landfall can already page, take acknowledgements, escalate on silence, warn about and record shift handoffs, and send the incoming responder a catch-up. **Every one of those reads who is on call from PagerDuty.** An organization without PagerDuty has no on-call at all. Opsgenie stops being sold and supported in April 2027, and Grafana OnCall's open-source edition was archived in 2026, so teams leaving those tools need somewhere to go.

**This feature lets an organization run on-call inside Landfall itself**: its own schedules, and its own escalation policies that say who is paged next and when. Everything already built on top (paging, ack, escalation timer, handoff warnings, handoff brief) then works against Landfall's own schedules, unchanged.

**What exists today**, verified against `dev` at f93539c1:
- **The on-call source.** A per-organization on-call source port (`OnCallProvider`) with PagerDuty and in-memory implementations.
- **The escalation chain.** It comes from the provider's policy, or from the org's fallback list with one org-wide timeout.
- **Sweeps.** A 60-second escalation sweep and a 10-minute handoff sweep, both driven by the timeline.
- **Delivery and acks.** Slack DM and email delivery through the comms gate, and one-click acks.

**What this slice deliberately leaves out** (later slices):
- routing rules that page automatically from an alert, which need a constitution decision first;
- SMS, voice and push delivery, which need a telephony vendor;
- teams;
- round-robin steps;
- Slack cover requests;
- calendar export;
- the Opsgenie importer (spike #234);
- on-call analytics.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Build an on-call schedule (Priority: P1)

An admin creates a schedule named "Platform primary" in a time zone, for example Europe/London. They add a layer: weekly shifts, handing off Mondays at 09:00, with four engineers in order. They see who is on call now, who is next, and the shifts for the next two weeks. Optionally they add a second layer that covers only weekdays 09:00 to 17:00 with a different group. Where layers overlap, the layer with higher precedence wins.

**Why this priority**: No schedule, no native on-call. This is the core of the feature.

**Independent Test**: Create a schedule with one weekly layer of three members in a non-UTC zone. The "now" and "next" answers and the two-week list must match a hand calculation, including across a daylight-saving change.

**Acceptance Scenarios**:

1. **Given** a schedule with one weekly layer starting on a past Monday 09:00 in Europe/London with members A, B and C, **When** an admin views it, **Then** it shows who is on call now, when that shift ends, who is next, and the shifts for the next 14 days.
2. **Given** a layer restricted to weekdays 09:00 to 17:00, **When** it is Saturday, **Then** that layer contributes nobody, and the next layer down (or nobody) is on call.
3. **Given** two layers that both cover a moment, **Then** the layer with higher precedence decides who is on call. Admins can reorder layers.
4. **Given** a daylight-saving change during a shift, **Then** handoffs still happen at the configured local time.
5. **Given** a schedule with nobody covering a moment, **Then** the schedule shows a visible gap for that time. It is never a silent nobody.
6. **Given** a member leaves the organization, **Then** their shifts are flagged as needing reassignment, and the schedule shows the gap until fixed.

---

### User Story 2 - Override a shift (Priority: P1)

An engineer cannot cover Thursday night. A teammate, or an admin, adds an override: "Sam covers Thursday 18:00 to Friday 09:00". The schedule shows Sam for that window, and everything that reads the schedule (paging, escalation, handoff warnings) sees Sam.

**Why this priority**: Schedules without overrides do not survive a real week. Part of the minimum.

**Independent Test**: Add an override on a future window, and confirm "who is on call" at a moment inside it returns the override person. Remove it, and confirm it returns the layer person again.

**Acceptance Scenarios**:

1. **Given** a member, **When** they add an override naming themselves for a window, **Then** it is saved and takes precedence over every layer in that window.
2. **Given** an admin, **When** they add an override naming any member, **Then** it is saved. A non-admin cannot assign someone else.
3. **Given** an override, **When** its creator or an admin removes it, **Then** the layer schedule applies again.
4. Every schedule, layer and override change is recorded with who made it and when.

---

### User Story 3 - Escalation policy (Priority: P2)

An admin builds the "Platform" escalation policy:
- **Step 1**: page whoever is on call on "Platform primary"; wait 5 minutes for an ack.
- **Step 2**: page "Platform secondary" and the engineering manager; wait 10 minutes.
- **Repeat**: go through the whole policy twice more if nobody acks.

The existing escalation timer follows these steps, using each step's own wait time.

**Why this priority**: Paging the right person at the right time is the point of on-call. It depends on US1.

**Independent Test**: With a two-step native policy (the first step a schedule, the second a named user, timeouts 5 and 10 minutes, repeat 1) and an unacked page, step 2 is paged after 5 minutes. After a further 10 minutes the policy starts again once. After that, the chain is reported exhausted.

**Acceptance Scenarios**:

1. **Given** a policy step targeting a schedule, **When** the step fires, **Then** whoever that schedule says is on call at that moment is paged.
2. **Given** a step targeting one or more named members and schedules, **Then** all of them are paged together.
3. **Given** a step whose schedule has nobody on call, **Then** the step is skipped, the skip is recorded visibly, and escalation moves on.
4. **Given** each step's own wait time, **Then** escalation to the next step happens after that step's wait, not after an org-wide default.
5. **Given** a repeat count, **Then** the whole policy runs that many extra times before the chain is reported exhausted.
6. **Given** an acknowledgement at any point, **Then** escalation stops, exactly as today.

---

### User Story 4 - Use Landfall as the organization's on-call source (Priority: P2)

An admin switches the organization's on-call source to Landfall and picks a default escalation policy. From then on, every surface that reads on-call uses Landfall's schedules and policies instead of PagerDuty's: the war room's on-call panel, paging, the escalation timer, handoff warnings, and the handoff brief. An organization still on PagerDuty sees no change.

**Why this priority**: Without the switch, the schedules are just a page. Ranked with US3 because together they make the feature usable end to end.

**Independent Test**: In an org with a native schedule and policy selected as the source, open an incident, page on-call, and let a shift end. The page goes to the native on-call person. The room shows the handoff, and the incoming person gets the handoff brief.

**Acceptance Scenarios**:

1. **Given** an organization that selects Landfall as its on-call source and a default policy, **When** an incident's on-call is resolved, **Then** the responders come from that policy's first step.
2. **Given** a native shift ends during an open incident, **Then** a handoff is recorded and the handoff brief goes to the incoming person, as with PagerDuty.
3. **Given** an organization connected to PagerDuty that has not selected Landfall, **Then** behaviour is unchanged.
4. **Given** an organization that selects Landfall but has no default policy, **Then** the admin is told it is incomplete, and on-call reads report "not configured" rather than silently returning nobody.
5. Selecting the source is an admin-only, recorded action.

---

### Edge Cases

- **Time zones and daylight saving.** Every schedule has one IANA time zone. Shift boundaries, handoff times and restriction windows are local to it. Handoffs on DST days keep their local time.
- **Overlapping overrides.** The most recently created override wins for the overlapped window.
- **Layer start in the future.** The layer contributes nothing before its start, and nothing after its optional end.
- **Empty layer** (no members): it contributes nobody, and the gap shows.
- **Very long horizons.** Shift lists are computed for a bounded window, up to 90 days ahead per request.
- **A schedule or policy in use by a policy or the org default.** It cannot be deleted. It can be archived only after nothing references it.
- **Concurrent edits.** The last write wins, and every change is in the audit history.
- **Paging copy** never shows internal identifiers. People are shown by display name.
- **Source switched during an open incident.** Escalation starts a fresh chain from the new source at step 1, and the existing on-call list stands until it is re-resolved.
- **Automatic escalation needs re-approval after policy changes.** Editing the default policy, or switching the source, invalidates the admin's standing approval for automatic escalation pages. The room records each refused escalation until an admin re-grants it from the On-call tab, which always shows whether automatic escalation is currently approved.
- **One-person rotation.** A shift ending and starting with the same person is recorded as a handoff, as with PagerDuty today. No brief is sent for it.

## Requirements *(mandatory)*

### Functional Requirements

**Schedules (US1, US2)**

- **FR-001**: Admins MUST be able to create, edit, archive and list schedules, each with a name and an IANA time zone.
- **FR-002**: A schedule MUST have one or more ordered layers. Each layer has:
  - a start;
  - an optional end;
  - a shift length (daily, weekly, or a custom number of hours);
  - a handoff time of day in the schedule's zone;
  - an ordered member list, rotating one shift each in order;
  - optional restriction windows (days of week plus a local time range) outside which the layer covers nobody.
- **FR-003**: Who is on call at any moment MUST be computed as: an override covering that moment if one exists, else the highest-precedence layer covering it, else nobody (a gap).
- **FR-004**: The system MUST show, for any schedule: now, the current shift end, next, and a list of shifts and gaps for a requested window (up to 90 days).
- **FR-005**: Members MUST be able to add and remove overrides naming themselves. Admins MUST be able to add and remove overrides for any member.
- **FR-006**: Schedule members MUST be organization members. A member who leaves is flagged in every schedule that names them.
- **FR-007**: Every schedule, layer, override, policy and source change MUST be recorded in the audit log with actor and time.

**Escalation policies (US3)**

- **FR-008**: Admins MUST be able to create, edit, archive and list escalation policies. A policy has 1 to 10 ordered steps and a repeat count from 0 to 5.
- **FR-009**: A step MUST have one or more targets, each a schedule or a member (up to 10 per step), and an ack wait between 1 and 60 minutes. All targets of a step are paged together.
- **FR-010**: The existing escalation timer MUST use each step's own wait. It MUST skip a step that resolves to nobody, recording the skip. It MUST honour the repeat count before reporting the chain exhausted.

**Source selection (US4)**

- **FR-011**: Admins MUST be able to select Landfall as the organization's on-call source and choose a default escalation policy, and to switch back.
- **FR-012**: When Landfall is the source, every existing on-call surface MUST read Landfall's schedules and policies, with no other behaviour change:
  - the room's on-call view;
  - paging;
  - acknowledgement;
  - the escalation timer;
  - handoff warnings and records;
  - the handoff brief.
- **FR-013**: Organizations that do not select Landfall MUST see no change.
- **FR-013a**: When Landfall is the source, escalation MUST follow the default policy's steps. Category routing, where configured, still takes precedence, and the org fallback list applies only when no policy is usable. Step 1's people are paged once, at the start of the round, not again by the timer.
- **FR-013b**: The On-call tab MUST show whether automatic escalation is approved, and MUST let an admin grant or revoke it.
- **FR-014**: All on-call data MUST be confined to its organization.

**Product rules**

- **FR-015**: Native on-call MUST NOT introduce automatic paging from alerts, or any new delivery channel. Pages keep going through the existing approval rules.
- **FR-016**: A docs-site guide MUST explain schedules, layers, overrides, policies and switching the source.

### Key Entities

- **Schedule**: name, time zone, ordered layers, overrides, archived flag.
- **Layer**: start, optional end, shift length, handoff time, ordered members, restriction windows, precedence.
- **Override**: schedule, member, start, end, created by.
- **Escalation policy**: name, ordered steps (targets plus ack wait), repeat count, archived flag.
- **On-call source setting**: per organization, `pagerduty` (derived from connections, as today) or `landfall`, plus the default policy.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An admin can create a weekly rotation for four people and see who is on call now in under 3 minutes.
- **SC-002**: "Who is on call" answers match a hand-computed reference for every tested case, including DST transitions in at least three time zones and restriction windows.
- **SC-003**: With Landfall selected, paging, escalation, handoff recording and the handoff brief all work against a native schedule end to end, with zero changes to their user-visible behaviour.
- **SC-004**: An org on PagerDuty sees byte-identical on-call reads before and after this feature.
- **SC-005**: No on-call data from one organization is ever visible to another, in testing.

## Assumptions

- Schedule members are org members, identified by their Landfall user. Delivery uses their existing reachable channel (Slack DM matched by email, otherwise email).
- Admin means the organization's existing admin role. "Member may override themselves" uses the existing member role.
- On-call stays free. No entitlement gating is added, because billing work is frozen by operator directive.
- There is no per-user time zone in this slice. Times are shown in the schedule's zone, with the viewer's browser zone alongside.
- Restriction windows are expressed in the schedule's zone.

## Out of Scope

Routing rules and automatic paging, SMS, voice, push, per-user notification preferences, teams, round-robin steps, Slack cover requests, calendar export, the Opsgenie and PagerDuty schedule importers, on-call analytics and fatigue, and support hours.
