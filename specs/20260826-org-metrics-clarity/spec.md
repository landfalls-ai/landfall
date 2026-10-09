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
   would distort MTTR and volume. But `OrgDashboardPage.tsx`'s `od-cards` stat block renders
   `Total`/`Open`/`Resolved`/MTTR/MTTA with no indication that a filter is applied at all, so the
   very next tab's raw, unfiltered incident list reads as contradicting it. (Exact current line
   numbers for every file cited in this section are kept in research.md, not repeated here, since
   they shift with unrelated intervening features — see research.md's own note on this.)

2. **A real undercount bug, narrower than it first looks.** `computeIncidentMetrics`
   (`libs/org-metrics/src/metrics.ts`) folds `status` only from `incident.opened` and
   `status.changed`. It has no branch for `incident.triggered` — the event the trigger gateway
   (feature 002) actually appends for every alert-originated incident (PagerDuty, Opsgenie, Datadog,
   CloudWatch, Coralogix, …), going straight from incident creation to `incident.triggered` (seq 0)
   + `severity.proposed` (seq 1) and *never* appending `incident.opened` at all (confirmed against
   `apps/core-api/src/triggers/triggers.service.ts`, which appends the two as separate events at
   `expectedSeq` 0 and 1). The sibling fold in `apps/core-api/src/incidents/incident-events.ts`
   (`applyEvent`'s `case 'incident.triggered':`, reduced over by `projectState`) was already patched
   for exactly this gap, in feature 040 — defaulting `status` to `'open'` only when nothing has set it yet
   (`state.status ?? 'open'`). `libs/org-metrics/src/metrics.ts` was never given the matching
   branch, so a trigger-originated incident's `status` stays `null` — and therefore invisible in
   `byStatus` — for exactly as long as no `status.changed` has arrived. **Once a `status.changed`
   does arrive** (including to a resolved-like status), `metrics.ts`'s existing `status.changed`
   branch and `earliest(events)` `openedAt` fallback already handle it correctly today — `resolvedAt`/
   `timeToResolveMs`/`open: false` are not broken for a resolved trigger-originated incident. The
   real, narrower bug: any trigger-originated incident that hasn't yet received its first
   `status.changed` reads `status: null` (absent from `byStatus`, though still counted in
   `totalIncidents`/`openIncidents`) instead of the `'open'` it actually is. Severity is a separate,
   narrower story still: `incident.triggered`'s own payload carries no severity field — severity only
   ever arrives via a later `severity.proposed` event (`libs/contracts/src/trigger-events.ts`'s
   `SeverityProposedPayloadSchema`), which the sibling state-projection fold deliberately does *not*
   promote into `severity` either (its own comment: "a proposal is not a decision"). So `bySeverity`
   omitting a trigger-originated incident until a human confirms severity via `severity.changed` is
   existing, correct, Principle-V-consistent behavior, not part of this bug — this feature's data fix
   is scoped to `status` only.

3. **A separate, related gap — no longer live, fixed independently since this spec was first cut
   (see Clarifications, Session 2026-09-10).** The live `dev` payload quoted above, from 2026-08-26,
   showed `byStatus":{"archived":2}` while `openIncidents` still equalled `totalIncidents` (7 = 7) —
   meaning those 2 `archived` incidents were being counted as *open*. Feature `20260904-090804`
   (alert dedup/recovery, FR-013) changed `computeIncidentMetrics`'s `open` field to
   `resolvedAt === null && (status ?? '').toLowerCase() !== 'archived'`, so an archived incident no
   longer counts as open. `DEFAULT_RESOLVED_STATUSES` (`libs/org-metrics/src/types.ts`) is still
   `['resolved', 'closed', 'mitigated', 'recovered', 'done']` — it still does not include
   `'archived'`, so an archived incident still gets no `resolvedAt`/`timeToResolveMs`; it now simply
   falls under `resolvedIncidents` (`!open`) without a resolution timestamp, rather than under `open`
   with one it never earned. Whether `'archived'` should also become a genuine, timestamped
   resolved-like status is a narrower version of the same still-open, separate product question
   (`TERMINAL_INCIDENT_STATUSES` in `incident-events.ts` also excludes it) — **still recorded as a
   known gap, not fixed by this feature** — see Assumptions.

4. **A rollout wrinkle the fix must account for**: `getOrgMetrics` (feature 047, GitHub issue
   #122) no longer folds timelines live on every read — it reads the **persisted**
   `incident_metrics` projection table (`apps/core-api/src/incidents/incident-metrics.store.ts`'s
   `toRowData`, which stores `status` verbatim; `IncidentsService.getOrgMetrics` builds its
   `entries` from `tx.incidentMetrics.findMany`). That row is only recomputed when the incident
   receives a new timeline event (`refreshProjections` → `writeRollup`), when
   `rebuildIncidentMetrics(slug)` is explicitly called (it exists today, feature 047 US3, but is
   invoked only from an integration test — no controller exposes it), or — as of this feature, see
   FR-006 — when `getOrgMetrics`'s own existing lazy-backfill path re-folds a row it finds with
   `status: null`. **Shipping the `computeIncidentMetrics` fix alone corrects nothing for an
   incident that already has a stale, persisted `status: null` row** — it only prevents new rows
   from being wrong. See FR-006 for the required rollout mechanism.

Fix 2 is a cheap, additive change to code that already has the right answer sitting one file away;
fix 1 plus the rollout step in FR-006 (item 4) are needed to make it actually visible on existing
data.

## Clarifications

### Session 2026-09-10

Re-planning this spec on a fresh branch against current `origin/dev` (this spec was originally cut
2026-08-26; `dev` has since moved ~30 merged features). Running non-interactively — no human
available for a live Q&A round — so each item below is a source-verified drift check against the
spec's own root-cause claims, not a product-direction question; nothing here changes an FR's
intent, only corrects a narrative that had gone stale.

- Q: Do both root causes in "Why now" (items 1 and 2 — undisclosed exclusion filter, missing
  `incident.triggered` status fold) still hold against current `dev` source? → A: Yes, both
  confirmed unchanged. `OrgDashboardPage.tsx`'s `od-cards` stat block still renders no exclusion
  disclosure (its exact line number has already shifted at least twice from unrelated intervening
  features since this spec was first cut — kept out of this narrative for exactly that reason;
  research.md tracks the current number where one is actually needed); neither
  `excludedIncidentCount` nor any `ExclusionNote`-shaped component exists anywhere in `apps/` or
  `libs/` today (confirmed by repo-wide search). `computeIncidentMetrics`'s `if`/`else if` chain
  (`libs/org-metrics/src/metrics.ts`) still branches only on `'incident.opened'`, `'status.changed'`,
  and `'severity.changed'` — no `'incident.triggered'` case. `incident.triggered`'s payload schema
  (`libs/contracts/src/trigger-events.ts`'s `IncidentTriggeredPayloadSchema`) still carries no
  `status`/`severity` field, and `triggers.service.ts` still appends `incident.triggered` at
  `expectedSeq: 0` and `severity.proposed` at `expectedSeq: 1`, never `incident.opened`, for every
  alert-originated incident. `getOrgMetrics` still reads the persisted `incident_metrics` projection
  (`apps/core-api/src/incidents/incidents.service.ts`'s `getOrgMetrics`), and
  `rebuildIncidentMetrics(slug)` is still invoked only from an integration test, confirming FR-006's
  rollout step is still required. No part of either fix has landed on `dev` yet.
- Q: Does "Why now" item 3 ("`archived` incidents are counted as `open`", cited as a deliberately
  deferred, separate gap) still describe current behavior? → A: No — this one already changed,
  independently of this feature. `computeIncidentMetrics`'s `open` field
  (`libs/org-metrics/src/metrics.ts`) now reads `open: resolvedAt === null && (status ?? '')
  .toLowerCase() !== 'archived'`, with an inline comment dated `20260904-090804 (FR-013)` — the
  alert-dedup/recovery feature that shipped after this spec was first cut. `libs/org-metrics/test/
  metrics.spec.ts` carries a matching, already-passing test: `'an archived incident is not open, and
  archiving is not a resolution (20260904-090804, FR-013)'`. So an archived incident is no longer
  counted under the Open tile — it now falls under `resolvedIncidents` (`!open`) purely by virtue of
  not being open, even though it still has no `resolvedAt`/`timeToResolveMs` and `'archived'` is
  still absent from `DEFAULT_RESOLVED_STATUSES`/`TERMINAL_INCIDENT_STATUSES` (both unchanged,
  confirmed). This is a narrower, already-resolved version of the old gap — "archived" is no longer
  miscounted as open, but the separate question of whether it should also start counting as
  "resolved" (get a `resolvedAt`, contribute to MTTR) remains open and is, as before, out of this
  feature's scope. **Practical effect**: the exact live numbers `"Why now"`'s opening paragraph
  quotes from `dev` org `landfall` (`totalIncidents:7`, `openIncidents:7`,
  `byStatus:{"archived":2}`) predate this independent fix and will no longer reproduce verbatim on
  current `dev` — the qualitative gap they illustrate (undisclosed filtering, `byStatus` missing
  trigger-originated incidents) is unaffected, but quickstart.md's live-verification steps should
  re-observe current numbers rather than expect the original citation to still match. No FR/scope
  change: FR-005's "does not change whether `'archived'` counts as resolved-like" still holds — this
  feature still does not touch that classification, it just no longer needs to (someone else already
  fixed the "open" half of it).
- Q: Has any of the three closed duplicate-spec PRs (#2095/#2100/#2109) or their sub-issues
  (#2091-2093, #2094/#2096/#2097/#2099, #2101/#2102/#2104, plus #2107 filed as a followup) landed
  any implementation code for either fix? → A: No — all three were spec-only PRs (confirmed via
  `gh pr view`, each explicitly states "Specs only — no implementation... Testing: Not applicable")
  and all closed unmerged 2026-08-30. `git log` on every file this feature touches
  (`libs/org-metrics/src/{metrics,types}.ts`, `apps/core-api/src/incidents/incidents.service.ts`,
  `apps/web/src/pages/OrgDashboardPage.tsx`, `apps/web/src/api/metrics.ts`) since then shows no
  commit touching the `incident.triggered` fold or `excludedIncidentCount`. This spec (the
  2026-08-26 branch, referenced directly by epic #2038) remains the sole canonical artifact; the
  three closed PRs' alternate framings (one of which, #2109, incorrectly asserted the
  archived-counts-as-open behavior was already-intentional-by-design rather than a bug — a claim
  this session's own drift check above shows has since been overtaken by the independent
  20260904-090804 fix either way) are superseded and not merged forward.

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

### User Story 2 - A trigger-originated incident that hasn't yet changed status still shows as "open" (Priority: P1)

An incident that arrived via PagerDuty, Opsgenie, Datadog, CloudWatch, or Coralogix — the common
case, not the exception, for most orgs — and hasn't yet received a human-driven `status.changed`
still shows up in "By status" as `open`, instead of being silently absent from the breakdown while
still counting toward the Open tile.

**Why this priority**: A `byStatus` breakdown that doesn't add up to the Open/Resolved tiles right
next to it is exactly the kind of first-impression trust problem issue #1444 is about — an admin
comparing "Open: 5" against "By status: {}" (or a partial breakdown) reads as broken data. Equal
priority to Story 1 because both are needed for the numbers to be trustworthy, and both are cheap,
low-risk, additive fixes.

**Independent Test**: Build a timeline for a synthetic incident consisting of only
`incident.triggered` and no later `status.changed`, feed it to `computeIncidentMetrics` directly
(unit-level, no UI needed), and confirm `status` is `'open'` (not `null`) so it appears under `open`
in `byStatus`.

**Acceptance Scenarios**:

1. **Given** an incident timeline containing only `incident.triggered` (status absent from its own
   fold) and no later `status.changed`, **When** `computeIncidentMetrics` runs, **Then** `status` is
   `'open'` (not `null`), so the incident is counted under `open` in `byStatus` instead of being
   omitted from the breakdown.
2. **Given** an org whose open incidents are exclusively trigger-originated and none has yet
   received a `status.changed`, **When** an admin views Overview after this fix, **Then** "By
   status" shows those incidents under `open` instead of omitting them, matching the Open tile's
   count.
3. **Given** an already-resolved trigger-originated incident (one that already received a
   `status.changed` to a resolved-like status before this fix shipped), **When** metrics are
   recomputed after the fix, **Then** its `resolvedAt`/`timeToResolveMs`/`open: false` are unchanged
   — this fix does not alter behavior that was already correct.

### Edge Cases

- **No demo/self-monitoring incidents ever recorded for the org**: the exclusion note is either
  omitted entirely or phrased as a standing policy statement ("demo and self-monitoring incidents are
  never counted here") rather than implying something was just filtered out of this particular view —
  reasonable default: omit the note when the org's incident set contains zero excluded incidents,
  matching the "surprise only when it would actually be surprising" goal (see Assumptions).
- **`incident.triggered` arrives after `incident.opened` or `status.changed` on the same
  timeline** (should not happen per the trigger gateway's own ordering, but the fold must not
  assume it): `incident.triggered`'s status fill MUST only apply when nothing has already set
  `status` (`status ??= 'open'`), mirroring the sibling `incident-events.ts` fold's own guard
  (`state.status ?? 'open'`) — NOT the unconditional assignment `incident.opened` itself uses today
  in `metrics.ts` (see FR-002).
- **An already-resolved trigger-originated incident whose persisted metrics row predates this
  fix**: per "Why now" item 4, its `status`/`open`/`resolvedAt` stay stale until its next timeline
  event or an explicit rebuild — see FR-006.
- **An incident has neither `incident.opened` nor `incident.triggered`** (should not exist, but the
  fold already has an `earliest(events)` fallback for `openedAt`): no new fallback is required;
  `status` simply stays `null` as it does today, which is the existing, correct behavior for a case
  with no known origin event.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The Overview stat tiles MUST be accompanied by a visible, always-discoverable
  (not hidden behind a separate help page) note stating the actual count of demo and
  self-monitoring incidents excluded from the displayed totals (e.g. "17 demo/self-monitoring
  incidents are excluded from these totals"), not merely a generic policy statement — the server
  already computes this number (FR-007) and withholding it leaves the reader to reconcile the
  Overview/Incidents-tab gap by hand, the exact trust problem this feature exists to close. Shown
  whenever the org has at least one such incident (see Edge Cases for the zero case).
- **FR-002**: `computeIncidentMetrics` MUST fold `status` from `incident.triggered`, defaulting to
  `'open'` when no status is present on the event and only when no earlier event has already set
  `status` (`status ??= 'open'`) — mirroring the sibling `incident-events.ts` fold's guard, not the
  unconditional assignment `incident.opened` uses today in the same function.
- **FR-003**: The fix to FR-002 MUST NOT change the computed metrics for any incident that already
  has an `incident.opened` event (hand-declared incidents), nor for a trigger-originated incident
  that already received a `status.changed` before this fix (see Story 2 Acceptance Scenario 3) —
  those must remain byte-identical to their pre-fix values.
- **FR-004**: `openIncidents`/`byStatus` MUST reflect the corrected `status` for every counted
  trigger-originated incident that has not yet received a `status.changed`, with no separate code
  path from hand-declared incidents.
- **FR-005**: The `isExcludedFromMetrics` demo/self-monitoring exclusion itself MUST NOT change —
  this feature only makes the existing exclusion visible and fixes the separate status undercount; it
  does not change which incidents are excluded or why, does not change `bySeverity`/severity
  handling (see Why now item 2), and does not change whether `'archived'` counts as a genuine,
  timestamped resolved-like status (see Why now item 3 — the narrower "counts as open" half of this
  was already fixed independently before this feature; the remaining "gets a `resolvedAt`" half
  stays a deferred, separate gap, unaffected by this feature either way).
- **FR-006**: Because `getOrgMetrics` reads a **persisted** projection (Why now, item 4), the
  rollout of FR-002 MUST make the fix visible on `incident_metrics` rows that already exist, not
  only on incidents whose timeline changes again after deploy. **Chosen mechanism (senior design
  review M1, 2026-09-10): narrow the repair into `getOrgMetrics`'s existing lazy-backfill path**
  (`IncidentsService.getOrgMetrics`, `apps/core-api/src/incidents/incidents.service.ts` — the same
  path that already writes a fresh row on read for an incident with none yet, feature 047 FR-013).
  That path MUST also treat an existing row whose persisted `status` is `null` as needing a re-fold
  — the exact, narrow signature a pre-fix `computeIncidentMetrics` left on a trigger-originated
  incident that never received a `status.changed` — and re-derive + rewrite it via the same
  `writeRollup` write mode the never-folded case already uses, in the same batch loop. A row heals
  itself the next time any Overview load reads it; no manual step, no second process, no new
  endpoint. Two mechanisms considered and rejected instead: (a) an idempotent `OnModuleInit` sweep
  (precedent: `apps/core-api/src/org-memory/org-memory-backfill.service.ts`) — an unconditional
  full-tenant scan on every process boot is disproportionate to a fix this narrow, and no existing
  `BACKGROUND_ROLES` role is metrics-shaped; (b) a standalone script invoked manually against the
  existing `rebuildIncidentMetrics(slug)` method (feature 047 US3; this repo's own precedent for the
  DI-instance-method obstacle is `libs/org-memory/scripts/backfill-embeddings.ts`, which duplicates
  logic rather than importing a DI-bound service) — rejected specifically because it means starting
  a second full core-api process on the single t4g.small prod box to run it
  (`dev-deploy-outage-2026-09-05` records that box's fragility under load), a real operational cost
  for a fix this cheap to make self-healing instead. Trade-off accepted knowingly: an incident with
  neither `incident.opened` nor `incident.triggered` (Edge Cases: "should not exist") keeps
  `status: null` by design and would be re-folded on every read forever rather than once — judged
  acceptable since that set is expected to be empty in practice, versus the cost of the two
  rejected alternatives.
- **FR-007**: `OrgMetrics` gains one additive field (`excludedIncidentCount`) to drive FR-001's
  "whenever the org has at least one such incident" condition (see data-model.md). Every existing
  test that asserts an exact `OrgMetrics`/rollup shape (`libs/org-metrics/test/rollup.spec.ts`,
  `apps/core-api/test/integration/incident-metrics-projection.integration-spec.ts`) MUST be updated
  to account for the new field as part of this feature, not left to fail.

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
- **SC-002**: For an org whose open incidents are entirely trigger-originated and not yet
  status-changed, "By status" on Overview shows them under `open` — matching the Open tile's count —
  instead of a `byStatus` breakdown that undercounts the Open tile next to it.
- **SC-003**: The Overview "Total" (after subtracting demo + self-monitoring incidents by hand from
  the Incidents tab) matches the Incidents tab's own count for the same org, for both trigger-
  originated and hand-declared incidents.
- **SC-004**: Zero regression in existing `computeIncidentMetrics`/`rollupOrgMetrics`/org-metrics
  test coverage — including `libs/org-metrics/test/rollup.spec.ts` and `apps/core-api/test/
  integration/incident-metrics-projection.integration-spec.ts`, both of which assert an exact
  `OrgMetrics` shape today and must be updated for the new field (FR-007), not merely left passing
  by accident.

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
  feature (out of scope; can be revisited if operator feedback asks for it). Implementation should
  extract the note into its own small, pure, exported component (taking `excludedIncidentCount` as a
  prop) rather than inlining it into `OrgDashboardPage.tsx`'s existing large render — this repo's
  `apps/web/jest.config.ts` runs component tests without jsdom and this page's own render depends on
  API-fetched `metrics` data (behind a loading/skeleton state) plus several sibling panels, so a full
  `OrgDashboardPage.test.tsx` render test cannot exercise the note's content the way, e.g.,
  `apps/web/src/features/grandbo/GrandboPage.test.tsx` exercises its own component's synchronous
  states — an extracted pure component is unit-testable directly, the same way most of this app's
  presentational pieces already are.
- **No new event types, no data migration**: neither fix appends a new event type nor requires a
  schema/database migration — FR-006's rebuild re-derives existing rows via an existing method, it
  does not change the `incident_metrics` table's shape.
- **`byStatus`/`bySeverity` breakdown keys**: continue to use the raw status/severity string
  verbatim (per the file's own existing "Status VALUES are read as-is... never normalized" directive)
  — `'open'` folded from `incident.triggered` is not a new normalization, it's the same default
  `incident.opened` already applies.
- **`'archived'`-gets-no-`resolvedAt` (Why now, item 3) is a known, recorded gap, not fixed here**:
  the narrower "archived counts as open" bug this item originally described was already fixed
  independently by feature `20260904-090804` before this spec was replanned (see Clarifications,
  Session 2026-09-10) — an archived incident no longer inflates the Open tile. What remains
  deliberately unfixed: `DEFAULT_RESOLVED_STATUSES` still excludes `'archived'`, so it never gets a
  `resolvedAt`/contributes to MTTR the way `resolved`/`closed` do. Changing that classification is a
  genuine, separate product decision — an archived incident is not necessarily "resolved" the way
  `resolved`/`closed` are, and `TERMINAL_INCIDENT_STATUSES` elsewhere in the codebase agrees by also
  excluding it — with real MTTR implications beyond this feature's narrow, source-verified scope.
  Left for a future feature or an explicit operator decision.
- **#1444's own semantics question is also deferred, not answered here**: the issue's own
  "Suggested fix" asks to "confirm with the operator whether excluding synthetic incidents from
  `totalIncidents` itself... is the intended semantics" — this feature keeps `isExcludedFromMetrics`
  exactly as-is (FR-005) and does not relitigate that question; FR-001's disclosure note is this
  feature's answer to the *visibility* half of that ask, not the *semantics* half.
