# Phase 0 Research: Maintenance / Suppression Windows Per Organization

No `NEEDS CLARIFICATION` markers remain in the Technical Context (the stack, storage, and testing
approach all follow directly from the existing `triggers` module — there was nothing to research
in the "new technology" sense). This document instead records the design decisions made by
reading the actual shipped code, per this repo's convention (CLAUDE.md: specs are grounded in
"reuse, verified by reading the code, not construction").

## Decision 1: Where suppression is checked

**Decision**: Check for an active, matching window inside each **automated** public entry point
(`ingestAutomated`, `ingestPagerDuty`, `ingestOpsgenie`) — *before* calling the shared private
`ingest()` core — rather than inside `ingest()` itself.

**Rationale**: `ingest()` (`apps/core-api/src/triggers/triggers.service.ts:288`) is shared by
every entry point including `ingestManual` and `ingestEdgeInvestigation`, both of which FR-008
requires to be **exempt** from suppression. Putting the check inside `ingest()` would require
threading an "is this human-initiated" flag through the one function explicitly designed to treat
every caller identically (its own doc comment: "shared by the automated and manual entry
points"). Checking at each automated call site keeps `ingest()` untouched — zero risk to the
already-tested manual/edge-investigation paths — and keeps the suppression decision co-located
with the one thing that already knows "this call is unattended": the entry point's own name.

**Alternatives considered**:
- *Inside `ingest()` with a boolean flag*: rejected — widens a deliberately uniform core function's
  contract for a concern only three of its five callers have.
- *A NestJS interceptor/guard on the controller routes*: rejected — the ingest-token, PagerDuty,
  and Opsgenie controllers each do source-specific parsing/verification before calling their
  service method; a guard would need to re-parse the normalized trigger to know the scope-match
  fields, duplicating work the service already does inside `ingest()`'s caller.

## Decision 2: Suppression storage shape

**Decision**: One new table, `SuppressedTrigger`, insert-only, one row per suppressed trigger,
recording `tenantId`, the matched `windowIds` (array — Edge Cases: a trigger may match more than
one window), `source`, a best-effort `entityHint`, `occurredAt`/`receivedAt`, and the trigger's
`rawSummary` (same field already carried by `NormalizedTrigger`, for human review). No relation to
`Incident` (there is none).

**Rationale**: Mirrors the existing precedent of a small, purpose-built table for a fact that is
not incident-timeline-shaped — `OpsgenieAlertLink` (`libs/persistence/prisma/schema.prisma:518`)
and `IntegrationConfig` (`:651`) are both exactly this shape: tenant-scoped, RLS-protected,
insert/update outside the event-sourced incident log. A suppression is not an incident event
(Constitution IV's event log is about incidents; nothing here is incident-shaped) but it must
still be durable and queryable per FR-007/SC-003, so it gets its own row, not a log line.

**Alternatives considered**:
- *Append to a generic `audit_log_entries` row via `AuditService`*: rejected as the sole record —
  audit entries are actor-centric ("who did what"), and a suppression has no human actor; the
  audit log stays useful for window CRUD (which does), but suppression facts get their own table
  so they can be queried/filtered by window and by time without scanning a general-purpose log.
- *No storage, log only*: rejected — FR-007/SC-003 require durable, individually-recoverable
  suppression records, which application logs are not a queryable database source of truth for.

## Decision 3: Scope-filter representation and matching

**Decision**: `ScopeFilter { source?: TriggerSource; service?: string }`, persisted as two nullable
columns (not JSON) so both can be indexed. Matching is AND when both are set (2026-08-09
clarification, spec.md). `source` matches `NormalizedTrigger.source`; `service` matches against
the trigger's resolved entity identifier (`ResolvedEntity.id`, from `resolveTrigger()` —
`apps/core-api/src/triggers/resolve.ts:232` — the same identifier the incident's `entity.id`
would carry, so "service" in a window's scope means the same thing "service" means everywhere
else the entity already appears in a timeline event).

**Rationale**: Using the already-resolved entity identifier (rather than raw `entityHints[]`,
which the trigger arrives with before resolution) keeps the semantics of "service" consistent
with what the timeline itself would show if an incident *had* opened — an administrator scoping a
window to "checkout-service" is naming the same string they would see on an incident this window
prevented. Indexed nullable columns (rather than a JSON scope blob) let the match query use a
plain equality lookup instead of a JSON containment operator, keeping the added ingest-path cost
to a simple indexed read.

**Alternatives considered**:
- *JSON scope blob with an arbitrary matcher DSL*: rejected — over-general for what the spec asks
  (source and/or one service identifier); a DSL is unnecessary complexity Constitution I's
  buy/build discipline would flag, and this feature explicitly excludes ML/heuristic matching.
- *Match on raw `entityHints[]` (pre-resolution)*: rejected — `entityHints` is a list of raw
  identifiers straight from the payload (ARNs, tags), not the human-meaningful identifier an
  administrator would type into a scope filter; resolution already does the normalization work
  once per trigger, so reusing its output avoids a second, divergent normalization.

## Decision 4: Recurrence representation

**Decision**: Two supported shapes on one table via nullable columns: a **one-off** window
(`startsAt`/`endsAt`, both `DateTime`) or a **recurring** window (`recurDaysOfWeek: number[]`
0–6, `recurStartTime`/`recurEndTime` as `HH:mm` strings, evaluated in **UTC** — per spec.md's
Assumptions, since no per-organization timezone concept exists anywhere in the schema today;
verified by grepping `libs/persistence/prisma/schema.prisma`'s `Organization` model, which has
none). Exactly one shape must be set; the other must be null (enforced at the application layer
at create/edit time per FR-011).

**Rationale**: The spec's own example ("ignore staging every night 02:00–03:00") is the recurring
case; a single planned migration window is the one-off case. Both are simple, bounded shapes with
no external scheduling library needed — evaluating "is `now` inside this window" is a same-day
comparison for the recurring case and a range check for the one-off case, both cheap and testable
without a clock-mocking framework beyond what the repo's existing Jest setup already provides.

**Alternatives considered**:
- *A cron-expression string*: rejected — cron can express things ("run once, 6 months from now,
  for 5 minutes") that don't map cleanly to "is this active right now for how long", and would
  need a cron-parsing dependency (Constitution I: avoid an unneeded new dependency) for a shape
  simpler than general cron scheduling.
- *iCalendar RRULE*: rejected for the same reason — powerful enough to need a library, and this
  feature's spec only asks for daily/weekly recurrence within a time range, not arbitrary
  recurrence rules.

## Decision 5: Suppression-active indicator delivery

**Decision**: A new member-readable (not admin-only) `GET /o/:slug/maintenance-windows/active`
returning the organization's currently-active windows (id, scope summary, ends-at); the web
incident list (`OrgDashboardPage.tsx`) fetches it on the same interval it already uses to refresh
the incident list and renders a banner when the array is non-empty.

**Rationale**: FR-009/SC-004 require the indicator wherever incidents are listed, visible to
"anyone"/"a member" (not gated to admins — the suppression itself affects what a responder does
and does not see, so every member needs to know it's happening, not just the person who
configured it). Piggybacking on the existing refresh cadence avoids a new polling loop or a new
realtime channel — this is a low-stakes, low-frequency-changing signal (windows change on the
order of nightly/weekly boundaries, not sub-second), so realtime push is not warranted.

**Alternatives considered**:
- *Push over the existing Socket.IO realtime channel*: rejected as unnecessary for this feature —
  the existing polling/refetch cadence already used for the incident list is well within the
  "boundary of a maintenance window" time granularity (minutes, not seconds), so a realtime event
  type would add a new message shape for no perceptible responsiveness gain. Recorded as a
  reasonable default, not a hard exclusion — a future feature is free to add it.
