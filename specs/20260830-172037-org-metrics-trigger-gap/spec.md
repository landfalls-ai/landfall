# Feature Specification: Org Dashboard Metrics — Trigger-Incident Status Fold + Exclusion/Archived Explainer

**Feature Branch**: `20260830-172037-org-metrics-trigger-gap`
**Created**: 2026-08-30
**Status**: Draft (revised after senior design review — see `research.md` R5)
**Input**: User description: GitHub issue #1444 — "Home dashboard 'Total'/'Open' incident counts
silently exclude most incidents, with no explanation next to the full count in Incidents." Live on
`dev`, org `landfall`: `GET /o/landfall/metrics` reported `{"totalIncidents":7,"openIncidents":7,
"resolvedIncidents":0,"bySeverity":{},"byStatus":{"archived":2}}` while the Incidents tab one click
away showed 24 real incidents, ~19 archived.

## Scoping note (read before the user stories)

A senior design review (`research.md` R5) found this spec's first draft misdiagnosed its own
headline symptom. **`openIncidents === totalIncidents` on an org with two `archived` incidents is
not a bug in `computeIncidentMetrics` — it is the org-metrics fold's intentional, already-documented
policy working as designed.** `apps/web/src/lib/incidentEnd.ts:5-9` states outright that the
server's resolved-status classification (`DEFAULT_RESOLVED_STATUSES`,
`libs/org-metrics/src/types.ts`) "deliberately keeps `archived` out of its TERMINAL set (it is a
shelving action...)" — distinct from a genuine fix. Whether the *org dashboard specifically* should
nonetheless treat `archived` as its own bucket (neither "open work" nor "MTTR-resolved") is a real
product question, and the issue's own reporter already hedged it as open ("worth confirming with
the operator whether excluding synthetic incidents... is the intended semantics"). **This spec does
not decide that question and does not change `openIncidents`/`resolvedIncidents`/`bySeverity`
classification semantics.** It scopes to two independently-verified, non-controversial gaps:
closing a real (if narrower than first thought) fold gap for trigger-created incidents, and making
the Overview tab honest about what its numbers do and don't count — including the `archived`
distinction above, so an admin reading it understands the *existing, intentional* behavior instead
of mistaking it for broken data. See Assumptions for what is explicitly deferred to the operator
and what is filed as a separate, larger finding.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - The Overview tab explains what its totals do and don't count (Priority: P1)

`GET /o/:slug/metrics` deliberately excludes guided-demo and self-monitoring incidents from every
org-level metric (features 036/040, `excludedFromMetrics`), and deliberately does NOT count
`archived` as resolved (a shelving action, not a fix — `incidentEnd.ts:5-9`, `incident-events.ts`).
`apps/web/src/pages/OrgDashboardPage.tsx`'s Overview tab renders the MTTR/MTTA/Open/Resolved/Total
`Stat` tiles and the `Breakdown` blocks (`OrgDashboardPage.tsx:433-447`) with no footnote, tooltip,
or any text at all about either policy — confirmed by reading the full component. A first-time org
admin who lands on Home, notes the tile counts, then clicks "Incidents" one item away and sees a
substantially larger, differently-broken-down count (including archived incidents still shown as
"open" on Home) has no way to know either exclusion is intentional rather than broken data.

**Why this priority**: This is the direct, safe, non-behavior-changing answer to the issue's actual
complaint — "the dashboard gives ... no hint that it's a filtered subset" — without deciding the
open product question of whether `archived` should get its own bucket (Assumptions).

**Independent Test**: Load the Overview tab for an org that has at least one demo/self-monitoring
incident and at least one `archived` incident. Confirm a visible, discoverable note near the stat
tiles states (a) that demo and self-monitoring incidents are excluded from these totals, and (b)
that `archived` incidents are not counted as "Resolved" here (archiving shelves an incident; it
does not mark it fixed).

**Acceptance Scenarios**:

1. **Given** the Overview tab for an org with excluded (demo/self-monitoring) incidents, **When**
   the metrics tiles render, **Then** a short, visible note near the tiles states that demo and
   self-monitoring incidents are excluded from these totals.
2. **Given** the Overview tab for an org with at least one `archived` incident, **When** the
   metrics tiles render, **Then** the same or an adjacent note states that `archived` incidents
   count toward "Total" but not toward "Resolved," and still show as "Open" here.
