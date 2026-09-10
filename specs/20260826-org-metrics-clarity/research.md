# Research: Org Dashboard Metrics — Explain the Filter, Stop Undercounting Trigger-Originated Incidents

No `[NEEDS CLARIFICATION]` markers remain in `spec.md`. This document was regenerated
2026-09-10 against current `origin/dev` (~30 merged features after this spec's original
2026-08-26 cut) — every finding below was re-read from the live source in this session, not
carried forward from the earlier research.md on `origin/20260826-org-metrics-clarity` on faith.
Findings unchanged from the original pass are marked **(reconfirmed)**; the one that changed is
R6, called out explicitly rather than silently updated.

## R1: Where `computeIncidentMetrics` folds `status`, and what's missing **(reconfirmed)**

**Decision**: Add one `if (ev.type === 'incident.triggered')` branch to the existing `if`/`else if`
chain in `computeIncidentMetrics` (`libs/org-metrics/src/metrics.ts`, the loop at lines 54-72 in
the current file — confirmed by direct read; the function is still an `if`/`else if` chain over
`ev.type`, **not** a `switch` or a reducer), setting `status = status ?? (str(ev.payload, 'status')
?? 'open')` — i.e. only filling `status` when nothing has already set it. This deliberately does
**not** mirror `incident.opened`'s own line in the same function (line 57: `status =
str(ev.payload, 'status') ?? 'open'`, unconditional), because `incident.opened` and
`incident.triggered` are mutually exclusive creation events in practice (confirmed: the trigger
gateway path never appends `incident.opened` — see R2) — the guarded form is the defensive rule if
the two ever coexisted on one timeline.

**Rationale**: `apps/core-api/src/incidents/incident-events.ts`'s `applyEvent` function has the
matching case at (current) lines 252-263:
```ts
case 'incident.triggered':
  return {
    ...state,
    title: readString(event.payload, 'title') ?? state.title,
    status: state.status ?? 'open',
    alertSource: readString(event.payload, 'source') ?? state.alertSource,
    alertContext: readString(event.payload, 'rawSummary') ?? state.alertContext,
    alertEntity: readEntity(event.payload, 'entity') ?? state.alertEntity,
  };
