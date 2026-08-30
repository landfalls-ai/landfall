# Feature Specification: Org Dashboard Metrics — Explain the Filter, Stop Undercounting Triggered Incidents

**Feature Branch**: `20260830-171643-org-dashboard-metrics-undercount`
**Created**: 2026-08-30
**Status**: Draft (revised after senior design review — see research.md)
**Input**: User description: GitHub issue #1444 (landfalls-ai/landfall) — "Home dashboard 'Total'/'Open' incident
counts silently exclude most incidents, with no explanation next to the full count in Incidents"

## Scoping Note

Issue #1444 reports what reads as one bug but is actually several independent things. A senior design review
(constitution v1.3.0, recorded in full in `research.md`) verified each against the live `dev` tree and corrected
this spec's first draft in several places — this note reflects the corrected scope, not the original reading:

1. **Working as designed, but unexplained.** An incident carrying a `demo.marked` event with payload
   `synthetic: true`, or a `selfmon.marked` event with payload `selfMonitoring: true`
   (`libs/org-metrics/src/exclusion.ts::isExcludedFromMetrics`), is *deliberately* excluded from org metrics
   (features 036/040). The dashboard currently gives a first-time org admin no hint that this filter exists, so
   the Overview tab disagreeing with the Incidents tab's raw list reads as broken data. **In scope**: add that
   explanation to the UI.
2. **A genuine, narrow fold gap.** `computeIncidentMetrics` (`libs/org-metrics/src/metrics.ts`) folds `status`
   only from `incident.opened`/`status.changed` — it has no case for `incident.triggered`. The sibling fold in
   `apps/core-api/src/incidents/incident-events.ts::applyEvent` was already patched for this under feature 040,
   for `status` only (defaulting an unset status to `'open'` the instant a trigger-originated incident exists) —
   confirmed it does **not** do the same for `severity` (its own comment: "a proposal is not a decision",
   Principle V — `severity.proposed` is deliberately never promoted). **In scope**: port the same `status`
   default, on the same terms, into `computeIncidentMetrics`. **Explicitly out of scope**: synthesizing `severity`
   for `incident.triggered`-only incidents.
3. **What FR-002 (below) actually changes, precisely — the review corrected an overclaim here.** `open`/
   `openIncidents`/`resolvedIncidents` are already computed from `resolvedAt`, not `status` — a triggered-only
   incident already reads as `open: true` today and is already counted correctly. **The fold gap affects
   `byStatus` only**: a triggered-only incident's `null` status makes it invisible in the `byStatus` breakdown
   until its first `status.changed`. This spec's first draft claimed the fix would also correct
   `openIncidents === totalIncidents`-style symptoms; that particular live symptom (from the issue's own repro,
   an org with `'archived'` incidents still reading as open) is caused by `'archived'` not being a member of
   `DEFAULT_RESOLVED_STATUSES` (`libs/org-metrics/src/types.ts`) — a separate, pre-existing classification
   question this feature does not touch (FR-006) and does not fix. Recorded here as an explicit non-goal rather
   than silently dropped, so this feature isn't graded against a promise it can't keep.
4. **A gap the first draft missed entirely: fixing the fold changes nothing anyone can see without a data
   repair.** `IncidentsService.getOrgMetrics` reads a *persisted* `incident_metrics` projection row per incident
   (populated once, at append time, and re-folded only when a **new** event appends to that incident) — it does
   not re-fold every timeline on every read. A trigger-originated incident that has had no event appended since
   its `incident.triggered`/`severity.proposed` pair already has a persisted row computed under the *old* fold,
   and nothing re-computes it just because the fold's code changes. **In scope**: FR-008 below, requiring the
   existing (feature 047) manual repair path to be run as part of shipping this fix, not left as an unstated
   assumption.
