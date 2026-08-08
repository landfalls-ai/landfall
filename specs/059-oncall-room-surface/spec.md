# Feature Specification: On-call room surface — now / next / handoff warning

**Feature Branch**: `059-oncall-room-surface`
**Created**: 2026-08-08
**Status**: Draft
**Input**: User description: "Room surface: on-call now / next / handoff-during-incident warning" (GitHub issue landfalls-ai/landfall#213, part of Epic #193 "P0-3 · On-call context in the room — schedules & handoff awareness")

## User Scenarios & Testing *(mandatory)*

### User Story 1 - See who is on call right now and who is next (Priority: P1)

As a responder working an open incident, I want to see, inside the war room
itself, who is currently on call for the affected service and who takes over
next — by name, not by an internal id — so I don't have to leave the room and
go check PagerDuty to know who else might need to be pulled in.

**Why this priority**: This is the epic's core promise ("who's next?" answered
without leaving the room) and the load-bearing read every other story in this
feature builds on. Without it there is nothing to show a handoff warning
against.

**Independent Test**: Open an incident linked to a service with a configured
on-call schedule that has both an active shift and a scheduled next shift.
Confirm the room shows the current on-call responder's name/initials and the
next responder's name/initials, with no raw PagerDuty id or Landfall user id
visible anywhere in that surface.

**Acceptance Scenarios**:

1. **Given** an open incident linked to a service with an active on-call shift
   and a scheduled next shift, **When** a member views the room, **Then** the
   room shows the current on-call responder's display name/initials and the
   next responder's display name/initials (never a raw PagerDuty id or a raw
   Landfall user id — feature-024 identity rules).
2. **Given** an open incident whose service has no on-call coverage right now
   (a scheduling gap), **When** a member views the room, **Then** the room
   shows an honest "no one currently on call" state rather than a blank
   section or a fabricated name.
3. **Given** an incident whose service has no PagerDuty schedule configured at
   all (or no PagerDuty connection for the tenant), **When** a member views
   the room, **Then** the on-call surface shows an honest "on-call information
   unavailable" state — never a stale or guessed responder — and every other
   part of the room continues to work normally.
4. **Given** the on-call resolution changes between two views (a shift
   rotates, or the schedule is re-resolved), **When** a member reloads or the
   room receives a realtime refresh, **Then** the displayed current/next
   responders update to the latest resolution — never showing two
   contradictory resolutions at once.

---

### User Story 2 - Get warned before the primary hands off mid-incident (Priority: P1)

As a responder in an open incident, I want a visible warning when the current
on-call primary is about to hand off to the next shift while the incident is
still open, so the team can loop in the incoming primary (or extend the
outgoing one) before context is lost at the handoff moment.