3. **Given** an org with none of the above, **When** the tiles render, **Then** the note still may
   render (static, always-true copy) — this story does not require per-org detection of whether any
   incident is actually excluded/archived (see Assumptions).
4. **Given** the added note, **When** compared against the Incidents tab, **Then** an admin can
   read why the two screens' counts legitimately differ, without the numbers themselves changing —
   this story is UI copy only; it does not touch `getOrgMetrics`.

---

### User Story 2 - Trigger-originated incidents with no later status change get a real status (Priority: P2)

An org's incidents arrive by more than one path. A trigger source (a CloudWatch alarm, PagerDuty,
Opsgenie, self-monitoring) opens one automatically: the timeline goes straight to
`incident.triggered` (seq 0) + `severity.proposed` (seq 1), with **no `incident.opened` event ever
appended** (feature 002's trigger gateway). `libs/org-metrics/src/metrics.ts::computeIncidentMetrics`
— the fold behind every org's persisted `incident_metrics` row
(`incidents.service.ts::computeRollup`, read by `getOrgMetrics`) — sets `status` only from
`incident.opened` and `status.changed`. A trigger-originated incident that is **never** later
touched by a `status.changed` event therefore keeps `status: null` forever in the rollup: it
contributes nothing to `byStatus`, even though `apps/core-api/src/incidents/
incident-events.ts::applyEvent`'s sibling `incident.triggered` case (feature 040, T006a) already
defaults the equivalent field to `"open"` for the *other* (incident-state) projection.

**What this story does NOT do** (corrected after design review — see `research.md` R5/Must-Fix
2 & 4): it does not move any incident between `openIncidents` and `resolvedIncidents` — that split
is derived solely from `resolvedAt` (`IncidentMetrics.open = resolvedAt === null`), which is set
only inside the existing `status.changed` branch and is untouched by this story. An incident that
already receives a `status.changed` at any point (including into a resolved-like status) is folded
correctly today, before this change — this story's entire observable delta is populating `status`
(and therefore `byStatus`) for the narrower case of a trigger-created incident that has **never**
had any `status.changed` at all.

**Why this priority**: Real, source-verified, independent gap with an established in-repo
precedent to mirror — but a smaller and less user-visible delta than User Story 1 once the
misdiagnosis above is corrected.

**Independent Test**: Seed (or use a live trigger path) an incident created via `incident.triggered`
with no `incident.opened` and no `status.changed` ever appended. Confirm its folded
`IncidentMetrics.status` is `"open"` (not `null`) and that it appears under `byStatus.open` in
`GET /o/:slug/metrics` — for an *already-rebuilt* rollup row (see FR-004 on backfill; a
pre-existing persisted row is not automatically refreshed by this code change alone).

**Acceptance Scenarios**:

1. **Given** an incident whose timeline has `incident.triggered` and no `status.changed`, **When**
   its metrics are (re-)folded, **Then** `status` is `"open"` rather than `null`.
2. **Given** an incident created the traditional way (`incident.opened` present) or one that has
   received any `status.changed`, **When** it is folded, **Then** its status/severity/open/resolved
   behavior is byte-identical to before this change (FR-002).
3. **Given** a trigger-originated incident whose severity was only ever `severity.proposed`, never
   confirmed by an explicit `severity.changed`, **When** it is folded, **Then** `severity` stays
   `null` and it does not appear in `bySeverity` — a proposal is not folded into a decision here,
   matching `incident-events.ts`'s own documented precedent (Principle V-adjacent; see
   `research.md` R3).
4. **Given** the fold code change alone, with no new timeline event appended, **When** an org's
   existing, already-persisted `incident_metrics` rows are queried, **Then** they are NOT
   automatically updated (this requires the backfill mechanism in FR-004) — this scenario exists so
   an implementer does not assume the code change alone is observable in production.

---

### Edge Cases

- An incident with `incident.triggered` AND a later `incident.opened` on the same timeline (not
  observed live, not a documented flow) — `incident.opened`'s unconditional status assignment still
  wins if it occurs after `incident.triggered` in seq order, exactly as today.
- An incident with no events at all (freshly created row, `lastSeq: -1`, feature 047 FR-003) is
  unaffected — it already folds to `status: null, open: true` today and continues to. This is the
  *same shape* of gap User Story 2 closes for `incident.triggered`, but for the zero-event case;
  see Assumptions for why it is explicitly out of scope here rather than silently folded in.
