# Research: Maintenance / Suppression Windows Per Organization

All findings below were verified by reading the live source at the commit this branch was cut
from (`origin/dev` @ `bff795c2`, 2026-09-10), not carried over from the stale, unmerged
`specs/069-maintenance-suppression-windows/` draft (branch `069-maintenance-suppression-windows`,
last touched 2026-08-09 — over a month before the fingerprint-dedup feature and the pluggable
trigger-provider registry both shipped and reshaped exactly the code this feature hooks into).

## R1 — Recurrence primitive: build a small evaluator, don't adopt cron (Principle I gate)

**Decision**: A bespoke, pure `window-schedule.ts` evaluator taking `{ kind: 'one-off',
startAt, endAt } | { kind: 'recurring', daysOfWeekUtc: number[], startTimeUtcMinutes: number,
durationMinutes: number }` and an instant, returning whether that instant falls inside the
window. No new dependency.

**Alternatives considered**:
- **The `cron` package** (already present transitively via `@nestjs/schedule`, and the pattern
  `libs/observability/src/schedule/scheduled-job.ts`'s `ScheduledJob` interface is built on:
  `{ name, cron, ownedBy, run() }`, used today by every periodic background job for the
  `sweeps`/`reactors`/etc. `BACKGROUND_ROLES`). **Rejected**: `ScheduledJob` and the `cron` package
  both answer "when does this fire next", a single point in time for a job the scheduler itself
  invokes. A maintenance window needs "is `now` inside this RANGE", evaluated synchronously and
  on-demand from inside a request path that has no scheduler driving it — an inbound webhook can
  arrive at any instant, not at a cron tick. Expressing a *range* in cron would mean two cron
  expressions (start, end) plus range-membership logic on top anyway, i.e. building the same small
  evaluator this decision picks, but through a syntax an admin has to learn ("ignore staging every
  night 02:00–03:00" does not obviously become two cron strings) for no capability this feature
  needs (cron's real value — multiple disjoint fire times, month/day-of-month expressions — is not
  a pattern any acceptance scenario in `spec.md` calls for).
- **A general recurrence library (e.g. `rrule`)**: rejected for the same reason at a heavier
  weight — full RFC 5545 recurrence (`BYMONTH`, `BYSETPOS`, exceptions) is out of proportion to
  "days of the week + a UTC time range," and would be the first RRULE-shaped surface in the
  codebase (none exists today — grep-verified).
- **A per-organization timezone field**: rejected outright per the spec's own Assumptions —
  `grep -n "timezone" libs/persistence/prisma/schema.prisma` returns nothing on the `Organization`
  model or anywhere else in the schema. Introducing one for this feature alone would be a second,
  larger feature riding inside this one's scope.

This satisfies Principle I's buy-over-build gate: the evaluated OSS option (`cron`) is recorded
and rejected with a concrete reason tied to what this feature actually needs, not merely asserted.

## R2 — Where suppression hooks into trigger ingest (verified against `triggers.service.ts` as it exists today, not any prior description of it)

**Decision**: One guarded check at the top of the private `TriggersService.ingest()` method
(`apps/core-api/src/triggers/triggers.service.ts`, ~line 907), executed only when an explicit
**`suppressible: boolean`** parameter is `true` — a NEW axis this feature introduces on `ingest()`
and on its shared private helper `ingestIdentityBearing()`, threaded down from each of the ten
existing callers. **Superseded design note**: the first draft of this decision gated on
`ingestPath !== 'session'` instead. The mandatory senior design review (M1) found this wrong on
today's code, not just imprecise — see "Why not `IngestPath`" below for the concrete bug it would
have shipped. `suppressible` is a plain boolean with a default of `true` at the nine call sites
that are unconditionally automated; only the two human callers (`ingestManual`,
`ingestEdgeInvestigation`) and the one dual-purpose caller (`ingestVendorStatus`, see below) pass
it explicitly.

**Evidence, read fresh from the file**:
- `ingest()` is the single method that actually creates an incident (`this.incidents.create(...)`
  followed by the `incident.triggered`/`severity.proposed` seed events). Every one of the TEN
  current call paths that reach it funnels through it before a new incident exists (eight
  automated, two human — the "eight" in an earlier draft of this document counted only the
  automated group and omitted the two human callers from the total, which the senior design review
  flagged as an internally-inconsistent count against the ten bullets actually listed):
  - `ingestAutomated` (token) → `ingestIdentityBearing` → `ingest()` (when no open incident to
    attach to)
  - `ingestBuzz` → `ingestIdentityBearing` → `ingest()`
  - `ingestGrafana` → `ingestIdentityBearing` → `ingest()`
  - `ingestVendorStatus` → `ingestIdentityBearing` → `ingest()` — **dual-purpose, see below**
  - `ingestPagerDuty` → `ingest()` directly (caller, `PagerDutyWebhookService`, has already
    decided there's no open room)
  - `ingestGithub` → `ingest()` directly
  - `ingestOpsgenie` → `ingest()` directly (caller, `OpsgenieWebhookController`, has already
    decided)
  - `ingestAlertmanager` → `ingest()` directly (after its own group-key attach lookup misses)
  - `ingestManual` → `ingest()` directly, `ingestPath: 'session'`, **`suppressible: false`**
  - `ingestEdgeInvestigation` → `ingest()` directly, `ingestPath: 'session'`, **`suppressible:
    false`**
- **Why not `IngestPath` (M1, feature-blocking, senior design review)**: `IngestPath`'s own doc
  comment on this file (`triggers.service.ts` ~line 39) states plainly what it records — "how the
  trigger was admitted," i.e. WHICH CREDENTIAL PATH, never who or what initiated it. It was never a
  human/automated discriminator, and one caller proves the gap concretely:
  `VendorStatusService.declare()` (`apps/core-api/src/vendor-status/vendor-status.service.ts:199-239`,
  the FR-012 "Declare incident" button) is a genuinely HUMAN action — session-authenticated,
  audited `actorType: 'human'` — but it calls `TriggersService.ingestVendorStatus`, the SAME method
  `VendorStatusPollJob`'s automated poller calls, and that method has always stamped
  `ingestPath: 'internal'` regardless of caller (`triggers.service.ts` ~line 454, doc comment: "a
  background poller inside Landfall has no credential path at all"). Gating on
  `ingestPath !== 'session'` would silently suppress a human clicking "Declare incident" during an
  active window — a direct FR-008/SC-005 violation — and compound it: `vendor-status.service.ts`'s
  own `declare()` then writes `outcome === 'opened' ? 'incident-opened' : 'incident-attached'` onto
  the match row (never anticipating `'suppressed'`), after which its `outcome !== 'notified'` guard
  (line 209) makes that match PERMANENTLY undeclarable — every future attempt 409s with
  `ConflictException` forever, because the match no longer reads as `'notified'` but no incident
  was ever actually opened either. That second half is a real, standalone bug this gate would have
  introduced, not merely a spec-conformance gap.
- **The fix**: `ingestVendorStatus` gains a required `humanInitiated: boolean` parameter — no
  default, so every caller must state its own intent rather than inherit one silently.
  `VendorStatusService.declare()` passes `humanInitiated: true`; `VendorStatusPollJob`'s two call
  sites (the auto-incident open path and the recovery path) both pass `humanInitiated: false`. This
  is exactly the "thread an explicit `humanInitiated`/`suppressible: false` argument from the
  genuinely human callers" fix the review names, applied at the one call site (`ingestVendorStatus`)
  that serves both a human and an automated caller — the two purely-human callers
  (`ingestManual`/`ingestEdgeInvestigation`) and the eight purely-automated ones need no such
  parameter of their own; they simply state a fixed `suppressible` value once, at their own call
  into `ingest()`/`ingestIdentityBearing()`.
- `resolveTrigger(normalized)` — already the first line of `ingest()` — returns `{ entity,
  proposedSeverity, severityBasis }`, and `entity.kind`/`entity.id` (`apps/core-api/src/triggers/resolve.ts`,
  `providers/shared.ts`) is exactly the "service/entity identifier" `spec.md`'s scope filter
  matches against (observed kinds today: `'service'`, `'alb_target_group'`,
  `'cloudfront_distribution'`, `'external_dependency'` (vendor-status watch, `resolve.ts` ~line 70
  — omitted from an earlier draft of this list per senior design review S6), `'unknown'`).
  **Design choice**: a window's `serviceId` scope field matches `entity.id` verbatim, independent
  of `entity.kind` — an admin silencing "cloudfront-prod-distribution" during a migration should
  not have to know or care that its `kind` is `cloudfront_distribution` rather than `service`; the
  field is already named service/entity identifier in the spec precisely to avoid that constraint.
  `normalized.source` is the other scope dimension, already present as the first parameter. **No
  new normalization work is required** — both fields the scope filter needs already exist at the
  exact point the check runs.
- **S6 (senior design review) — scope-by-service is weaker for two live sources**: an unrecognized
  entity resolves to free-text alert prose (`providers/shared.ts` ~line 174:
  `{ kind: 'unknown', id: trigger.title }`), and a vendor-status match resolves `entity.id` from
  `trigger.entityHints[0] ?? ''` (`resolve.ts` ~line 70) — the empty string when that hint is
  absent. Neither causes a FALSE suppression (an admin's `scopeServiceId` simply never matches an
  empty string or an arbitrary title), but it does mean an admin cannot reliably pre-declare a
  `scopeServiceId` window against these two sources today. **Recommendation, not built in this
  feature**: the admin UI should offer recently-seen `entity.id` values (e.g. sourced from recent
  `SuppressedTrigger`/timeline rows) rather than a free-text box, and the docs/UI copy should state
  plainly that a **source-only** window (`scopeSource` set, `scopeServiceId` unset) is the reliable
  fallback for these two sources until then.

**Why not check inside each of the eight automated call sites instead**: that was the shape a
stale description of this codebase (predating the pluggable-core registry) might have suggested,
and it is the wrong shape even on today's code: it would need updating at every existing call site
and every future one, is the definition of the "per-provider special-casing" this codebase has
explicitly been refactoring away from (`resolve.ts`'s own header comment: "WHY THE CHAIN HAD TO
GO," about an eleven-arm dispatch that grew a bug every time a source was added), and would still
have to reject `ingestManual`/`ingestEdgeInvestigation` — meaning six-plus near-duplicate guards
instead of one.

**What this does NOT touch**: the *attach* decision for an already-open incident
(`ingestIdentityBearing`'s `decideForExternalRef`, and `ingestAlertmanager`'s own
`findAlertmanagerIncidentByGroupKey`) runs and returns **before** `ingest()` is ever reached when
a match is found. Gating only inside `ingest()` therefore automatically satisfies spec.md's Edge
Case 6 / FR-008's last sentence (a repeat or recovery on an already-open incident is recorded
exactly as it would be with no window active) — no extra code path is needed to carve out that
case; it never reaches the new check to begin with.

## R2b — The FOUR incident-creation sites, not one (M2/M3, senior design review)

A repo-wide sweep (`grep -rn "incidents\.create(" apps/core-api/src`, excluding specs) finds
exactly four non-test call sites of `IncidentsService.create()`. The private `ingest()` gate above
covers only the ones that flow through `TriggersService`:

1. **`triggers.service.ts`** (both branches inside `ingest()`) — covered by the `suppressible` gate
   above. Every one of the ten call paths in R2 lands here.
2. **`selfmon.service.ts:332`** (`SelfMonService.createIncident`) — does **NOT** go through
   `TriggersService.ingest()` at all; it calls `IncidentsService.create()` directly. This is a
   FOURTH, previously-uncounted incident-creation path, and — since self-monitoring is squarely an
   AUTOMATED source (a background poller reacting to a signed AWS SNS delivery, not a human
   action) — a real, operator-facing gap if left unwired: an admin declaring a maintenance window
   over, say, `cloudwatch` during a planned deploy would get ZERO suppression for Landfall's own
   self-monitoring alerts during that exact window. Given this repo's own operator memory that the
   `dev` AWS environment IS production, this is not a technicality (M3, feature-blocking). **Fix**:
   `SelfMonService` gains an `@Optional() maintenanceWindows?: MaintenanceWindowsService`
   dependency (same optionality pattern as `TriggersService`'s `configStore`/`installs`), and
   `createIncident` calls `isSuppressed`/`recordSuppressed` before creating the incident — see
   `contracts/maintenance-windows.md` §2b for the exact shape. Only the `case 'create':` branch of
   `processAlert`'s `routeEpisode` dispatch is in scope: `append_raise`/`append_recover`/
   `circuit_breaker` all append to an ALREADY-OPEN incident, which FR-008's last sentence exempts
   the same way a trigger-path repeat/recovery is exempt — windows govern opening a NEW incident,
   never an update to one already open.
3. **`demo-seed.service.ts:86`** (`DemoSeedService`, `startDemo`) — a member clicking "Start the
   guided demo," `actorUserId`-attributed, source `'demo'`. Human-initiated by construction (a
   session-authenticated member action with no automated trigger anywhere near it) and, like
   `IncidentsController.create` below, never reaches any suppression gate because it never reaches
   `TriggersService` or `MaintenanceWindowsService` at all. No wiring needed; recorded here so a
   future reader of the `incidents.create(` sweep does not mistake this for an unaudited fifth gap.
4. **`incidents.controller.ts:80`** (`IncidentsController.create`, `POST /o/:slug/incidents`) — the
   bare "declare an incident" button, session-authenticated, member-gated, no `incident.triggered`
   seed event and no automated source anywhere in the call path. Same posture as #3: structurally
   exempt because it never reaches a suppression gate, not because of any check this feature adds.
   (Quickstart's own human-exemption smoke test targets `POST /o/:slug/triggers` instead — see the
   Quickstart nit fix — specifically because THAT route goes through `ingestManual`/`ingest()` and
   so is the one that actually exercises the `suppressible: false` gate; this route exercises
   nothing new at all.)

## R2c — Widening `TriggerOutcome` breaks four callers that assumed "ingest() returned" means "opened" (M2, senior design review)

**The bug**: adding a `'suppressed'` member to `TriggerResult['outcome']` (`libs/contracts/src/trigger-events.ts`)
is not, by itself, "the ONLY change is one line in `ingest()`" — the framing an earlier draft of
this plan used, which is exactly what let this get missed. Four call sites treat "the call to
`ingest()`/`ingestAlertmanager()`/`ingestGithub()`/`ingestOpsgenie()`/`ingestPagerDuty()` returned"
as unconditional proof an incident now exists, and would corrupt on a suppressed result:

1. **`triggers.service.ts` — `ingestAlertmanager()`** (~line 841-858). Its own return type is
   hardcoded `Promise<{ outcome: 'opened' | 'attached'; incidentId: string; workspaceUrl: string }>`
   — `'suppressed'` cannot even be expressed — and its body unconditionally returns
   `{ outcome: 'opened', incidentId: result.incidentId, workspaceUrl: result.workspaceUrl }` after
   calling `this.ingest(...)`, regardless of what `result.outcome` actually says. A suppressed call
   would report `outcome: 'opened'` with an empty `incidentId` and a malformed
   `workspaceUrl` ending `/incidents/`. **Fix**: widen the return type to include `'suppressed'`
   and branch on `result.outcome` instead of hardcoding `'opened'`.
2. **`github.service.ts` — `GithubTriggerService.ingest()`** (~line 63-79). Calls
   `this.triggers.ingestGithub(...)`, then unconditionally writes the `github.incident.created`
   audit row and returns `{ status: 'created', incidentId: result.incidentId, ... }` — a suppressed
   result reports `status: 'created', incidentId: ''`. **Fix**: branch on
   `result.outcome === 'suppressed'` before auditing/returning; `GithubTriggerOutcome` gains a
   `{ status: 'suppressed'; httpStatus: 200 }` member; `GithubWebhookController`'s two-way ternary
   (`outcome.status === 'created' ? … : { status: 'duplicate' }`) becomes three-way so a suppressed
   result is not misreported as a duplicate.
3. **`pagerduty.service.ts` — `PagerDutyWebhookService.open()`** (~line 203-223). Same shape:
   unconditionally writes `pagerduty.incident.created` and returns `status: 'created'` after
   calling `ingestPagerDuty`. **Fix**: branch the same way; `PagerDutyOutcome` gains
   `{ status: 'suppressed'; httpStatus: 200 }`. `pagerduty.controller.ts`'s `switch` already has a
   `default: return { status: outcome.status }` arm, so it needs no change — verified by reading it
   fresh, not assumed.
4. **`opsgenie-webhook.controller.ts` — `openOrAttach()`** (~line 590-624). Same shape:
   `return { outcome: 'opened', incidentId: result.incidentId };` unconditionally after calling
   `this.triggers.ingestOpsgenie(...)`. **Fix**: branch the same way; `OpsgenieIngestResponse`'s
   `outcome` union gains `'suppressed'`.

**Already correct, verified by reading them fresh rather than assuming** (no change needed):
`triggers.controller.ts`'s `TriggerIngestController.ingest()` (`result.outcome === 'opened' ? 201 :
200`), `triggers-provider.controller.ts`'s generic route (identical ternary), and
`buzz-webhook.controller.ts` (`if (result.outcome === 'ignored') { … } else { … outcome:
result.outcome … }`, which passes the outcome through by name rather than assuming a fixed one) —
all three already branch on `result.outcome` rather than assuming a value, so a widened union
degrades safely: `alertmanagerExternalRef`'s controller path and `TriggerProviderController` both
fall to their "not opened → 200" branch, and buzz's passthrough reports `'suppressed'` verbatim.
`vendor-status-poll.job.ts:234` also already branches
(`result.outcome === 'opened' ? 'incident-opened' : result.outcome === 'attached' ?
'incident-attached' : (existing?.outcome ?? 'notified')`) — a suppressed poller-driven match falls
to the `notified` branch, which is exactly right: a poller call passes `humanInitiated: false`
(R2), so a suppressed match should keep reading as `'notified'` in the inbox rather than being
marked as if a human had acted on it.

## R3 — Where a suppressed trigger is recorded (not a timeline event)

**Decision**: A new tenant-scoped table, `SuppressedTrigger`, one row per suppressed delivery,
plus a standard `AuditService.record()` entry (`action: 'trigger.suppressed'`, `actorType:
'system'`).

**Why not a timeline event**: every existing "recorded but nothing new happens" case in this
codebase (`trigger.repeated`, `trigger.recovered`) is a follow-up event appended to an **existing**
incident's timeline. A suppressed trigger, by construction, never creates or reaches an incident —
there is no timeline to append to. Inventing a timeline-less "phantom incident" to hold the record
would be a much larger, riskier surface (every timeline consumer — the war room UI, the
post-incident record, `computeOrgMetrics`'s status folding — assumes every timeline event belongs
to a real incident) for no benefit over a plain fact table.

**Why a dedicated table AND an audit entry, not just one of them**: this mirrors a distinction the
codebase already draws. `OpsgenieAlertLink` (`libs/persistence/prisma/schema.prisma` ~line 788) is
a small tenant-scoped "index of a fact" table — cheap to query directly ("what alert maps to what
incident"), explicitly documented elsewhere in this schema as droppable/rebuildable in the same
spirit as `IncidentMetrics`. `AuditService` (`libs/observability/src/audit/audit.service.ts`) is
the platform's one durable, generic "who/what/when" trail, already used for `trigger.rejected` and
`trigger.ingested` on this exact code path. A `SuppressedTrigger` row is the fact ("this window
suppressed this delivery"); the audit entry is the trail entry every other trigger-path decision
already gets. Using only the audit log would work for FR-007's "durable, queryable by an
administrator" requirement (the existing `AuditController`/`AuditQueryService` already supports
CSV/JSON export, filterable by actor/outcome/date) but would require adding an `action` filter to
`AuditQueryFilter` (today: `actorId`/`actorType`/`incidentId`/`outcome`/`from`/`to` — no `action`
field) to make "show me everything suppressed" a clean query rather than a client-side filter over
every audit row. Using only a dedicated table would lose the uniform cross-feature audit trail an
admin already knows to check. **This plan does both**, and additionally exposes the dedicated
table through its own small read endpoint (`GET /o/:slug/maintenance-windows/suppressed`) rather
than extending `AuditQueryFilter` — see `contracts/maintenance-windows.md`. Widening the generic
audit filter is a reasonable, independent, small follow-up (noted, not blocking this feature).

## R4 — Module placement

**Decision**: A new sibling NestJS module, `apps/core-api/src/maintenance-windows/`, imported by
BOTH `TriggersModule` (for `MaintenanceWindowsService` injection into `TriggersService`) AND
`SelfMonitoringModule` (M3 — for the same injection into `SelfMonService`), rather than folded
directly into `triggers.module.ts`'s own provider/controller lists. NestJS resolves a
non-`@Global()` module imported by two sibling parent modules to a single shared instance within
one application graph (the same pattern already relied on implicitly wherever two feature modules
both import e.g. `AuditModule`), so this costs no duplicate `MaintenanceWindowsService` instance
and no duplicate route registration — `MaintenanceWindowsModule`'s own controllers are registered
exactly once regardless of how many parent modules import it.
`SelfMonitoringModule.register()` (`apps/core-api/src/selfmon/selfmon.module.ts`) is a
`DynamicModule` gated on `SELFMON_ENABLED`; `MaintenanceWindowsModule` is added to its `imports`
array inside the `enabled` branch only, matching how `IncidentsModule`/`AuditModule` are already
conditional there.

**Alternative considered**: adding `MaintenanceWindowsService`/`*Controller` directly to
`TriggersModule`'s existing `providers`/`controllers` arrays. **Rejected**: `TriggersModule`
(`apps/core-api/src/triggers/triggers.module.ts`) already carries eight controllers and a dozen
providers spanning PagerDuty/Opsgenie/GitHub/Alertmanager/Buzz/Grafana/remote-source concerns; its
own header comment documents a `forwardRef` needed to break a module-graph cycle it is already
close to. Maintenance-window CRUD, the two new tables, and the schedule evaluator are a
self-contained concern with their own admin-facing routes — exactly the shape `IntegrationsModule`
and `SourceInstallModule` already have as separate modules `TriggersModule` *imports* rather than
absorbs. `TriggersService` gains one new constructor dependency
(`@Optional() private readonly maintenanceWindows?: MaintenanceWindowsService`, optional for the
same reason `configStore`/`installs` are — so any spec file constructing `TriggersService`
positionally keeps compiling), matching the existing pattern for every prior cross-module
dependency this service has picked up.

## R5 — Suppression-active indicator surface (FR-009/US3; corrected per senior design review S4/S5)

**Decision**: A new small read endpoint, `GET /o/:slug/maintenance-windows/active`
(member-gated, mirrors `MetricsController`'s `RequirePermission('member', …)` shape). Rendered by
a new `MaintenanceWindowBanner` component that follows `OrgDashboardPage.tsx`'s own
`CoverageBanner` precedent EXACTLY (~line 275-306 of that file, read fresh): a `useQuery` that
returns `null` when there is nothing to show, mounted **inside the `tab === 'incidents'` block,
directly above the `incidentRows.map(...)` call** — the same place `<CoverageBanner slug={slug}
/>` already sits, one line above it. This corrects TWO must-reconcile problems the senior design
review found in the original draft of this document:

- **S5 (banner placement)**. An earlier draft of this plan fetched the banner "alongside
  `getOrgMetrics`" (which drives the `overview` tab's stat tiles) while describing the banner as
  sitting "directly above the incident rows" (which render only under the SEPARATE `incidents` tab
  — `OrgDashboardPage.tsx`'s `metricsQuery`/`incidentsQuery` are two different `useQuery` calls
  gated on two different tabs, confirmed by reading the file directly). Those two statements
  describe two different tabs and cannot both be true. **Resolved**: the banner is fetched and
  rendered inside the `incidents` tab only, alongside `incidentsQuery` — not `metricsQuery` — which
  is also the more defensible reading of FR-009 ("wherever an organization's incidents are
  listed"): the incident list itself, not the overview stat-tile screen.
- **S4 (staleness / FR-010's "no manual step")**. An earlier draft proposed "one additional
  `useEffect`/query" with no refetch behavior specified, which — read against
  `OrgDashboardPage.tsx`'s ACTUAL TanStack Query usage (`metricsQuery`/`incidentsQuery`/
  `demoQuery`, none of which sets a `refetchInterval`) — would leave the banner exactly as stale as
  a page load, never updating in between. FR-010's own wording ("MUST appear only while... MUST
  disappear once... with no manual step required") is stronger than that. **Resolved**: the query
  is given an explicit `refetchInterval: 30_000` (30s) — cheap (one small tenant-scoped read of a
  handful of rows, same cost class as `CoverageBanner`'s own poll-free-but-cheap query) and short
  enough that a window starting or ending is reflected within normal dashboard dwell time, which is
  also how FR-010's "no manual step" and SC-004's softer "within normal page-load/refresh time" are
  reconciled: SC-004 is the operative, testable bound (a member does not have to click refresh to
  see the indicator change within ~30s), and FR-010 is satisfied because no manual step — a click,
  a refresh — is REQUIRED, even though the update is polled rather than push-driven. Real-time
  push (the realtime-gateway socket bus) is not used here, matching `CoverageBanner`'s own choice
  not to for the same class of low-frequency, non-urgent status fact.

**Evidence this is "wherever incidents are listed"**: `OrgDashboardPage.tsx` is confirmed (read
directly) to be a SINGLE page that renders both the `OrgMetrics` stat tiles (including
`openIncidents`, `apps/web/src/api/metrics.ts`) and the incident rows (`IncidentRow`, sourced from
the same page) — there is no second, separate "incident list" page in this codebase today. One
banner on the `incidents` tab of this one page satisfies FR-009 in full.

**Alternative considered**: folding `activeMaintenanceWindows` directly into the existing
`OrgMetrics` payload (`apps/core-api/src/metrics/metrics.controller.ts` → `IncidentsService.getOrgMetrics`,
backed by `libs/org-metrics/src/metrics.ts`'s pure `computeOrgMetrics`/`rollupOrgMetrics` fold).
**Rejected**: every existing field on `OrgMetrics` is a fold over the incident timeline itself
(counts, MTTA/MTTR, severity/status breakdowns) — a pure, timeline-derived projection with no
dependency on wall-clock "is a window active right now." Wiring `IncidentsService` (and by
extension the pure `libs/org-metrics` fold functions, which currently take no time-of-day input at
all) to depend on `MaintenanceWindowsService` would cross a layering boundary
(`org-metrics` is a pure library the constitution's genericity note already asks to stay portable)
for a fact that has nothing to do with metrics folding. A separate, cheap endpoint keeps the two
concerns apart and costs the frontend one extra small `fetch` alongside one it already makes.

**S7 (senior design review) — the banner is a dead end today; give it one link**. Nothing in the
original draft linked FROM the banner TO the `SuppressedTrigger` history it names in passing.
**Fix, genuinely no new backend surface**: `OrgDashboardPage.tsx` already knows the viewer's role
(`useMyRole`, `role.isAdmin` — read directly, already used to gate the whole `settings` tab). When
`role.isAdmin` is true, the banner adds a plain link to the admin-only suppression-history view
(`settingsSection: 'maintenance-windows'`, R6/S2 below) — turning the passive indicator into a real
entry point for the one audience that can actually open it, with zero new response fields and zero
new endpoints. A non-admin member sees the same banner text with no link (S3 already decided
suppression history itself is admin-gated; showing a link a member's own click would 403 on would
be worse than showing none).

## R6 — Admin-gating, audit vocabulary, and the read-gate split (precedent, verified; corrected per senior design review S2/S3)

**Decision**: `PoliciesGuard` + `RequirePermission('admin', { objectType: 'organization', param:
'slug' })` for every WRITE route (create/edit/delete a window) — the exact shape
`apps/core-api/src/organizations/governance-settings.controller.ts` uses. For READ routes, TWO
different gates, not one uniform `member` gate — this corrects **S3**, a real disagreement between
`spec.md` (FR-007/SC-003 both say suppression history is "retrievable by **an administrator**",
worded deliberately, not loosely) and an earlier draft of `contracts/maintenance-windows.md`
(which put ALL reads, including suppression history, at `member`):

- `GET /o/:slug/maintenance-windows` (the window list) and `GET
  /o/:slug/maintenance-windows/active` (the live indicator) stay **`member`-gated** — mirrors
  `apps/core-api/src/metrics/metrics.controller.ts`'s `RequirePermission('member', …)`. This half
  of S3 was already correct: a non-admin responder genuinely needs to see what a window covers
  (US3's whole point) and what windows exist, even if they cannot change them.
- `GET /o/:slug/maintenance-windows/suppressed` (the suppression-history read, FR-007/SC-003)
  becomes **`admin`-gated** — matching `spec.md`'s literal wording rather than diluting it. Both
  guards live on ONE controller (`suppressed-triggers.controller.ts`) via
  METHOD-level `@RequirePermission` overrides, not class-level: `PoliciesGuard`
  (`libs/auth/src/policies.guard.ts`, read directly) resolves permission metadata with
  `reflector.getAllAndOverride(PERMISSION_METADATA_KEY, [handler, class])`, so a method-level
  decorator already overrides any class-level one — `GovernanceSettingsController`'s own
  class-level-only usage was simply the simpler case of the same mechanism, not evidence that
  per-method overrides are unavailable.

**S2 (senior design review) — the cited frontend precedent path doesn't exist.** An earlier draft
of this plan pointed at `apps/web/src/pages/settings/` for the admin CRUD UI's location; that
directory does not exist in this codebase (verified: `find apps/web/src -iname
"OrgDashboardPage.tsx"` and a directory listing of `apps/web/src/pages/` both confirm there is no
`settings/` subdirectory there). The REAL precedent, read directly:
`apps/web/src/admin/AdminAdmitConfig.tsx` and `apps/web/src/admin/RetractionDeliveryConfig.tsx` —
small admin-only config components living flat under `apps/web/src/admin/`, fetching/patching
through a thin `apps/web/src/api/governanceSettings.ts`-shaped client, and surfaced by being
listed in `OrgDashboardPage.tsx`'s own `SETTINGS_SECTIONS` array + rendered in its `settings` tab's
content block (`settingsSection === 'governance' && (<><AdmissionPolicyConfig … /><AdminAdmitConfig
… /><RetractionDeliveryConfig … /></>)`) — there is no separate ROUTE per settings area; every
settings surface is a section of the one `OrgDashboardPage`. **Corrected plan**: the new admin CRUD
UI is `apps/web/src/admin/MaintenanceWindowsConfig.tsx` (list + create/edit/delete form, per
`AdminAdmitConfig`'s load/optimistic-update/error shape but for a list rather than a toggle), a new
`SETTINGS_SECTIONS` entry `{ id: 'maintenance-windows', label: 'Maintenance windows' }`, and a new
`apps/web/src/api/maintenance-windows.ts` client mirroring `api/governanceSettings.ts`'s
`fetchJson`/`orgPath` style exactly. No new page file, no new route.

New audit actions: `maintenance_window.created`, `maintenance_window.updated`,
`maintenance_window.deleted` (`actorType: 'human'`, attributed to the admin — mirrors
`governance.settings.changed`'s "who changed it, from what" posture) and `trigger.suppressed`
(`actorType: 'system'`, mirrors `trigger.rejected`/`trigger.ingested`'s shape on the same service;
`SelfMonService`'s own suppression write reuses the SAME `trigger.suppressed` action rather than
inventing a `selfmon.*`-prefixed one, since it is recording the identical fact — a maintenance
window suppressed a trigger — regardless of which incident-creation path found it).

## R7 — Schema shape, RLS, and the migration number (precedent, verified; M4 coordination check performed)

**Decision**: Two new tables, RLS-enforced identically to every existing tenant table. Migration
`0062_maintenance_windows`.

**M4 (senior design review, coordination) — verified at implementation time, not merely asserted**:
`0062` is genuinely the next-available number as of this branch's actual implementation pass:

```
$ git fetch origin dev
$ git log --oneline origin/dev -1
bff795c2 Vendor Status Watch: fix senior design review M1-M4/S1-S7, implement feature (epic #2029) (#2207)
$ git ls-tree origin/dev -r --name-only | grep migrations | sort | tail -3
libs/persistence/prisma/migrations/0060_incident_category/migration.sql
libs/persistence/prisma/migrations/0061_vendor_status_watch/migration.sql
libs/persistence/prisma/migrations/migration_lock.toml
```

The review named epic #594 as a parallel claimant on `0062` for its own table. Checked directly
(`gh issue view 594 --repo landfalls-ai/landfall`): #594 is "Self-service identity onboarding" —
its in-scope work (persisting SCIM group→role mapping) would need a migration eventually, but as
of this check it has **no open PR at all**, let alone one carrying a migration file (confirmed by
listing every open PR's changed files — `2197`, `2184`, `2110`, `2098` — none touches
`libs/persistence/prisma/migrations/`). `0062` is claimed by neither an already-merged migration
nor an in-flight PR; this feature takes it. If a future rebase finds `0062` taken by the time this
PR is ready to merge (the exact race M4 warns about), the fix is a one-line rename of the migration
directory and the two `-- 0062_...` comment headers in its SQL — nothing else in this feature's
code references the migration number itself.

**Evidence for the shape**: `0061_vendor_status_watch/migration.sql`'s own header comment documents
the tenant-scoped-table boilerplate this codebase has used consistently since `0057_source_installs`:
`ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY`, a `tenant_isolation` policy comparing
`tenant_id` to `current_setting('app.tenant_id')::uuid` (`withTenant`'s own mechanism,
`libs/persistence`), and `GRANT ... TO landfall_app` — "copied from 0057/0059's own boilerplate,
per that migration's own comment: no shared decorator in this codebase." Both new tables
(`maintenance_windows`, `suppressed_triggers`) follow this exactly; see `data-model.md` for the
full DDL shape. `suppressed_triggers.window_id` references `maintenance_windows.id` with `ON
DELETE SET NULL` (not `CASCADE`) — deleting a window must not delete the historical record that it
once suppressed something (FR-007's "retrievable after the fact" survives the window's own
deletion), matching the Edge Case in spec.md ("a window is deleted or edited while active...
nothing already suppressed is retroactively un-suppressed"). **Nit, recorded explicitly per senior
design review**: this means `matched_window_ids UUID[]` on `suppressed_triggers` can and will hold
DANGLING ids (a window referenced there may since have been deleted) — deliberate, not an oversight
(that is precisely how the row survives the window's own deletion), and `data-model.md`'s migration
comment says so explicitly rather than leaving a future reader to infer it from the absence of a
foreign key on that column.

## Buy-vs-build summary (Principle I)

The only infrastructure-shaped question this feature raises is R1 (recurrence). It is answered
above with the OSS option evaluated and rejected for a concrete, feature-specific reason. Nothing
else in this feature introduces new infrastructure plumbing — it is CRUD + one evaluator function
+ one new hook point in an existing service, using the platform's already-adopted stack
(Postgres/RLS, OpenFGA-backed guards, the existing audit sink) throughout.
