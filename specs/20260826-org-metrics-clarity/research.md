# Research: Org Dashboard Metrics — Explain the Filter, Stop Undercounting Trigger-Originated Incidents

No `[NEEDS CLARIFICATION]` markers remain in `spec.md` — the Technical Context in `plan.md` has no
unresolved unknowns. This document records the concrete source-verified findings the plan and tasks
are built on. **Revised after the constitution's mandatory senior design review** (v1.3.0 gate) found
several claims below did not match the live source on first pass — those corrections are folded in
directly rather than kept as a separate errata list, so this document reflects only verified facts.

## R1: Where `computeIncidentMetrics` folds `status`, and what's missing

**Decision**: Add one `if (ev.type === 'incident.triggered')` branch to the existing `if`/`else if`
chain in `computeIncidentMetrics` (`libs/org-metrics/src/metrics.ts`, the loop at roughly lines
54-72 — the function uses an `if`/`else if` chain over `ev.type`, **not** a `switch`), setting
`status = status ?? (str(ev.payload, 'status') ?? 'open')` — i.e. only filling `status` when nothing
has already set it. This deliberately does **not** mirror `incident.opened`'s own line in the same
function, which assigns `status` unconditionally; it mirrors the *sibling* fold's guard instead (see
below), because `incident.opened` and `incident.triggered` are mutually exclusive creation events in
practice (confirmed: the trigger gateway path never appends `incident.opened`), so an unconditional
assignment would work by accident today but the "only if unset" guard is the correct, defensive rule
if the two ever coexist on one timeline.

**Rationale**: `apps/core-api/src/incidents/incident-events.ts`'s `applyEvent` function (not
`projectState`, which is the one-line `events.reduce(applyEvent, emptyState())` that folds over it,
at lines 315-317) already has the matching case at lines 247-258: `case 'incident.triggered': return
{ ...state, status: state.status ?? 'open', ... }` — added for the identical gap in feature 040.
`computeIncidentMetrics` is a structurally similar fold (ordered-event reduce, `status` defaults from
the origin event) but was never given the matching branch — confirmed by reading the full loop in
`metrics.ts`, which only branches on `'incident.opened'`, `'status.changed'`, and `'severity.changed'`.

