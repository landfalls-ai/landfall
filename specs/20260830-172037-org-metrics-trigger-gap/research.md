# Research: Org Dashboard Metrics — Trigger-Incident Status Fold + Exclusion Explainer

## R1 — Is `computeIncidentMetrics` really the function `getOrgMetrics` depends on?

**Claim**: `GET /o/:slug/metrics` (`MetricsController.metrics` →
`IncidentsService.getOrgMetrics`) is fed by `computeIncidentMetrics`
(`libs/org-metrics/src/metrics.ts`), not a separate/duplicate fold.

**Verified**: `IncidentsService.getOrgMetrics` (`incidents.service.ts:731`) reads the persisted
`incident_metrics` rows (`toLibraryMetrics`), lazily backfilling any incident missing a row via
`this.computeRollup(...)` (`incidents.service.ts:901`). `computeRollup` calls
`computeIncidentMetrics({ incidentId, events })` from `@landfall/org-metrics` directly
(`incidents.service.ts:911`) and derives `excludedFromMetrics` separately via `isExcludedFromMetrics`
(a different function, in `libs/org-metrics/src/exclusion.ts` — untouched by this feature).
`refreshProjections` (the write path invoked on every `appendEvent`/`appendSystemEvent`, per
`incidents.service.ts`'s own docblock at line 717-721) calls the same `computeRollup`, so the
projection is refreshed synchronously and is never stale by more than the current transaction.
**Confirmed, not assumed**: the fold this feature changes is the one and only fold in the write and
lazy-backfill paths alike.

## R2 — Does `incident-events.ts` really already solve the analogous problem?

**Claim**: `incident-events.ts::applyEvent`'s `incident.triggered` case already defaults `status`
to `"open"` when unset, for the *other* (incident-state, not org-metrics) projection.

**Verified**: `incident-events.ts:247-258`, comment block starting at line 227 ("Feature 040
(T006a) — a strictly ADDITIVE repair..."). The case reads:
```ts
case 'incident.triggered':
  return {
    ...state,
    title: readString(event.payload, 'title') ?? state.title,
    status: state.status ?? 'open',
    alertSource: ..., alertContext: ..., alertEntity: ...,
  };
```
The `status: state.status ?? 'open'` line is exactly the fold behavior this feature's FR-001 adds
to `computeIncidentMetrics`. The three `alert*` fields are specific to the incident-tile UI
feature and have no equivalent in `IncidentMetrics` — this feature does not port them (there is
nothing in `IncidentMetrics`'s shape for them to land in, and `spec.md` does not ask for it).

## R3 — Is severity really never promoted from `severity.proposed`, and should this feature change that?

**Claim**: `severity.proposed` is deliberately never folded into `severity` anywhere in this
codebase, and this feature should preserve that rather than "fully" resolve the issue's
`bySeverity` acceptance criterion.

**Verified**: `incident-events.ts:242-246`'s own comment states this explicitly as a deliberate
Principle V (human-in-the-loop) choice: "A proposal is not a decision... Promoting it to the read
model would silently turn an agent's suggestion into the incident's severity of record." No other
call site folds `severity.proposed` into a `severity` field (`grep` across `apps/core-api/src` and
`libs/org-metrics/src` for `severity.proposed` returns only the three emission sites —
`join-before-create.resolver.ts`, `selfmon.service.ts`, `triggers.service.ts` — none of which read
it back into a decided-severity field). Folding it into `computeIncidentMetrics.severity` for this
feature would contradict an existing, deliberate, documented product decision. `spec.md`'s
Assumptions section records this explicitly rather than silently under-delivering against the
issue's literal wording.

## R4 — Does the Overview tab really have zero existing explanatory text?

**Claim**: `OrgDashboardPage.tsx`'s Overview tab stat block has no footnote/tooltip about the
demo/self-monitoring exclusion.

**Verified**: read the full Overview tab render block (`OrgDashboardPage.tsx:420-453`) — the
`od-cards` div renders five `Stat` components and two `Breakdown` components with no adjacent text
node, no `title=`/tooltip prop, nothing. This matches the original feature-validation triage
comment on issue #1444 (2026-08-10), independently re-confirmed here against the current `dev`
tree rather than taken on the earlier comment's word alone.

## R5 — Senior design review (constitution v1.3.0)

*To be completed: a model more capable than this plan's author reviews spec.md/plan.md/research.md
against live source before `/speckit-tasks` proceeds, per CLAUDE.md step 4.5.*
