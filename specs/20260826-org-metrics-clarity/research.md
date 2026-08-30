# Research: Org Dashboard Metrics — Explain the Filter, Stop Undercounting Trigger-Originated Incidents

No `[NEEDS CLARIFICATION]` markers remain in `spec.md` — the Technical Context in `plan.md` has no
unresolved unknowns. This document records the concrete source-verified findings the plan and tasks
are built on, so the mandatory senior design review can check them against real files rather than
narrative claims.

## R1: Where `computeIncidentMetrics` folds `status`, and what's missing

**Decision**: Add one `case 'incident.triggered':` branch to the existing `for (const ev of events)`
loop in `computeIncidentMetrics` (`libs/org-metrics/src/metrics.ts:53-71`), placed before the
existing `case 'status.changed':` branch, setting `status = str(ev.payload, 'status') ?? 'open'`
only when `status` is still `null` at that point (i.e. only if `incident.triggered` is the first
lifecycle-bearing event seen — matches the existing `openedAt === null` guard style already used two
lines above for the same function).

**Rationale**: `apps/core-api/src/incidents/incident-events.ts`'s `projectState` function already
has the exact matching case (`case 'incident.triggered': return { ...state, status: state.status ??
'open', ... }`, lines 247-258), added for the identical gap in feature 040. `computeIncidentMetrics`
is a structurally similar fold (ordered-event reduce, `status` defaults from the origin event) but
was never given the matching case — confirmed by reading the full `for` loop in `metrics.ts`, which
only branches on `'incident.opened'`, `'status.changed'`, and `'severity.changed'`.

**Alternatives considered**:
- *Fold `status` the same way for every event type generically* (a shared helper between
  `incident-events.ts` and `metrics.ts`): rejected — the two folds have different output shapes
  (`IncidentTileFields`/full projection state vs. `IncidentMetrics`'s MTTR/MTTA-oriented fields) and
  different concerns (`metrics.ts`'s own top-of-file comment: "read-only folds... no new store, no
  mutation" — a shared abstraction would be a larger structural change than this bug needs, and nothing
  else in the codebase shares fold logic between the two today).
- *Backfill existing trigger-originated incidents via a one-time migration*: rejected — the fold is
  computed on demand from the timeline on every read (no persisted `status` cache to backfill); the
  fix is complete the moment the code ships, no migration needed (confirmed: `OrgMetrics`/
  `IncidentMetrics` in `libs/org-metrics/src/types.ts` are read-model return types, not stored rows).

## R2: `incident.triggered`'s actual payload shape (does it carry severity?)

**Decision**: No. Confirmed by reading `apps/core-api/src/triggers/triggers.service.ts` (~line 500):
the trigger gateway appends `incident.triggered` and a *separate* `severity.proposed` event at the
next `seq`, each with its own payload — `severity.proposed`'s payload carries `proposedSeverity`/
`severityBasis` (`triggers.types.ts:120-123`), not `incident.triggered`. This spec's Story 2 and
FR-002/003/004 are therefore scoped to `status` only, matching the sibling `incident-events.ts` fold,
which also deliberately does not promote `severity.proposed` into its authoritative `severity` field
("a proposal is not a decision" — own comment, `incident-events.ts:242-246`).

**Rationale**: Keeping org-metrics `severity` handling identical to the state-projection's posture
avoids introducing a second, inconsistent severity rule specific to metrics, and keeps this feature's
blast radius to the one confirmed bug (status undercount) rather than a design change to how severity
becomes authoritative.

**Alternatives considered**:
- *Fold `severity.proposed` into org-metrics `severity` anyway* (metrics don't need Principle V's
  human-decision bar the same way the incident record does): rejected — `bySeverity` would then
  disagree with what a responder sees as "the severity" on the incident itself, reintroducing exactly
  the kind of cross-view inconsistency issue #1444 is about in the first place.

## R3: The exclusion note's placement and existing UI conventions to reuse

**Decision**: Render the disclosure note using the existing `od-muted` CSS class (already used four
times in `OrgDashboardPage.tsx` for secondary/explanatory text, e.g. line 144's "—" placeholder and
line 306/331's descriptive paragraphs), placed directly under the `od-cards` stat block (after line
443, before the `od-cards` breakdown block or alongside it), conditioned on
`metrics.totalIncidents !== rawIncidentCount` — but since the `OrgMetrics` response does not itself
expose "how many incidents exist before exclusion," the condition instead checks whether any excluded
incident exists using data already available to the page: **plan-time decision needed in Phase 1
(data-model.md) — see below.**

**Rationale**: `od-muted` matches the page's own existing pattern for secondary explanatory text
instead of introducing a new visual language; `od-coverage-banner` (`role="status"`, line 253) is a
second existing precedent for a dismissible-looking informational banner already on this exact page,
usable as a structural model (markup shape) even though this feature's note is not itself a coverage
banner.

**Open sub-question resolved in data-model.md**: whether the frontend can determine "at least one
demo/self-monitoring incident exists" from data it already fetches, or needs `OrgMetrics` widened
with one boolean field. Resolved in Phase 1: `OrgMetrics` gains a minimal `excludedIncidentCount`
(or boolean) field computed server-side, since `isExcludedFromMetrics` already runs server-side over
data the frontend never receives (raw timelines) — the frontend cannot compute this client-side
without a new field.

## R4: Test file conventions confirmed

**Decision**: `libs/org-metrics/test/metrics.spec.ts` is the correct, existing file to extend (not
`metrics.test.ts` — confirmed via direct directory listing). No test file exists yet for
`OrgDashboardPage.tsx`; the closest existing precedent for a full-page component test in this app is
`apps/web/src/features/grandbo/GrandboPage.test.tsx`, confirmed present — the new
`OrgDashboardPage.test.tsx` follows that file's rendering/query pattern (not invented from scratch).
