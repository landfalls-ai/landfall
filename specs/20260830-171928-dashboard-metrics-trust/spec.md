# Feature Specification: Org Dashboard Metrics Trust Gap

**Feature Branch**: `20260830-171928-dashboard-metrics-trust`
**Created**: 2026-08-30
**Status**: Draft
**Input**: User description: "Home dashboard 'Total'/'Open' incident counts silently exclude most
incidents, with no explanation next to the full count in Incidents, and the org-metrics fold never
handles `incident.triggered` the way the incident read-model already does." (GitHub issue
landfalls-ai/landfall#1444, priority:p1, validated:accepted, area:onboarding-ux)

## Scoping Note (verified against live source, not assumed)

Issue #1444 reported a live discrepancy (org `landfall` on `dev`: Overview showed "Total 7" while
Incidents listed 24) and offered two suggested fixes. Reading the current `dev` tree confirms one
diagnosis, corrects a second, and finds a third condition that looks like a bug but is documented,
intentional behavior:

1. **The 17-incident gap (24 vs. 7) is the `demo.marked`/`selfmon.marked` exclusion working exactly
   as designed (features 036/040) — CONFIRMED, not a defect.**
   `libs/org-metrics/src/exclusion.ts`'s `isExcludedFromMetrics` and
   `apps/core-api/src/incidents/incidents.service.ts:731`'s `getOrgMetrics` (the exclusion
   filter/rollup return is at `:776-777`) already filter these out before rolling up. The actual gap
   is that **nothing on screen says so** —
   `apps/web/src/pages/OrgDashboardPage.tsx` renders the `Stat`/`Breakdown` blocks
   (lines 434-446) with no footnote, tooltip, or any explanatory text at all. This is this spec's
   Story 2.
2. **`computeIncidentMetrics` (`libs/org-metrics/src/metrics.ts`) has no case for `incident.triggered`
   — CONFIRMED STILL OPEN, but only half of the issue's own suggested fix is correct.** The issue
   suggested "porting the `incident.triggered` handling that `incident-events.ts` already has" as if
   it were one fix. Reading `apps/core-api/src/incidents/incident-events.ts:247-258` (the read-model
   fold) shows it actually does two different things on `incident.triggered`, and only one should be
   copied:
   - It defaults `status` to `'open'` when not already set (the feature-040/T006a repair, applied
     because the trigger gateway never appends `incident.opened`). **This half MUST be ported** — it
     is exactly the gap that leaves `byStatus` silently missing every trigger-created incident that
     has no later `status.changed`.
   - It does **NOT** fold `severity.proposed` into `severity` — and the code says exactly why,
     in the comment directly above the case (`incident-events.ts:242-246`): *"a proposal is not a
     decision (Principle V)... [folding it] would silently turn an agent's suggestion into the
     incident's severity of record."* Every trigger-created incident's severity arrives ONLY as
     `severity.proposed` (`apps/core-api/src/triggers/triggers.service.ts:491-503`), never as
     `severity.changed`, unless a human later types an explicit severity change
     (`apps/web/src/incidents/LiveIncident.tsx`'s generic event-append form is the only
     user-facing/production path that produces one — `libs/simulation/src/demo-incidents.ts` also
     seeds `severity.changed` directly into demo timelines, but those are metrics-excluded, so the
     argument is unaffected). **This half MUST NOT be ported.** `bySeverity` staying sparse for
     undecided-severity incidents is the read-model's own deliberate human-in-the-loop behavior,
     not a bug this feature should paper over by inventing a second, divergent severity source for
     metrics alone.
3. **`openIncidents === totalIncidents` even with `archived` incidents present is ALSO
   intentional, not a bug — a separate finding from the issue's own diagnosis.** The issue's live
   example showed `"byStatus":{"archived":2}` alongside `openIncidents: 7 === totalIncidents: 7`,
   which looks like the same kind of undercount bug. It is not:
   `libs/org-metrics/src/types.ts`'s `DEFAULT_RESOLVED_STATUSES` (`resolved`, `closed`, `mitigated`,
   `recovered`, `done`) deliberately excludes `archived`, and two independent, already-shipped
   comments say so: `incident-events.ts:365`'s `TERMINAL_INCIDENT_STATUSES` docstring — *"`archived`
   is deliberately NOT terminal here: it is a shelving action"* — and
   `apps/core-api/src/edge/join-before-create.resolver.ts:139-141`, which unions `archived` onto
   its OWN local `CLOSED_STATUSES` set precisely *because* the shared metrics vocabulary excludes
   it — *"`archived`... is not a resolution anyone declared, so it is not in the metrics
   vocabulary."* (Senior review note: that second comment is explaining its own call site's
   choice, not independently re-declaring the org-metrics policy — but the underlying fact it
   relies on, that `archived` is absent from `DEFAULT_RESOLVED_STATUSES`, is the same one
   `incident-events.ts:365` states directly, so the conclusion holds.) This spec does not change
   that classification; it is called out here only so the fold fix (Story 1) is not mistaken for
   also fixing this, and so a reviewer does not later "fix" it again by surprise.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Trigger-created incidents get a real status in org metrics (Priority: P1)