- `demo.marked`/`selfmon.marked`/`edge.provisional`/`stage.changed` event types remain outside
  `computeIncidentMetrics`'s fold, unchanged by this feature.
- An org with zero incidents, or zero excluded/archived incidents, still renders User Story 1's
  static note (Acceptance Scenario 3) — this is intentional, not a bug to fix later.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The org dashboard's Overview tab (`apps/web/src/pages/OrgDashboardPage.tsx`) MUST
  display a short, visible explanatory note near the MTTR/MTTA/Open/Resolved/Total stat tiles
  stating (a) that demo and self-monitoring incidents are excluded from these totals, and (b) that
  `archived` incidents count toward "Total" but not "Resolved," and still show as "Open" here.
- **FR-002**: FR-001's note MUST NOT require a network round-trip beyond the existing
  `metricsQuery` — static copy is sufficient (this story does not require the API to report which
  or how many incidents were excluded/archived; see Assumptions).
- **FR-003**: `computeIncidentMetrics` (`libs/org-metrics/src/metrics.ts`) MUST fold an
  `incident.triggered` event, within its existing single-pass loop over loop-local accumulator
  variables (NOT a reducer over a `state` object — see `research.md` R5/Must-Fix 4 for why this
  distinction matters for the implementer), by defaulting the loop-local `status` accumulator to
  `"open"` only when it is still unset at that point in the loop: `status = status ?? 'open'`. This
  mirrors the *behavior* (not the code shape) of `incident-events.ts::applyEvent`'s
  `incident.triggered` case.
