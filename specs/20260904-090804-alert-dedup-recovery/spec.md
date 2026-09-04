# Feature Specification: Alert Dedup and Recovery for Datadog and CloudWatch Triggers

**Feature Branch**: `20260904-090804-alert-dedup-recovery`
**Created**: 2026-09-04
**Status**: Draft
**Input**: User description: "Alert dedup and recovery handling for Datadog and CloudWatch: a repeat notification for an alert that already has an open war room attaches to it instead of opening another; a recovery notification records the recovery on the open room instead of opening a new incident; archive the existing duplicates."

## Current State and Motivation

Landfall opens a war room from an alert through one public ingest endpoint that Datadog webhooks
and CloudWatch alarm forwarders both post to. Today that path knows one verb: **open**. Every
delivery becomes a new incident, whatever it says.

Two of the three alert sources already behave correctly. A repeat Alertmanager notification for a
still-firing group attaches to the group's open room (feature 20260824-otel-collector), and a
PagerDuty or Opsgenie follow-up (acknowledged, escalated, resolved) is appended to the linked room
rather than opening one. Datadog and CloudWatch never got that treatment, and the consequence is
visible on the operator's own organization: as of 2026-09-03 the Incidents page held over a hundred
open incidents titled "[core-api] Log volume above expected on dev", one per Datadog notification
over ten days, roughly half of them the monitor's own "back within the expected range" recovery
message. The overview reports 123 open incidents when the true number of distinct situations is a
handful. CloudWatch has the same shape: an alarm returning to OK opens a fresh incident at the
lowest severity.

Two causes, both fixable without a new integration:

1. **No identity.** The webhook payload Landfall documents for Datadog carries a title, a type, a
   priority, a body and tags, but nothing that identifies *which alert* it is about. CloudWatch's
   alarm JSON does carry a stable alarm identity, but the ingest path ignores it.
2. **No recovery verb.** A recovery notification is indistinguishable from a trigger on the ingest
   path, so it opens a room for an alert that has just stopped.

This feature gives Datadog and CloudWatch the same open-or-attach behavior Alertmanager has, records
a recovery on the open room the way PagerDuty records a resolution, and cleans up the backlog the
bug created. It does not decide for humans that a room is over: a recovery is recorded as a fact
on the timeline, and resolving the incident stays a human decision, exactly as it does for a
PagerDuty resolution today.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A repeated alert lands in the room that already exists (Priority: P1)

An on-call engineer is working a war room that a Datadog monitor opened. The monitor re-notifies
every few minutes while it stays in alert. Each repeat lands in the same room as a short timeline
note; the Incidents page keeps showing one incident for that situation.

**Why this priority**: it is the bug that filled the Incidents page and makes the overview counts
meaningless.

**Independent Test**: send the same Datadog webhook body three times; exactly one incident exists,
the second and third deliveries are recorded on its timeline as repeats, and the ingest response
says so.

**Acceptance Scenarios**:

1. **Given** no open incident for a Datadog alert, **When** its trigger notification arrives,
   **Then** an incident opens as today and the response identifies it as opened.
2. **Given** that incident is still open, **When** the same alert notifies again (re-notify or
   re-trigger), **Then** no new incident opens, the delivery is recorded on the existing room's
   timeline as a repeat notification, and the response names the existing incident as attached.
3. **Given** the incident was resolved or archived by a human, **When** the same alert triggers
   again later, **Then** a new incident opens (a resolved situation recurring is a new situation).
4. **Given** a Datadog webhook configured before this feature (payload without an alert id),
   **When** it notifies repeatedly, **Then** repeats still attach, using the monitor title and
   tags as the identity, for as long as the room stays open.
5. **Given** a CloudWatch alarm already in ALARM with an open room, **When** its forwarder
   delivers the alarm again (a second ALARM transition, or a replayed delivery), **Then** it
   attaches to the open room.
6. **Given** two deliveries for the same never-seen alert arrive within the same second, **When**
   both are processed, **Then** the open decision is taken one at a time per alert, a replayed
   delivery (same provider event id) never opens a second incident, and the remaining window
   between deciding to open and the new room becoming findable is recorded as a known residual
   race, the same one the Alertmanager and PagerDuty paths already document.

---

### User Story 2 - A recovery is recorded on the room, never opened as an incident (Priority: P1)

The monitor recovers. Landfall writes "alert recovered at 12:41" on the open room's timeline and
status page and leaves the room open for the responders to resolve. No new incident appears.

**Why this priority**: recovery messages were roughly half of the duplicates, and an incident that
says "everything is fine now" as its whole content is the most confusing kind.

**Independent Test**: open an incident from a trigger delivery, then send the recovery delivery;
no incident opens, the room's timeline shows a recovery entry, the room stays open, and the
Status page's live feed shows the recovery.

**Acceptance Scenarios**:

