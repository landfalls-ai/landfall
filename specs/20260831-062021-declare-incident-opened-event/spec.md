# Feature Specification: Declare-incident path always opens a real timeline

**Feature Branch**: `20260831-062021-declare-incident-opened-event`
**Created**: 2026-08-31
**Status**: Draft
**Input**: User description: "DeclareIncidentButton's manual-declare path never appends an
incident.opened event, so incidents created via the primary 'Declare Incident' UI action are
event-less: lastSeq stays -1, and every fold that reads incident.opened/status.changed/
severity.changed (org metrics byStatus/bySeverity, the incident-state projection, analytics) sees
status:null/severity:null for these incidents forever unless some later event happens to set one."
(GitHub issue #2107, filed as a follow-up from epic #2101's research R8, specifically because it is
larger and more central than that epic's scope.)

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Org metrics count every hand-declared incident correctly (Priority: P1)

An org operator opens their org's Overview dashboard to see how many incidents are open right now
and how they break down by status. Today, any incident started via the persistent
"+ Declare incident" button — the product's primary, most-used way to start an incident — is
invisible in the "by status" breakdown, because it was never given any timeline event to derive a
status from. The operator sees inconsistent-looking numbers (e.g. a `byStatus` breakdown that
doesn't add up to the total) with no way to tell why. (The "by severity" breakdown has a related
but separate cause and is addressed only partially — see FR-003 and Assumptions.)

**Why this priority**: This is the primary, most-used incident-creation path in the product. Every
hand-declared incident's status/severity is silently unknowable to every fold that isn't the one
raw incident-listing screen that happens to hardcode a display fallback. It directly undermines
trust in the numbers a manager or on-call lead is looking at during/after an incident.

**Independent Test**: Declare an incident via the org dashboard's "+ Declare incident" button (no
other action taken). Call the org metrics endpoint. The new incident is counted in
`openIncidents` AND appears under `byStatus.open` — today it is counted in `openIncidents` but
absent from `byStatus` entirely.

**Acceptance Scenarios**:

1. **Given** an org with zero incidents, **When** a member declares a new incident via the primary
   "+ Declare incident" action and takes no further action, **Then** the org's metrics rollup
   reports that incident under `byStatus.open` (not merely counted in the `openIncidents` total
   while being absent from the per-status breakdown). Its `bySeverity` entry remains absent, same
   as today, because no severity has been set yet (FR-003) — this scenario does not claim to fix
   that.
2. **Given** a newly hand-declared incident, **When** its timeline is read back, **Then** it has at
   least one event (`lastSeq >= 0`) recording that it was opened — its timeline is never truly
   empty.
3. **Given** an existing incident that predates this fix (created with an empty timeline before
   this change shipped), **When** its metrics are read, **Then** its behavior is unchanged by this
   fix (no retroactive rewrite of historical timelines — see Assumptions).

---

### User Story 2 - A hand-declared incident's origin is a real, visible record (Priority: P2)

Whoever later reviews an incident's timeline — during the incident, in a postmortem, or via the
audit trail — expects to see who/when it started, the same way a trigger-created incident's
timeline visibly starts with "triggered by X" and a demo incident's starts with a marker. Today a
hand-declared incident's timeline starts completely blank; the fact that it was opened, by whom,
and when is recoverable only from the `Incident` row's own `createdAt`/creator metadata, not from
its event-sourced history — which this product treats as the source of truth (constitution
Principle IV).

**Why this priority**: Valuable and consistent with the product's event-sourcing principle, but
lower-impact than User Story 1: the timeline being empty doesn't (today) visibly break any screen a
user looks at mid-incident, since the one place that renders a bare incident's status already
falls back to displaying "open" on its own.

**Independent Test**: Declare an incident via the primary action, then open its timeline/history
view. A first entry recording the incident's opening is present at the top, instead of an empty
list.

**Acceptance Scenarios**:

1. **Given** a brand-new hand-declared incident, **When** its timeline is viewed, **Then** the
   first entry is a real, ordered opening record (seq 0), not an empty list.
2. **Given** the same incident, **When** it is later resolved, escalated, or otherwise progressed
   through the existing status/severity workflows, **Then** those later events fold exactly as they
   already do today — this feature changes only what a fresh incident's timeline starts with, never
   how later events are interpreted.

---

### Edge Cases

- **Trigger-created and self-monitoring incidents** (started by an alert, not a person) already
  append their own opening event (`incident.triggered`) immediately after creation and are
  correctly out of this feature's scope — this feature touches only the code path that creates an
  incident with **no** follow-up event at all.
- **The first-run guided-demo incident** and the older bulk demo-seeding path also each append
  their own follow-up event after creation (a demo marker, or a full scripted timeline
  respectively) and are unaffected.
- **Two members declaring incidents at the same moment** in the same org must not collide — each
  incident's opening record is independent, exactly as incident creation itself already is.
- **An org member with no display name/profile completeness** must still get a valid opening
  record — the record must not depend on optional profile data being present.
- **A client that calls the underlying create API directly** (bypassing the web button, e.g. an
  API-key integration or a future CLI command) gets the same guarantee, since the fix belongs to
  the shared creation path, not the button's UI code. This is a deliberate, accepted contract
  change for that path, not a side effect to work around (see FR-009): a client that previously
  appended its own first event at sequence 0 immediately after creating an incident now finds
  sequence 0 already taken and must append at sequence 1 instead. No currently-documented public
  API contract describes what the first append's sequence number must be, so this is not a
  violation of any published guarantee — but it is an observable behavior change, and the
  product's own internal integration test suite exercises exactly this sequence today (see
  plan.md's test-migration scope).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST ensure that an incident created via the primary hand-declare path
  never has a completely empty timeline — it MUST carry at least one event recording that it was
  opened.
