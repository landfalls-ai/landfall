# Feature Specification: Org Dashboard Metrics — Trigger-Incident Status Fold + Exclusion Explainer

**Feature Branch**: `20260830-172037-org-metrics-trigger-gap`
**Created**: 2026-08-30
**Status**: Draft
**Input**: User description: GitHub issue #1444 — "Home dashboard 'Total'/'Open' incident counts
silently exclude most incidents, with no explanation next to the full count in Incidents." Live on
`dev`, org `landfall`: `GET /o/landfall/metrics` reported `{"totalIncidents":7,"openIncidents":7,
"resolvedIncidents":0,"bySeverity":{},"byStatus":{"archived":2}}` while the Incidents tab one click
away showed 24 real incidents, ~19 archived. `openIncidents` equalled `totalIncidents` even though
the org demonstrably has archived incidents, and `bySeverity` was empty despite incidents carrying
severities.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Trigger-originated incidents get a real status in org metrics (Priority: P1)

An org's incidents arrive by more than one path: a person declares one by hand (`incident.opened`
is appended), or a trigger source (a CloudWatch alarm, PagerDuty, Opsgenie, self-monitoring) opens
one automatically, in which case the timeline goes straight to `incident.triggered` (seq 0) +
`severity.proposed` (seq 1) and **no `incident.opened` event is ever appended** for it (feature
002's trigger gateway). `libs/org-metrics/src/metrics.ts::computeIncidentMetrics` — the fold that
feeds every org's persisted `incident_metrics` row (`incidents.service.ts::computeRollup`, which
`getOrgMetrics` reads) — only sets `status` from `incident.opened` and `status.changed`. A
trigger-originated incident that is never later touched by an explicit `status.changed` therefore
keeps `status: null` forever in the rollup, which makes `IncidentMetrics.open` (`resolvedAt ===
null`) stay `true` forever too: it is permanently counted as open and never as resolved, and it
contributes nothing to `byStatus`. This is the same gap `apps/core-api/src/incidents/
incident-events.ts::applyEvent`'s `incident.triggered` case (feature 040, T006a) was already
patched for in the OTHER incident projection — the metrics fold never got the sibling fix.

**Why this priority**: This is the root cause of the issue's most concrete, reproducible symptom —
`openIncidents === totalIncidents` and an empty-looking `byStatus` on an org that demonstrably has
resolved/archived incidents — on the very first screen an org admin sees after signing in.

**Independent Test**: Seed (or use a live trigger path — CloudWatch alarm, self-monitoring, or
Opsgenie) an incident that is created via `incident.triggered` with no `incident.opened` event,
then move it through a real `status.changed` to a resolved-like status (e.g. `archived`). Call
`getOrgMetrics`/`GET /o/:slug/metrics` and confirm the incident now counts as resolved (not open)
and appears under its real status in `byStatus`, instead of appearing open forever.

**Acceptance Scenarios**:

1. **Given** an incident whose timeline has `incident.triggered` but no `incident.opened`, **When**
   its metrics are folded (`computeIncidentMetrics`), **Then** its `status` is `"open"` rather than
   `null` — mirroring the `state.status ?? 'open'` default `incident-events.ts`'s own
   `incident.triggered` case already applies to the other projection.
2. **Given** the same incident, **When** a later `status.changed` event moves it to a resolved-like
   status (e.g. `archived`, per `DEFAULT_RESOLVED_STATUSES`), **Then** the org rollup counts it
   under `resolvedIncidents`, not `openIncidents`, and its status appears in `byStatus`.
3. **Given** an incident created the traditional way (`incident.opened` present), **When** it is
   folded, **Then** its status/severity/open/resolved behavior is byte-identical to before this
   change — this fix is additive only for the case `incident.opened` never covered.
4. **Given** a trigger-originated incident whose severity was only ever `severity.proposed`, never
   confirmed by a human/agent `severity.changed`, **When** it is folded, **Then** its `severity`
   stays `null` and it does not appear in `bySeverity` — a proposal is not folded into a decision
   here, exactly as `incident-events.ts`'s own comment on this precedent requires (Principle V);
   this feature does not claim to populate `bySeverity` for incidents whose severity was never
   confirmed.

---

### User Story 2 - The Overview tab explains why its totals differ from the Incidents tab (Priority: P2)