1. **Given** an open room for a Datadog alert, **When** the monitor's recovery notification
   arrives (the alert transition says recovered, or the alert type says success), **Then** the room
   gains a "recovered" timeline entry with the time and the provider's message, the room's status
   stays as it was, and the response identifies the delivery as recorded.
2. **Given** an open room for a CloudWatch alarm, **When** the alarm transitions to OK, **Then**
   the same happens with the alarm's reason text.
3. **Given** no open room for the alert, **When** a recovery arrives, **Then** nothing opens and the
   response says the delivery was ignored, with the reason.
4. **Given** a recovery has been recorded, **When** the alert triggers again while the room is
   still open, **Then** the re-trigger is recorded on the same room as a repeat (a flap stays one
   situation until a human resolves it).
5. **Given** the recovered room, **When** a responder opens the Status page or the war room,
   **Then** the recovery is visible in the live feed and the status line ("alert recovered 12:41,
   room still open").

---

### User Story 3 - The documented setup carries the alert identity (Priority: P2)

A customer following the Datadog setup page pastes a webhook payload that includes the alert id,
the alert transition and the event id, so attach and recovery work on identity rather than on the
title fallback; the CloudWatch page states that the alarm JSON already carries what is needed.

**Why this priority**: the fallback identity works but the documented payload should be the
reliable one, and the docs are part of the integration's definition of done.

**Independent Test**: the Datadog page's payload block contains the three new fields and explains
what each enables; the CloudWatch page states which alarm fields are the identity and that OK
transitions are recorded, not opened; the Integrations Architecture page describes open, attach
and recover for the ingest endpoint.

**Acceptance Scenarios**:

1. **Given** the Datadog integration page, **When** a reader reaches the webhook payload, **Then**
   the payload includes the alert id, the alert transition and the event id, and a short note says
   what happens when a payload lacks them.
2. **Given** the CloudWatch alerts page, **When** a reader reaches the forwarder, **Then** it says
   the alarm identity and the OK transition are read from the alarm JSON with no change to the
   forwarder.
3. **Given** the Integrations Architecture page, **When** a reader looks up triggering, **Then** it
   describes the three outcomes (opened, attached, recorded) and that resolution remains a human
   decision.

---

### User Story 4 - The backlog of duplicates is cleaned up once (Priority: P2)

On the operator's organization, the existing duplicate open incidents from the affected monitor
are archived with a stated reason, leaving the most recent one per situation open, so the
Incidents page and the overview counts reflect reality again.

**Why this priority**: shipping the fix does not close the hundred rooms it already produced.

**Independent Test**: after the cleanup, the organization's open count drops to the number of
distinct open situations; each archived room carries an archive entry whose reason says it was a
duplicate alert notification and names the incident it duplicated.

**Acceptance Scenarios**:

1. **Given** the operator organization's open incidents, **When** the cleanup runs, **Then** every
   open incident whose trigger identity matches an older or newer open incident for the same alert
   is archived except the most recent one, and each archive entry states the reason and the kept
   incident.
2. **Given** an open incident that is the only one for its alert, **When** the cleanup runs,
   **Then** it is untouched.
3. **Given** the cleanup ran, **When** it runs again, **Then** it archives nothing.

---

### Edge Cases

- A Datadog webhook whose payload has an alert id on some monitors and not on others: identity is
  the alert id when present, else the title-and-tags fallback; the two never collide because they
  are namespaced differently.
- A recovery whose room was opened before this feature shipped (no identity recorded on it): the
  title-and-tags fallback finds it, so the recovery still lands on the right room.
- A Datadog monitor with a multi-alert ("per group") configuration sends one notification per
  group; the identity includes the group so each group is its own situation.
- A CloudWatch INSUFFICIENT_DATA transition is neither a trigger nor a recovery: it is recorded on
  an open room if one exists and ignored otherwise; it never opens one.
- A replayed delivery (same event id) after the original was processed attaches or is ignored; it
  never opens twice.
- The organization's incident cap or an ingest-token revocation behaves as today; attach and
  recover never bypass the token check.
- The cleanup must never touch an incident a person or their companion has acted in (any
  timeline entry with a human or edge actor): such a room is a real investigation even if its
  alert was a duplicate; it is listed for a human instead of archived. An automatic agent run that
  started on its own from the duplicate alert is not human activity.

## Requirements *(mandatory)*

### Functional Requirements

**Identity**

- **FR-001**: Every Datadog and CloudWatch delivery MUST be normalized to an alert identity
  (which alert), a delivery identity (which notification), and a kind (trigger, repeat, recovery,
  or no-data), recorded on the incident's trigger entry the same way Alertmanager and PagerDuty
  record theirs.
- **FR-002**: For Datadog the alert identity MUST be the alert id when the payload carries one and
  otherwise the monitor title plus its sorted tags; the delivery identity MUST be the event id when
  present and otherwise a content hash of the delivery. For CloudWatch the alert identity MUST be
  the alarm's ARN (falling back to alarm name plus account and region) and the delivery identity
  the state-change time plus the new state.
- **FR-003**: Kind MUST be derived from the provider's own signals: Datadog's alert transition
  (triggered, re-triggered, recovered, no data) with the alert type (error, warning, success,
  info) as the fallback; CloudWatch's new state (ALARM, OK, INSUFFICIENT_DATA).

**Open, attach, record**

- **FR-004**: A trigger or repeat delivery MUST attach to an existing incident for the same alert
  identity when that incident is not resolved, closed or archived; otherwise it MUST open a new
  incident exactly as today (same seed entries, severity proposal, audit entry, and diagnosis
  auto-start rule).
- **FR-005**: An attached repeat MUST be recorded on the room's timeline as a repeat notification
  carrying the delivery identity, the provider's time and message; it MUST NOT append a second
  trigger entry or change the room's status or severity.
- **FR-006**: A recovery delivery MUST be recorded on the open room's timeline as a recovery entry
  carrying the provider's time and message, MUST NOT change the room's status, and MUST NOT open an
  incident when no open room exists (the response says ignored, with the reason).
- **FR-007**: The ingest response MUST state the outcome (opened, attached, recorded, ignored) and,
  when an incident is involved, its id and workspace link; opened answers 201, the others 200. A
  replayed delivery (same delivery identity already recorded) MUST answer attached or ignored,
  never opened.
- **FR-008**: The war room chat, the Status page's live feed and the post-incident record MUST show
  repeat and recovery entries as system lines with the provider name, the time and the message.
- **FR-009**: The open/attach decision MUST be serialized per organization and alert identity,
  and a replayed delivery (same provider-supplied delivery id) MUST never open a second incident.
  The window between deciding to open and the new room becoming findable is a documented residual
  race (as on the Alertmanager and PagerDuty paths), not a guarantee; a delivery id derived from
  the payload's content (no provider id) is never used as a replay key, because a re-notification
  with an unchanged message must still be recorded as a repeat.
- **FR-010**: Alertmanager, PagerDuty, Opsgenie, GitHub, Sentry and Coralogix behavior MUST be
  unchanged.

**Documentation (integration definition of done)**

- **FR-011**: The Datadog integration page MUST document the payload with the alert id, alert
  transition and event id fields and what each enables, and MUST say what happens when a payload
  lacks them. The CloudWatch alerts page MUST state the alarm identity and that OK transitions are
  recorded on the open room. The Integrations Architecture page MUST describe the three outcomes.

**Backlog cleanup**

- **FR-012**: A one-time, idempotent cleanup MUST archive, on the operator's organization, every
  open incident that shares an alert identity (title-and-tags fallback) with another open incident
  for the same alert, keeping the most recent, writing a reason and the kept incident id on each
  archive entry, and skipping any room in which a person or a person's companion acted (any
  timeline entry whose actor is human or edge), listing those for a human instead; entries by the
  system or an automatic agent run alone do not protect a room.