**Why this priority**: Equal priority to Story 1 — this is the epic's
headline scenario ("primary hands off in 40 minutes") and the reason this
story exists on top of the already-planned adapter reads (#212). Without the
warning, Story 1's static now/next display still leaves the actual handoff
moment as a silent surprise.

**Independent Test**: Open an incident whose linked schedule has an active
shift ending within the warning window and a next shift already scheduled to
start at that boundary. Confirm the room shows a "primary hands off in NN
minutes" warning while the incident stays open, and confirm that when the
shift boundary is actually crossed, a room event records the handoff.

**Acceptance Scenarios**:

1. **Given** an open incident whose linked schedule's active shift ends within
   the configured warning window, **When** a member views the room, **Then**
   the room shows a "primary hands off in NN minutes" warning naming the
   outgoing and incoming primary by display name.
2. **Given** an open incident whose linked schedule's active shift does NOT
   end within the warning window, **When** a member views the room, **Then**
   no handoff warning is shown (only the plain now/next display from Story
   1).
3. **Given** an open incident that is still open at the moment a shift
   boundary it was warned about is crossed, **When** the boundary passes,
   **Then** a room event recording the handoff (outgoing primary, incoming
   primary, service/schedule reference, timestamp) is appended to the
   incident timeline exactly once, even if multiple members are viewing the
   room or multiple replicas observe the same crossing.
4. **Given** an incident that has already been closed/resolved, **When** a
   shift boundary for its (formerly) linked schedule passes, **Then** no
   handoff warning is shown and no handoff room event is appended for that
   incident — the warning is explicitly scoped to incidents that are still
   open (spec Assumptions).

---

### User Story 3 - On-call facts appear in the manager brief (Priority: P2)

As a manager reviewing the incident brief, I want the same current/next
on-call facts the room shows to appear in the brief as recorded facts, so the
brief answers "who's on it right now" without me having to open the war room.

**Why this priority**: Extends an already-shipped surface (feature 042's
manager brief) with data Story 1 already resolves — genuinely valuable, but
strictly additive on top of Stories 1–2 and not required for the room itself
to be useful, so it can ship after the room surface without blocking it.

**Independent Test**: Generate a manager brief for an incident with a
resolved on-call schedule and confirm the current/next on-call names appear
in the brief under the recorded-fact category (not as a working theory), and
that a brief for an incident with no schedule resolution shows the existing
"on-call unknown" unknown rather than a fabricated fact.

**Acceptance Scenarios**:

1. **Given** an incident with a successfully resolved current/next on-call
   schedule, **When** the manager brief is generated, **Then** the brief
   includes the current on-call responder's display name as a recorded fact
   (feature 042's `recordedFact()` category, never a working theory).
2. **Given** an incident whose schedule resolution failed or is unavailable,
   **When** the manager brief is generated, **Then** the brief's existing
   on-call-related unknown is shown and no on-call fact is fabricated.

### Edge Cases

- What happens when PagerDuty reports more than one simultaneous current-shift
  responder (an override stacked on the base schedule)? The room shows all of
  them, consistent with how the existing `oncall.resolved` roster already
  handles multiple simultaneous responders (feature 028) — never picks one
  arbitrarily.
- What happens when the schedule read itself fails (credential error,
  transport error, PagerDuty outage) rather than returning "no coverage"? The
  room shows the same honest "on-call information unavailable" state as an
  unconfigured schedule (Story 1, Scenario 3) — a failure is never
  indistinguishable from "nobody is configured to be on call" in the
  underlying event's outcome field, but both render the same non-alarming,
  non-fabricated placeholder to the viewer, consistent with `libs/oncall`'s
  existing `lookup-failed` vs `no-oncall` distinction being preserved
  underneath even where the room surface's copy is intentionally similar.
- What happens when a member views the room for an incident with no service
  linked to a PagerDuty schedule at all? The on-call surface does not appear
  as broken — it shows the same "unavailable" state as Story 1 Scenario 3
  (spec Assumptions: linking is out of this feature's scope).
- What happens if the incident closes between the warning being shown and the
  shift boundary being crossed? No handoff event is appended (Story 2,
  Scenario 4) — closing an incident stops new on-call room events for it.
- What happens if two members view the room in the same minute the shift
  boundary crosses? Both see the same warning-then-handoff transition; only
  one handoff room event is ever appended for that boundary (Story 2,
  Scenario 3 — idempotent across viewers and replicas).
- What happens to a handoff warning already shown once the boundary is
  crossed and the handoff event is appended? The warning is replaced by the
  post-handoff now/next display (Story 1) reflecting the new current primary.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The room MUST show the current on-call responder(s) and the
  next on-call responder(s) for the incident's linked service, identified by
  display name/initials only (feature-024 identity rules — never a raw
  PagerDuty id or a raw Landfall user id).
- **FR-002**: The room MUST show an honest "no one currently on call" state
  when the schedule reports a coverage gap, and an honest "on-call
  information unavailable" state when no schedule is configured/linked or the
  underlying read fails — the room MUST NOT show a blank section or a
  fabricated responder in either case (mirrors `libs/oncall`'s existing
  honesty guarantee from feature 028).
- **FR-003**: The room MUST show a "primary hands off in NN minutes" warning
  when the linked schedule's active shift is due to end within a configured
  warning window AND the incident is currently open; the warning MUST name
  both the outgoing and incoming primary by display name.
- **FR-004**: The system MUST append exactly one incident-timeline event
  recording a handoff (outgoing primary, incoming primary, schedule
  reference, timestamp) at the moment a warned-about shift boundary is
  crossed for an incident that is still open — and MUST NOT append a second
  event for the same boundary crossing regardless of how many members are
  viewing the room or which replica observes the crossing first (Principle
  III/IV: stateless, event-sourced, idempotent).
- **FR-005**: The system MUST NOT append a handoff event for a shift boundary
  belonging to an incident that has already closed/resolved by the time the
  boundary is crossed.
- **FR-006**: The on-call now/next/handoff resolution MUST be derived from
  the PagerDuty schedule read (story #212/`readSchedules`) through the
  existing fail-closed, tenant-scoped credential path (feature 041) — the
  same posture `OnCallService.resolveOnCall` already uses for the existing
  on-call roster read.
- **FR-007**: The same current/next on-call facts the room shows MUST be
  exposed to the manager brief (feature 042) as recorded facts
  (`recordedFact()` category) when a resolution is available, and MUST NOT
  appear in the brief (falling back to the existing on-call unknown) when no
  resolution is available.
- **FR-008**: The on-call room surface MUST NOT block or degrade any other
  part of the war room when the schedule read is unavailable — it degrades
  independently to its own "unavailable" state (FR-002).
- **FR-009**: A handoff room event's payload MUST record which schedule
  produced it and MUST be traceable back to the PagerDuty read that informed
  it (Principle IV — audit provenance), consistent with how `oncall.resolved`
  already records its query/provenance.
- **FR-010**: The warning window (how many minutes ahead of a handoff the
  warning appears) MUST be configurable per organization, defaulting to a
  reasonable value (spec Assumptions) rather than hardcoded per incident.

### Key Entities

- **On-call schedule resolution**: The current + next on-call responder(s)
  for an incident's linked schedule(s), plus each shift's start/end
  timestamps — projected from the PagerDuty schedule read (#212) the same way
  the existing on-call roster is projected from `readOnCall` (feature 028).
  Honest `no-coverage`/`unavailable` outcomes are first-class, never omitted.
- **Handoff event**: An immutable, incident-timeline-scoped record that a
  shift boundary was crossed while the incident was open, naming the
  outgoing and incoming primary and the schedule it came from.
- **On-call room widget/surface**: The room-visible presentation of the
  above two entities — current/next names, the honest unavailable/no-coverage
  states, and the handoff warning, updating as the underlying resolution or
  incident state changes.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A responder can identify the current and next on-call person
  for an open incident without leaving the war room, in every state
  (resolved, no-coverage, unavailable) with zero blank or unexplained
  sections.
- **SC-002**: 100% of on-call names shown in the room are display
  names/initials — zero raw PagerDuty ids or raw Landfall user ids appear
  anywhere in the on-call surface (feature-024 conformance, structurally
  testable).
- **SC-003**: When a shift boundary falls inside an open incident's warning
  window, a handoff warning is visible before the boundary is crossed, and
  exactly one handoff room event exists on the timeline after the boundary
  passes — verified under concurrent/multi-replica observation.
- **SC-004**: An incident with no PagerDuty schedule configured, or whose
  schedule read fails, shows the room's honest "unavailable" state 100% of
  the time — never a stale, guessed, or silently-missing on-call section.
- **SC-005**: A manager brief for an incident with a resolved schedule
  includes the current/next on-call facts as recorded facts; a brief for an
  incident without one shows the existing on-call unknown — both
  deterministically, with no model-generated on-call content.

## Assumptions

- **Service→schedule linkage reuses the existing pattern**: like the existing
  `OnCallService.resolveOnCall`/`POST .../oncall/resolve` endpoint, this
  feature accepts explicit PagerDuty schedule id(s) associated with the
  incident's affected service as input rather than inventing a new
  incident→service→schedule mapping mechanism; establishing that mapping
  automatically (e.g., from the triggering alert) is out of scope for this
  story.
- **Default warning window**: 30 minutes, configurable per organization
  (FR-010) — no acceptance criterion or epic text specifies an exact default,
  so this follows the epic's own example ("hands off in 40 minutes") order of
  magnitude while leaving room for a shorter or longer window per org.
- **"Open" incident** reuses the existing incident status projection
  (`status !== 'resolved' && status !== 'closed'`) that `OnCallService`
  already uses internally (`isOpen()`), for consistency with the rest of the
  on-call feature set.
- **Handoff detection is sweep-based, not a live timer**: consistent with
  this codebase's existing pattern for time-boundary detection under
  multi-replica statelessness (Principle III — e.g. the escalation-timer
  story #210's sweep design), the handoff crossing is detected by a periodic,
  idempotent check against the timeline and the current schedule resolution
  rather than an in-memory per-incident timer, so a restart or a different
  replica handling the check produces the same outcome.
- **This feature depends on story #212** (`readSchedules` on
  `PagerDutyIntegrationAdapter`, already spec'd at
  `specs/058-pd-schedules-escalation/`) for the underlying PagerDuty read;
  until #212 lands, this feature's schedule-resolution tasks are blocked on
  it landing first (mirrors how story #210's spec already documents the same
  dependency on #212).
- **Escalation-policy resolution (the other half of #212) is out of scope
  here** — this story only consumes `readSchedules`, not
  `readEscalationPolicy`; the latter is story #210's concern.
