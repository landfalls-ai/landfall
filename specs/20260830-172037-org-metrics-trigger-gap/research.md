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

Run via `Agent`/`opus` against the first draft of spec.md/plan.md/research.md and the live `dev`
tree. **Verdict: do not proceed to tasks.md as first drafted.** Full review is not reproduced here;
summary of what changed and why:

**Must-fix findings, all source-verified and incorporated:**

1. **The root-cause diagnosis was wrong.** `archived` is absent from `DEFAULT_RESOLVED_STATUSES`
   (`libs/org-metrics/src/types.ts:59`), which — not a missing `incident.triggered` fold — is why
   `openIncidents === totalIncidents` on the live example (`byStatus:{"archived":2}` while both
   counted incidents stayed `open: true`, since `isResolved('archived')` is `false`). The original
   draft claimed the trigger-fold gap was this symptom's root cause; it is not — `open` is derived
   solely from `resolvedAt`, which the trigger-fold change never touches. **Further investigation
   (post-review) found this is not simply a missed classification either**: `apps/web/src/lib/
   incidentEnd.ts:5-9` documents that the server *deliberately* keeps `archived` out of the
   resolved/TERMINAL-for-MTTR set because archiving is a shelving action, not a fix — distinct from
   `resolved`/`closed`/`mitigated`/`recovered`/`done`. So "add `archived` to
   `DEFAULT_RESOLVED_STATUSES`" (the review's own suggested correction, offered as one of two
   options) would silently reverse a documented, intentional product decision, not fix a bug. See
   spec.md's Scoping note and Assumptions for how this is now handled: explained to the admin
   (User Story 1), not silently changed. This is exactly the kind of "genuine design fork" this
   pipeline's escalation convention exists for — resolved here by choosing the non-behavior-changing
   option (explain, don't reclassify) rather than by unilaterally picking a reclassification, per
   the issue reporter's own hedge ("worth confirming with the operator").
2. **SC-001/Acceptance Scenario 2 (first draft) already passed on `HEAD`.** An `incident.triggered`
   → `status.changed('resolved')` timeline already folds correctly today (`status.changed`
   unconditionally sets `status` and, when resolved-like, `resolvedAt`). The trigger-fold change's
   *entire* observable delta is the case where `status.changed` never fires at all. Spec rewritten
   (User Story 2) to state only that delta.
3. **No backfill path exists.** `incident_metrics` only re-folds on a new event append
   (`refreshProjections`) or a missing row (`getOrgMetrics`'s lazy backfill,
   `incidents.service.ts:748-771`) — neither fires from a fold *code* change alone.
   `rebuildIncidentMetrics` (`incidents.service.ts:786-805`) is the correct existing tool but has no
   caller outside its own integration test. Added FR-004 (backfill script) to make the fix
   observable on already-existing data.
4. **"Mirrors `incident-events.ts`'s reducer pattern" was a code-shape mismatch.**
   `computeIncidentMetrics` is a `for...of` loop over loop-local mutable variables
   (`metrics.ts:48-72`), not a reducer over a `state` object — there is no `state` in scope. The
   literal `state.status ?? 'open'` quoted in the first draft does not apply; the correct expression
   is `status = status ?? 'open'` against the loop-local accumulator. Spec/plan corrected (FR-003,
   Key Entities) to state the behavioral mirror without implying a copy-pasteable code shape.
   Sizing corrected from "new switch case" to "new `else if` branch" (the function has no switch).
5. **FR-002's justification (first draft) was factually backwards.** `incident.opened` and
   `status.changed` both unconditionally overwrite `status`; nothing else in the fold uses
   `?? `-against-the-accumulator discipline. The trigger-fold branch is the only one that defers to
   an existing value. Corrected (now FR-006).
6. **The incident-creation model (first draft) was wrong for the product's primary path.**
   `apps/web/src/features/org/DeclareIncidentButton.tsx` — the persistent "declare incident" action
   — calls `createIncident(slug)` and appends **no timeline event at all**; `incident.opened` is
   never emitted anywhere in `apps/core-api/src` in production. This means a materially larger,
   separate class of incidents (human-declared, event-less) has the identical `status: null`
   symptom for a different, unaddressed reason. Recorded as an explicit out-of-scope finding in
   spec.md's Assumptions, to be filed as its own GitHub issue rather than folded into this spec's
   scope or silently left unmentioned.
7. **`bySeverity: {}`'s cause (first draft) was asserted, not verified.** The empty `bySeverity` in
   the live example may stem from the same event-less-incident finding (6) as much as from the
   (real, verified) `severity.proposed`-is-not-a-decision policy. Spec no longer claims this feature
   explains or fixes `bySeverity` population in general (Assumptions).

**Should-fix findings, incorporated:**
- Named the two existing integration suites (`incident-metrics-projection.integration-spec.ts`,
  `metrics.integration-spec.ts`) and the direct-Prisma timeline-seeding technique the first already
  demonstrates, plus the note that `integration` doesn't gate the PR (plan.md).
- `OrgDashboardPage.tsx` has no existing test and pulls in significant query/router scaffolding;
  SC-003/tasks.md should not assume a full component-render test is the only acceptable
  verification — a manual/visual check plus a narrow, `data-testid`-scoped assertion (if written) is
  the pragmatic bar, not a mandate to write the page's first full test for one static string.
- FR-004 (first draft, "now backed by a real, non-null status") was a no-op requirement dressed as
  a semantic improvement — `open` never depended on `status`. Corrected (now FR-007): states plainly
  that FR-003/US2 does not change `open`/`resolvedAt`/count classification at all.

**What the review confirmed clean** (unchanged from the first draft, restated below as R1-R4):
R2 (the `incident-events.ts` precedent), R3 (severity.proposed never promoted anywhere), R4 (the
Overview tab's current lack of any explanatory text), and R1's line references (with one nit: the
lazy-backfill *call* is at `incidents.service.ts:759`, not `:901` — `:901` is `computeRollup`'s own
definition; both are cited correctly in context above).

## R6 — Why `archived` is excluded from `DEFAULT_RESOLVED_STATUSES`, verified

`apps/web/src/lib/incidentEnd.ts:1-9`:
> "The vocabulary is the server's `DEFAULT_RESOLVED_STATUSES`... plus `archived`: the server
> deliberately keeps `archived` out of its TERMINAL set (it is a shelving action, see
> incident-events.ts), but for a wall clock the question is narrower — 'is anyone still working
> this?' — and an archived incident's answer is no."

This is corroborated by three other independent call sites all UNIONING `archived` onto
`DEFAULT_RESOLVED_STATUSES` for their OWN narrower purposes, rather than the org-metrics library
itself including it:
- `apps/core-api/src/edge/join-before-create.resolver.ts:143-144`:
  `[...DEFAULT_RESOLVED_STATUSES, 'archived']` for "is this incident still open for join-before-create
  purposes" — its own comment at `:139` says "`archived` is unioned on top: it is feature 036's/this
  feature's own sweep[-produced status]," i.e. a different concept from MTTR-resolved.
- `apps/core-api/src/selfmon/selfmon.service.ts:47`: a separate, hand-rolled
  `CLOSED_STATUSES = ['resolved', 'closed', 'archived']` for its own alarm-dedup purpose.
- `libs/product-analytics/src/duration-band.ts:42`: `archived` listed among terminal states for
  analytics duration bucketing — again a different consumer with its own reason to treat it as
  "over," not a re-derivation of what counts as MTTR-resolved.

Three different subsystems independently decided `archived` means "this incident's clock/attention
requirement has ended" for THEIR purpose, while explicitly leaving `DEFAULT_RESOLVED_STATUSES`
itself alone. That consistent pattern — union on top, never edit the base constant — is itself
evidence the exclusion is deliberate, not an oversight the org-metrics dashboard should silently
"fix" by editing the shared constant. This confirms the scoping decision in spec.md's Scoping note:
User Story 1 explains the existing behavior; it does not change `DEFAULT_RESOLVED_STATUSES` or
introduce a similar per-consumer union for the dashboard's OWN counts, since the dashboard's
`openIncidents`/`resolvedIncidents` split is exactly the MTTR-shaped concept
`DEFAULT_RESOLVED_STATUSES` already represents — unlike the three call sites above, which each
needed a genuinely different, narrower concept ("still needs attention," "still open for dedup,"
"still running") that happens to overlap with but is not identical to "resolved."

## R7 — Backfill mechanism choice

Considered: (a) a new authenticated HTTP admin endpoint wrapping `rebuildIncidentMetrics`; (b)
widening `getOrgMetrics`'s lazy-backfill condition to also refold a row behind some new
fold-version marker; (c) a one-shot script, run manually once per environment, that calls
`rebuildIncidentMetrics(slug)` for every tenant. Chosen: (c) — reuses the existing, already-tested
method with zero new API surface, no new schema field (a fold-version marker per (b) would need
one), and matches this repo's existing `libs/*/scripts` convention
(`libs/observability/scripts`, `libs/product-analytics/scripts`, `libs/org-memory/scripts`). A
one-time manual run is proportionate to a one-time fold-logic change; (a)/(b) would be justified if
this kind of fold change were expected to recur, which nothing here suggests.

## R8 — Follow-up filed separately (not part of this feature)

The `DeclareIncidentButton` event-less-incident finding (R5, Must-Fix 6) is filed as a new,
plain GitHub issue (not `validated:accepted` — left for `feature-validation` to triage on its own
merits) rather than folded into this spec's scope, per this pipeline's convention for a
verified-but-out-of-scope stray finding (mirrors `specs/20260830-170016-live-account-investigation-gaps
/spec.md`'s handling of its own `verification.service.ts` stray finding).