- **FR-013**: An archived incident MUST NOT count as open in the organization overview and the
  incident list's status colouring (today the overview counts archived rooms as open, which is
  why archiving alone would not fix the number).

### Key Entities

- **Alert identity**: which alert a delivery is about. Datadog: alert id, or title plus sorted
  tags. CloudWatch: alarm ARN, or name plus account and region. Recorded on the trigger entry with
  the provider name.
- **Delivery identity**: which notification. Datadog: event id or content hash. CloudWatch:
  state-change time plus new state.
- **Delivery kind**: trigger, repeat, recovery, no-data.
- **Repeat entry / Recovery entry**: system timeline entries on an existing room carrying the
  delivery identity, provider time and message.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Ten consecutive notifications for one alerting Datadog monitor (trigger, repeats,
  recovery, re-trigger) produce exactly one open incident with all ten recorded on its timeline.
- **SC-002**: A CloudWatch alarm cycling ALARM → OK → ALARM while its room stays open produces one
  incident; ALARM → OK with no open room produces zero.
- **SC-003**: After the backlog cleanup, the operator organization's open-incident count (which
  no longer counts archived rooms) equals its number of distinct open situations (verified against
  the list by title and identity), and a second run archives nothing.
- **SC-004**: The three docs pages carry the new content, verified by reading them on the deployed
  docs site.
- **SC-005**: Zero regressions in the existing trigger integration tests for the other six sources.

## Assumptions

- The ingest endpoint and token stay as they are; only the decision behind them changes.
- Resolving a room remains a human decision. A recovery is a recorded fact, like a PagerDuty
  resolution. Automatic resolution on recovery can be an organization setting later; it is out of
  scope.
- The attach identity for a title-based fallback is bounded to open rooms; the Alertmanager path's
  unbounded group-key lookup is left as it is.
- The cleanup is run by the operator (or by this session with the operator's authority) against
  the operator organization only; it is a maintenance action, not a product feature, and it uses
  the ordinary human-only archive event so the record shows who archived what and why.
- The trigger-ingest service (`trigger-ingest`, the separate deployable that fronts the public
  ingest routes) and core-api share the same code path for this decision.