`getOrgMetrics` deliberately excludes guided-demo and self-monitoring incidents from every
org-level metric (features 036/040, `excludedFromMetrics`) while the Incidents tab lists them all.
`apps/web/src/pages/OrgDashboardPage.tsx`'s Overview tab renders the MTTR/MTTA/Open/Resolved/Total
`Stat` tiles and the `Breakdown` blocks with no footnote, tooltip, or any text at all noting that
exclusion — confirmed by reading the full component. A first-time org admin who lands on Home,
notes the tile counts, then clicks "Incidents" one item away in the left rail and sees a
substantially larger, differently-broken-down count has no way to know this is an intentional
filter rather than broken data.

**Why this priority**: Independent of User Story 1's data-correctness fix — this is a trust/clarity
gap on the numbers, whatever they are. Lower priority than US1 because it's explanatory text, not a
data defect, but still on the org's first post-signin screen.

**Independent Test**: Load the Overview tab for an org that has at least one demo or
self-monitoring incident. Confirm a visible, discoverable note near the stat tiles states that demo
and self-monitoring incidents are excluded from these totals, without requiring the admin to guess
or file a support ticket.

**Acceptance Scenarios**:

1. **Given** the Overview tab for an org with excluded (demo/self-monitoring) incidents, **When**
   the metrics tiles render, **Then** a short, visible note near the tiles states that demo and
   self-monitoring incidents are excluded from these totals.
2. **Given** an org with zero excluded incidents, **When** the metrics tiles render, **Then** the
   note still may render (a static, always-true statement of the filter's existence) — this story
   does not require detecting per-org whether any incident is actually excluded; see Assumptions.
3. **Given** the added note, **When** compared against the Incidents tab, **Then** an admin can
   read why the two screens' counts can legitimately differ, without the numbers themselves having
   changed (this story is UI-only — it does not touch `getOrgMetrics`).

---

### Edge Cases

- An incident with `incident.triggered` AND a later `incident.opened` on the same timeline (not
  observed live, not a documented flow) — `incident.opened`'s unconditional status assignment
  still wins if it occurs after `incident.triggered` in seq order, exactly as today; this feature
  only fills in the gap when `incident.opened` never appears at all, same as the
  `incident-events.ts` precedent it mirrors.
- An incident with no events at all (freshly created row, `lastSeq: -1`, feature 047 FR-003) is
  unaffected — it already folds to `status: null, open: true` today and continues to; this feature
  changes nothing about the zero-event case.
- `demo.marked`/`selfmon.marked`/`edge.provisional`/`stage.changed` event types remain outside
  `computeIncidentMetrics`'s switch, unchanged by this feature — `isExcludedFromMetrics` (a
  separate, already-correct function) is what reads `demo.marked`/`selfmon.marked` today, and stays
  that way.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: `computeIncidentMetrics` (`libs/org-metrics/src/metrics.ts`) MUST fold an
  `incident.triggered` event by defaulting `status` to `"open"` when no status has been set yet by
  an earlier event in the timeline — mirroring `incident-events.ts::applyEvent`'s own
  `incident.triggered` case (`status: state.status ?? 'open'`).
- **FR-002**: FR-001's default MUST NOT override a status already set by an `incident.opened` or
  prior `status.changed` event earlier in the same timeline — additive only, same override
  discipline the rest of the fold already uses.
- **FR-003**: `computeIncidentMetrics` MUST NOT fold `severity.proposed` into `severity` — a
  proposal stays a proposal; only a `severity.changed` event (an explicit decision) sets `severity`.
  This is a requirement to NOT change, not a new capability, but is stated explicitly given this
  feature otherwise widens what `incident.triggered` contributes to the fold.
- **FR-004**: Every incident whose only status-setting event is `incident.triggered` (no
  `incident.opened`, no `status.changed`) MUST be classified `open: true` (matching `status:
  "open"`) rather than the current `open: true` reached via `resolvedAt === null` on an undefined
  status — the observable behavior for this specific case is unchanged (still counted open), but it
  is now backed by a real, non-null status rather than an accidental default.
- **FR-005**: The org dashboard's Overview tab (`apps/web/src/pages/OrgDashboardPage.tsx`) MUST
  display a short, visible explanatory note near the MTTR/MTTA/Open/Resolved/Total stat tiles
  stating that demo and self-monitoring incidents are excluded from these totals.
- **FR-006**: FR-005's note MUST NOT require a network round-trip beyond the existing
  `metricsQuery` — static copy is sufficient (see Assumptions; this story does not require the API
  to report which/how-many incidents were excluded).
