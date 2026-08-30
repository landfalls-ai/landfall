# Research: Org Dashboard Metrics — Explain the Filter, Stop Undercounting Triggered Incidents

No buy-vs-build decision to record (this is an additive fold case + explanatory UI copy + reuse of an
already-shipped repair mechanism, not a new mechanism). This file records the senior design review required by
constitution v1.3.0 before `/speckit-tasks` — run via `Agent` (model `opus`, read-only) against the live tree,
independently re-verifying this plan's/spec.md's first-draft claims rather than trusting their own summary.

## R1 — Review scope and verdict

Six claim areas were put to the reviewer, each with a request for file:line evidence. Verdict per area:

| # | Claim | Verdict |
|---|---|---|
| 1 | Severity non-promotion precedent in `incident-events.ts` | **CONFIRMED** |
| 2 | Single `computeIncidentMetrics` fold, both consumers | **CONFIRMED** |
| 3 | Stale persisted rows / rebuild needed / manual-only entrypoint | **CONFIRMED — must-fix, not in first draft** |
| 4 | `apps/web` test can assert FR-004 copy as originally worded | **WRONG as specified** |
| 5 | Exclusion predicate description | **PARTIALLY CONFIRMED — imprecise** |
| 6 | Everything else found while reading | 9 further findings, one (`plan.md` "Storage: N/A") flatly wrong |

### 1 — Severity non-promotion precedent: CONFIRMED

`apps/core-api/src/incidents/incident-events.ts:227-258`'s `incident.triggered` case sets
`status: state.status ?? 'open'` and does not touch `severity` at all (inherited via `...state`). The comment at
`:242-246` states the reason explicitly: *"DELIBERATELY NOT DONE HERE: folding `severity.proposed` into
`severity`. A proposal is not a decision (Principle V)..."* `severity.proposed` is not even a member of
`INCIDENT_EVENT_TYPES` (`:11-20`), a second, structural reason it never promotes. The trigger gateway's own
payload (`apps/core-api/src/triggers/triggers.service.ts:472-501`) confirms `incident.triggered` never carries a
`status` or `severity` field — exactly what spec.md's Assumptions section claims.

### 2 — Single fold, two consumers: CONFIRMED

Exactly one implementation (`libs/org-metrics/src/metrics.ts:40`, `computeIncidentMetrics`). Every consumer routes
through it: `computeOrgMetrics` (`metrics.ts:144`) is literally `rollupOrgMetrics(timelines.map(computeIncidentMetrics))`;
core-api's only call site is `incidents.service.ts:911` inside a private `computeRollup()`, itself called from
exactly three places (`:759` lazy backfill, `:798` `rebuildIncidentMetrics`, `:889` `refreshProjections` on the
append path). `incident-metrics.store.ts` is Prisma-only, no fold logic (confirmed by its own header comment).
A repo-wide grep found no second fold implementation. **One edit is sufficient for every NEW fold** — the caveat
is item 3.

### 3 — Stale persisted rows: CONFIRMED, and this is the single most consequential finding