An organization has incidents opened by `TriggersService.ingest`'s trigger gateway (PagerDuty,
Opsgenie, the GitHub App, CloudWatch/SNS-driven alerts, manual session declares) that were never
given an explicit `status.changed` event — today nearly all of them, since the trigger path's own
two seed events are `incident.triggered` + `severity.proposed`, never `incident.opened`. (Senior
review note: self-monitoring incidents append the identical `incident.triggered` +
`severity.proposed` pair via a separate path, `SelfmonService`, but are unconditionally excluded
from org metrics regardless of status via `isExcludedFromMetrics` — Scoping Note point 1 — so this
story's real beneficiaries are non-demo, non-selfmon trigger-created incidents specifically, not
"trigger-created incidents" in general.) Reading the org's metrics today
(`GET /o/:slug/metrics`), these incidents contribute to `totalIncidents`/`openIncidents` (via the
`open` field, unaffected by this fix) but are silently invisible in `byStatus`, because
`computeIncidentMetrics` only sets `status` from `incident.opened` or `status.changed`. After this
fix, the same incidents get `status: 'open'` — the same default the incident read-model already
gives them — and show up in `byStatus` like every other open incident.

**Why this priority**: This is the concrete, testable half of issue #1444's two suggested fixes,
and the one with a clean, already-precedented correct implementation (feature 040's own T006a
repair, ported to a second fold).

**Independent Test**: Feed `computeIncidentMetrics` a timeline whose only "opening" event is
`incident.triggered` (no `incident.opened`, no `status.changed`) and confirm `status === 'open'`
and `severity === null`; separately, feed one that also carries `severity.proposed` and confirm
`severity` is still `null` (FR-002 — the negative case is exactly as load-bearing as the positive
one here).

**Acceptance Scenarios**:

1. **Given** an incident timeline `[incident.triggered, severity.proposed]` and no other events,
   **When** `computeIncidentMetrics` folds it, **Then** `status === 'open'` and `open === true`.
2. **Given** the same timeline, **When** folded, **Then** `severity === null` — a proposed severity
   is never promoted to the fold's `severity` field.
3. **Given** an org whose only counted incidents are trigger-created with no `status.changed`,
   **When** `GET /o/:slug/metrics` is read, **Then** `byStatus` contains an `"open"` entry counting
   them (previously: omitted from `byStatus` entirely, though still counted in `totalIncidents`).
4. **Given** an incident timeline `[incident.triggered, status.changed→'archived']`, **When**
   folded, **Then** `status === 'archived'` (unaffected — `status.changed` already overrides) and
   `open === true` (unaffected — `open` is computed as `resolvedAt === null`, and `resolvedAt` is
   only ever set inside the `status.changed` branch when `isResolved(next)` is true; `'archived'`
   is not in `DEFAULT_RESOLVED_STATUSES`, so `isResolved` never fires for it and `resolvedAt` stays
   `null` — confirmed intentional per the Scoping Note; this feature does not change that
   mechanism).

---

### User Story 2 - The Overview screen explains its own numbers (Priority: P1)

A first-time org admin lands on Home (Overview tab), sees the MTTR/MTTA/Open/Resolved/Total stat
block and the By severity/By status breakdowns, then clicks "Incidents" and sees a much larger,
differently-shaped set of incidents. Today nothing on the Overview tab hints that demo and
self-monitoring incidents are deliberately excluded from these numbers — the two screens simply
look contradictory. After this fix, a short, always-visible note next to the stat block says so.

**Why this priority**: This is the trust-facing half of the issue — equally weighted P1, since a
number that looks broken on the very first screen after sign-in is exactly the onboarding-trust
problem the reporting routine (`onboarding-ux-auditor`) exists to catch, and it requires no backend
change to ship independently of Story 1.

