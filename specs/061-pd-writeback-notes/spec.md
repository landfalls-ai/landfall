# Feature Specification: Writeback — Landfall room link + status into PD incident notes

**Feature Branch**: `061-pd-writeback-notes`
**Created**: 2026-08-08
**Status**: Draft
**Input**: User description: "Writeback: Landfall room link + status into PD incident notes" (GitHub issue landfalls-ai/landfall#215, part of Epic #195 "P1-4 · Bi-directional paging-tool sync — system of engagement on top of PD/OG")

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Anyone landing in PagerDuty finds the room (Priority: P1)

As a responder who opens a PagerDuty incident (from a page, from the PD
dashboard, from a search), I want to immediately see a link to the Landfall
war room where the incident is actually being worked, so that I don't have
to ask around or search Landfall for the matching room.

**Why this priority**: This is the entire point of the story — without it,
PagerDuty stays a dead end for anyone who doesn't already know Landfall
exists. Every other acceptance criterion builds on this first note existing.

**Independent Test**: Trigger a PagerDuty incident that Landfall links to a
room (via story #206's inbound path, or via story #214's "create PD
incident" action). Open that incident in PagerDuty. Confirm a note exists
containing the war-room URL, posted at (or immediately after) link time.

**Acceptance Scenarios**:

1. **Given** a PagerDuty incident just linked to a Landfall room (whether
   the room was opened by an inbound PD trigger, or the PD incident was
   created from an existing room), **When** the link is established, **Then**
   PagerDuty shows a note on that incident containing the room's URL.
2. **Given** a PagerDuty incident that already carries the room-link note,
   **When** the same link event is (re)processed — e.g. a retried webhook,
   or PagerDuty's own eventual-consistency redelivery — **Then** no second
   room-link note is posted; the note is written at most once per linked PD
   incident.
3. **Given** a tenant that has not configured the credential this feature
   needs, **When** a link would otherwise produce a note, **Then** nothing
   is sent to PagerDuty and the reason is recorded — never a silent drop
   that looks like success.

---

### User Story 2 - PD stays current with Landfall's own status updates (Priority: P1)

As a responder working an incident in the Landfall room, I want the room's
own approved status updates to also show up as notes on the linked
PagerDuty incident, so that anyone still watching PagerDuty (not everyone
adopts Landfall on day one) sees the same picture without the room having to
maintain two places by hand.

**Why this priority**: Equal priority to Story 1 — a room link that goes
stale the moment the incident evolves is a worse trap than no link, because
it invites someone to act on outdated information in PagerDuty.

**Independent Test**: Approve a status update on a room whose incident is
linked to PagerDuty (reusing the existing comms/status-update pipeline).
Confirm a note mirroring that update appears on the linked PD incident, and
confirm an *unapproved* draft status update produces no note.

**Acceptance Scenarios**:

1. **Given** a room linked to a PagerDuty incident, **When** an approved
   status update is recorded on the room's timeline, **Then** a
   corresponding note is posted to the linked PD incident.
2. **Given** the same room, **When** a status update exists only as an
   unapproved draft, **Then** no note is posted for it — mirroring follows
   approval, never a draft.
3. **Given** a status-update event type that is not on the fixed mirror
   allow-list (reusing feature 028's channel-mirror discipline), **When**
   that event occurs, **Then** no note is posted — the mirror is a curated
   subset, not a firehose of every timeline event.
4. **Given** a room whose PagerDuty link has since been removed or was never
   established, **When** a status update is approved, **Then** the existing
   comms pipeline behaves exactly as it does today — this feature adds a
   mirror destination, it does not change what already happens without one.

---

### User Story 3 - Our own writeback notes never cause a feedback loop (Priority: P1)

As a platform operator, I want a note this feature posts to PagerDuty to
never be re-ingested by story #206's inbound webhook as a new event
requiring action, so that the system cannot generate an unbounded chain of
notes-about-notes or duplicate timeline entries.

**Why this priority**: Equal priority — PagerDuty's own `incident.note_added`
webhook event (or a follow-up event PagerDuty fires as a side effect of a
note) can otherwise be indistinguishable, at the inbound door, from a
human's own note or state change. Getting this wrong turns a syncing feature
into a noise generator, which is the specific failure mode feature 040 and
story #206 already had to design around for their own inbound paths.

**Independent Test**: Post a writeback note through this feature. Confirm
the resulting PagerDuty webhook delivery (if PagerDuty sends one for note
creation) is either not subscribed to, or is recognized and ignored by
story #206's ingest path, and produces no new timeline event and no
duplicate room-link note.

**Acceptance Scenarios**:

1. **Given** this feature posts a note via the PagerDuty API, **When**
   PagerDuty's webhook delivers any event caused by that note back to
   story #206's inbound endpoint, **Then** the delivery is recognized as
   our own writeback and produces no timeline event.
2. **Given** normal operation over time, **When** measured across a sample
   of linked incidents, **Then** the number of notes posted for a single
   status update or a single link event is always exactly one — never a
   growing chain.

---

### Edge Cases

- What happens when the PagerDuty API call to post a note fails (network
  error, PD 5xx, rate limit)? The failure is recorded honestly (not silently
  swallowed) and does not block or fail the underlying Landfall action
  (linking the incident, or approving the status update) that triggered it —
  writeback is best-effort relative to Landfall's own source of truth.
- What happens when a PD incident becomes unlinked (or its link is replaced)
  between an update being approved and the note being sent? The note targets
  the PD incident id that was linked at approval time; if that id no longer
  resolves on PagerDuty's side, the resulting PD-side error is recorded, not
  retried indefinitely.
- What happens when many status updates are approved in a tight burst? Each
  produces its own note in order; no batching or coalescing is required for
  this story, though a future story could add it if PD-side rate limits are
  hit in practice.
- What happens when a tenant has the read-only PagerDuty token configured
  but not the write credential this feature needs? See Story 1, Scenario 3
  — an honest not-configured outcome, never an attempt with the wrong
  credential.
- What happens to a status update approved for an incident that was never
  linked to PagerDuty at all (e.g. a purely internal incident)? Nothing
  changes — this feature only activates for incidents carrying a PD link;
  every other incident's status-update pipeline is unaffected.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST post a note containing the Landfall war-room
  URL to a PagerDuty incident at the moment a Landfall room becomes linked
  to it (covering both an inbound-triggered link per story #206 and an
  outbound-created link per story #214).
- **FR-002**: The system MUST post the room-link note at most once per
  linked PagerDuty incident, even if the underlying link event is processed
  more than once (idempotent writeback).
- **FR-003**: The system MUST mirror room status updates into PagerDuty
  notes only for status updates that were approved through the existing
  comms/approval pipeline — an unapproved draft MUST NOT produce a note.
- **FR-004**: The system MUST mirror only timeline event types on a fixed,
  explicit allow-list (mirroring feature 028's `channel-mirror` discipline)
  — not every timeline event — so the note stream on a PagerDuty incident
  stays readable rather than becoming a firehose.
- **FR-005**: The system MUST use a separately-configured PagerDuty write
  credential — reusing the `writeApiToken` field introduced by story #214 —
  and MUST NOT use the existing read-only on-call token (feature 028) to
  post notes.
- **FR-006**: When the write credential is not configured for a tenant, the
  system MUST record an honest, named "not configured" outcome instead of
  attempting the call or silently dropping it.
- **FR-007**: The system MUST recognize and ignore any inbound PagerDuty
  webhook delivery that is a direct consequence of a note this feature
  itself posted, so that writeback can never produce a new inbound timeline
  event or an unbounded loop (building on story #206's existing
  authenticity/dedup checks).
- **FR-008**: A failure to post a note to PagerDuty MUST be recorded on the
  incident's own timeline as an honest outcome and MUST NOT block, retry
  indefinitely, or fail the Landfall-side action (link, or status-update
  approval) that triggered it.
- **FR-009**: The system MUST NOT post a note for a status update on an
  incident that has no PagerDuty link — the mirror only activates where a
  link already exists.
- **FR-010**: Every note-posting attempt (success or honest failure) MUST be
  auditable — visible on the incident's own timeline with enough detail to
  explain, after the fact, what was sent to PagerDuty and when.

### Key Entities

- **PD writeback note**: A one-way, best-effort message posted to a linked
  PagerDuty incident's notes, sourced from either a room-link event (Story
  1) or an approved, allow-listed status-update timeline event (Story 2).
  Carries no PD-side identity of its own beyond the PD incident id it was
  posted against; Landfall's own record of it is the timeline event
  recording the attempt and its outcome.
- **Writeback outcome**: The recorded result of one note-posting attempt —
  success, or an honest, named failure reason (not-configured, PD API
  error, unlinked). Never silently absent.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of newly linked PagerDuty incidents (inbound or
  outbound-created) carry a Landfall room-link note within the same
  processing step that established the link — no separate manual step.
- **SC-002**: A retried or redelivered link event never results in more
  than one room-link note per linked PagerDuty incident, verified across
  repeated-delivery test scenarios.
- **SC-003**: 100% of approved, allow-listed status updates on a
  PD-linked incident produce exactly one corresponding PagerDuty note; 0%
  of unapproved drafts or non-allow-listed events produce one.
- **SC-004**: A writeback note's own PagerDuty-side side effects (if any)
  never generate a new Landfall timeline event — measured as zero
  loop-caused events across a sustained test run of repeated writebacks.
- **SC-005**: When the write credential is absent, 100% of would-be
  writeback attempts are recorded as an honest "not configured" outcome,
  with 0% silent failures (no attempt, no record).

## Assumptions

- This feature depends on story #206 (PagerDuty inbound webhook ingest,
  already implemented — `pagerduty.incident.linked` timeline event) for the
  linking fact it mirrors from, and on story #214's `writeApiToken`
  provider-config field (spec `060-pd-write-actions`, not yet merged at the
  time this spec was written) for the write credential. Where #214 has not
  yet landed, this feature's tasks are blocked on that credential field
  existing; the design does not duplicate or pre-empt it.
- "The room's own approved status updates" means the same status-update
  concept already produced by the existing comms/approval pipeline (feature
  009) — this feature adds a mirror destination for an event that already
  exists, it does not define a new kind of status update.
- The fixed allow-list of mirrored event types starts as a conservative
  subset (status changes, resolution) analogous to feature 028's
  `MATERIAL_TYPES`, refined during planning against the actual event
  catalog rather than invented here.
- Opsgenie is explicitly out of scope for this story — Opsgenie's own
  ack/close writeback is story #216 in this same epic, tracked separately
  because Opsgenie's product lifecycle (EOL 2027-04-05) calls for isolated,
  cleanly-deletable code.
- PagerDuty's notes API accepts plain-text or lightly-formatted content
  sufficient to carry a URL; no rich-card rendering is required (unlike the
  Slack channel mirror, which renders a formatted card).