5. **Out of scope, unchanged from the original issue read**: any UI/data change beyond (1) and (2)+(4); the
   cold-start Ollama aside mentioned nowhere in this issue (that was #1208's own hedge, unrelated here).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Understand why Home and Incidents disagree (Priority: P1)

A first-time org admin lands on the org Home/Overview tab right after signing in, sees the MTTR/MTTA/Open/
Resolved/Total stat tiles and the By-severity/By-status breakdowns, then clicks "Incidents" in the left rail and
sees a materially different, larger count and a different status mix for the same organization.

**Why this priority**: This is literally the first data screen a new admin sees after sign-in. An unexplained
disagreement between the two very next screens reads as "this product's data is broken," which is a first-impression
trust problem for a product whose entire pitch is trustworthy incident data — worse than the underlying counts being
wrong, and cheaper to fix.

**Independent Test**: Load the Overview tab. Confirm the tab now carries visible text stating that guided-demo and
self-monitoring incidents are excluded from the totals shown, rendered unconditionally (not gated behind the
metrics query finishing) so it is present even during the loading/error states. This story ships and is verifiable
with zero change to `computeIncidentMetrics` — it is a UI-only addition, and (per research.md's review of this
app's test setup — no jsdom, `renderToStaticMarkup` only) unconditional rendering is also what makes it testable at
all under this app's own test conventions.

**Acceptance Scenarios**:

1. **Given** any org (with or without a currently-excluded incident — see Edge Cases), **When** an admin views the
   Overview tab, **Then** plain-language text (not raw event-type names — see FR-004) states that guided-demo and
   self-monitoring incidents are excluded from these totals, visible before or independent of the metrics data
   finishing its load.
2. **Given** an org with zero demo/self-monitoring incidents, **When** an admin views the Overview tab, **Then**
   the same standing explanatory text is present — it documents standing behavior, not a per-org conditional.

---

### User Story 2 - Triggered incidents get a real status in the breakdown, like any other counted incident (Priority: P1)

An org has incidents that were opened by the trigger gateway or self-monitoring (never receiving an
`incident.opened` event) and have had no `status.changed` event since. Today those incidents are correctly
*counted* in `totalIncidents`/`openIncidents`/`resolvedIncidents` (those derive from `resolvedAt`, unaffected by
this story), but they are invisible in the `byStatus` breakdown, because `computeIncidentMetrics` has folded no
status for them at all.

**Why this priority**: Silently-null status for a whole class of already-counted incidents is a correctness gap in
data the org already trusts enough to look at — the same class of gap the sibling `incident-events.ts` fold was
already fixed for, just never ported to this fold.

**Independent Test**: Feed `computeIncidentMetrics` a synthetic timeline that starts with `incident.triggered` (no
`incident.opened`) and has no further events. Confirm the returned `status` is `'open'` (not `null`), matching
what `incident-events.ts::applyEvent` already does for the same input shape, and that the incident now appears in
`byStatus['open']`. Independently testable and shippable with no UI change — but see FR-008: shippable does not
mean *visible* on an existing org's dashboard without the accompanying data repair.

**Acceptance Scenarios**:

1. **Given** a timeline whose only event is `incident.triggered` (no `incident.opened`), **When**
   `computeIncidentMetrics` folds it, **Then** the result's `status` is `'open'`, not `null`.
2. **Given** the same timeline plus a later `status.changed` to any status, **When** folded, **Then** that later
   status wins (`incident.triggered` only fills `status` when unset — any `incident.opened` or `status.changed` at
   any later seq position still overrides it, whether that occurs before or after the point the default would
   otherwise have applied) — matching `incident-events.ts`'s own `state.status ?? 'open'` default.
3. **Given** a timeline whose only event is `incident.triggered` (no `severity.changed` ever appended), **When**
   folded, **Then** `severity` remains `null` and the incident does **not** appear in `bySeverity` — the
   deliberate non-goal from the Scoping Note; a regression test must lock this in as intended, not something a
   later change accidentally "fixes."
4. **Given** an org whose `incident_metrics` rows were computed before this fix shipped, **When** an admin views
   the Overview tab immediately after deploy, with no data repair run, **Then** `byStatus` still shows the old,
   incorrect (missing) counts for those incidents — this is expected per FR-008, not a bug in this story; FR-008's
   own acceptance is what covers the repair.

### Edge Cases

- An org with only demo/self-monitoring incidents and zero real incidents: Overview shows all-zero stats plus the
  same standing explanatory text — not a special "no real incidents" empty state (out of scope; the existing
  loading/error/skeleton states already cover general emptiness).
- A pre-existing incident that already has a non-null `status` folded from `incident.opened` or a `status.changed`
  event: the new `incident.triggered` case must never override an already-set `status` (mirrors
  `incident-events.ts`'s `state.status ?? 'open'` precedent, which is a fill-when-unset default, not a
  last-writer-wins assignment like the two existing cases) — an org's existing, already-correct metrics must not
  change shape from this fix.
- `'archived'`-status incidents continuing to read as `open` in `openIncidents`/`resolvedIncidents`: explicitly
  not addressed by this feature (Scoping Note item 3) — `resolvedStatuses` is untouched (FR-006).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: `computeIncidentMetrics` MUST fold an `incident.triggered` event by defaulting `status` to `'open'`
  only when no status has been set yet by an earlier-in-sequence event — the same default
  `incident-events.ts::applyEvent` already applies for this event type — without altering behavior for any
  timeline that already has a status by the time `incident.triggered` is (or would be) encountered.
- **FR-002**: `computeIncidentMetrics` MUST NOT synthesize a `severity` value from `incident.triggered` alone.
  `severity` remains `null` for a triggered-only incident until an explicit `severity.changed` event appends one —
  matching `incident-events.ts`'s deliberate non-promotion of `severity.proposed`.
- **FR-003**: FR-001 changes `byStatus` only. `open`/`openIncidents`/`resolvedIncidents` already derive solely
  from `resolvedAt` (`resolvedAt === null` ⇒ `open`) and are already correct for a triggered-only incident today
  — this requirement exists so a reviewer can confirm FR-001 introduces no *additional* rollup change, not to
  imply one is needed.
- **FR-004**: The org Home/Overview tab (`OrgDashboardPage.tsx`) MUST render, unconditionally within the Overview
  tab (i.e. not gated behind the metrics query resolving — see FR-005 and research.md's review of this app's test
  conventions), plain-language text stating that guided-demo and Landfall self-monitoring incidents are excluded
  from the totals shown. The existing native-tooltip (`title="..."`) pattern already used on the two `<Badge>`
  elements inside `IncidentRow` on this same page MAY be reused; a persistent inline caption is an acceptable
  alternative — the requirement is unconditional presence and plain-language wording, not any specific control.
- **FR-005**: The explanatory text from FR-004 MUST be present regardless of whether the current org actually has
  any excluded incidents (static, always-on documentation of standing behavior — see Edge Cases) and MUST NOT
  require a second network call or new field on the metrics response to decide whether to render.
- **FR-006**: This feature MUST NOT change what counts as excluded (`isExcludedFromMetrics`'s predicate),
  MUST NOT change `resolvedStatuses`/status-classification defaults (including whether `'archived'` is
  resolved-like — Scoping Note item 3), and MUST NOT add a new metrics event type or endpoint — scope is limited
  to (a) one additive fold case, (b) one explanatory UI addition, and (c) the one-time data repair in FR-008.
- **FR-007**: Existing unit tests for `computeIncidentMetrics`/`rollupOrgMetrics` (`libs/org-metrics/test/*.spec.ts`
  — confirmed none currently construct an `incident.triggered` timeline, so none assert the bug) MUST continue to
  pass unmodified. There is currently no test file for `OrgDashboardPage.tsx` at all (confirmed) — FR-004's new
  coverage is net-new, not a modification.
- **FR-008**: Because `getOrgMetrics` reads a persisted per-incident `incident_metrics` projection row that is
  re-folded only when a *new* event appends to that incident (not on every metrics read), landing FR-001 alone
  changes no number on any org's already-rendered dashboard — every incident whose row was computed under the old
  fold stays wrong until repaired. The implementing change MUST include running the existing, already-established
  repair path — `IncidentsService.rebuildIncidentMetrics(slug)` per affected tenant, or deleting that tenant's
  `incident_metrics` rows and letting `getOrgMetrics`'s lazy backfill re-fold them (both documented in
  `specs/047-scale-hardening-projections/quickstart.md`'s "Repair or rebuild" section) — against at least the
  reporting org (`landfall`) on `dev`, and the implementing PR MUST record which repair path was used and where.
  `checkIncidentMetrics`'s `lastSeq`-based drift check MUST NOT be relied on to detect or confirm this — it cannot
  see a fold-logic change, only a timeline that has outrun its row.

### Key Entities

- **Incident timeline event** (`MetricEvent`, `libs/org-metrics/src/types.ts`): the append-only sequence this
  feature reads; only the `incident.triggered` type gains new fold handling, no shape change.
- **`incident_metrics` projection row** (`apps/core-api/src/incidents/incident-metrics.store.ts`, Prisma-backed):
  the persisted output of `computeIncidentMetrics`, read directly by `getOrgMetrics` — this is what FR-008's
  repair step actually updates; no schema change.
- **Org metrics stat block** (`OrgDashboardPage.tsx`'s Overview tab): the UI surface gaining the explanatory text;
  no new entity, existing component.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An org admin viewing the Overview tab can find explanatory text — present even before the metrics
  data finishes loading — for why its totals may differ from the Incidents tab's raw count. Verified by a
  synchronous render test (this app's only available test mechanism per research.md) asserting the text is
  present.
- **SC-002**: For any incident timeline whose only status-relevant event is `incident.triggered`, the computed
  `status` is `'open'` (previously `null`) and it is correctly reflected in `byStatus`. Verified by unit tests
  against `computeIncidentMetrics`/`rollupOrgMetrics`.
- **SC-003**: The same class of incident's `severity` remains `null` and is correctly excluded from `bySeverity` —
  verified by a unit test that would fail if a future change accidentally started synthesizing severity.
- **SC-004**: Zero change in output for every existing timeline shape the current `libs/org-metrics` unit suite
  already covers (confirmed none construct an `incident.triggered` case today, so this is a straightforward
  before/after non-regression check, not a conditional one).
- **SC-005**: After FR-008's repair step runs against the `landfall` org on `dev`, its Overview tab's `byStatus`
  breakdown includes non-null-status entries for its pre-existing trigger-originated incidents — the concrete,
  originally-reported symptom, actually observed fixed, not merely inferred from the unit-level fix.

## Assumptions

- The `incident.triggered` event's payload does not carry a `status` field of its own (confirmed: the trigger
  gateway appends `incident.triggered` at seq 0 with payload `{source, title, entity, rawSummary, ingest,
  externalRef?}`, immediately followed by `severity.proposed` at seq 1 — neither carries `status`) — so
  "default status to `'open'`" is the correct and only reasonable interpretation, exactly mirroring
  `incident-events.ts`.
- "Explain the filter" (FR-004) does not require exposing a live count of *how many* incidents were excluded — a
  live excluded-count would require a new metrics field and is out of scope for this pass (a reasonable follow-up
  idea, not blocking this one).
- No new i18n/localization infrastructure is assumed; the explanatory copy is plain English text, matching every
  other string on this page today.
- Rendering the FR-004 text unconditionally (before `OrgDashboardPage.tsx`'s `metricsQuery.isLoading` branch) is
  an acceptable presentation choice, not a regression — the text is standing documentation, not data-dependent.
