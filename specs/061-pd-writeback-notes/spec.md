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
incident" action). With real PD-write egress OFF (the default), confirm a
simulated room-link note is recorded and nothing reaches PagerDuty. With
real PD-write egress ON, confirm the room-link note is drafted through the
feature-009 approval gate and appears on the PD incident only once approved.

**Acceptance Scenarios**:

1. **Given** a PagerDuty incident just linked to a Landfall room (whether
   the room was opened by an inbound PD trigger, or the PD incident was
   created from an existing room), **When** the link is established,
   **Then** a room-link note draft is produced for that PD incident.
2. **Given** a tenant with real PD-write egress OFF (the default), **When**
   a room-link note draft is produced, **Then** nothing is sent to
   PagerDuty — a simulated outcome is recorded on the timeline instead,
   consistent with feature 028's Slack channel-mirror default.
3. **Given** a tenant with real PD-write egress ON and a configured PD write
   credential, **When** a room-link note draft is produced, **Then** it is
   routed through the existing feature-009 draft→approve→send gate and
   reaches PagerDuty only after explicit human approval.
4. **Given** a PagerDuty incident that already carries a sent (or
   already-drafted-and-pending) room-link note, **When** the same link
   event is (re)processed — e.g. a retried webhook, or PagerDuty's own
   eventual-consistency redelivery — **Then** no second room-link note
   draft is produced; the note is written at most once per linked PD
   incident.
5. **Given** a tenant with real PD-write egress ON but no PD write
   credential configured, **When** an approved room-link note would
   otherwise be sent, **Then** nothing is sent to PagerDuty and an honest
   "not configured" outcome is recorded — never a silent drop that looks
   like success.

---

### User Story 2 - PD stays current with Landfall's own status updates (Priority: P1)

As a responder working an incident in the Landfall room, I want the room's
own status updates to also show up as notes on the linked PagerDuty
incident, so that anyone still watching PagerDuty (not everyone adopts
Landfall on day one) sees the same picture without the room having to
maintain two places by hand.

**Why this priority**: Equal priority to Story 1 — a room link that goes
stale the moment the incident evolves is a worse trap than no link, because
it invites someone to act on outdated information in PagerDuty.

**Independent Test**: Cause a material, allow-listed status change on a room
whose incident is linked to PagerDuty (reusing feature 028's
`channel-mirror` trigger discipline). With real PD-write egress OFF (the
default), confirm a simulated mirror event is recorded and nothing reaches
PagerDuty. With real PD-write egress ON for the tenant, confirm the mirror
note is drafted through the existing feature-009 approval gate, and reaches
PagerDuty only once a human approves it.

**Acceptance Scenarios**:

1. **Given** a room linked to a PagerDuty incident, **When** a material,
   allow-listed status-affecting event is recorded on the room's timeline
   (mirroring feature 028's `MATERIAL_TYPES` discipline, adapted for PD
   notes), **Then** a mirror note draft is produced for the linked PD
   incident.