**Alternatives considered**:
- *Fold `status` the same way for every event type generically* (a shared helper between
  `incident-events.ts` and `metrics.ts`): rejected — the two folds have different output shapes
  (`IncidentTileFields`/full projection state vs. `IncidentMetrics`'s MTTR/MTTA-oriented fields) and
  different concerns (`metrics.ts`'s own top-of-file comment: "read-only folds... no new store, no
  mutation"); nothing else in the codebase shares fold logic between the two today.
- *Assign `status` unconditionally, matching `incident.opened`'s own line*: rejected in favor of the
  guarded form — see Decision above.

## R2: `incident.triggered`'s actual payload shape (does it carry severity or status?)

**Decision**: Neither. Confirmed by reading `libs/contracts/src/trigger-events.ts`'s
`IncidentTriggeredPayloadSchema` (lines 128-171): the fields are `source`/`title`/`entity`/
`rawSummary`/`ingest`/`externalRef?` — no `status`, no `severity`. Severity arrives via a **separate**
`severity.proposed` event at the next `seq`, whose payload schema is `SeverityProposedPayloadSchema`
(`trigger-events.ts:176-182`, fields `severity`/`basis`) — not the internal `TriggerResolution` DTO
(`apps/core-api/src/triggers/triggers.types.ts:120-123`, `proposedSeverity`/`severityBasis`), which
is a different, earlier-stage type used before the event is constructed. Construction of both events
verified at `apps/core-api/src/triggers/triggers.service.ts:472-479` (`incident.triggered`, `seq` 0)
and `:492-495` (`severity.proposed`, `seq` 1); the self-monitoring path
(`apps/core-api/src/self-mon/selfmon.service.ts:337,355`) follows the same two-event shape. Because
`incident.triggered`'s payload has no `status` field either, `str(ev.payload, 'status')` on it always
evaluates to `null`, so R1's fold always resolves to the `'open'` default — a harmless read that
exists only for symmetry with `incident.opened`'s own `str(ev.payload, 'status') ?? 'open'` line.

This spec's Story 2 and FR-002 through FR-004 are therefore scoped to `status` only, matching the
sibling `incident-events.ts` fold, which also deliberately does not promote `severity.proposed` into
its authoritative `severity` field ("a proposal is not a decision" — own comment,
`incident-events.ts:242-246`).

**Rationale**: Keeping org-metrics `severity` handling identical to the state-projection's posture
avoids introducing a second, inconsistent severity rule specific to metrics, and keeps this feature's
blast radius to the confirmed `status` bug rather than a design change to how severity becomes
authoritative.

**Alternatives considered**:
- *Fold `severity.proposed` into org-metrics `severity` anyway*: rejected — `bySeverity` would then
  disagree with what a responder sees as "the severity" on the incident itself, reintroducing the
  kind of cross-view inconsistency issue #1444 is about.

## R3: The exclusion note's placement, data source, and testability

**Decision**: The frontend cannot compute "does at least one excluded incident exist" from data it
already receives — `isExcludedFromMetrics` runs server-side over raw timelines the client never sees.
`OrgMetrics` gains an additive `excludedIncidentCount: number` field (data-model.md), computed in
`IncidentsService.getOrgMetrics` from data that already exists at that point in the function
(`entries`, each carrying `excludedFromMetrics: boolean`, before the existing `.filter()` discards
them — `apps/core-api/src/incidents/incidents.service.ts:734-777`). The note itself is rendered from
`metrics.excludedIncidentCount > 0`, using the existing `od-muted` CSS class (used five times in
`OrgDashboardPage.tsx` today: lines 144, 306, 331, 467, 518, all for secondary/explanatory text) —
not a new visual language.

**Testability finding (from the senior design review)**: a full `OrgDashboardPage.test.tsx` render
test cannot exercise the note's content. `apps/web/jest.config.ts` runs component tests without
jsdom, and while `apps/web/src/features/grandbo/GrandboPage.test.tsx` is a real precedent for testing
one component in this app, it only exercises `GrandboPage`'s own synchronous states with one mocked
module — `OrgDashboardPage.tsx` imports the API client plus several sibling panels
(AppRail/IntegrationsPanel/SecurityPanel/GrandboPage/Invitations/GuestJoinConfig/SloPanel/
DeclareIncidentButton) and its stat block sits behind an async `metrics &&` guard (line 432) that
renders `SkeletonLines` on first paint. **Decision**: extract the note into its own small, pure,
exported component (e.g. `ExclusionNote`, taking `excludedIncidentCount: number` as a prop) and unit
test that directly — sidesteps the whole-page rendering problem entirely, and is the same shape most
of this app's presentational pieces already use.

**Alternatives considered**:
- *Inline the note directly in `OrgDashboardPage.tsx` and skip a dedicated test*: rejected —
  untestable per the finding above, and this repo's own constitution (Principle VII) requires
  testable, measurable requirements.
- *Add jsdom to this app's Jest config to enable full-page rendering*: rejected as disproportionate —
  a config-wide testing-environment change for one small feature's UI test, when an extracted
  component sidesteps the problem entirely.

## R4: Test file conventions confirmed

**Decision**: `libs/org-metrics/test/metrics.spec.ts` and `libs/org-metrics/test/rollup.spec.ts` are
both existing, confirmed files (not `.test.ts` variants). `rollup.spec.ts:22-32` currently asserts
`rollupOrgMetrics`'s return with an exact `toEqual({...7 keys...})` — **this breaks** the moment
`excludedIncidentCount` is added and must be updated as part of this feature (FR-007), not treated as
an incidental regression risk. `apps/core-api/test/integration/
incident-metrics-projection.integration-spec.ts:143` similarly does `expect(projected).toEqual(
expected)` comparing a live API response against a locally-computed `computeOrgMetrics(...)` call
that would default `excludedIncidentCount` to `0` while the seeded fixture has 2 excluded incidents
(demo + selfmon, lines 104-110) — this also breaks and must be updated in the same feature. No other
`OrgMetrics`/`rollupOrgMetrics`/`computeOrgMetrics` consumer exists in `apps/` or `libs/` (searched
directly); `external/landfall-cli` is an uninitialized submodule in this checkout and was not
reachable to verify, but it consumes Landfall over its own public API surface, not this internal
library, so it is not expected to be a caller.

## R5: `getOrgMetrics` reads a persisted projection — the fix needs a rollout step

**Decision**: Feature 047 (GitHub issue #122) changed `IncidentsService.getOrgMetrics` from folding
timelines live on every read to reading a **persisted** `incident_metrics` table row per incident
(`apps/core-api/src/incidents/incidents.service.ts:731-778`, building `entries` from
`tx.incidentMetrics.findMany`). `incident-metrics.store.ts`'s `toRowData` (lines 26-40) persists the
fold's `status` field verbatim (line 35). That row is recomputed only when: (a) the incident receives
a new timeline event (`refreshProjections` → `writeRollup`, monotonic-guarded), or (b) someone calls
`rebuildIncidentMetrics(slug, opts?)` (lines 786-805 — unconditional rebuild, "for one incident, or
every incident in the tenant," feature 047 US3) — which today is invoked **only** from
`incident-metrics-rebuild.integration-spec.ts`; no controller or CLI path exposes it. **Consequence**:
shipping R1's fold change alone does not correct any already-existing trigger-originated incident's
persisted `status: null` row — it only prevents new/future rows from being wrong. The dev org cited
in issue #1444 would look unchanged immediately after this feature deploys.

**Rationale for the chosen fix (FR-006)**: `rebuildIncidentMetrics` already exists for exactly this
purpose and needs no new code — the correct rollout step is to run it once per tenant (or the
specifically affected tenant(s)) as a documented manual step, the same way other features in this
repo document a "manual on deployed dev after merge" verification step (e.g. PR #1943's own test
plan). This keeps the fix's code surface minimal (reuse, not a new endpoint) while making the fix
actually visible on existing data, not just future data.

**Alternatives considered**:
- *Add a new admin-facing endpoint/button to trigger a rebuild*: rejected as disproportionate scope
  for this bug fix — `rebuildIncidentMetrics` is already directly callable by anyone with repo/DB
  access (a script, a one-off ts-node invocation, or a future admin tool is a separate concern); this
  feature only needs the rebuild to happen once as part of this rollout, not a durable new capability.
- *Do nothing and let rows self-heal on their next timeline event*: rejected — issue #1444 reports a
  concrete, currently-wrong dashboard on `dev` today; leaving already-existing incidents wrong
  indefinitely (some may never receive another event) would not resolve the reported bug.