`getOrgMetrics` (`incidents.service.ts:731-778`) reads a **persisted** `incident_metrics` row per incident
(`:739-746`) and only folds-and-writes for incidents with **no row at all** (`:748-771`, doc comment: *"the ONLY
path on which a metrics read touches timeline_events, and only for an incident that has never been folded — once
per incident, ever"*). `refreshProjections` re-folds a row only when a **new event is appended** to that incident
(`:874-893`, invoked from the append path at `:380`). A trigger-originated incident with only
`incident.triggered`(seq 0)/`severity.proposed`(seq 1) and nothing since — exactly the population FR-001 exists to
fix — already has a persisted row with `status: null`, and **nothing re-folds it just because the fold's code
changes.** Landing FR-001 alone changes zero numbers on any already-running org's dashboard.

Worse: `checkIncidentMetrics` (`:814-842`), the existing drift detector, compares `row.lastSeq` against
`MAX(seq)` from `timeline_events` — a fold-*logic* change moves nothing tracked by that comparison, so it will
report every now-stale row as healthy. There is no other reconciliation path (no cron, no sweep, no version stamp
on the row) — confirmed by reading the surrounding service code and finding none.

Is the repair reachable operationally? **No controller, route, CLI command, or admin-console entry calls
`rebuildIncidentMetrics`/`checkIncidentMetrics`** — the only callers outside their own definitions are the
integration test suite. It IS, however, an already-documented, already-shipped repair mechanism from feature 047
(`specs/047-scale-hardening-projections/quickstart.md:110-118`, which documents both
`rebuildIncidentMetrics(slug)` and the blunter `DELETE FROM incident_metrics WHERE tenant_id = '<uuid>'`, safe
because the next read's lazy backfill re-folds). **Conclusion**: this is reuse of an existing manual mechanism,
not new plumbing this feature needs to build — but it is a mechanism with no self-triggering entrypoint, so this
feature's Definition of Done must say, in the requirements themselves, that someone runs it. That is FR-008.

Also noted: `apps/core-api/test/integration/incident-metrics-projection.integration-spec.ts:142` compares the
projection against a *fresh* `computeOrgMetrics` fold — both sides of that comparison change together when the
fold changes, so it is not a regression guard against the stale-row problem and must not be treated as one.

**Correction applied**: FR-008 added to spec.md (the repair MUST run, naming the mechanism, against at least
`landfall` on `dev`, recorded in the implementing PR); SC-005 added requiring this be *observed* fixed, not
inferred from the unit-level fix alone; `plan.md`'s "Storage: N/A" claim (wrong — see below) corrected; Project
Structure in `plan.md` now lists the repair as a required (non-file) work item.

### 4 — `apps/web` test feasibility: WRONG as first specified, corrected

Confirmed convention: `apps/web/jest.config.ts` — `testEnvironment: 'node'` (no jsdom, stated in its own header
comment), `testMatch` is `src/**/*.test.tsx` (not `.spec.tsx`). Precedents
(`apps/web/src/admin/BeaconSettings.test.tsx`, `apps/web/src/features/grandbo/GrandboPage.test.tsx`,
`apps/web/src/features/workflows/WorkflowSettings.test.tsx`) all render synchronously via
`renderToStaticMarkup` with a mocked `../api` module whose promises are constructed to never resolve within the
test — asserting only the synchronous first-paint (loading) state.

`OrgDashboardPage.tsx` loads `metrics` via a query hook (`metricsQuery.data`) and only renders the stat block
inside `{metrics && (...)}` (`:431`). Under a single synchronous `renderToStaticMarkup` pass, `metricsQuery.data`
is always `undefined` regardless of what the mock eventually resolves to — **text placed inside that conditional
is unreachable by this app's only available test mechanism.** SC-001 as first drafted ("verified by a UI test
asserting the explanatory text is present in the rendered Overview tab") was unsatisfiable as written.

Two further, smaller obstacles noted for `tasks.md`: `readTabFromUrl()` reads `window.location.search` as a
`useState` lazy initializer that runs during render (`:88-91`, `:358`) — `jest.setup.ts` provides no
`window.location`, so an unstubbed render throws; and the Overview branch also renders `GuidedDemoPrompt`/
`SloPanel`, whose own API calls need covering in the same `jest.mock('../api', ...)` factory.

**Correction applied**: FR-004/FR-005 in spec.md now explicitly require the text to render **unconditionally**,
outside the `{metrics && ...}` block (e.g. immediately after `<GuidedDemoPrompt/>`, before the `isLoading`
branch) — which satisfies both FR-005's own original wording ("present regardless of whether the org has excluded
incidents") and makes SC-001 satisfiable under this app's real test mechanism. `plan.md`'s Testing section and
`tasks.md` now name the `window.location` stub explicitly as a task. `plan.md` also now states as fact (not
"if any") that no `OrgDashboardPage` test file exists today.

### 5 — Exclusion predicate accuracy: PARTIALLY CONFIRMED

`libs/org-metrics/src/exclusion.ts:27-34`'s `isExcludedFromMetrics` requires a strict `=== true` payload flag
(`synthetic`/`selfMonitoring`), not merely the event type's presence. The first spec.md draft described it as
event-type presence alone — imprecise (not a live bug, since the flags are always `true` where these events are
appended today, but a spec whose FR-006 promises not to change "what counts as excluded" should state the actual
predicate). **Correction applied**: Scoping Note and the FR-004/Acceptance-Scenario wording now name the payload
flags explicitly. FR-004's mandated copy was also reworded to plain language ("guided-demo and Landfall
self-monitoring incidents") rather than the raw event-type strings, which are internal vocabulary an org admin has
never seen.

### 6 — Additional findings folded in

- **`plan.md`'s "Storage: N/A" claim was wrong.** The fold's output is persisted to `incident_metrics.status`/
  `.severity` and is the only thing `getOrgMetrics` reads (see item 3) — corrected in `plan.md`.
- **`plan.md` pre-declared this review's outcome** ("no findings raised") before the review had run. Corrected —
  this file and `plan.md`'s Constitution Check section now state the real, mixed result.
- **FR-003's original causality claim was wrong.** `open` is computed as `resolvedAt === null`
  (`metrics.ts:86`) and does not read `status` — a triggered-only incident's `open`/`openIncidents`/
  `resolvedIncidents` were never wrong; only `byStatus` (`metrics.ts:125`, which skips a `null` status) benefits
  from FR-001. Corrected in spec.md FR-003 and SC-002 (narrowed to `byStatus`).
- **User Story 2's "archived incidents still read as open" symptom was mis-attributed.** That symptom's actual
  cause is `'archived'` not being a member of `DEFAULT_RESOLVED_STATUSES` (`types.ts:59`) — unrelated to the
  `incident.triggered` fold gap, and out of this feature's scope per FR-006 (touching `resolvedStatuses` is not
  this feature's job). Restated as an explicit non-goal (Scoping Note item 3) rather than left as an implied
  promise.
- **The "first-in-seq-order wins" edge case was backwards.** The two *existing* fold cases
  (`incident.opened`, `status.changed`) are last-writer-wins unconditional assignments (`metrics.ts:57,61`); only
  the *new* `incident.triggered` case is fill-when-unset (`??`). Corrected in spec.md's Edge Cases and Acceptance
  Scenario wording.
- **`IncidentTile` does not exist as a component name** — cited three times in the first draft. The actual
  component is `IncidentRow` (`OrgDashboardPage.tsx:173`); the `title="..."` precedent lives on its two `<Badge>`
  elements (`:187`, `:214`). Corrected everywhere in spec.md/plan.md. (`IncidentTileFields` is an unrelated
  core-api *type* name, not a component.)
- **Test file path hedging removed.** `libs/org-metrics` uses `test/*.spec.ts`; `apps/web` matches only
  `src/**/*.test.tsx` — two different, real conventions. `plan.md` now names both concretely instead of
  "(or equivalent)"/"(if any)" hedges, so the implementer doesn't create a file jest would silently never run.
- **SC-004/FR-007 confirmed satisfiable, stated as fact.** Read `libs/org-metrics/test/metrics.spec.ts` in full —
  no existing case constructs an `incident.triggered` timeline, so no existing assertion depends on the bug;
  FR-007's original "except where a test was itself asserting the bug" hedge is vacuous and was reworded to state
  this directly.
- **A latent classification inconsistency, recorded as a stated non-goal rather than silently glossed over.**
  Even after FR-001, `computeIncidentMetrics`'s `DEFAULT_RESOLVED_STATUSES` (5 values, no `'archived'`) and
  `incident-events.ts`'s `TERMINAL_INCIDENT_STATUSES` (2 values, `'archived'` explicitly excluded) still disagree
  about open/closed classification — this feature brings the two folds into agreement on `status` only, not on
  what counts as resolved. Recorded in spec.md's Scoping Note (item 3) and Edge Cases so a future reader doesn't
  read "port the same default, on the same terms" as a claim of full parity between the two folds.

## R2 — Process note

The first draft of `plan.md` recorded this review's outcome before the review had actually run, and treated the
`incident.triggered` fold gap as fixing more than it does (the `open`/`openIncidents` claim, the archived-incidents
symptom, and the assumption that the fold change alone would be visible on a live dashboard). All three are now
corrected in spec.md/plan.md rather than smoothed over — consistent with this repo's own "verified against live
source, not assumed" standard, which this feature's own issue (#1444) was itself an instance of (the dashboard
disagreeing with reality because nobody had verified the numbers against the timeline).