**Independent Test**: Render the Overview tab's metrics block and confirm a note is present stating
that demo/self-monitoring incidents are excluded, without needing any specific metrics values.

**Acceptance Scenarios**:

1. **Given** the Overview tab with metrics loaded, **When** it renders, **Then** a short,
   always-visible note near the stat block states that demo and self-monitoring incidents are not
   included in these counts.
2. **Given** an org with zero excluded incidents (a brand-new org with no guided demo run yet and
   no self-monitoring alarms), **When** the Overview tab renders, **Then** the note is still shown
   (unconditional — the note explains the metric's *scope*, not today's specific gap; a
   conditionally-appearing note that only shows up once a discrepancy already exists would itself
   be confusing the first time it appears).
3. **Given** the note, **When** a screen reader or a sighted user reads it, **Then** it is real
   visible/accessible text, not only a hover-only `title` tooltip a mouse user could miss — matching
   the "or visibly explain why they don't" wording of the issue's own acceptance criteria (a hover
   tooltip is fine as a *supplement*, per Edge Cases, not as the only channel).

---

### Edge Cases

- Does this change the metrics-exclusion policy itself (which incidents count at all)? No —
  Scoping Note point 1 and FR-006 make this explicit; `isExcludedFromMetrics` is unchanged. The
  issue itself only asked the operator be *consulted* on that separately ("worth confirming... is
  the intended semantics") — this spec does not decide it.
- Does this change `DEFAULT_RESOLVED_STATUSES` or otherwise make `archived` terminal? No — Scoping
  Note point 3; that is documented, intentional behavior elsewhere in the codebase, not this
  feature's to relitigate.
- What happens to already-persisted `incident_metrics` rows for incidents that predate this fix?
  They are NOT automatically recomputed — `IncidentsService.computeRollup` only reruns on a new
  timeline append (`refreshProjections`) or via the existing, already-shipped
  `rebuildIncidentMetrics(slug, opts?)` repair method (feature 047 US3), which today has no HTTP
  route or CLI entry point — its only caller in the whole repository is
  `apps/core-api/test/integration/incident-metrics-rebuild.integration-spec.ts`. This feature does
  not add one (no request-path use case established); `tasks.md`'s live-verification phase instead
  exercises the existing method directly (e.g. via a Nest REPL/ad hoc script) against `dev`'s
  `landfall` org, and records the before/after `byStatus` shape, rather than silently leaving already
  wrong-shaped historical rows unfixed and unremarked.
- Can the Story 2 note be a plain inline `<p>` with no test seam? No — FR-005 requires it be its
  own small, pure presentational component, specifically so it has an independent test seam this
  page's own heavier, `import.meta`-using API client does not allow (`apps/web/jest.config.ts`'s
  own header comment explains why: no jsdom/testing-library, and page-level tests deliberately
  avoid the API client). (Senior review correction: the first draft of this spec cited
  `apps/web/src/features/org/DeclareIncidentButton.tsx`/`SloPanel.tsx` as precedent for "a
  presentational component with no data-fetching import" — both actually DO import the API client
  (`../../api`), the opposite of the property this FR needs, and neither has a test file. The real
  precedent — a small component with no API-client import, tested via `renderToStaticMarkup` — is
  `apps/web/src/ds/SourceBadge.tsx`/`SourceBadge.test.tsx` and
  `apps/web/src/features/shared/Attribution.tsx`/`Attribution.test.tsx`; FR-005 is corrected to
  cite those instead. Placing the new component under `features/org/` alongside the two siblings
  is still fine as a matter of directory organization — it just is not, as first claimed,
  inheriting an existing test pattern from that specific directory.)
- Does the new note also explain why `openIncidents`/`byStatus` still show `archived` incidents as
  "open" (a second, separate on-screen oddity, e.g. "Open 7 / By status: open 5, archived 2")? No —
  deliberately out of scope (Scoping Note point 3: this is intentional, pre-existing behavior, not
  something Story 1 changes or introduces). This is a known, explicitly-recorded residual gap the
  note does NOT cover, not something SC-004 claims to close — left for a human to decide whether it
  is worth its own follow-up idea, consistent with how this spec already declines to relitigate the
  `archived` classification.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: `computeIncidentMetrics` (`libs/org-metrics/src/metrics.ts`) MUST fold an
  `incident.triggered` event by defaulting `status` to `'open'` when no status has been set yet —
  the same additive default `incident-events.ts`'s `applyEvent` already applies for the identical
  event (feature 040 T006a) — so a trigger-only incident is never left with `status: null` in the
  org-metrics fold.
