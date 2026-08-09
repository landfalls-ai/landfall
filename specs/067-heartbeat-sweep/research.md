# Phase 0 Research: Heartbeat Sweep — Silence Opens an Incident, Recovery Appends

## R1: Reuse the feature-040 episode pattern verbatim, adapted to heartbeats

**Decision**: Model a heartbeat's "silence episode" exactly the way feature 040 models an
alarm's episode — an incident opened via the existing `IncidentsService.create()` +
`incident.triggered` + `severity.proposed` pipeline (feature 002), immediately followed by a
one-time marker event (`heartbeat.silence.marked`) carrying the heartbeat's identity. The open
episode for a given heartbeat is found by querying `timeline_events` for a
`heartbeat.silence.marked` row whose `payload->>'heartbeatId'` matches, joined to its incident,
and picking the newest one whose incident status is not in `{resolved, closed, archived}` — the
identical query shape as `SelfMonService.lookupEpisode()`
(`apps/core-api/src/selfmon/selfmon.service.ts:543`).

**Rationale**: This is a proven, already-shipped, already-tested pattern for exactly this
problem ("find or open the one incident representing an ongoing condition, without a separate
state table"). Reusing it means zero new persisted "episode" entity — the incident timeline
itself is the source of truth, consistent with Constitution Principle IV.

**Alternatives considered**:
- A new `heartbeat_silence_episodes` table tracking open/closed state directly. Rejected: it
  would duplicate what the incident's own `status` already represents, creating two sources of
  truth that could drift (e.g., a human closes the incident directly through the war room UI,
  bypassing any dedicated "close episode" code path) — the exact drift risk feature 040 avoided
  by keying off the incident's real status.

## R2: Two new timeline event types are a justified new fact, not a Complexity Tracking deviation

**Decision**: Add `heartbeat.silence.marked` (the episode marker, appended once per incident —
mirrors `selfmon.marked`) and `heartbeat.silence.recovered` (appended on a recovery ping — mirrors
`selfmon.alert.recovered`). No third "raised" event is needed: unlike feature 040 (which reacts
to a *pushed* AWS notification with its own metric payload worth recording per-occurrence), this
feature's silence signal is *derived* by the sweep itself with nothing new to say on a repeat
sweep pass beyond "still silent" — which FR-003 says must NOT be re-recorded as a new incident,
and there is no acceptance criterion asking for a repeat-silence timeline entry. If a future story
wants per-sweep-pass "still silent" visibility, that is an additive event, not a redesign.

**Rationale**: Constitution Principle IV expects new timeline event types for real, new facts
with no existing home ("this heartbeat went silent" / "this heartbeat recovered" are exactly that
kind of fact) — this is normal use of event-sourcing, not a deviation requiring Complexity
Tracking. Feature 040 added three event types under the same reasoning; feature 051 added one.

**Alternatives considered**:
- Reusing `selfmon.marked`/`selfmon.alert.recovered` verbatim with a discriminator field.
  Rejected: conflates two independently-evolving features (self-monitoring of Landfall's own AWS
  infra vs. tenant-configured heartbeats) under one event vocabulary; feature 040's own payload
  shape (`alarmKey`, `snsTopicArn`, CloudWatch-specific fields) doesn't fit a heartbeat.

## R3: Recovery is wired into the ping path reactively, not discovered by the next sweep

**Decision**: Sibling story #224's planned `apps/core-api/src/heartbeats/heartbeats.service.ts`
`recordPing()` (per `specs/066-tenant-heartbeats/plan.md`, not yet merged) is the integration
point. After #224 lands, this feature's `HeartbeatSweepService` exposes an
`onPing(tenantId, heartbeatId)` method that `recordPing()` calls, synchronously in the same
request, right after the `last_seen_at` update succeeds. `onPing` performs the same episode
lookup as R1 and, if an open episode exists for that heartbeat, appends
`heartbeat.silence.recovered` to its incident.

**Rationale**: The story's own acceptance criterion says "recovery ping appends a recovered
event" — naming the ping, not the sweep, as the trigger (spec.md Assumptions). Waiting for the
next sweep pass would mean recovery visibility lags by up to one sweep interval for no reason,
failing SC-003 ("no measurable delay beyond the ping's own processing").

**Alternatives considered**:
- Detect recovery purely in the sweep (poll-based): "heartbeat has an open episode AND
  `last_seen_at` is now within interval+grace → append recovered." Rejected as the *sole*
  mechanism because it directly contradicts SC-003 and the story's own "recovery ping" wording,
  but see R6 below — the sweep still needs this exact check as a safety net.

## R4: Cross-branch dependency on story #224 — planning proceeds, implementation is blocked

**Decision**: This plan is written and tasked in full against #224's already-drafted design
(`specs/066-tenant-heartbeats/{spec,plan,data-model,contracts/heartbeats.md}` on branch
`066-tenant-heartbeats`, not yet merged to `dev`). Every task that touches the `heartbeats` table
or the ping controller/service is marked `[BLOCKED: #224]` in `tasks.md`. Tasks that only touch
this feature's own new module (the sweep service, the coverage-reporting additions, the two new
event types and their fold logic, the marker-lookup query against a table name resolved at
implementation time) are not blocked and can start immediately once both branches are available
to rebase against.

