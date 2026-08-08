# Phase 0 Research: Writeback — Landfall room link + status into PD incident notes

## R1: Egress/approval posture for writeback notes

**Decision**: Reuse feature 028's exact two-gate posture — an
`IntegrationsService.isRealEgress(slug)` check (already used by
`ChannelMirrorService` and `OnCallService`) gates whether a note draft is
recorded as `simulated` (default) or routed through the existing
feature-009 `CommsService` draft→approve→send pipeline (`real`). No new
approval mechanism, no new egress toggle.

**Rationale**: The GitHub issue's own acceptance criteria say "Approved
status updates ... mirror into PD notes," and Epic #195's body states
plainly that "all writes ride the existing feature-009 draft→approve→send
gate." `channel-mirror.service.ts` is the direct, already-shipped precedent
for exactly this shape of feature (an automated, event-triggered outbound
sync to a third-party incident tool) and already resolves the tension
between "the underlying state change already happened" and "the outbound
write still needs a human in the loop" — the answer proven in production
code is: the mirror refresh itself is what gets drafted and approved, not
the state change that triggered it. This spec initially conflated "the
source status update was approved" with "the mirror is therefore safe to
auto-send," which would have been a Constitution Principle V violation
(automation writing to a tenant's external system unattended) the moment
real egress was enabled. Caught during planning and corrected in spec.md
before this plan was written.

**Alternatives considered**:
- *Auto-send whenever the triggering event was itself already
  human-approved* (the spec's original framing) — rejected: conflates two
  different approvals (approving an internal status update vs. approving
  an external PagerDuty write) and has no precedent anywhere else in the
  on-call/paging surface.
- *A new, PD-specific approval toggle separate from `isRealEgress`* —
  rejected: adds a second knob an admin has to understand for no behavioral
  gain over the existing one, and fragments the "real vs. simulated
  egress" mental model story #214 and feature 028 already established.

## R2: Which module owns `PdNoteMirrorService`

**Decision**: `apps/core-api/src/triggers/` — co-located with story #206's
`PagerDutyWebhookService`, which this feature must extend directly for the
loop-safety check (R3). Pure note-content builders and the allow-list
filter live in `libs/oncall/src/pd-note-mirror.ts`, alongside feature 028's
`channel-mirror.ts` (the pattern being mirrored) and the new
`pagerduty.note.mirrored` event type/builder is added to `libs/oncall/src/events.ts`.

**Rationale**: `ChannelMirrorService` (`apps/core-api/src/oncall/`) is the
closer behavioral analog, but this feature's trigger source (the incident
event bus) and its loop-safety obligation both point at the trigger-ingest
module story #206 already owns. Splitting pure logic into `libs/oncall`
(already the shared home for mirror-style pure folds) while the NestJS
service lives next to the code it must directly coordinate with (dedup
state, the PD incident id) avoids a new library for one small feature and
avoids a cross-module import cycle between `OnCallModule` and
`TriggersModule`.

**Alternatives considered**:
- *A new `libs/pd-writeback` library* — rejected: too small a surface
  (one service, one pure module, one event type) to justify a new
  top-level library per Principle VI's "inherit the common foundations
  without copying boilerplate."
- *Inside `OnCallModule`* — rejected: would need to reach back into
  `TriggersModule`'s `PagerDutyWebhookService` for the loop-safety
  recognition step anyway, the opposite direction of the module boundary
  that already exists.

## R3: Loop-safety mechanism

**Decision**: Extend `PagerDutyWebhookService`'s existing replay/dedup
decision (story #206, `apps/core-api/src/triggers/pagerduty.service.ts`)
with one more recognized-and-ignored case: an inbound `incident.note_added`
(or equivalent) webhook event whose note content or metadata matches a note
this feature itself posted. The simplest, most robust implementation is to
tag every note this feature posts with a short, stable, machine-recognizable
marker (mirroring how feature 040 and story #206 already distinguish
"ours" from "external" at their own inbound doors) — the marker is checked
before any other processing, so recognition costs a single string check,
not a database round-trip.

**Rationale**: Consistent with story #206's own documented design principle
("NEVER 5xx for an authentic-but-unprocessable delivery... an unsupported
event type, a replay, and a follow-up with nothing to attach to all return
200") — recognizing our own note is one more case in that same decision
tree, not a new mechanism. A content marker (vs., say, tracking PD's
`note.id` after the fact) is chosen because PagerDuty's notes API does not
guarantee returning a queryable id synchronously in every client version
`@pagerduty/pdjs` supports, while a stable marker embedded in the note text
itself is self-describing and needs no additional state.

**Alternatives considered**:
- *Track posted note ids and match on webhook delivery* — rejected: adds a
  new small piece of durable state (a note-id set) for a problem a
  content marker solves with zero storage.
- *Don't subscribe to `incident.note_added` at all* — rejected as the sole
  mitigation: PagerDuty may fire other event types as a side effect of a
  note in some configurations, and the spec's Story 3 requires the
  general case ("any event caused by that note"), not just one event type.

## R4: PD-relevant status-mirror allow-list

**Decision**: Start from a conservative, incident-lifecycle-focused subset
distinct from feature 028's Slack-oriented `MATERIAL_TYPES` — specifically
the incident-status event categories (`status.changed`, `incident.resolved`,
`incident.closed`), deliberately excluding investigation-detail events
(`agent.finding`, `agent.hypothesis.raised`, `edge.finding`) that make sense
as Slack chatter but would be noise on a PagerDuty incident's notes (which
anyone still watching PD is reading for status, not for the investigation's
blow-by-blow). Also deliberately excludes `oncall.resolved` — despite
appearing in feature 028's own `MATERIAL_TYPES`, that event records the
outcome of an on-call **roster lookup** (`libs/oncall/src/events.ts:10,27`:
"the roster (possibly empty) or an honest failed/no-oncall [outcome]"), not
an incident-status change; mirroring it as a PD note would put "we looked up
who's on call" noise into a field meant for incident state. Caught during
`/speckit-analyze` (this feature's own analysis pass) and corrected here,
in `data-model.md`, and in `tasks.md`'s T003 before finalizing this spec
set.

**Rationale**: Directly implements spec FR-003/FR-004's "curated subset,
not a firehose" requirement, and Story 2 Scenario 4 ("a status-update event
type that is not on the fixed mirror allow-list ... no note is posted").
The two channels (Slack chat-adjacent channel vs. PagerDuty's notes field)
have different audiences and different appropriate verbosity, so reusing
feature 028's exact set verbatim would either under- or over-share
depending on direction.

**Alternatives considered**:
- *Reuse `MATERIAL_TYPES` verbatim* — rejected: would put investigation
  chatter into a field PagerDuty users expect to be terse status notes.
- *Mirror every timeline event* — explicitly rejected by the spec itself
  (FR-004) as a firehose.