- **FR-002**: The fix MUST NOT fold `severity.proposed` into `severity` under any circumstance —
  matching `incident-events.ts`'s own explicit, documented non-fold (Principle V: a proposal is not
  a decision). This is a negative requirement with its own acceptance scenario (Story 1, Scenario
  2), not merely the absence of a change.
- **FR-003**: The fix MUST NOT change `openedAt` derivation, `DEFAULT_RESOLVED_STATUSES`, or the
  `open`/`resolvedIncidents` classification — only `status` gains the new default; every other
  field's derivation is untouched.
- **FR-004**: The Overview tab (`apps/web/src/pages/OrgDashboardPage.tsx`) MUST render a short,
  always-visible, non-hover-only note near the MTTR/MTTA/Open/Resolved/Total stat block stating
  that demo and self-monitoring incidents are excluded from these counts. This note explains ONLY
  that exclusion — it is not required to (and per Edge Cases, does not) explain the separate,
  pre-existing `archived`-counts-as-open behavior.
- **FR-005**: The note MUST be implemented as its own small, pure presentational component with no
  data-fetching import, independently unit-tested via `renderToStaticMarkup` the way
  `apps/web/src/ds/SourceBadge.tsx` and `apps/web/src/features/shared/Attribution.tsx` already are
  — not inline JSX in the page with no test seam. It MAY live under `apps/web/src/features/org/`
  for directory organization, but that placement is not itself the precedent (see Edge Cases).
- **FR-006**: The fix MUST NOT change which incidents are excluded from org metrics
  (`isExcludedFromMetrics`, features 036/040) — this feature only adds a fold correctness fix
  (FR-001/002) and a UI explanation (FR-004/005) of the existing, unchanged policy.
- **FR-007**: This feature MUST NOT introduce a new HTTP route or CLI entry point to trigger
  `rebuildIncidentMetrics` — it already exists as an operator/test repair method; exercising it for
  live verification (`tasks.md` Phase 2) uses the existing method directly, not new plumbing.

### Key Entities

Not applicable — this feature changes fold logic and adds a presentational UI note; no new or
modified data model, migration, or persisted entity (the `incident_metrics` row shape is unchanged,
only certain rows' `status` value will differ once recomputed).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: For a timeline whose only opening event is `incident.triggered`, folding it yields
  `status: 'open'` where it previously yielded `status: null` (verified by unit test).
- **SC-002**: For the same class of timeline, `severity` remains `null` after the fix, exactly as
  before — proving FR-002's negative requirement holds (verified by unit test).
- **SC-003**: On a live org with trigger-created, status-undecided incidents, `byStatus` in
  `GET /o/:slug/metrics` includes an `"open"` count for them after
  `rebuildIncidentMetrics` is run — verified live, not merely asserted plausible, per `tasks.md`
  Phase 2.
- **SC-004**: The Overview tab visibly (not hover-only) explains the demo/self-monitoring exclusion
  specifically — not every possible discrepancy a viewer might notice (see Edge Cases' recorded
  `archived` residual gap) — on every render where metrics are shown, verified by a component-level
  test and a live screenshot of `dev`'s org Overview tab.

## Assumptions

- Issue #1444's own two acceptance-criteria items map onto this spec's two stories: "Overview
  metrics either match... or visibly explain why they don't" → Story 2; "`bySeverity`/`byStatus`
  reflect... every counted incident, including ones opened via `incident.triggered`" → Story 1,
  achieved for `status` only — the Scoping Note documents, with file:line evidence, why the
  equivalent claim for `severity` is not achievable without violating this codebase's own
  human-in-the-loop principle, and this spec does not attempt it.
- Whether `totalIncidents` itself should ever include synthetic/self-monitoring incidents (the
  issue's own "worth confirming with the operator" hedge) is explicitly NOT decided by this spec —
  left for a human, consistent with the issue's own wording, not silently resolved either way.
- A representative `dev` org with real trigger-created incidents (the same `landfall` org the issue
  itself was observed against) is available for this feature's live-verification step. Because
  self-monitoring incidents are excluded from metrics regardless of this fix (see Story 1's senior
  review note), the live check MUST first record how many of that org's *counted, non-excluded*
  incidents are trigger-created with no `status.changed` — if that count is zero, a "no change
  observed" result means the fix had nothing to act on there, not that it failed, and `tasks.md`
  must be able to tell the two apart rather than reading silence as success.