```
— added for the identical gap in feature 040. `computeIncidentMetrics` is a structurally similar
fold (ordered-event loop, `status` defaults from the origin event) but still has no matching
branch — confirmed by reading the full current loop, which only branches on `'incident.opened'`,
`'status.changed'`, and `'severity.changed'` (`libs/org-metrics/src/metrics.ts` lines 55, 59, 69).

**Alternatives considered** (unchanged from original pass):
- *Share fold logic between `incident-events.ts` and `metrics.ts` via a helper*: rejected — the two
  folds have different output shapes and different concerns; nothing else in the codebase shares
  fold logic between them today (still true — no new shared helper introduced by any of the ~30
  intervening features).
- *Assign `status` unconditionally, matching `incident.opened`'s own line*: rejected in favor of
  the guarded form — see Decision above.

## R2: `incident.triggered`'s actual payload shape (does it carry severity or status?) **(reconfirmed)**

**Decision**: Neither, still. Re-read `libs/contracts/src/trigger-events.ts`'s
`IncidentTriggeredPayloadSchema` (lines 104-151): fields are `source`/`title`/`entity`/
`rawSummary`/`ingest`/`externalRef?` — no `status`, no `severity`. Severity arrives via a
**separate** `severity.proposed` event at the next `seq`, payload schema
`SeverityProposedPayloadSchema` (lines 154-161, fields `severity`/`basis`). Construction of both
events re-confirmed at `apps/core-api/src/triggers/triggers.service.ts`: the comment "`
incident.triggered` is the incident's first timeline event (seq 0)" precedes an append at
`expectedSeq: 0`, and "`severity.proposed` (seq 1)" precedes an append at `expectedSeq: 1` — the
gateway still never appends `incident.opened`. The self-monitoring path
(`apps/core-api/src/self-mon/selfmon.service.ts`) still follows the same two-event shape. Because
`incident.triggered`'s payload has no `status` field either, `str(ev.payload, 'status')` on it
always evaluates to `null`, so R1's fold always resolves to the `'open'` default — a harmless read
kept only for symmetry with `incident.opened`'s own line.

This spec's Story 2 and FR-002 through FR-004 remain scoped to `status` only, matching the sibling
`incident-events.ts` fold, which still deliberately does not promote `severity.proposed` into its
authoritative `severity` field ("a proposal is not a decision" — Principle V, now the redefined
"agents suggest, humans apply" principle per constitution v2.0.0, which does not change this
specific reasoning).

**Alternatives considered** (unchanged): folding `severity.proposed` into org-metrics `severity`
anyway — still rejected, for the same reason (would reintroduce the cross-view inconsistency
issue #1444 is about).

## R3: The exclusion note's placement, data source, and testability **(reconfirmed, line numbers updated)**

**Decision**: The frontend cannot compute "does at least one excluded incident exist" from data it
already receives — `isExcludedFromMetrics` runs server-side over raw timelines the client never
sees (confirmed: `apps/web/src/api/metrics.ts`'s `OrgMetrics` interface today has no per-incident
breakdown, only the five aggregate fields). `OrgMetrics` gains an additive
`excludedIncidentCount: number` field (data-model.md), computed in `IncidentsService.getOrgMetrics`
from data that already exists at that point in the function — `entries`, each carrying
`excludedFromMetrics: boolean` (confirmed, `incidents.service.ts`, the `getOrgMetrics` method,
current lines ~816-862), before the existing `entries.filter((e) => !e.excludedFromMetrics)` /
`rollupOrgMetrics(included)` call at lines 861-862. The note itself is rendered from
`metrics.excludedIncidentCount > 0`, using the existing `od-muted` CSS class — re-confirmed live in
`OrgDashboardPage.tsx` at (current) lines 173, 335, 360, 505, 559 (five occurrences, same count as
the original research, different line numbers due to ~30 intervening features touching the file) —
not a new visual language. The `od-cards` stat block itself is now at lines 471-484 (was 433-443).

**Testability finding (reconfirmed)**: a full `OrgDashboardPage.test.tsx` render test still cannot
exercise the note's content. `apps/web/jest.config.ts` still runs with `testEnvironment: 'node'`
(no jsdom, confirmed by direct read), and `apps/web/src/features/grandbo/GrandboPage.test.tsx`
still exists as the one precedent for testing a single component in this app — but
`OrgDashboardPage.tsx` still imports the API client plus several sibling panels and its stat block
still sits behind an async `metrics &&` guard rendering `SkeletonLines` on first paint. **Decision
unchanged**: extract the note into its own small, pure, exported component (`ExclusionNote`, taking
`excludedIncidentCount: number` as a prop) and unit test that directly.

**Alternatives considered** (unchanged): inlining the note untestably — rejected; adding jsdom to
this app's Jest config just for this feature — rejected as disproportionate.

## R4: Test file conventions confirmed **(reconfirmed, still breaking, no fix landed)**

**Decision**: `libs/org-metrics/test/metrics.spec.ts` (9 `it()` cases across two
`describe` blocks, `computeIncidentMetrics (019b)` and `computeOrgMetrics (019b)` — confirmed by
direct read, corrected from an earlier miscount of 11) and `libs/org-metrics/test/rollup.spec.ts`
(currently 3 cases, confirmed) are both
live, current files. `rollup.spec.ts`'s first test still does an exact `toEqual({...7 keys...})`
against `rollupOrgMetrics([])`'s return — **this will break** the moment `excludedIncidentCount` is
added, and must be updated as part of this feature (FR-007), not treated as an incidental
regression. `apps/core-api/test/integration/incident-metrics-projection.integration-spec.ts`
(currently 303 lines, confirmed) does `expect(projected).toEqual(expected)` at line 153, comparing
a live API response against a locally-computed `computeOrgMetrics(...)` call that defaults
`excludedIncidentCount` to `0` while the seeded fixture creates a `demo.marked` + `selfmon.marked`
pair (lines 114/119) — this also breaks and must be updated in the same feature. No other
`OrgMetrics`/`rollupOrgMetrics`/`computeOrgMetrics` consumer was found in `apps/` or `libs/` this
session either (repo-wide grep); `external/landfall-cli` remains out of scope (consumes Landfall's
public HTTP API, not this internal library).

**New this session**: confirmed via `git log` on every touched file, and via `gh pr view` on
#2095/#2100/#2109, that none of the three closed duplicate spec-only PRs landed any code against
either of these test files — both still fail today exactly as R4 originally predicted they would
once the fold/field fixes land, and neither fix has landed yet.

## R5: `getOrgMetrics` reads a persisted projection — the fix needs a rollout step **(reconfirmed; mechanism revised post-review, see addendum)**

**Decision**: Feature 047 (GitHub issue #122) still has `IncidentsService.getOrgMetrics` reading a
**persisted** `incident_metrics` table row per incident, not folding timelines live on every call
(confirmed, current `getOrgMetrics` body: `tx.incidentMetrics.findMany({ where: { tenantId } })`
feeding `byId`, with a one-time lazy backfill for incidents with no row yet — unrelated to this
feature's fix). `incident-metrics.store.ts`'s `toRowData` still persists the fold's `status` field
verbatim (`status: m.status`). That row is recomputed only when: (a) the incident receives a new
timeline event (`refreshProjections` → `writeRollup`, monotonic `lastSeq`-guarded, confirmed via
`writeRollup`'s `updateMany({ where: { ..., lastSeq: { lte: input.lastSeq } } })`), or (b)
`rebuildIncidentMetrics(slug, opts?)` is explicitly called (unconditional rebuild — "for one
incident, or every incident in the tenant"). **Re-confirmed this session**: a repo-wide grep for
`rebuildIncidentMetrics` finds exactly two call sites, both inside `apps/core-api/test/integration/
incident-metrics-rebuild.integration-spec.ts` — still no controller, CLI, or admin-tool path
exposes it. **Consequence unchanged**: shipping R1's fold change alone does not correct any
already-existing trigger-originated incident's persisted `status: null` row.

**Original rationale (2026-09-10, superseded by the addendum below)**: `rebuildIncidentMetrics`
already exists for exactly this purpose and needs no new code — the correct rollout step is to run
it once per tenant as a documented manual step, "via a direct script/console invocation."

**Addendum (senior design review M1, same day)**: that "direct script/console invocation" is not a
real mechanism in this repo — `rebuildIncidentMetrics` is a NestJS service instance method with a
full DI graph, and this repo has zero `createApplicationContext` usage anywhere (confirmed via
grep) to stand up a context to call it from outside a request. **Revised decision**: narrow the
repair into `getOrgMetrics`'s own existing lazy-backfill path instead (option (c) of the review's
three named alternatives) — a row found with `status: null` is added to the same re-fold-and-write
batch the never-folded case already runs, self-healing on the next Overview read with no manual
step. See data-model.md's "Rollout" section and spec.md's FR-006 for the full mechanism and the two
rejected alternatives (an `OnModuleInit` sweep; a standalone script requiring a second core-api
process on the fragile single-instance prod box).

**Alternatives considered** (unchanged from the original pass, now superseded by the addendum's own
alternatives list): a new admin-facing rebuild endpoint — rejected as disproportionate scope; doing
nothing and waiting for a future timeline event to self-heal the row — rejected, since some
incidents may never receive another event.

## R6: "Archived counts as open" — already fixed independently, NOT by this feature (revised this session)

**Original (2026-08-26) finding, now superseded**: the original research.md recorded
`openIncidents === totalIncidents` despite `archived` incidents present (live `dev` payload:
`{"totalIncidents":7,"openIncidents":7,...,"byStatus":{"archived":2}}`) as a "separate, related gap,
deliberately NOT fixed here" — because `DEFAULT_RESOLVED_STATUSES` doesn't include `'archived'`, so
nothing marked an archived incident as not-open.

**What changed**: feature `20260904-090804` (alert dedup/recovery) added a dedicated carve-out to
`computeIncidentMetrics`'s `open` field, independent of `DEFAULT_RESOLVED_STATUSES`:
```ts
open: resolvedAt === null && (status ?? '').toLowerCase() !== 'archived',
```
(`libs/org-metrics/src/metrics.ts`, current line 89, with an inline comment citing
`20260904-090804 (FR-013)` and `libs/warroom-ui/src/lib/incidentEnd.ts` as the war-room-side
precedent this brings the server projection in line with). `libs/org-metrics/test/metrics.spec.ts`
carries a matching, already-passing regression test titled `'an archived incident is not open, and
archiving is not a resolution (20260904-090804, FR-013)'` (asserts `open: false`, `resolvedAt:
null`, `timeToResolveMs: null` for an archived incident) — confirmed by direct read.

**Consequence for this feature**: none to FR scope — FR-005 still holds (`isExcludedFromMetrics`
and the resolved-status classification are both untouched by this feature either way) — but the
"Why now" narrative's live-`dev` citation is stale: an archived incident no longer inflates the
Open tile, only whether it should also earn a genuine `resolvedAt`/MTTR contribution remains
undecided (still deliberately deferred — `DEFAULT_RESOLVED_STATUSES` and
`TERMINAL_INCIDENT_STATUSES` both still exclude `'archived'`, confirmed unchanged). Recorded in
spec.md's Clarifications (Session 2026-09-10) rather than silently folded into "reconfirmed" above,
since it is a real behavior change since the spec was first cut, not a re-verification of
unchanged code. **Operational implication for quickstart.md**: the specific numbers
(`totalIncidents:7`/`openIncidents:7`/`byStatus:{"archived":2}`) will not reproduce verbatim on
current `dev` — a fresh `GET /o/landfall/metrics` read should be taken at implementation/deploy
time rather than assuming the original citation still holds, though the qualitative problem
(undisclosed filter, missing trigger-originated status in `byStatus`) is unaffected.

## R7: No duplicate-PR code landed; this spec remains the sole canonical artifact (new this session)

**Decision**: Confirmed via `gh pr view` on #2095, #2100, and #2109 (the epic's three closed
duplicate PRs) that each is explicitly spec-only ("Specs only — no implementation... Testing: Not
applicable"), and each proposed a *different* framing of the same issue (one added an FR-008 data-
repair requirement essentially identical to this spec's FR-006; one argued the archived-counts-
as-open behavior was already-intentional rather than a bug, a claim R6 above shows is now moot
either way since that specific behavior already changed). None of the three merged, and a `git log`
scan of every file this feature touches shows no commit from any of them (or anything else) landing
partial implementation. This spec (`specs/20260826-org-metrics-clarity/`, the one epic #2038
explicitly names as canonical) remains the sole starting point; no reconciliation with the other
three specs' content is needed since none of it shipped.