- **FR-004 (backfill)**: Because `incident_metrics` is a persisted projection that is only
  re-folded on a new timeline-event append (`refreshProjections`) or when a row is entirely absent
  (`getOrgMetrics`'s lazy backfill) — neither of which is triggered by a fold *code* change alone —
  this feature MUST include an operator-runnable way to bring existing, already-persisted rows up
  to date: a one-shot script (or equivalent) that calls the already-existing
  `IncidentsService.rebuildIncidentMetrics(slug)` for every tenant. Without this, FR-003 has zero
  observable effect on any incident that existed before this feature's code deployed.
- **FR-005**: `computeIncidentMetrics` MUST NOT fold `severity.proposed` into `severity` — a
  proposal stays a proposal; only an explicit `severity.changed` sets `severity`. This is a
  requirement to NOT change, stated explicitly because FR-003 otherwise widens what
  `incident.triggered` contributes to the fold.
- **FR-006**: FR-003's default MUST NOT override a status already set by an earlier event in the
  same timeline (an `incident.opened`, or any `status.changed`) — additive only. (Corrected
  rationale, `research.md` Must-Fix 5: this is NOT "the same override discipline the rest of the
  fold already uses" — `incident.opened` and `status.changed` both unconditionally overwrite;
  FR-003's branch is the only one that defers to an existing value, which is what makes "earlier
  event wins" hold given the loop processes events in ascending seq order.)
- **FR-007**: FR-003 does not, by itself, change `IncidentMetrics.open`/`resolvedAt`/
  `openIncidents`/`resolvedIncidents`/`mttaMs`/`mttrMs`/`bySeverity` for ANY incident — those are
  derived solely from `resolvedAt`, set only inside the (unchanged) `status.changed` branch. FR-003's
  only observable effect is populating a previously-null `status` (and therefore `byStatus`) for the
  narrow case in User Story 2.
- **FR-008**: Neither FR-001/FR-002 nor FR-003/FR-004/FR-006/FR-007 may change behavior for any
  org/incident/timeline shape this feature does not target — byte-identical output required for
  every other case.

### Key Entities

- **`IncidentMetrics`** (`libs/org-metrics/src/types.ts`): the per-incident folded shape this
  feature adds one new fold branch to (`status` only).
- **`incident.triggered`**: the timeline event the feature-002 trigger gateway appends instead of
  `incident.opened` for every automatically-created incident. Already folded (for `status`) by the
  sibling `incident-events.ts::applyEvent` projection; this feature brings `computeIncidentMetrics`
  to parity for that one field, in its own loop/local-variable idiom (not a copy of the reducer).
- **`DEFAULT_RESOLVED_STATUSES`** (`libs/org-metrics/src/types.ts`): the org-metrics resolved-status
  classification. Explicitly and deliberately NOT changed by this feature — `archived` stays
  excluded from it, per the documented policy in `apps/web/src/lib/incidentEnd.ts:5-9` (see
  Scoping note and Assumptions).
- **Overview stat tiles / `Breakdown`** (`apps/web/src/pages/OrgDashboardPage.tsx`): the existing
  UI components this feature adds one static explanatory note to.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: The Overview tab visibly states, in a location an admin encounters while looking at
  the stat tiles (not a separate help page), both (a) that demo/self-monitoring incidents are
  excluded, and (b) that `archived` incidents are not counted as "Resolved" here.
- **SC-002**: A trigger-originated incident whose timeline has `incident.triggered` and no
  `status.changed` folds to `status: "open"` (not `null`) and appears under `byStatus.open` — for a
  rollup row that has been (re)computed after this feature's code change (via the FR-004 backfill,
  the normal write-refresh path, or lazy backfill for a row that never existed).
- **SC-003**: Every existing test for `computeIncidentMetrics`, `computeOrgMetrics`,
  `rollupOrgMetrics`, `getOrgMetrics`, and `OrgDashboardPage`'s Overview tab continues to pass
  unchanged, plus new tests for the `incident.triggered` case (FR-008).
- **SC-004**: The FR-004 backfill script runs successfully against a `dev`-shaped dataset (or the
  integration-test stack) and its rebuilt-count return value matches the number of incidents in the
  target tenant(s).

## Assumptions

- **Whether `archived` should be its own bucket in `OrgMetrics` (neither counted as "Open" nor
  "Resolved," or excluded from `openIncidents` specifically) is an explicit, deferred product
  decision, not resolved by this spec.** The issue's own reporter hedged exactly this ("worth
  confirming with the operator whether excluding synthetic incidents itself... is the intended
  semantics"), and the codebase already documents a deliberate distinction between "resolved" (a
  genuine fix, `DEFAULT_RESOLVED_STATUSES`) and "archived" (a shelving action,
  `incidentEnd.ts:5-9`, `incident-events.ts`'s `demo.marked`/lifecycle comments) — changing that
  classification is a business-semantics decision this spec does not make unilaterally. User Story
  1's note is the safe, non-behavior-changing response: explain the existing behavior rather than
  silently change it. If the operator later decides `archived` should get its own bucket, that is a
  new, separate spec (it changes `OrgMetrics`'s shape/semantics, a larger surface than this one).
- **`DeclareIncidentButton`'s manual-declare path never appends `incident.opened`** (confirmed:
  `apps/web/src/features/org/DeclareIncidentButton.tsx` calls `createIncident(slug)` and navigates
  to the war room with no timeline event appended at all — the incident starts at `lastSeq: -1`,
  `status: null`). This means a materially large class of human-declared incidents are event-less
  and stay `status: null`/`open: true` regardless of this feature (same shape of gap as User Story
  2, but for a much larger and more central population of incidents than the trigger path). This is
  a real, separate, larger finding — confirmed live rather than assumed — and is **out of scope**
  for this spec: fixing it means deciding whether/how the primary declare flow should append a
  lifecycle event, which is a bigger product/architecture question than a two-story metrics-fold
  fix should decide inline. Filed as a new GitHub issue for `feature-validation` to triage
  separately, referenced from this feature's PR description.
- **`bySeverity`'s emptiness in the live example may not be fully explained by the
  `severity.proposed` policy alone** (`research.md` Must-Fix 7) — it may also stem from the
  event-less-incident finding above. This spec does not claim FR-005 (preserving the
  no-promotion policy) fixes `bySeverity` population generally; it only confirms FR-005 preserves a
  real, deliberate, already-tested policy while FR-003 is added alongside it.
- User Story 1's note is static, not per-org-computed — `getOrgMetrics` does not currently return
  an aggregate count of excluded/archived incidents, and adding that aggregate (new API field,
  versioning) is a separate, larger change than this trust-fix warrants.
- Scope explicitly excludes: re-deriving `DEFAULT_RESOLVED_STATUSES` itself, changing which event
  types `isExcludedFromMetrics` reads, touching the Incidents tab's own listing, and the zero-event
  incident case (both trigger- and manual-declare-originated) beyond what's stated above.