**Rationale**: Matches the pattern already used by sibling stories in this epic/pipeline (e.g.
story #229's plan cites PD/OG ingest stories #206/#207 as blocking dependencies while still being
fully planned) — planning is not implementation, and a clear, explicit block list is safer than
guessing at #224's eventual exact shape without recording the assumption.

## R5: No new npm dependency

**Decision**: `@nestjs/schedule` (`apps/core-api/package.json`) is already a direct dependency and
is what feature 040's `SelfMonReconcileService` already uses via `@Cron(...)`. This feature's
sweep reuses it identically. No new package is introduced.

**Rationale**: Verified directly in `apps/core-api/package.json` rather than assumed.

## R6: Sweep cadence and the multi-replica caveat

**Decision**: The sweep runs every 5 minutes (`@Cron(CronExpression.EVERY_5_MINUTES)`) — shorter
than feature 040's 15-minute reconcile sweep because a heartbeat's own configured grace period
(story #224, `grace_seconds`, admin-chosen per heartbeat) is the primary control an operator has
over detection latency; a coarser sweep interval would silently add unaccounted-for delay on top
of a grace period the admin explicitly set. `isSweepStale()` follows feature 040's exact formula
(`lastSweepAt === null || now - lastSweepAt > 2 * sweepIntervalMs`), and `lastSweepAt` is an
in-process value that resets to `null` on restart — same deliberate "a freshly restarted replica
reports coverage-unverified rather than inheriting a stale healthy" reasoning as
`SelfMonReconcileService` (`selfmon-reconcile.service.ts:63-68`).

Multi-replica safety follows the same accepted-residual-risk posture as feature 040 (see
`SelfMonService`'s own `locks` field comment): the episode lookup + incident-creation sequence is
not wrapped in a cross-replica lock. Two replicas' sweeps racing to detect the same freshly-silent
heartbeat in the same instant could theoretically create two incidents. This is bounded and
accepted, not eliminated, exactly like feature 040's documented residual: the actual race window
is one sweep tick (5 minutes) wide, not per-request, making simultaneous double-detection
extremely unlikely in practice, and the cost of the rare occurrence (two incidents instead of one
for the same episode, both real and both closable) is far lower than the cost of introducing new
distributed-locking infrastructure Principle I would require justifying.

Also folds R3's poll-based check into the sweep as a safety net: on each pass, for every heartbeat
that currently has an open episode AND is no longer silent (a `last_seen_at` inside the window
that R3's reactive path somehow missed — e.g., a ping that arrived while `HeartbeatSweepService`
itself was mid-deploy), the sweep also appends `heartbeat.silence.recovered` if one has not
already been recorded since the last silence detection. This makes recovery detection eventually
consistent even if the reactive hook in R3 is ever bypassed, without weakening SC-003 (the
reactive path still delivers same-request recovery in the normal case).

## R7: Migration numbering

**Decision**: No new table is needed for this feature (R1) — the marker lives on the timeline,
not in a new Prisma model. If implementation later discovers a genuine need for an index or small
supporting column, the next free migration number is determined at implementation time (the
highest number in `libs/persistence/prisma/migrations/` on `dev` at that point is `0029`; sibling
story #224 claims `0030` on its own not-yet-merged branch, so this feature's migration, if any,
would be `0031` or the next actually-free number after rebasing onto both).

**Rationale**: Matches story #224 plan.md's own phrasing ("migration `0030_heartbeats` (or next
free number at implementation time)") rather than hardcoding a number that a landing-order change
could invalidate.
