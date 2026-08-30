# Feature Specification: Org Dashboard Metrics — Explain the Filter, Stop Undercounting Trigger-Originated Incidents

**Feature Branch**: `20260826-org-metrics-clarity`
**Created**: 2026-08-26
**Status**: Draft
**Input**: GitHub issue [#1444](https://github.com/landfalls-ai/landfall/issues/1444) — "Home dashboard 'Total'/'Open' incident counts silently exclude most incidents, with no explanation next to the full count in Incidents", filed by the automated onboarding/UX audit routine, `priority:p1`, `validated:accepted`.

## Why now

Live on `dev` for org `landfall`, the Overview tab's stat tiles (`GET /o/landfall/metrics`) reported
`{"totalIncidents":7,"openIncidents":7,"resolvedIncidents":0,"bySeverity":{},"byStatus":{"archived":2}}`
while the Incidents tab one click away listed 24 real incidents. A first-time org admin lands on
Home, reads "Total 7", clicks Incidents, sees 24, and reasonably concludes the dashboard is broken —
not that it applies a deliberate, undisclosed filter.

Two separate problems produce that gap, confirmed against the current source:

1. **Undisclosed filtering (by design, but never explained).** `isExcludedFromMetrics`
   (`libs/org-metrics/src/exclusion.ts`) deliberately drops the one first-run guided-demo incident
   (feature 036 FR-013) and self-monitoring incidents (feature 040 FR-015) from every org metric —
   correctly, since counting synthetic or Landfall's-own-infra incidents as customer incident volume
   would distort MTTR and volume. But `OrgDashboardPage.tsx`'s stat block (`od-cards`, lines
   433–443) renders `Total`/`Open`/`Resolved`/MTTR/MTTA with no indication that a filter is applied
   at all, so the very next tab's raw, unfiltered incident list reads as contradicting it.