2. **Given** a tenant with real PD-write egress OFF (the default posture,
   matching feature 028's Slack channel mirror), **When** a mirror note
   draft is produced, **Then** nothing is sent to PagerDuty — a simulated
   outcome is recorded on the timeline instead.
3. **Given** a tenant with real PD-write egress ON and a configured PD write
   credential, **When** a mirror note draft is produced, **Then** it is
   routed through the existing feature-009 draft→approve→send gate — it
   reaches PagerDuty only after explicit human approval, never
   automatically.
4. **Given** a status-affecting event type that is not on the fixed mirror
   allow-list, **When** that event occurs, **Then** no note draft is
   produced — the mirror is a curated subset, not a firehose of every
   timeline event.
5. **Given** a room whose PagerDuty link has since been removed or was never
   established, **When** a material status-affecting event occurs, **Then**
   nothing changes for that room — this feature adds a mirror destination
   only where a link already exists.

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
  but not the write credential this feature needs? See Story 1, Scenario 5
  — an honest not-configured outcome, never an attempt with the wrong
  credential.
- What happens to a material status-affecting event on an incident that was
  never linked to PagerDuty at all (e.g. a purely internal incident)?
  Nothing changes — this feature only activates for incidents carrying a PD
  link; every other incident's status pipeline is unaffected.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST produce a room-link note draft, containing the
  Landfall war-room URL, at the moment a Landfall room becomes linked to a
  PagerDuty incident (covering both an inbound-triggered link per story
  #206 and an outbound-created link per story #214).
- **FR-002**: The system MUST produce the room-link note draft at most once
  per linked PagerDuty incident, even if the underlying link event is
  processed more than once (idempotent writeback).
- **FR-003**: The system MUST produce a status-mirror note draft only for
  timeline event types on a fixed, explicit allow-list adapted from feature
  028's `channel-mirror` `MATERIAL_TYPES` discipline — not every timeline
  event — so the note stream on a PagerDuty incident stays readable rather
  than becoming a firehose.
- **FR-004**: The system MUST follow the same two-gate egress posture feature
  028's Slack channel mirror already uses: by default (real PD-write egress
  OFF), a note draft produces a simulated, recorded outcome and nothing is
  sent to PagerDuty; when a tenant admin has enabled real PD-write egress,
  each note draft (room-link or status-mirror) MUST be routed through the
  existing feature-009 draft→approve→send gate before an actual PagerDuty
  API call is made — no note reaches PagerDuty unattended.
- **FR-005**: The system MUST use a separately-configured PagerDuty write
  credential — reusing the `writeApiToken` field introduced by story #214 —
  and MUST NOT use the existing read-only on-call token (feature 028) to
  post notes.
- **FR-006**: When real PD-write egress is enabled but the write credential
  is not configured for a tenant, the system MUST record an honest, named
  "not configured" outcome instead of attempting the call or silently
  dropping it.
- **FR-007**: The system MUST recognize and ignore any inbound PagerDuty
  webhook delivery that is a direct consequence of a note this feature
  itself posted, so that writeback can never produce a new inbound timeline
  event or an unbounded loop (building on story #206's existing
  authenticity/dedup checks).
- **FR-008**: A failure to post a note to PagerDuty (including a rejected
  or never-approved draft) MUST be recorded on the incident's own timeline
  as an honest outcome and MUST NOT block, retry indefinitely, or fail the
  Landfall-side action (link, or the underlying status change) that
  triggered the draft.
- **FR-009**: The system MUST NOT produce a status-mirror note draft for an
  incident that has no PagerDuty link — the mirror only activates where a
  link already exists.
- **FR-010**: Every note draft and its eventual outcome (simulated, sent,
  approval-pending, rejected, or honest failure) MUST be auditable — visible
  on the incident's own timeline with enough detail to explain, after the
  fact, what was (or would be) sent to PagerDuty and when.

### Key Entities

- **PD writeback note**: A best-effort message drafted for a linked
  PagerDuty incident's notes, sourced from either a room-link event (Story
  1) or an allow-listed, material status-affecting timeline event (Story
  2). Carries no PD-side identity of its own beyond the PD incident id it
  targets; Landfall's own record of it is the timeline event recording the
  draft and its eventual outcome.
- **Writeback outcome**: The recorded result of one note draft — simulated
  (real egress off), sent (approved and delivered), approval-pending, or an
  honest, named failure reason (not-configured, PD API error, unlinked,
  rejected). Never silently absent.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of newly linked PagerDuty incidents (inbound or
  outbound-created) produce a room-link note draft within the same
  processing step that established the link — no separate manual step to
  initiate the draft.
- **SC-002**: A retried or redelivered link event never results in more
  than one room-link note draft per linked PagerDuty incident, verified
  across repeated-delivery test scenarios.
- **SC-003**: 100% of material, allow-listed status-affecting events on a
  PD-linked incident produce exactly one corresponding note draft; 0% of
  non-allow-listed events produce one.
- **SC-004**: A writeback note's own PagerDuty-side side effects (if any)
  never generate a new Landfall timeline event — measured as zero
  loop-caused events across a sustained test run of repeated writebacks.
- **SC-005**: When real PD-write egress is enabled but the write credential
  is absent, 100% of would-be writeback attempts are recorded as an honest
  "not configured" outcome, with 0% silent failures (no attempt, no
  record). When real PD-write egress is off (the default), 100% of note
  drafts are recorded as simulated, with 0% reaching PagerDuty.

## Assumptions

- This feature depends on story #206 (PagerDuty inbound webhook ingest,
  already implemented — `pagerduty.incident.linked` timeline event) for the
  linking fact it mirrors from, and on story #214's `writeApiToken`
  provider-config field (spec `060-pd-write-actions`, not yet merged at the
  time this spec was written) for the write credential. Where #214 has not
  yet landed, this feature's tasks are blocked on that credential field
  existing; the design does not duplicate or pre-empt it.
- This feature reuses feature 028's exact two-gate egress posture
  (`isRealEgress` org toggle + `channel-mirror.service.ts`'s
  simulated/real split, `apps/core-api/src/oncall/channel-mirror.service.ts`)
  rather than inventing a new one — a note draft is simulated by default and
  routed through the feature-009 approval gate only once a tenant admin has
  turned real PD-write egress on. This satisfies Epic #195's stated
  constraint that "all writes ride the existing feature-009 draft→approve→
  send gate."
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
