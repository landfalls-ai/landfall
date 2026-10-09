# Phase 0 Research: Heartbeat Sweep — Silence Opens an Incident, Recovery Appends

**Re-verified 2026-09-11** against `origin/dev` tip (`291fb8b5`). This branch (`067-heartbeat-sweep`)
went stale after its 2026-08-09 draft; two of that draft's central reuse claims were superseded by
features that merged after it was written (see spec.md's Clarifications section). Continued on
branch `199-tenant-heartbeats`, alongside `specs/066-tenant-heartbeats/` (sibling story #224, now
also re-verified and planned on the same branch).

## R1 (was: reuse feature 040's episode pattern). NOW: reuse the generic trigger-dedup pipeline instead

**Decision (superseded from the 2026-08-09 draft)**: Do not build a bespoke marker-event +
hand-written episode-lookup query (the original plan, modeled on `SelfMonService.lookupEpisode()`).
Instead, reuse **`TriggersService`'s generic identity-bearing dedup/attach/recovery mechanism**
(`decideForExternalRef` / `ingestIdentityBearing`, `apps/core-api/src/triggers/triggers.service.ts`)
— the mechanism `specs/20260904-090804-alert-dedup-recovery` (PR #2168, merged) generalized
specifically to solve "open-or-attach-or-recover keyed by an external identity, without a
per-source bespoke marker vocabulary," and that the most recent automated internal source
(`specs/20260825-vendor-status-watch`'s `VendorStatusPollJob`) already uses via a one-line wrapper
(`TriggersService.ingestVendorStatus`).

Concretely: `TriggersService.decideForExternalRef(tenantId, ref, providerDeliveryId)`
(`triggers.service.ts:571`) takes a transaction-scoped advisory lock
(`pg_advisory_xact_lock(hashtext('trigger:<tenantId>:<ref.id>'))`), then finds the newest
`incident.triggered` event whose `payload.externalRef.system`/`.id` match, whose incident status is
not `resolved`/`archived`. `ingestIdentityBearing` (the private method both `ingestAutomated` and
`ingestVendorStatus` funnel through) then:
- opens a new incident when no open episode exists and `kind === 'trigger'`;
- attaches (`trigger.repeated`) when an open episode exists and `kind === 'trigger'` and the
  delivery isn't a replay;
- is a **true no-op** (no new timeline entry at all) when the delivery is a replay of an
  already-recorded `deliveryId` — verified directly in the source
  (`triggers.service.ts:518-522`: `decision.replay && decision.existingIncidentId` → for
  `kind !== 'trigger'`, `ignoredResult(...)`; for `kind === 'trigger'`, attaches without a new
  append);
- appends `trigger.recovered` (never touching incident `status`) when `kind === 'recovery'` and an
  open episode exists (`triggers.service.ts:537-547`);
- is **also a no-op, automatically, satisfying FR-006 with zero extra code**, when `kind ===
  'recovery'` and NO open episode exists — verified directly:
  `apps/core-api/src/triggers/triggers.service.ts:524-534`, the `!decision.existingIncidentId`
  branch returns `this.ignoredResult(normalized, org, 'no-open-incident')` for any `kind` other than
  `'trigger'`.

This means the entire "silence episode" concept this spec's FR-002–FR-007 describe — open once,
never twice for the same continuous silence, recover without touching status, a new episode after a
human closes the old incident — is **already implemented, generically, and already tested**
(`triggers.service.dedup.spec.ts`, `triggers.service.vendor-status.spec.ts`) by the mechanism this
feature reuses. This feature's own code is reduced to: (a) computing "is this heartbeat silent"
(a pure function, still needed — R1a below), (b) building a `NormalizedTrigger` with a stable
`externalRef` for the heartbeat, and (c) calling the pipeline. **No new timeline event types**, no
new episode-lookup SQL, no new dedup logic.

**Rationale**: Constitution's binding integration requirement (`CLAUDE.md` "Engineering
foundations," item 3) is to reuse "the existing multi-source trigger pipeline... rather than a
bespoke path." As of 2026-09-11 that pipeline's own dedup/attach/recovery mechanism is more general,
more tested, and more current than feature 040's bespoke marker pattern the original draft cited —
reusing IT is a stronger compliance with that requirement, not a weaker one. It also means this
feature adds zero new timeline event types (Principle IV is satisfied by the *existing* `incident.
triggered`/`trigger.repeated`/`trigger.recovered` vocabulary, not a new one), where the original
draft would have added two.

**Alternatives considered**:
- The original draft's plan (bespoke `heartbeat.silence.marked`/`heartbeat.silence.recovered` events
  + a hand-written episode-lookup query mirroring `SelfMonService.lookupEpisode()`) — rejected now
  that the generic mechanism exists: it would duplicate logic (dedup, replay-safety, the
  no-op-when-no-episode rule) the platform already solved once, generically, and tested against a
  harder regression suite (the M1/M2 regressions the vendor-status feature's senior design review
  caught) than a from-scratch reimplementation would get for free.
- A new `heartbeat_silence_episodes` table — rejected for the same reason the original draft
  rejected it (two sources of truth that could drift when a human closes the incident directly).

### R1a: The silence-check itself is still a pure function this feature must write

**Decision (unchanged in substance)**: `isHeartbeatSilent(lastSeenAt: Date | null, registeredAt:
Date, expectedIntervalSeconds: number, graceSeconds: number, now: Date): boolean` — a heartbeat with
`lastSeenAt === null` is silent from `registeredAt + expectedIntervalSeconds + graceSeconds`
(spec.md Edge Cases: a never-pinged heartbeat is not given unbounded grace); otherwise silent from
`lastSeenAt + expectedIntervalSeconds + graceSeconds`. No I/O, no NestJS — a pure function in a new
small `libs/heartbeat-sweep` package (mirrors `libs/self-monitoring`'s shape), unit-testable without
infrastructure.

## R2: A stable `externalRef.deliveryId` makes "still silent" sweep passes true no-ops

**Decision**: `externalRef = { system: 'heartbeat', id: <heartbeatId>, deliveryId:
'<heartbeatId>:silent-since:<ISO of the silence deadline's anchor — lastSeenAt or registeredAt>' }`,
`deliveryIdSource: 'provider'` (so `decideForExternalRef`'s replay check actually runs — research.md
R1). Because the anchor timestamp (`lastSeenAt`/`registeredAt`) does not change while a heartbeat
stays silent, every sweep pass over the same still-silent heartbeat computes the byte-identical
`deliveryId`, so `decideForExternalRef` finds it as a replay and the call is a true no-op (FR-003) —
**not** a `trigger.repeated` entry appended every 5 minutes. This is the exact same technique
`VendorStatusPollJob`/`buildNormalizedTrigger` already uses (the vendor advisory's own
`providerUpdatedAt` is folded into its `deliveryId` for the identical reason — see
`vendor-status-trigger-builder.ts`), applied to heartbeats' own natural "what changed since the
timestamp we last computed a deliveryId from" anchor.

**Rationale**: Without this, every 5-minute sweep tick over an already-open silence episode would
append a new `trigger.repeated` timeline entry — technically satisfying FR-003 ("no second
incident") but violating the spirit of "the timeline should reflect one continuous episode," and
adding needless timeline noise. A per-tick unique `deliveryId` (e.g. including `now()`) would be the
wrong choice for the opposite reason.

**Alternatives considered**: a per-tick unique `deliveryId` (rejected — turns every sweep tick into
a `trigger.repeated` append, unnecessary noise the vendor-status precedent already shows how to
avoid).

## R3: Recovery is wired into the ping path reactively, via the SAME wrapper as the sweep uses

**Decision (mechanism updated, intent unchanged)**: A single `TriggersService.ingestHeartbeatSilence
(normalized, org, humanInitiated)` method (mirroring `ingestVendorStatus`'s exact shape — a one-line
delegation to `ingestIdentityBearing`) serves BOTH callers:
- The sweep (`HeartbeatSweepJob.run()`), for a heartbeat found silent, with `normalized.kind =
  'trigger'` and the stable `deliveryId` from R2.
- Sibling story #224's `HeartbeatsService.recordPing()` (`apps/core-api/src/heartbeats/heartbeats.
  service.ts`, `specs/066-tenant-heartbeats/`), for a ping, with `normalized.kind = 'recovery'` and a
  fresh `deliveryId` (`<heartbeatId>:recovered-at:<ISO of the ping's own timestamp>` — recovery
  pings are not deduplicated against each other; spec.md User Story 2 Scenario 2 explicitly allows
  more than one recovery entry within one still-open episode when a heartbeat flaps).

Because `ingestIdentityBearing`'s own `!decision.existingIncidentId` branch already returns a no-op
for any non-`'trigger'` kind (research.md R1), `recordPing()` does **not** need to pre-check whether
an episode is open before calling this — it can call `ingestHeartbeatSilence(..., 'recovery')`
unconditionally on every successful ping, and the pipeline's own decision logic naturally satisfies
FR-006 ("no recovery indication when there is nothing to recover from"). This is a strictly smaller
integration surface on `heartbeats.service.ts` than the original draft's plan (which needed
`HeartbeatSweepService.onPing()` to do its own episode lookup first).

**Rationale**: The story's own acceptance criterion says "recovery ping appends a recovered event,"
naming the ping (not the sweep) as the trigger — unchanged from the original draft's reasoning.
SC-003 ("no measurable delay beyond the ping's own processing") is satisfied because this runs
synchronously in the ping's own request, inside `TriggersService`, not deferred to the next sweep
tick.

**Implementation-time finding (real bug, caught by this feature's own integration test)**: "runs
synchronously" means `recordPing()` must `await` the `ingestHeartbeatSilence(..., 'recovery')` call
before its own request resolves — an EARLIER version of this code called it fire-and-forget
(`void ...ingestHeartbeatSilence(...).catch(() => undefined)`), reasoning that a failure in the
hook should never fail the ping. That reasoning was right, but the mechanism was wrong: detaching
the call entirely means the HTTP response can return 204 before the `trigger.recovered` entry is
actually appended, which is precisely the delay SC-003 forbids — caught live when
`heartbeat-sweep.integration-spec.ts`'s recovery test read the incident's timeline immediately
after the ping and did not yet see the entry. Fixed: `await` the call inside a `try/catch` — still
resilient to the hook's own failure, but no longer racy with the caller's own next read.

**Alternatives considered**: A sweep-only (poll-based) recovery check — rejected for the same reason
the original draft rejected it (violates SC-003's "no measurable delay"). Unlike the original draft,
this plan does **not** need a separate sweep-side "safety net" branch for a bypassed reactive hook:
because the sweep re-evaluates every registered heartbeat every cycle regardless of episode state,
a heartbeat that is *not* currently silent produces no `ingestHeartbeatSilence` call from the sweep
at all (R1a's `isHeartbeatSilent` returns false) — there is nothing for the sweep to "notice
recovered" on its own, so the reactive ping path is the *only* recovery path, by construction, and
needs no safety net. (If a future incident shows the reactive hook can be silently skipped — e.g. an
exception swallowed somewhere in `recordPing()` — that is a `heartbeats.service.ts` reliability bug
to fix directly, not a gap this feature papers over with a second detection path.)

## R4: The periodic sweep is a `ScheduledJob`, not a bespoke `@Cron`

**Decision (superseded from the 2026-08-09 draft)**: `specs/20260906-202137-pluggable-core`
(merged) replaced every sweep's bespoke `@Cron`/no-lock pattern — `SelfMonReconcileService`'s
included — with a shared, mandatory mechanism: `libs/observability/src/schedule/` (`ScheduledJob`
interface, `@ScheduledJobProvider()` class decorator, `ScheduledJobRegistry`). A structural test,
`apps/core-api/src/jobs/no-cron-outside-registry.spec.ts`, **fails the build** on any new `@Cron(`/
`@Interval(`/`@Timeout(` decorator or a second `ScheduleModule.forRoot()` anywhere under
`apps/core-api/src` outside `src/jobs/` — so a bespoke `@Cron` implementation (the original draft's
plan) is no longer just discouraged, it is structurally impossible to land.

This feature's sweep is `HeartbeatSweepJob implements ScheduledJob`:
```ts
@ScheduledJobProvider()
@Injectable()
export class HeartbeatSweepJob implements ScheduledJob {
  readonly name = 'heartbeat-sweep';
  readonly cron = '*/5 * * * *';
  readonly ownedBy = 'sweeps' as const;
  async run(): Promise<void> { /* ... */ }
}
```
registered as a provider in a new `HeartbeatSweepModule`, imported into `AppModule` (reached by the
already-mounted `ScheduledJobsModule`'s `DiscoveryModule`, exactly like `VendorStatusPollJob`'s
`VendorStatusModule`). **No manual cross-process locking code is written by this feature** — every
fire is wrapped by `ScheduledJobRegistry.fire()` in `await this.lock.tryAcquire(jobLockKey(name),
lockTtlMs)` (a real Redis-backed `DistributedLock`, `@landfall/kv`'s `DISTRIBUTED_LOCK` token,
10-minute default TTL) before `run()` is called, and released after — so two `BACKGROUND_ROLES=
sweeps` processes never run this job concurrently. `ownedBy: 'sweeps'` also means the registry
itself (not this feature's code) decides, per-process, via `AppConfigService.runsBackgroundRole
('sweeps')`, whether THIS process runs the job at all — the same central mechanism `BACKGROUND_ROLES
=diagnosis,relay,sweeps,reactors` on `background-worker` and `BACKGROUND_ROLES=none` on `core-api`
already gate every other sweep by (CLAUDE.md "One image, four processes").

**A second sibling this feature does NOT model itself on**: `maintenance-windows` (also cited as a
candidate precedent) has **no periodic sweep at all** — its own `research.md` explicitly evaluated
and rejected `ScheduledJob` for its own use case ("a maintenance window needs 'is `now` inside this
RANGE', evaluated synchronously and on-demand from inside a request path," not a periodic tick).
`maintenance-windows.service.ts` is pure CRUD plus a synchronous evaluator called inline by
`TriggersService`/`SelfMonService`. This feature's sweep is genuinely periodic (a heartbeat can go
silent between any two requests, with no request to evaluate it synchronously from), so
`VendorStatusPollJob`/`SelfMonReconcileService` — not `maintenance-windows` — are the applicable
precedents.

**Rationale**: Constitution Principle III ("every process MUST be safe to run N-up... concurrent
work claimed under a lock or a queue, never by in-process bookkeeping") is now enforced structurally
by `no-cron-outside-registry.spec.ts`, not just documented as a best practice — this feature must
comply with the current mechanism to build at all.

**Alternatives considered**: None — the registry is now the only way to register a periodic job in
this codebase; the original draft's in-process-`lastSweepAt`-with-documented-residual-race approach
is obsolete and would fail the structural test.

**S3 correction (senior design review)**: the original draft's claim that
"`no-cron-outside-registry.spec.ts` enumerates every `ScheduledJob` by name, so modifying it is
required work" is wrong in both directions, re-verified directly against the live test file.
`JOB_CLASSES`/`EXPECTED_JOB_NAMES` is a hardcoded, hand-maintained list that is ALREADY missing the
shipped `VendorStatusPollJob` — a real, pre-existing gap in that test, not something this feature
introduced or is responsible for fixing. Consequence: adding `HeartbeatSweepJob` will NOT fail that
list-based `it(...)` block (the test only checks the classes explicitly imported into it), so this
feature does **not** add `HeartbeatSweepJob` to `JOB_CLASSES`/`EXPECTED_JOB_NAMES`/`sourceOf()` —
doing so half-heartedly (appending a name without also fixing `sourceOf()`'s path map and the "the
ten sweeps" description string, and without also fixing the pre-existing `VendorStatusPollJob` gap)
would leave the list in a worse, more confusing partial state than leaving it alone. This is
recorded here as a known, pre-existing test gap (worth a follow-up cleanup across BOTH missing jobs
together, out of scope for this feature) rather than silently worked around.

The OTHER half of that spec file — the source-scan for a bare `@Cron(`/`@Interval(`/`@Timeout(` or a
second `ScheduleModule.forRoot()` anywhere under `apps/core-api/src` outside `src/jobs/` — DOES
apply unconditionally and this feature's code complies by construction: `HeartbeatSweepJob` uses
only `@ScheduledJobProvider()` (a `DiscoveryService.createDecorator()`-based decorator, not a
`@Cron`), so it introduces no bare cron decorator for the scan to catch.

## R5: Cross-tenant heartbeat enumeration needs one new SECURITY DEFINER function

**Decision**: `background-worker` connects as `landfall_app` with RLS FORCED and no `app.tenant_id`
set, so a bare `SELECT` against the RLS-protected `heartbeats` table (introduced by sibling story
#224) returns zero rows for every tenant, always — the identical pre-tenant chicken-and-egg problem
`landfall_list_vendor_status_watch_tenant_ids()` (migration `0061_vendor_status_watch`) and
`landfall_list_stalled_architecture_source_tenant_ids` (migration `0059_architecture_map`) already
solve. This feature adds the same shape, scoped to heartbeats:
```sql
CREATE OR REPLACE FUNCTION "landfall_list_heartbeat_tenant_ids"()
  RETURNS TABLE(tenant_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT DISTINCT tenant_id FROM heartbeats;
$$;
GRANT EXECUTE ON FUNCTION "landfall_list_heartbeat_tenant_ids"() TO "landfall_app";
```
`HeartbeatSweepJob.run()` calls this first (tolerant of `db push` schemas where the function doesn't
exist — mirrors `VendorStatusPollJob.processTenants()`'s own try/catch, returning early rather than
throwing), then re-enters RLS via `withTenant(prisma, tenantId, tx => tx.heartbeat.findMany(...))`
per tenant for the real read/evaluate/ingest work — exposing only `tenant_id`, never row data,
outside RLS.

**Rationale**: Direct precedent, verified against two existing migrations rather than assumed;
avoids inventing a new cross-tenant-read mechanism (Principle I).

**Migration placement**: this function reads a table (`heartbeats`) introduced by sibling story
#224's migration `0064_heartbeats` (not yet merged as of this writing) — it is added by THIS
feature's own migration, `0065_heartbeat_sweep_tenant_discovery`, once #224 has merged and `0064` is
confirmed landed (mirrors how `0061`'s function was added in the same migration as its own new
table, but this feature adds no new table of its own, so its migration is function-only).

**S1 correction (senior design review)**: verified against `0061_vendor_status_watch/migration.sql`
that its `COMMENT ON FUNCTION` line was part of that migration's own convention (documenting the
SECURITY DEFINER rationale directly on the function, not only in `research.md`) — this feature's
`0065` migration includes the same `COMMENT ON FUNCTION "landfall_list_heartbeat_tenant_ids"() IS
'...'` line, mirroring `0061`'s wording pattern.

**S2 (senior design review, real gap)**: `landfall_list_heartbeat_tenant_ids()` (like its `0061`
precedent) returns ONLY `tenant_id` — `HeartbeatSweepJob.run()` needs the tenant's `org.slug` too,
for both `ingestHeartbeatSilence`'s `TriggerOrg` argument and the coverage read. The original draft
omitted this. Fix, mirroring `VendorStatusPollJob.processTenant()`'s own exact pattern verbatim: an
explicit extra read inside the same `withTenant` scope used for the heartbeat query itself —
`const org = await tx.organization.findUnique({ where: { id: tenantId }, select: { slug: true } })`
— before building `const triggerOrg: TriggerOrg = { id: tenantId, slug: org.slug }`. A tenant whose
org lookup somehow returns nothing (should not happen — the tenant id came from the tenant's own
`heartbeats` rows) is skipped for that pass rather than throwing, consistent with the per-tenant
isolated try/catch already in the design (contracts/heartbeat-sweep.md `run()` step 2).

## R6: Coverage reporting reuses the KV-backed stamp pattern, NOT the process-local `GET /health/jobs`

**S1 correction (senior design review, route collision)**: the original draft's path,
`GET /o/:slug/heartbeats/coverage`, COLLIDES with sibling story #224's
`GET /o/:slug/heartbeats/:name` — both are defined in different controllers/modules (this
feature's `HeartbeatSweepController` vs. #224's `HeartbeatsController`), and Express/Nest route
matching depends on registration order (whichever module `AppModule` imports first wins), so
`'coverage'` could get silently swallowed as a `:name` path-param value and routed to the WRONG
handler depending on import order alone — exactly the kind of bug that would only surface by
accident in one environment and not another. Fix, following the precedent this plan already cites
(`GET /o/:slug/self-monitoring/coverage` — a sibling TOP-LEVEL path segment, not nested under a
wildcard-taking resource path): this feature's coverage endpoint moves to its own top-level
segment, **`GET /o/:slug/heartbeat-sweep/coverage`** (mirroring `self-monitoring`'s own module name
as its path segment). No collision is possible with `/o/:slug/heartbeats/*` since the two no longer
share a path prefix at all. Updated throughout contracts/heartbeat-sweep.md, data-model.md and
quickstart.md.

**Decision**: `GET /o/:slug/heartbeat-sweep/coverage` (a tenant-scoped, member-readable endpoint) cannot
be answered from `GET /health/jobs` (`apps/core-api/src/jobs/jobs-health.controller.ts`) even though
that endpoint already reports `ScheduledJobRegistry` state, because `GET /health/jobs` is
**process-local and tenant-free**: `core-api` (which serves tenant-facing routes,
`BACKGROUND_ROLES=none`) never runs `heartbeat-sweep` itself (only `background-worker` does, per R4)
— so `core-api`'s own in-process `ScheduledJobRegistry.states()` would always show
`ownedHere: false` for this job, telling a tenant nothing about whether the sweep that actually
matters to them ran recently. Instead, `HeartbeatSweepJob` writes a `lastSweepAt` stamp to the
shared `KV_STORE` after each successful pass — the exact pattern `SelfMonReconcileService` already
uses for the identical reason ("an in-process field here could never be observed by the API,"
`selfmon-reconcile.service.ts`'s own `readStamp()`/`writeStamp()`) — and the tenant-scoped
`HeartbeatSweepController` reads that same KV key from whichever process serves the request.
`sweepStale` follows `SelfMonReconcileService.isSweepStale()`'s exact formula: `lastSweepAt === null
|| now - lastSweepAt > 2 * sweepIntervalMs`.

Route: `HeartbeatSweepController` is mounted at `o/:slug/heartbeat-sweep`, exposing only
`GET .../coverage` — a sibling top-level segment to `o/:slug/heartbeats` (S1 correction above), not
nested under it.

**Rationale**: verified directly against `SelfMonReconcileService`'s current source (not assumed —
the original draft's `lastSweepAt: Date | null` in-process field would have had exactly the bug this
KV-backed pattern already exists to fix, since `heartbeat-sweep`'s controller-serving process and
its job-running process are different containers under `BACKGROUND_ROLES`).

**`openSilenceIncidents` count**: a single tenant-scoped SQL read (runs under the caller's normal
RLS session, not the system actor) joining `timeline_events`/`incidents` filtered to
`payload->'externalRef'->>'system' = 'heartbeat'` and the tenant's own heartbeat ids, counting
distinct open episodes — no SECURITY DEFINER needed here, unlike R5's cross-tenant sweep read,
because this read is already scoped to the requesting tenant by the normal session.

## R8 (M1, senior design review — real provenance-corruption bug): `resolve.ts` needs an explicit `heartbeat` arm

**Decision**: Add a fourth `if (trigger.source === 'heartbeat')` arm to `apps/core-api/src/triggers/resolve.ts`, mirroring the existing `vendor-status` arm's shape exactly:

```ts
if (trigger.source === 'heartbeat') {
  return {
    entity: { kind: 'heartbeat', id: trigger.entityHints[0] ?? '' },
    proposedSeverity: 'sev3',
    severityBasis: 'heartbeat silence (dead-man\'s-switch, no independent severity signal)',
  };
}
```

**Why this was wrong in the original draft, and why it matters**: the original draft's data-model.md claimed a heartbeat trigger's `entityHints` would be handled by "the entity resolver's existing free-text fallback path... the same way manual/edge-investigation sources do." Re-verified directly against `resolve.ts`'s live source: this is FALSE. `manual` and `edge-investigation` each have their OWN explicit `if` arm (both resolve via `resolveEntityFromHints`, a helper — not a generic no-arm fallback). There is no third, unnamed "free-text fallback" arm in the file at all. Any source with no explicit arm and no `TriggerProvider` registry entry — which describes a bare `'heartbeat'` INTERNAL_TRIGGER_SOURCES member with no arm — falls straight through to `defaultTriggerProviderRegistry().get(trigger.source) ?? cloudwatchProvider`, i.e. `cloudwatchProvider` (nothing registers `'heartbeat'` as a provider id, since `INTERNAL_TRIGGER_SOURCES` members by definition have none). That stamps every heartbeat-silence incident's `severity.proposed` payload with `basis: "cloudwatch state=…"` — false provenance — and feeds the (wrong) CloudWatch-shaped entity resolution into the maintenance-window suppression check too (`MaintenanceWindowsService.isSuppressed` reads the resolved entity). This is precisely the class of bug `resolve.ts`'s own header comment documents happening seven times before `TriggerProvider` existed, and precisely why the `vendor-status` precedent this plan cites required its own explicit third `if` arm rather than relying on a fallback that doesn't exist.

**Entity resolution**: like `vendor-status`, resolved DIRECTLY from `entityHints[0]` (the heartbeat id the sweep/ping path already knows), NOT via `resolveEntityFromHints` — that helper infers an entity from ARN/distribution-id-shaped hints in the raw payload, which does not apply to a heartbeat (there is no infrastructure ARN to parse; the "entity" IS the heartbeat itself).

**Severity default**: heartbeats carry no per-registration severity configuration (data-model.md, spec.md — no FR asks for one), so a fixed `sev3` default, with a real, honest `severityBasis` string (`'heartbeat silence (dead-man's-switch, no independent severity signal)'`) — never a borrowed CloudWatch string.

**This is a required task, not an implementation-time surprise**: added to plan.md's Source Code list (`apps/core-api/src/triggers/resolve.ts — MODIFY: add heartbeat arm`) and MUST have a dedicated unit test in `resolve.spec.ts` (or equivalent) plus a regression assertion in the integration suite that a heartbeat-silence incident's `severity.proposed` payload never contains the substring `cloudwatch`.

**Rationale**: Principle IV (event-sourced truth) — the timeline's provenance contract is "nothing is unsourced"; a silently-wrong `basis` string is worse than a generic one, because it actively lies about where the severity came from.

## R7: `heartbeat` joins `INTERNAL_TRIGGER_SOURCES`, not `TRIGGER_PROVIDER_IDS`

**Decision**: `libs/contracts/src/trigger-sources.ts`'s `INTERNAL_TRIGGER_SOURCES` (currently
`['manual', 'edge-investigation', 'vendor-status']`) gains a fourth member, `'heartbeat'`. Like
`vendor-status`, a heartbeat-silence trigger has no external caller to authenticate (the sweep is an
internal background process, not a webhook), so it has no `TriggerProvider` (no auth mode, no body
cap, no detector) — it stamps `incident.triggered` through the same
`TriggersService.ingestHeartbeatSilence` → `ingestIdentityBearing` path every other identity-bearing
source uses, exactly the third reason `vendor-status-sources.ts`'s own comment already documents for
`vendor-status` itself.

**Rationale**: matches the existing, documented three-reasons-to-be-internal-rather-than-a-provider
list verbatim.

**M2 correction (senior design review)**: the original draft's claim that widening
`INTERNAL_TRIGGER_SOURCES` is "a required, additive, single-line widening" governed by a single
test (`trigger-events.spec.ts`) was incomplete — re-verified against live source, **three** files
are affected, and one of them encodes a real product decision:

1. `libs/contracts/src/trigger-sources.ts` — add `'heartbeat'` to `INTERNAL_TRIGGER_SOURCES` (the
   one-line widening the original draft described).
2. `libs/contracts/test/trigger-events.spec.ts` — hardcodes
   `expect([...INTERNAL_TRIGGER_SOURCES]).toEqual(['manual', 'edge-investigation', 'vendor-status'])`;
   the literal array needs a fourth entry, `'heartbeat'`.
3. `libs/contracts/test/incident-category.spec.ts` — asserts `Object.keys(EXPECTED).sort() ===
   [...TRIGGER_SOURCES].sort()` and then loops every `TRIGGER_SOURCES` member through
   `suggestCategoryForSource`. Adding `'heartbeat'` to `TRIGGER_SOURCES` (transitively, via
   `INTERNAL_TRIGGER_SOURCES`) without a corresponding `EXPECTED['heartbeat']` line fails this
   test immediately — which is the test's own designed purpose (a silent default would defeat
   FR-004's "never guess" rule), not a bug in the test.

**Decision, heartbeat's incident category**: `null` (unclassified) — added as
`'heartbeat': null` in `incident-category.spec.ts`'s `EXPECTED` map, with `TRIGGER_SOURCE_CATEGORY_MAP`
in `libs/contracts/src/incident-category.ts` left with NO new line (absence already means `null` per
that map's own doc comment — the same posture `'vendor-status'` has). Rationale: a heartbeat going
silent is a fact about an external process's own liveness, not a security/infra/app-shaped signal
about Landfall's own systems — identical reasoning to `'vendor-status'`'s existing entry
("a background poller inside Landfall detecting a third party's published disruption — no reliable
signal about the incident's own security/infra/app nature"). Considered and rejected: `'infra'`
(a heartbeat is registered by an admin to watch an arbitrary external job — a nightly backup script,
a batch pipeline — with no guarantee it is infrastructure-shaped at all; guessing `infra` would be
exactly the "default-fill a key to guess" FR-004 forbids).

## Summary of resolved unknowns

No `NEEDS CLARIFICATION` markers remain. Two of the original draft's central claims were found
superseded by intervening features (R1, R4 — see spec.md's Clarifications section) and this plan
proceeds against the current mechanism in both cases. Net effect: this feature is smaller than the
2026-08-09 draft planned — it adds zero new timeline event types, zero new episode-lookup SQL, and
zero manual locking code, because the platform now provides all three generically.