- **FR-007**: Neither FR-001-FR-004 nor FR-005-FR-006 may change `getOrgMetrics`'s or
  `OrgDashboardPage.tsx`'s behavior for any org/incident this feature does not target — a fold of
  an `incident.opened`-created incident, and every other tile/breakdown rendering, MUST be
  byte-identical to before this feature.

### Key Entities

- **`IncidentMetrics`** (`libs/org-metrics/src/types.ts`): the per-incident folded shape
  (`status`, `severity`, `open`, timings) this feature adds one new fold case to.
- **`incident.triggered`**: the timeline event the feature-002 trigger gateway appends instead of
  `incident.opened` for every automatically-created incident (CloudWatch, PagerDuty, Opsgenie,
  self-monitoring). Already folded by the sibling `incident-events.ts::applyEvent` projection;
  this feature brings `computeIncidentMetrics` to parity for the one field (`status`) that
  determines `open`/`resolved` classification.
- **Overview stat tiles / `Breakdown`** (`apps/web/src/pages/OrgDashboardPage.tsx`): the existing
  UI components this feature adds one static explanatory note to; no new component, no new prop
  shape beyond what's needed to render the note.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A trigger-originated incident (no `incident.opened` in its timeline) that is later
  moved to a resolved-like status via `status.changed` is counted under `resolvedIncidents`, not
  `openIncidents`, in `GET /o/:slug/metrics` — verified by a unit test on `computeIncidentMetrics`
  and, where practical, a live/integration check against a real trigger-created incident on `dev`.
- **SC-002**: `byStatus` in the org metrics rollup includes an entry for a trigger-originated
  incident's real status (whatever `status.changed` last set it to, or `"open"` if never changed) —
  it is no longer silently absent from the breakdown.
- **SC-003**: The Overview tab visibly states, in a location an admin encounters while looking at
  the stat tiles (not buried in a separate help page), that demo/self-monitoring incidents are
  excluded from the totals shown.
- **SC-004**: Every existing test for `computeIncidentMetrics`, `computeOrgMetrics`,
  `rollupOrgMetrics`, and `getOrgMetrics` continues to pass unchanged, plus new tests for the
  `incident.triggered` case — confirming FR-007 (byte-identical behavior for every case this
  feature doesn't target).

## Assumptions

- **`bySeverity` is only partially addressed by this feature, and this spec does not overclaim
  otherwise.** The issue's own acceptance criteria ask that `bySeverity`/`byStatus` "reflect the
  severity/status of every counted incident, including ones opened via `incident.triggered`." For
  `status`, User Story 1 delivers this in full (FR-001/FR-004). For `severity`, it does not and
  should not: `incident-events.ts`'s own `incident.triggered` case comment explains, under
  Principle V (human-in-the-loop), that `severity.proposed` is deliberately never promoted to a
  decided `severity` by any fold — doing so in `computeIncidentMetrics` would silently attribute an
  agent's proposal to the incident's severity of record. A trigger-originated incident whose
  severity was never explicitly confirmed via `severity.changed` correctly has no entry in
  `bySeverity` after this feature, same as before it. If the operator wants proposed-but-unconfirmed
  severities visible in the dashboard, that is a separate, deliberate product decision (whether/how
  to surface a proposal distinctly from a decision in aggregate stats) — not something this spec
  quietly decides by folding a proposal into a decided field.
- **User Story 2's note is static, not per-org-computed.** `getOrgMetrics` already knows
  `excludedFromMetrics` per incident but does not currently return an aggregate ("N incidents
  excluded") to the client, and adding that aggregate is a separate, larger surface change
  (new API field, versioning, whether it belongs in `OrgMetrics` or a separate response) than this
  small trust-fix warrants. A fixed, always-rendered explanatory sentence resolves the "why do
  these two screens disagree" confusion the issue reports without that larger change. Surfacing a
  live count of excluded incidents, if wanted later, is a follow-up idea, not silently folded in
  here.
- **Scope explicitly excludes** re-deriving what counts as "resolved-like" (`DEFAULT_RESOLVED_
  STATUSES`), changing which event types `isExcludedFromMetrics` reads, or touching the Incidents
  tab's own (separately correct) listing — this feature is scoped to the two gaps verified against
  live `dev` behavior and live source: the missing `incident.triggered` fold case, and the missing
  UI explanation.