2. **A real undercount bug, not a design choice.** `computeIncidentMetrics`
   (`libs/org-metrics/src/metrics.ts`) folds `status` only from `incident.opened` and
   `status.changed`. It has no case for `incident.triggered` — the event the trigger gateway
   (feature 002) actually appends for every alert-originated incident (PagerDuty, Opsgenie, Datadog,
   CloudWatch, Coralogix, …), going straight from incident creation to `incident.triggered` (seq 0)
   + `severity.proposed` (seq 1) and *never* appending `incident.opened` at all (confirmed against
   `apps/core-api/src/triggers/triggers.service.ts`, which appends the two as separate events at
   `expectedSeq` 0 and 1). The sibling fold in `apps/core-api/src/incidents/incident-events.ts`
   (`projectState`'s `case 'incident.triggered':`) was already patched for exactly this gap, in
   feature 040 — defaulting `status` to `'open'` the same way `incident.opened` does.
   `libs/org-metrics/src/metrics.ts` was never given the matching case, so every counted
   trigger-originated incident keeps `status: null` forever: it is present in
   `totalIncidents`/`openIncidents` but invisible in `byStatus`, and can never be recognized as
   resolved (so it can never contribute a `timeToResolveMs` sample to MTTR, and never leaves
   `openIncidents`). Severity is a separate, narrower story: `incident.triggered`'s own payload
   carries no severity field — severity only ever arrives via a later `severity.proposed` event,
   which the sibling state-projection fold deliberately does *not* promote into `severity` either
   (its own comment: "a proposal is not a decision"). So `bySeverity` undercounting
   trigger-originated incidents until a human confirms severity via `severity.changed` is existing,
   correct, Principle-V-consistent behavior, not part of this bug — this feature's data fix is
   scoped to `status` only.

Both are cheap, additive fixes to code that already has the right answer sitting one file away.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - The Overview tab explains its own numbers (Priority: P1)

An org admin lands on Home/Overview, reads the stat tiles, and — before ever clicking through to
Incidents — understands that the totals are a filtered view (demo + self-monitoring incidents
excluded) rather than assuming the count is simply wrong.

**Why this priority**: This is the actual first-impression trust problem the issue reports, is
independently valuable with zero risk (a UI-only, no-behavior-change addition), and requires no
event-model change — it can ship even before Story 2's data fix lands.

**Independent Test**: Load Overview for an org that has at least one demo or self-monitoring
incident. The stat block shows (via a visible footnote or a tooltip on the tiles, not buried in a
help doc) that demo and self-monitoring incidents are excluded from these counts. Load Overview for
an org with neither — the note either states the same general policy or is omitted per Edge Cases.

**Acceptance Scenarios**:

1. **Given** an org whose Incidents tab includes at least one demo or self-monitoring incident,
   **When** an admin views the Overview stat tiles, **Then** a visible note next to the tiles states
   that demo and self-monitoring incidents are excluded from these totals.
2. **Given** the note is visible, **When** the admin compares the Overview "Total" to a manual count
   of non-demo, non-self-monitoring incidents on the Incidents tab, **Then** the two numbers agree.
3. **Given** an org with zero demo/self-monitoring incidents ever recorded, **When** an admin views
   Overview, **Then** the page does not misleadingly claim exclusions are in effect if none apply
   (see Edge Cases for the exact behavior).

---

### User Story 2 - Trigger-originated incidents get a real status in org metrics (Priority: P1)

An incident that arrived via PagerDuty, Opsgenie, Datadog, CloudWatch, or Coralogix — the common
case, not the exception, for most orgs — is folded into org metrics with its actual status, the same
way a hand-declared incident already is, so it shows up correctly in "By status", is countable as
Open vs. Resolved, and contributes to MTTR once resolved.

**Why this priority**: This is a correctness bug with real customer impact independent of the
disclosure problem in Story 1 — MTTR reads "—" for orgs whose incidents are almost entirely
trigger-originated, which defeats a core promise of the org dashboard. Equal priority to Story 1
because both are needed for the numbers to be trustworthy; this one is the one that's actually wrong
rather than merely unexplained.

**Independent Test**: Build a timeline for a synthetic incident consisting of only
`incident.triggered` followed by `status.changed` to a resolved status, feed it to
`computeIncidentMetrics` directly (unit-level, no UI needed), and confirm the returned `status`,
`open`, and `timeToResolveMs` are populated exactly as they would be for an equivalent
`incident.opened`-based timeline.

**Acceptance Scenarios**:

1. **Given** an incident timeline containing only `incident.triggered` (status absent from its own
   fold) and no later `status.changed`, **When** `computeIncidentMetrics` runs, **Then** `status` is
   `'open'` (not `null`) and the incident counts toward `openIncidents`.
2. **Given** the same incident later receives a `status.changed` to a resolved-like status,
   **When** metrics are recomputed, **Then** `resolvedAt`/`timeToResolveMs` populate exactly as they
   do for an `incident.opened`-based incident with the identical event shape, and it moves from
   `openIncidents` to `resolvedIncidents`.
3. **Given** an org whose incidents are exclusively trigger-originated, **When** an admin views
   Overview after this fix, **Then** MTTR/MTTA are computed from real values instead of reading "—"
   once at least one such incident is resolved.

### Edge Cases

- **No demo/self-monitoring incidents ever recorded for the org**: the exclusion note is either
  omitted entirely or phrased as a standing policy statement ("demo and self-monitoring incidents are
  never counted here") rather than implying something was just filtered out of this particular view —
  reasonable default: omit the note when the org's incident set contains zero excluded incidents,
  matching the "surprise only when it would actually be surprising" goal (see Assumptions).
- **`incident.triggered` arrives after `incident.opened` or `status.changed` on the same
  timeline** (should not happen per the trigger gateway's own ordering, but the fold must not
  assume it): the existing "first write wins for `openedAt`, later writes for `status` override in
  event order" rule already handles this — `incident.triggered`'s status fill only applies when
  nothing has already set the field, exactly like `incident.opened`'s existing fallback behavior in
  the same function.
- **An incident has neither `incident.opened` nor `incident.triggered`** (should not exist, but the
  fold already has an `earliest(events)` fallback for `openedAt`): no new fallback is required;
  `status` simply stays `null` as it does today, which is the existing, correct behavior for a case
  with no known origin event.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The Overview stat tiles MUST be accompanied by a visible, always-discoverable
  (not hidden behind a separate help page) note stating that demo and self-monitoring incidents are
  excluded from the displayed totals, whenever the org has at least one such incident.
- **FR-002**: `computeIncidentMetrics` MUST fold `status` from `incident.triggered` the same way it
  already folds `status` from `incident.opened` — defaulting to `'open'` when no status is present on
  the event, and only when no earlier event has already set `status`.
- **FR-003**: The fix to FR-002 MUST NOT change the computed metrics for any incident that already
  has an `incident.opened` event (hand-declared incidents) — those must remain byte-identical to
  their pre-fix values.
- **FR-004**: `openIncidents`/`resolvedIncidents`/`byStatus` MUST reflect the corrected `status` for
  every counted trigger-originated incident, with no separate code path from hand-declared incidents.
- **FR-005**: The `isExcludedFromMetrics` demo/self-monitoring exclusion itself MUST NOT change —
  this feature only makes the existing exclusion visible and fixes the separate status undercount; it
  does not change which incidents are excluded or why, and does not change `bySeverity`/severity
  handling, which stays governed by the existing "a proposal is not a decision" posture (see Why
  now).

### Key Entities

- **Org metrics stat tiles** (`OrgDashboardPage.tsx`'s `od-cards`): the existing MTTR/MTTA/Open/
  Resolved/Total tiles, gaining a disclosure note; no new entity.
- **`IncidentMetrics`** (`libs/org-metrics/src/types.ts`): the existing per-incident metrics shape
  (`status`, `severity`, `open`, `timeToResolveMs`, …) — this feature changes only how its `status`
  field is populated for trigger-originated incidents, not its shape.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An org admin viewing Overview can, without leaving the page, state the exclusion policy
  in effect for the numbers they're looking at.
- **SC-002**: For an org whose incidents are entirely trigger-originated, MTTR and MTTA on Overview
  report real durations rather than "—" once at least one such incident is resolved.
- **SC-003**: The Overview "Total" (after subtracting demo + self-monitoring incidents by hand from
  the Incidents tab) matches the Incidents tab's own count for the same org, for both trigger-
  originated and hand-declared incidents.
- **SC-004**: Zero regression in existing `computeIncidentMetrics`/org-metrics test coverage for
  hand-declared (`incident.opened`-based) incidents.

## Assumptions

- **Severity is explicitly out of scope for the data fix**: confirmed against
  `apps/core-api/src/triggers/triggers.service.ts` that `incident.triggered` never carries a
  `severity` field in its own payload — severity only ever arrives via a separate `severity.proposed`
  event at the next `seq`. The existing state-projection fold deliberately does not promote a
  proposed severity into its authoritative `severity` field ("a proposal is not a decision" —
  Principle V), and this feature keeps org-metrics consistent with that posture rather than
  introducing a second, looser rule just for metrics. `bySeverity` continuing to omit a
  trigger-originated incident until a human confirms severity via `severity.changed` is therefore
  correct, unchanged behavior, not part of the bug this feature fixes.
- **Note placement**: a static/CSS-only tooltip or an inline footnote under the `od-cards` block is
  sufficient — no new settings surface, no per-admin dismissal/persistence is required for this
  feature (out of scope; can be revisited if operator feedback asks for it).
- **No new event types, no migration**: both fixes are pure reads over the existing event stream;
  nothing is appended, nothing is backfilled.
- **`byStatus`/`bySeverity` breakdown keys**: continue to use the raw status/severity string
  verbatim (per the file's own existing "Status VALUES are read as-is... never normalized" directive)
  — `'open'` folded from `incident.triggered` is not a new normalization, it's the same default
  `incident.opened` already applies.