- **FR-002**: That opening record MUST be enough, on its own, for every existing status/severity
  fold (org metrics, the live incident-state view, and any other reader of the timeline) to resolve
  the incident's status as "open" immediately, with no further action required from any user.
- **FR-003**: The system MUST NOT fabricate a severity for a hand-declared incident — severity
  stays unset until a person or agent actually sets one through the existing severity workflow(s),
  exactly as it is today. (This mirrors the deliberate, already-established precedent that a
  trigger's *proposed* severity is never auto-promoted to the incident's severity of record.)
- **FR-004**: The system MUST NOT change how any *other* incident-creation path behaves — incidents
  started by a trigger/alert (including Landfall's own self-monitoring alerts, a distinct caller
  of the same trigger-style creation), the first-run guided demo, or the older bulk demo-seed path
  are already followed by their own opening event(s) and MUST continue exactly as they do today,
  including the exact sequence numbers those events already land on.
- **FR-005**: The system MUST NOT retroactively rewrite or backfill any incident's timeline that
  was already created with an empty timeline before this fix ships (see Assumptions) — this is a
  going-forward fix to the creation path, not a data migration.
- **FR-006**: The system MUST NOT change the meaning or computation of `openIncidents`,
  `resolvedIncidents`, or which statuses count as "resolved" — this feature only makes a
  previously-invisible-to-folds incident visible under its correct (already-"open") bucket; it must
  never move an incident between open/resolved.
- **FR-007**: The opening record MUST be attributable to the org member who declared the incident
  (the same actor already recorded as the incident's creator), consistent with every other
  human-authored timeline event.
- **FR-008**: The fix MUST apply uniformly to every caller of the shared incident-creation path
  that does not already append its own follow-up event — not only the web button — so a future
  caller of the same path (e.g. an API integration) inherits the same guarantee automatically
  rather than needing its own fix later. Because that default-on behavior is exactly what makes a
  missed existing caller silently break (see research.md R3), every current caller that already
  appends its own event(s) MUST be explicitly and verifiably opted out — not merely "found" by
  inspection once — via a check that continues to catch a caller added later without an opt-out
  decision (e.g. an enumerated/structural test over the shared method's call sites), not only via
  documentation.
- **FR-009**: The change to what the first event's sequence number is on the primary hand-declare
  path is an accepted, deliberate contract change (see Edge Cases) — the system is NOT required to
  preserve sequence-0 availability for a caller appending its own first event after using the
  primary create endpoint. Every existing internal caller/test that relied on that assumption MUST
  be updated as part of this fix (not left red), per plan.md's test-migration scope.

### Key Entities

- **Incident timeline event ("opening record")**: The existing incident-timeline event concept,
  applied to the moment a hand-declared incident is created. Carries: which incident, the acting
  member, and a status of "open". Not a new entity — this feature ensures an existing kind of
  record is actually written on this one path, where today it is silently skipped.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of incidents declared via the primary hand-declare action have a non-empty
  timeline immediately after creation (measured: `lastSeq >= 0` for every such incident, verified
  against a fresh incident with no further user action).
- **SC-002**: An org's "by status" metrics breakdown accounts for every one of that org's
  currently-open incidents that were hand-declared and have had no further status action taken —
  none are silently missing from the breakdown the way they are today. (The "by severity"
  breakdown is explicitly NOT claimed as fixed by this criterion — see FR-003/Assumptions: an
  untriaged hand-declared incident has no severity to report there, by design, both before and
  after this fix.)
- **SC-003**: Zero change in behavior for trigger-created, self-monitoring, first-run guided-demo,
  and bulk-demo-seeded incidents (byte-identical before/after on their existing test coverage).
- **SC-004**: Zero change in any incident's `openIncidents`/`resolvedIncidents` classification or
  in any pre-existing (already-empty-timeline) incident's behavior.

## Assumptions

- **No historical backfill.** Incidents already sitting in production with a genuinely empty
  timeline (created before this fix ships) are left exactly as they are — matching the
  non-behavior-changing posture the sibling org-metrics-trigger-gap work (epic #2101, now
  superseded by #2038) deliberately took. A backfill is a separate, explicit data-migration
  decision for whoever owns that tenant data, not something this fix does unilaterally.
- **No severity default.** A hand-declared incident's severity remains unset (`null`) at creation,
  exactly as it is today — the "+ Declare incident" button collects no severity input up front, and
  inventing one (e.g. defaulting to the lowest severity) would put an unreviewed, possibly-wrong
  number in front of every downstream reader that trusts severity as meaningful. Severity continues
  to be set through whatever existing workflow already sets it for a hand-declared incident today.
- **No new title.** A hand-declared incident's title also remains unset at creation, exactly as
  today (the button collects no title either); the product's existing fallback display (the
  incident's stable display id) is unaffected.
- **The sibling trigger-created-incident status-fold gap is explicitly out of scope.** A separate,
  already-identified gap exists where a trigger-created incident that never receives a
  `status.changed` event can still read as `status: null` in the org-metrics rollup specifically
  (tracked as GitHub issue #2104 under epic #2101, closed as a duplicate of #2038 — not yet
  implemented). That gap is about one *specific fold* not crediting a default to an incident that
  already has events on its timeline; this feature is about a path that produces **zero** events in
  the first place, which no fold-side default can ever fix. The two are related but independent;
  this spec does not implement or duplicate #2104's fix.
- **This is additive, not corrective, to any consumer.** Every existing fold (org metrics, the live
  incident-state projection, analytics, postmortems) already knows how to interpret an opening
  record when one exists — this feature only ensures one is actually written on this path, so no
  downstream reader needs to change.
