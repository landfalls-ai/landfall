# Phase 0 Research: On-Call Context In The Room (Schedules & Handoff Awareness)

**Feature**: `20260819-121322-oncall-context-room` (GitHub epic #193, stories #212 + #213)
**Method**: every claim below was verified by reading the live source in this worktree. Where a
prior spec (`specs/058-pd-schedules-escalation/`, the unmerged `origin/059-oncall-room-surface`
branch) asserted something that the current `dev` code contradicts, the drift is called out
explicitly rather than inherited. Nothing here is taken on trust from `PAGERDUTY_OPSGENIE_ANALYSIS.md`
or from either prior spec.

---

## R1. Shape of the two new read-only PagerDuty adapter operations

**Decision**: Add exactly two public methods to `PagerDutyIntegrationAdapter`
(`libs/integrations/src/pagerduty-adapter.ts`, class begins line 54), sitting alongside `readOnCall`
(lines 99-135) and copying its calling convention verbatim:

```ts
async readSchedules(config: IntegrationConfigValues, q: ScheduleQuery, ctx: VerifyContext): Promise<PdScheduleResult[]>
async readEscalationPolicy(config: IntegrationConfigValues, q: EscalationPolicyQuery, ctx: VerifyContext): Promise<PdEscalationPolicyResult[]>
```

> Corrected by the senior design review (2026-08-19): this block originally named the returns
> `ScheduleReadResult` / `EscalationPolicyReadResult`, types that appear nowhere else in this
> feature's artifacts or in the repo. The authoritative names are data-model.md §1's
> `PdScheduleResult` / `PdEscalationPolicyResult`, returned as arrays (one entry per requested id),
> which is what contracts/pagerduty-adapter-reads.md already specifies.

The four properties copied from `readOnCall`, each verified against the file:

1. **Injectable client seam.** `PdClientLike` (lines 36-38) exposes only
   `get(resource, params?: { data?: Record<string, unknown> })`; `PdClientFactory` (line 42) is the
   constructor argument (line 76) defaulted to `defaultPdClientFactory` (line 44), which builds the
   real `api({ token, tokenType: 'token' })` from `@pagerduty/pdjs` (import at line 12). Both new
   methods MUST go through `this.clientFactory(token).get(...)` and nothing else. `PdClientLike` is
   already sufficient (both new endpoints are GETs with query params), so no seam change is needed.
2. **Fail-closed credential guard, before any client call.** `readOnCall` line 101-102:
   `const token = String(config.apiToken ?? ''); if (!token) throw new Error('apiToken required');`
   Copied literally.
3. **Throw on transport/HTTP error, never fabricate.** `readOnCall` line 110:
   `if (res?.ok === false) throw new Error('PagerDuty GET /oncalls HTTP ${res.status ?? 'error'}');`
   The caller (`OnCallService`) is the layer that turns a throw into an honest `lookup-failed`
   (`oncall.service.ts` lines 112-114). Same split here.
4. **`void ctx` convention.** `readOnCall` line 100 is literally `void ctx; // tenant context part of
   the operation contract; the client carries the token`. `readSchedules` differs in ONE respect: it
   genuinely needs a resolution instant, and `VerifyContext` already carries an optional injected
   clock (`libs/integrations/src/types.ts` lines 35-41: `tenantId`, `fetchImpl?`, `nowMs?`). So
   `readSchedules` reads `ctx.nowMs ?? Date.now()` rather than discarding `ctx`; that is a use of an
   existing field, not a new one.

Endpoints and parsing:
- `readSchedules`: one `get('/schedules/${scheduleId}', { data: { since, until } })` per requested
  schedule id, parsing `schedule.final_schedule.rendered_schedule_entries` (`{ start, end, user }`).
  `current` = the entry whose `[start, end)` contains the resolution instant; `next` = the entry with
  the smallest `start >= now`.
- `readEscalationPolicy`: one `get('/escalation_policies/${policyId}')`, mapping the ordered
  `escalation_rules` array to levels, resolving `user_reference` targets directly and
  `schedule_reference` targets through the same private current-shift helper `readSchedules` uses.

Neither new READ METHOD changes `capabilities` (line 58, `['paging', 'oncall-read']`). `oncall-read`
already means "read on-call reality from PagerDuty" and epic #193 groups schedules + escalation
policies under that same read-only surface.

**Correction (senior design review + reachability closure, 2026-08-19): `configSchema` DOES change,
for a separate reason from the two read methods.** The original claim above ("neither method changes
... configSchema") is still true of the methods themselves, but plan.md's CLOSED DECISION section
records a real, independent addition: since nothing in the platform maps an open incident to a
PagerDuty service (R6 below), `configSchema` (lines 62-74) gains one new optional field —
`escalationPolicyIds` (comma-separated) — so an org can set a default escalation policy once and
make the room/sweep/brief surfaces reachable at all. This is a config addition, not a change to
`readOnCall`/`verify`/`capabilities`, which remain exactly as described above.

**Rationale**: `readOnCall` is the only precedent in this file for a non-`verify` provider read, and
every one of its four properties exists for a stated safety reason recorded in the file header
(lines 1-11: "This adapter NEVER writes to PagerDuty", "every unit/contract/integration test injects
a FAKE client, no real pagerduty.com call is ever made in a test"). Diverging on any of them would
force a caller or maintainer to learn a second failure contract for the same adapter.

**Alternatives considered**:
- *Widen the existing `readOnCall` to accept `scheduleIds` + a `since`/`until` window* (PagerDuty's
  `GET /oncalls` does support both). Rejected: `readOnCall` returns a FLAT de-duped responder list
  (lines 114-134) with no shift boundaries at all, and its de-dupe deliberately collapses a person
  appearing at several escalation levels into one entry keeping the most senior role. A schedule read
  needs the opposite (the same person appearing in two different time spans must stay two shifts).
  Reshaping the return type would break `OnCallService.mapResponders` (`oncall.service.ts` lines
  148-178) and `IntegrationsService.readOnCall`'s inline structural return type
  (`integrations.service.ts` lines 632-640), both of which name the current shape explicitly.
- *A second HTTP client for these two endpoints.* Rejected under Constitution Principle I: the
  official `@pagerduty/pdjs` client is already adopted and already imported in this file.

---

## R2. The adapter's return types must NOT reuse `libs/oncall`'s type names or shapes

**Decision**: `readSchedules`/`readEscalationPolicy` return their own flat, `libs/integrations`-local
shapes, mirroring the existing `OnCallReadResponder`/`OnCallReadResult` pair
(`pagerduty-adapter.ts` lines 15-27). Proposed names, deliberately distinct from the `libs/oncall`
vocabulary: `PdScheduleShift`, `PdScheduleResult`, `PdEscalationLevel`, `PdEscalationPolicyResult`.
The per-person shape is `OnCallReadResponder` (already exported, already
`{ id, name, email?, role, escalationPolicyRef }`), NOT `OnCallResponder`.

**Rationale, and this is a correction to prior art**: `specs/058-pd-schedules-escalation/data-model.md`
specifies the adapter returning `OnCallResponder[]` "(**REUSED**, `libs/oncall/src/types.ts`)" and
naming its own types `ScheduleShift` / `ScheduleResolution`. Both are wrong against the live code:

1. **`libs/integrations` does not and cannot import `@landfall/oncall`.** Verified: the only
   `@landfall/*` runtime import anywhere under `libs/integrations/src` is
   `import type { AppConfigService } from '@landfall/config'` in `github-app-auth.ts` line 32.
   `libs/integrations/src/index.ts` exports no oncall symbol. The existing `readOnCall` deliberately
   returns its own flat shape and `OnCallService.mapResponders` is the layer that converts it to
   `OnCallResponder` (`oncall.service.ts` lines 148-178). That conversion is not cosmetic: it fills
   `slackHandle`/`slackReachable` by calling `IntegrationsService.lookupSlackUser` (line 159) and
   stamps `provenance.lookupSeq: -1` (line 174) for the caller to overwrite on append
   (`appendResolvedEvent` line 131). The adapter has no access to any of that.
2. **`ScheduleShift` and `ScheduleResolution` are already taken.** They exist today, exported from
   `@landfall/oncall` (`libs/oncall/src/types.ts` lines 78-98), landed on `dev` as 059's T002. Adding
   same-named exports to `@landfall/integrations` would create two same-named, differently-shaped
   types in one monorepo. 058's version of `ScheduleResolution` (`{ scheduleId, current, next }`)
   does not even match the one on `dev` (`{ lookupSeq, outcome, scheduleRef, current, next, query,
   at, detail? }`).

**Alternatives considered**: making `libs/oncall` a dependency of `libs/integrations` so the adapter
can return the richer type directly. Rejected: it inverts the current layering (core-api's
`OnCallService` sits above both and is the only place with the Slack/egress context needed to fill
`OnCallResponder` honestly), and it would put a projection library into the credential-handling
adapter library for no gain.

---

## R3. A new pure module `libs/oncall/src/schedule.ts` (+ `handoff.ts`) for resolution and warning

**Decision**: Add two pure, framework-free, clockless modules to `libs/oncall/src`, exported from
`index.ts`:

- `schedule.ts`: `projectScheduleResolution(events: OnCallEvent[]): ScheduleResolution` (latest
  `oncall.schedule.resolved` wins; empty timeline yields an honest `no-coverage`/absent result with
  `current: null, next: null` and never a fabricated responder), plus
  `scheduleHistory(events)` for audit, mirroring `roster.ts`'s `projectRoster`/`rosterHistory` pair
  (`libs/oncall/src/roster.ts` lines 73-88).
- `handoff.ts`: `dueHandoffWarning(resolution: ScheduleResolution, warningMinutes: number, nowIso:
  string): HandoffWarning | null`, and `handoffIdempotencyKey(incidentId, scheduleRef, handoffAtIso)`,
  plus `projectHandoffRecords(events): HandoffRecord[]`.

All of these consume and produce the types ALREADY on `dev` and redefine none of them. Verified
present in `libs/oncall/src/types.ts`:

| Type | Lines | Exact shape (verified) |
|---|---|---|
| `ScheduleResolutionOutcome` | 73 | `'resolved' \| 'no-coverage' \| 'lookup-failed'` |
| `ScheduleShift` | 78-82 | `{ responders: OnCallResponder[]; startsAt: string; endsAt: string }` |
| `ScheduleResolution` | 88-98 | `{ lookupSeq: number; outcome: ScheduleResolutionOutcome; scheduleRef: string; current: ScheduleShift \| null; next: ScheduleShift \| null; query: string; at: string; detail?: string }` |
| `HandoffWarning` | 103-108 | `{ outgoing: OnCallResponder; incoming: OnCallResponder; handoffAt: string; minutesUntil: number }` |
| `HandoffRecord` | 115-125 | `{ seq: number; scheduleRef: string; outgoingResponderId: string; outgoingDisplayName: string; incomingResponderId: string; incomingDisplayName: string; handoffAt: string; sourceLookupSeq: number; idempotencyKey: string }` |
| `OnCallResponder` | 40-49 | `{ responderId; displayName; email?; slackHandle?; slackReachable; role; escalationPolicyRef; provenance: { lookupSeq; query } }` |
| `EscalationLevel` | 200-205 | `{ level: number; responders: OnCallResponder[] }` |
| `EscalationChain` | 208-213 | `{ source: EscalationChainSource; policyRef: string; levels: EscalationLevel[] }` |
| `EscalationStep` | 216-229 | `{ outcome; chainSource; policyRef; level: number \| null; responders; attemptedLevels; totalLevels; detail? }` |
| `EscalationChainSource` | 192 | `'pagerduty-policy' \| 'org-fallback' \| 'none'` |

Grep confirms **none of `ScheduleResolution`, `ScheduleShift`, `HandoffWarning`, `HandoffRecord` has
a single consumer anywhere in `apps/` or `libs/` today** (the only hits outside `types.ts` are the
schema comment on `Organization.onCallHandoffWarningMinutes` and a passing mention in
`agent-definition.service.ts`'s header). They are shipped, tested-by-nobody, dead types waiting for
exactly this feature.

`HandoffWarning.minutesUntil` being a number, and `dueHandoffWarning` taking `nowIso` as an argument,
follows the pattern set by every other fold in this lib: `join-state.ts`'s header states outright
that "this function receives both as data and reads no clock, no timeline and no database, so it
stays a pure fold that can be exhaustively tested with no infrastructure" (lines 16-21), and
`escalation.ts`'s header says "No I/O, no clock, no randomness" (lines 2-3). The caller reads the
wall clock at the HTTP/sweep boundary.

**Rationale**: `libs/oncall` is explicitly a pure-projection library ("Everything here is a
PROJECTION of the incident event timeline... Pure & framework-free, exactly like libs/scribe /
libs/edge-consolidation / libs/dual-track", `types.ts` lines 1-5). `roster.ts` is the exact template:
filter the timeline for one event type, map each occurrence to a typed resolution with an honesty
guard that strips responders from any non-`resolved` outcome (`roster.ts` lines 62-64), latest wins,
history retained.

**Alternatives considered**:
- *Compute the resolution inside `OnCallService`.* Rejected: it would be the only `oncall.*`
  projection not in `libs/oncall`, and it would need a database and a Nest test harness to test what
  is a total function over an array.
- *One combined `schedule.ts` holding both the resolution fold and the warning decision.* Acceptable,
  but two files match the existing per-concern split (`roster.ts` / `join-state.ts` /
  `escalation.ts` are each one concern) and let the warning logic be unit-tested without any event
  fixtures at all.

---

## R4. Two new event types, added to the existing `ONCALL_EVENT_TYPES` const

**Decision**: Add to `libs/oncall/src/events.ts`'s `ONCALL_EVENT_TYPES` (lines 9-33):

- `scheduleResolved: 'oncall.schedule.resolved'` with builder `scheduleResolvedEvent(r:
  ScheduleResolution): BuiltEvent`, mirroring `resolvedEvent` (lines 51-64) including its
  `...(r.detail ? { detail: r.detail } : {})` conditional-optional-field idiom.
- `handoffOccurred: 'oncall.handoff.occurred'` with builder `handoffOccurredEvent(r: Omit<HandoffRecord,
  'seq'>): BuiltEvent`.

`isOnCallEvent` (lines 161-170) is an explicit `||` chain over each constant, NOT a generic
`Object.values(...).includes`, so it MUST be extended with the two new members by hand. This is a
concrete edit the prior spec (059's data-model.md) got wrong: it claims "the existing
`isOnCallEvent()` type guard picks them up automatically (no guard logic changes needed, it already
matches on the const's values)". Reading lines 161-170 shows that is false.

**Verified current vocabulary** (nothing schedule- or handoff-shaped exists yet): `oncall.resolved`,
`oncall.channel.bound`, `oncall.channel.mirrored`, `oncall.escalation.paged`,
`oncall.page.acknowledged`, `oncall.escalation.exhausted`.

**Rationale for two new types rather than widening `oncall.resolved`**: `oncall.resolved`'s payload is
consumed by `roster.ts`'s `toResolution` (lines 49-70), which is itself consumed by
`OnCallService.getRoster`/`pageResponders`/`ack`/`getJoinStates` AND, outside that module entirely,
by `apps/core-api/src/mcp-gateway/incident-reader.ts` line 652 (`projectRoster(events as never)`).
A schedule payload arriving in that event type would be read by all of them as a roster with no
responders. Two narrowly-scoped types leave every existing consumer byte-identical.

**Alternatives considered**: one `oncall.schedule.handoff` event carrying both the resolution and the
handoff. Rejected: a resolution recurs on every check while a handoff is a discrete boundary
crossing, so "did a handoff happen" would become a scan over resolution payloads rather than a
filter on one type, and the idempotency key would have nowhere natural to live.

---

## R5. Where the schedule check and the handoff detection actually run

**Finding first, because it contradicts an assumption in the spec**: **there is no existing periodic
sweep anywhere under `apps/core-api/src/oncall`.** A grep for
`sweep|@Interval|@Cron|SchedulerRegistry|setInterval|@Timeout` across `apps/core-api/src` returns
zero files in that directory. The directory contains exactly:
`ack-redeem.controller.ts`, `ack-ticket.service.ts`, `channel-mirror.service.ts`,
`oncall-egress.controller.ts`, `oncall-presence.ts`, `oncall.controller.ts`, `oncall.module.ts`,
`oncall.service.ts` (+ three spec files). The escalation-timer sweep that stories #210/#243/#244
designed **was never built**: `libs/oncall/src/escalation.ts`'s `buildEscalationChain`,
`attemptedEscalationLevels` and `resolveNextEscalation` have **no callers outside
`libs/oncall/test/`** (verified by grep across `apps` and `libs`). So there is nothing to piggyback
on. Do not plan against one.

**Decision**: two triggers, deliberately separate.

1. **On-demand resolution** for the room read, exactly mirroring `resolveOnCall`. Add
   `OnCallService.resolveSchedule(slug, incidentId, args)` following `resolveOnCall`'s structure
   line for line (`oncall.service.ts` lines 94-143): build the query string, call the
   `IntegrationsService` passthrough, catch and record an honest `lookup-failed` on throw, then
   append through an OCC-retry loop that stamps `lookupSeq` to the landing seq. Add
   `OnCallService.getScheduleResolution(slug, incidentId)` mirroring `getRoster` (lines 181-183) as
   the pure read. Expose both on `OnCallController` (`oncall.controller.ts`) under the same guard
   stack already applied at the class level (lines 11-13: `SessionAuthGuard`, `PoliciesGuard`,
   `@RequirePermission('member', { objectType: 'organization', param: 'slug' })`).
2. **A new `@Cron` sweep** for the durable handoff record: `OnCallHandoffSweepService` in
   `apps/core-api/src/oncall/`, registered in `OnCallModule` which additionally imports
   `ScheduleModule.forRoot()`.

The sweep's shape is copied from `apps/core-api/src/edge/provisional-sweep.service.ts`, which is the
closest structural match in the codebase (a time-boundary sweep across every tenant's incidents):
- `@Cron(CronExpression.EVERY_10_MINUTES)` with an injectable `now: Date = new Date()` parameter
  (line 68-69) so the whole sweep is testable without fake timers.
- **Org-first discovery**: `prisma.organization.findMany({ select: { id: true, slug: true } })`
  (lines 78-80), then descend per-org through `withTenant(this.prisma, tenantId, tx => tx.timelineEvent.findMany(...))`
  (lines 101-120). The header explains why this is the only correct shape (lines 72-78):
  "`timeline_events` is tenant-scoped and RLS-protected, so there is no correct way to scan it across
  tenants from application code."
- Per-org failures are caught and logged so one tenant cannot stop the others (lines 86-97).
- Multi-replica safety comes from OCC on `expectedSeq` plus a re-read on retry, documented at
  `provisional-sweep.service.ts` lines 18-23 as the same posture `selfmon-reconcile.service.ts` and
  `slo-evaluator.service.ts` already take.

`ScheduleModule.forRoot()` is imported from six modules already
(`edge.module.ts:41`, `slo.module.ts:17`, `voice.module.ts:29`, `selfmon.module.ts:33`,
`mcp-gateway.module.ts:45`, `tenant-idp.module.ts:70`), and `cli-handoff-sweep.service.ts` lines
17-20 record explicitly that "importing it from more than one module is the standard,
documented-safe NestJS pattern for a `@Global()` dynamic module". `OnCallModule` becomes the seventh.

The sweep's per-incident work: find incidents with at least one `oncall.schedule.resolved`, skip any
whose `isOpen()` is false (`oncall.service.ts` lines 78-86 already implements exactly the
`status !== 'resolved' && status !== 'closed'` test, with a `catch { return false; }` that fails
closed), re-resolve the schedule, and if the previously-recorded `current` shift's `endsAt` is now in
the past, append `oncall.handoff.occurred` once.

**Idempotency**: `HandoffRecord.idempotencyKey` (`types.ts` line 124) is the mechanism, and the
codebase already has the exact pattern to copy. `OnCallService.pageResponders` (lines 353-356)
builds `existingKeys` by scanning the timeline for prior events' `idempotencyKey` payload field and
skips a target whose key is present (line 370); `appendAckIfAbsent` (lines 311-335) does the
stronger version, re-checking INSIDE the OCC retry loop so a racing replica that loses on
`expectedSeq` re-reads, finds the winner's event, and reports `alreadyAcknowledged` instead of
appending a duplicate. The handoff append MUST use the `appendAckIfAbsent` form (re-check inside the
loop), not the `pageResponders` form (pre-computed set), because two replicas' cron ticks can overlap
in a way two page requests from one user cannot. Key is deterministic:
`${incidentId}:${scheduleRef}:${handoffAtIso}`.

**Rationale**: the warning half genuinely does not need a sweep (it is `now` vs. `current.endsAt`,
computable at read time), but the record half does: FR-006 requires the event even if nobody has the
room open at the boundary moment, and a browser tab is not an auditable actor for an event-sourced
fact.

**Alternatives considered**:
- *Compute and append the handoff lazily, on the next room read.* Rejected: an incident nobody looks
  at between 03:00 and 09:00 would either lose the 04:00 handoff entirely or record it with a false
  timestamp, and SC-003 says zero silently dropped handoffs.
- *An in-memory per-incident `setTimeout` at the boundary.* Rejected under Principle III: it does not
  survive a restart, is invisible to other replicas, and N replicas racing produce N appends. This is
  the exact failure `provisional-sweep.service.ts`'s header (lines 12-23) was written to avoid.
- *A Redis-backed distributed lock.* Rejected: the timeline already gives every replica the same
  answer, and OCC already resolves the race. New infrastructure for one feature is what Principle I
  asks us not to build.

---

## R6. "The service the open incident maps to": there is no such mapping, and this feature must not invent one

**Finding**: verified by reading the code and the schema, there is **no incident to service to
escalation-policy mapping anywhere in the platform**.

- `model Incident` (`libs/persistence/prisma/schema.prisma` lines 652-677) has exactly
  `id, tenantId, createdAt, number, status, severity, title` plus relations. No service field, no
  PagerDuty reference.
- `serviceRef` exists ONLY as a caller-supplied string on the `oncall.resolved` payload:
  `ResolveArgs.serviceRef?: string` (`oncall.service.ts` line 47), defaulted at line 96 to
  `args.serviceRef ?? args.serviceIds?.[0] ?? args.escalationPolicyIds?.[0] ?? ''`.
- `POST /o/:slug/incidents/:incidentId/oncall/resolve` takes the ids in the REQUEST BODY
  (`oncall.controller.ts` lines 18-22, `@Body() body: ResolveArgs`), and grep shows
  **`resolveOnCall` has no caller anywhere in the codebase other than that controller method** and no
  frontend caller at all (`apps/web/src/api/oncall.ts` exposes only `getOnCallJoinStates`, hitting
  `GET .../oncall/join-states`). The whole feature-028 on-call read is, in practice, unreachable from
  the product today.
- When PagerDuty itself opens the incident, `normalizePagerDuty` (`libs/triggers/src/pagerduty.ts`
  lines 348-365) maps `entity: data.serviceSummary ?? data.serviceId ?? 'unknown'` and
  `signal: data.escalationPolicySummary ?? ...`. Those are SUMMARY STRINGS (human names). The parser
  reads `service.id` into `PdIncidentData.serviceId` (line 289) but `escalation_policy.id` is never
  parsed at all (line 291 takes only `summary`). So even the best case, a PD-webhook-opened incident,
  yields a service NAME on `incident.triggered.entity` and no policy id.

**Decision**: this feature takes explicit PagerDuty schedule id(s) / escalation-policy id(s) as
input, exactly as `resolveOnCall` does, and the room degrades honestly (US1 AC3: section omitted)
whenever none is available. The spec's Assumption that this "reuses whatever existing
incident→service→escalation-policy mapping the current `GET /oncalls` on-call read already relies on"
is satisfied only in the trivial sense: the existing read relies on the caller supplying ids, and so
does this one. That should be stated plainly in plan.md rather than left implying a mapping exists.

A follow-up worth recording but NOT building here: `PdIncidentData.serviceId` is already parsed and
already lands in `normalized.raw.event.data`, so a later feature could stamp it onto
`incident.triggered` and make the room's on-call section self-configuring for PD-opened incidents.
That is a separate change to `libs/triggers` + `TriggersService.ingest` with its own blast radius.

**Alternatives considered**: adding an org-level service→schedule mapping table now. Rejected: it is
a whole configuration surface (admin UI, CRUD, RLS, migration) and the epic sizes this work as "S".
Deciding it here would also pre-empt the more likely correct answer, which is to carry PagerDuty's
own service id through the trigger pipeline.

---

## R7. Reading the org's handoff-warning window

**Decision**: read `Organization.onCallHandoffWarningMinutes` through
`orgByTenantId(this.prisma, tenantId, { onCallHandoffWarningMinutes: true })` after resolving the
tenant with `resolveTenantIdBySlug`, and resolve `?? 30` at the single call site. No settings UI
(spec Clarification, out of scope).

**Verified**: the column exists at `libs/persistence/prisma/schema.prisma` line 91,
`onCallHandoffWarningMinutes Int? @map("on_call_handoff_warning_minutes")` on `model Organization`
(model opens at line 65), with a doc comment at lines 82-90 explaining the NULL semantics. It landed
in migration **`0033_oncall_handoff_warning_minutes`** (labelled "Story #213 (task #547)"), whose SQL
is a bare `ALTER TABLE "organizations" ADD COLUMN "on_call_handoff_warning_minutes" INTEGER;` with a
20-line comment explaining why there is deliberately no `DEFAULT 30`: "The resolution (NULL ->
platform default) therefore lives in the reading code, in one place." The migration also notes "No
admin endpoint sets this value yet (a named follow-up on story #213)". Current head migration is
`0044_agent_instructions`, so this feature adds **no migration at all**.

The freshest precedent for reading a nullable Organization config column is
`apps/core-api/src/diagnosis/agent-definition.service.ts` (feature 20260819 "Beacon"), which does
`resolveTenantIdBySlug` then `orgByTenantId(this.prisma, tenantId, { agentInstructions: true })` and
resolves `?? null` in the view builder. Its own header comment names
`onCallHandoffWarningMinutes` as the precedent it followed, so the two are already designed to match.

A bare `organization.findUnique({ where: { slug } })` must NOT be used: RLS is enforced on `dev`
(the app runs as `landfall_app`) and such a read returns nothing. `resolveTenantIdBySlug` is the
sanctioned path, and there is a drift-alarm test (`apps/core-api/src/tenant-idp/identity-lookup-shape.spec.ts`,
and `apps/core-api/src/no-bare-slug-org-reads.spec.ts`) that will fail if a new site does otherwise.
Any new file doing an identity-shaped lookup may need adding to that spec's reviewed-and-justified
list, exactly as the Grandbo feature had to do for `org-memory-admin.controller.ts`.

**Alternatives considered**: passing the window in from the client. Rejected: FR-005 says
per-organization, and a client-supplied window is not a tenant setting.

---

## R8. Manager-brief wiring point

**Decision**: follow feature 054's `orgHistory` precedent exactly, in three edits:

1. `libs/mcp-gateway/src/brief.ts`: add one optional field to `BriefInput` (interface at lines 44-81;
   `orgHistory?: readonly OrgMemoryBriefEntry[]` is at lines 77-80 with the comment
   "Absent/empty renders a brief byte-identical to before this feature (FR-010)"). Add
   `onCallSchedule?: ... | null` alongside it — **the authoritative shape is data-model.md §5**,
   not the `{ current: string[]; next: string[] }` sketch this line originally carried, which
   contradicted it (senior design review, 2026-08-19).

   **Layering constraint the review added, and it is the same class of error R2 caught for
   `libs/integrations`:** `libs/mcp-gateway/src` imports **nothing** from `@landfall/*` today
   (verified: zero `from '@landfall` matches across the whole directory; its `package.json`
   declares no dependencies at all). Every shape `BriefInput` consumes — `OrgMemoryBriefEntry`,
   `OwnershipView`, `ClaimLike`, `PendingDecisionView` — is defined locally in
   `libs/mcp-gateway/src/types.ts`. So the new field must NOT reference `OnCallRole` (or any other
   `@landfall/oncall` type) as data-model.md §5 originally drafted it: that would make this the
   first `@landfall/*` import into a deliberately self-contained pure library. Declare the role as
   a local `'primary' | 'secondary' | 'other'` union in `libs/mcp-gateway/src/types.ts`, and let
   `incident-reader.ts` (which already imports `@landfall/oncall`, line 38) do the conversion at
   the assembly boundary — exactly the split `OnCallService.mapResponders` performs for the
   adapter's flat shape.
2. `libs/mcp-gateway/src/brief.ts` `buildManagerBrief` (lines 163-262): emit the field with the same
   conditional-spread idiom used for `orgHistory` at line 258:
   `...(input.orgHistory && input.orgHistory.length > 0 ? { orgHistory: [...input.orgHistory] } : {})`.
   Wrap the value in `recordedFact()` from `./confidence` (already imported at line 25; the function
   is `confidence.ts` lines 67-69, returning `{ value, confidence: 'established', basis:
   'recorded-fact' }`). `Classified<T>` is `libs/mcp-gateway/src/types.ts` line 102.
   `ManagerBriefView` (types.ts lines 516-563) gains the matching optional field, mirroring
   `orgHistory` at line 562.
3. `apps/core-api/src/mcp-gateway/incident-reader.ts` `managerBrief()` (lines 379-441) is the ONE
   assembly site. It already imports `{ joinStates, projectRoster } from '@landfall/oncall'` (line
   38) and already folds on-call data over the single bounded timeline read in `ownershipOf` (lines
   645-667).

**Important wiring correction over 059's plan**: populate the new field by folding the SAME
`tl.events` array this method already read, via the new `projectScheduleResolution` from
`@landfall/oncall`, NOT by injecting `OnCallService`. `incident-reader.ts`'s header states the
first design property outright (lines 9-15): "ONE BOUNDED TIMELINE READ PER REQUEST... the timeline
is read ONCE, bounded, and every projection, claims, quarantine, remediation tracks, activity,
on-call, is folded over that one array." Calling into `OnCallService` would add a second timeline
read AND a `McpGatewayModule -> OnCallModule` edge. Module-cycle risk from exactly this kind of
convenience import is a recorded, real incident in this repo (the Grandbo feature closed a live
`OrganizationsModule -> DemoModule -> DiagnosisModule -> OrgMemoryModule -> OnboardingModule ->
OrganizationsModule` cycle by folding directly against `PrismaService` instead). Folding in-place
avoids both.

**Precision note (senior design review, 2026-08-19):** the load-bearing argument here is the
SECOND TIMELINE READ, not a cycle. Verified: nothing imports `McpGatewayModule` except
`app.module.ts` line 130, and `OnCallModule`'s imports (`IncidentsModule`, `IntegrationsModule`,
`CommsModule`, `EdgeModule`) reach none of it — so a `McpGatewayModule -> OnCallModule` edge would
**not** close a cycle today. The decision is still right, but do not let a downstream reader treat
"it would cause a cycle" as an established fact: it would break `incident-reader.ts`'s stated
one-bounded-read invariant, which is reason enough on its own.

**Also verified for FR-010 / SC-005**: `UNKNOWN_ONCALL` exists (`brief.ts` line 140,
`'no one is currently on call for this service'`), is pushed into `unknowns` only when
`ownership.expectedNotJoined.length === 0 && ownership.engaged.length === 0` (lines 199-201), and is
rewritten for the stakeholder paragraph by `stripLeadIn` (line 466). The new field must not touch
that branch: an incident with no schedule data must produce a brief with no new key at all. The
existing integration test that asserts this class of property is
`apps/core-api/test/integration/mcp-connector.integration-spec.ts` line 570
(`expect(brief).not.toHaveProperty('orgHistory')`); an equivalent assertion should be added.

**Alternatives considered**: putting the on-call schedule facts into the existing
`OwnershipView.expectedNotJoined` (types.ts lines 407-412) rather than a new field. Rejected: that
list means "the roster expects them and the room does not have them" (incident-reader lines 654-665)
and is joined against presence; a NEXT shift's responder is not someone the room is missing, and
listing them there would misreport staffing.

---

## R9. Room UI wiring point

**Finding**: there is **no on-call UI in the war room today**. The only on-call rendering in
`apps/web` is on the PUBLIC STATUS PAGE: `apps/web/src/pages/StatusPage.tsx` lines 170-196 render an
"On-call responders" section from `getOnCallJoinStates` (line 46-47), using
`joinDisplay()` from `apps/web/src/pages/onCallJoinDisplay.ts`. `WarRoomPage.tsx` (405 lines) imports
nothing on-call-related.

**PATH CORRECTION (senior design review, 2026-08-19):** this section originally wrote
`WarRoomPage.tsx` as if it lived under `apps/web/src/features/warroom/`. It does not — it is
**`apps/web/src/pages/WarRoomPage.tsx`**, and `features/warroom/` holds only the panels it composes
(it imports `../features/warroom/CanvasPanel` at line 30). The mount point itself is real and
confirmed: `extra={` at `WarRoomPage.tsx` line 371, `DemoWizard`/`StagingPanel`/`VettingPanel` at
lines 376-378, `extra?: React.ReactNode` declared at `CanvasPanel.tsx` line 228.

**Decision**: add a self-fetching `OnCallPanel` component under
`apps/web/src/features/warroom/`, plus a `useOnCallSchedule` hook under
`apps/web/src/features/warroom/hooks/` (the directory exists — 17 hooks, incl. `useAdmission.ts`),
and mount it in `apps/web/src/pages/WarRoomPage.tsx`'s existing `CanvasPanel` `extra` slot alongside
`DemoWizard` / `StagingPanel` / `VettingPanel` (lines 371-378). Add the client functions to the
existing `apps/web/src/api/oncall.ts` (which already has the `incidentPath` + `fetchJson` shape at
lines 23-26).

**Rationale**: `StagingPanel` is the exact precedent for "an optional integration surface that
degrades to nothing". `apps/web/src/features/warroom/StagingPanel.tsx` line 164 is literally
`if (!claims.gateEnabled) return null;` with the comment "The gate is OFF for this tenant so this
surface does not exist. Nothing is staged, nothing is withheld, and the room looks exactly as it did
pre-034." That is US1 AC3 verbatim. The panel owns its own data via a hook
(`useAdmission(slug, incident)`, line 153) and returns `React.ReactElement | null`.

Display-name/initials rules ("feature 024") are real and centralised: `initialsOf(displayName)` is
exported from `@landfall/edge-consolidation` (`libs/edge-consolidation/src/types.ts` line 83) and is
already used by `libs/oncall/src/join-state.ts` line 114 to fill `JoinState.initials`. Server side,
the schedule panel's responder view should carry `displayName` + `initials` computed the same way, so
the web layer never has to derive initials or ever see a raw PagerDuty id.

**Alternatives considered**:
- *A `w-oncall` canvas widget* (059's R3: a `planOnCallWidget()` composer in
  `libs/dashboard-engine/src/widget-plan/oncall-widget.ts` + an `OnCallBody` in
  `apps/web/src/widgets/bodies.tsx`, appended as an `agent.widget.executed` event). Both target files
  do exist today (`libs/dashboard-engine/src/widget-plan/` contains `error-budget-widget.ts` and
  `widget-plan.ts`; `bodies.tsx` exports `StatBody`, `ChartBody`, `TableBody`, `LogViewBody`,
  `CodeFindingBody`, `TimelineBody`). Rejected anyway: a canvas widget is agent-generated,
  event-sourced content, and going that route means appending an `agent.widget.executed` event on
  every schedule resolution just to render a live third-party read. `StagingPanel`/`VettingPanel` are
  the newer, closer precedent for a platform-owned room surface fed by its own endpoint, and they add
  no timeline noise.
- *Extending the public `StatusPage` section instead.* Rejected: the status page is
  externally-facing; naming who is about to take over on-call there is an information-disclosure
  decision this feature has not made.

---

## R10. Test conventions to follow

**Decision**, per layer, each verified:

| Layer | Location + convention |
|---|---|
| PagerDuty adapter | `libs/integrations/test/pagerduty-schedules.contract-spec.ts` (+ one for escalation policies). Follow `pagerduty-oncall.contract-spec.ts` exactly: a local `fakePd(response)` helper (lines 10-23) returning `{ factory, calls, tokens }`, a module-level fixture const (lines 25-30), and four assertions per operation: capability/mapping, empty-response honesty, `ok:false` throws, missing-token throws before any client call (`expect(pd.calls).toHaveLength(0)`, line 71). `libs/integrations/jest.config.ts` `testMatch` is `['<rootDir>/test/**/*.spec.ts', '<rootDir>/test/**/*-spec.ts']`, so the `-spec.ts` suffix is picked up. |
| `libs/oncall` pure folds | `libs/oncall/test/schedule.spec.ts`, `handoff.spec.ts`, and event-builder tests in `schedule-events.spec.ts`. The existing naming convention is `<family>-events.spec.ts` for builders (`ack-events.spec.ts`, `channel-events.spec.ts`, `escalation-events.spec.ts`) and `<module>.spec.ts` for folds. There is **no** `libs/oncall/test/events.spec.ts`, so 059's T004 pointed at a file that does not exist. `jest.config.ts` `testMatch` is `['<rootDir>/test/**/*.spec.ts']`. |
| core-api service + sweep | Unit spec beside the source (`apps/core-api/src/oncall/*.spec.ts`, cf. `oncall.controller.spec.ts`, `ack-ticket.service.spec.ts`, `oncall-ack.spec.ts`); integration spec under `apps/core-api/test/integration/` (Testcontainers, run manually or on the `dev` push per the three-tier CI). The sweep is testable without fake timers by calling `sweep(now)` directly, the pattern `provisional-sweep.service.ts` line 69 exists for. |
| `libs/mcp-gateway` brief | `libs/mcp-gateway/test/brief.spec.ts` (existing). |
| `apps/web` | `apps/web/jest.config.ts` runs `testEnvironment: 'node'` with **no jsdom and no testing-library** (header: "component-shape assertions use react-dom/server's renderToStaticMarkup"). Tests must not import the API client (it uses `import.meta`). So the honest plan is: unit-test the pure display helpers (a `handoffCountdown`/`onCallDisplay` module, following `onCallJoinDisplay.ts`'s own stated reason for existing at lines 1-12) and the presentational panel via `renderToStaticMarkup`, and cover the interactive/fetching behavior at the API and integration layers instead. This is the same honest gap the Grandbo feature recorded for T023/T024/T032, not a new one. |

**Alternatives considered**: adding jsdom to `apps/web` so the panel's fetch/interaction can be
tested. Rejected as out of scope for this feature; it changes the test posture of 43 suites and would
need its own decision.

---

## R11. `readEscalationPolicy` and `libs/oncall/src/escalation.ts`: shape compatibility only

**Confirmed accurate.** `libs/oncall/src/escalation.ts`'s header (lines 6-11) says policy levels are
"fetched by #212's `GET /escalation_policies` and handed in here already resolved to named responders
(this lib never fetches)". Verified by reading the whole file: `buildEscalationChain` (lines 55-79)
takes `{ policyRef?, policyLevels?: EscalationLevel[], orgFallback?: OnCallResponder[] }` and does no
I/O; `usableLevels` (lines 38-43) drops levels with no responders and sorts ascending;
`resolveNextEscalation` (lines 112-151) folds `oncall.escalation.paged` events. No fetch, no clock,
no randomness.

**Decision**: `readEscalationPolicy` returns levels that plug into `buildEscalationChain` with no
reshaping beyond the `OnCallReadResponder` -> `OnCallResponder` conversion that
`OnCallService.mapResponders` already owns (see R2). Concretely, the adapter emits its own
`PdEscalationLevel[]` (`{ level, responders: OnCallReadResponder[] }`), core-api maps the responders,
and the result is `EscalationLevel[]`. Renumber 1..N over non-empty rules so the numbering matches
`buildEscalationChain`'s own renumbering contract (line 65) and no gap appears.

**This feature does NOT wire `escalation.ts`.** That is issue #191's job in a sibling worktree. This
feature's only obligation is that the shape fits, and a single unit test asserting
`buildEscalationChain({ policyRef, policyLevels }).source === 'pagerduty-policy'` for a non-empty
result is enough to prove it. **Sibling-PR coordination risk to record in plan.md**: both this
feature and #191 will want to touch `IntegrationsService` (a `readEscalationPolicy` passthrough
beside `readOnCall` at `integrations.service.ts` lines 632-640) and `OnCallModule`. Whichever lands
second rebases; neither should assume the other's file state.

**Alternatives considered**: deferring `readEscalationPolicy` entirely to #191. Rejected: the spec's
FR-002 names it, the escalation policy is how a service resolves to its schedule-backed levels
(`schedule_reference` targets), and story #212 is one of the two stories this feature closes.

---

## R12. What the room shows when there is more than one schedule

**Decision**: one merged picture, as the spec's Clarification already fixed. "Current" is the
de-duped responder set from the earliest escalation level; "next"/handoff-warning is the earliest
upcoming shift boundary across whichever schedules feed that level.

**Rationale**: this is the behavior `readOnCall` already has and it is not a coincidence. Its de-dupe
(`pagerduty-adapter.ts` lines 114-131) keys by user id and keeps the most senior role
(`if (!existing || (role === 'primary' && existing.role !== 'primary')) byUser.set(id, candidate)`),
so a person appearing at two levels appears once as primary. Presenting a per-schedule breakdown in
the room while the roster presents a merged one would give two contradictory answers to "who is on
call" on the same screen.

**Alternatives considered**: a per-schedule breakdown. Rejected as above, and because
`ScheduleResolution.scheduleRef` is a single string (`types.ts` line 91), so a per-schedule view
would need one event per schedule and a fold that reconciles them, which is real complexity for a
case (a multi-level policy with more than one schedule-backed level) that is uncommon and for which
the single most time-urgent boundary is the actionable fact.

---

## Reconciliation with specs 058 and 059

### `specs/058-pd-schedules-escalation/` (merged to `dev` as docs only, zero code)

**Reusable as-is**:
- `research.md` R1 (no new dependency, use the already-adopted `@pagerduty/pdjs` through the existing
  `PdClientFactory` seam). Verified: the import and the seam are exactly where R1 says.
- `research.md` R2's endpoint choice (`GET /schedules/{id}` with `since`/`until`, parsing
  `final_schedule.rendered_schedule_entries`) and its reasoning for preferring it over widening
  `/oncalls`. Also its recorded constraint that PagerDuty normalizes entry times to the schedule's
  own timezone and the adapter passes ISO8601 through verbatim.
- `research.md` R3 ("next" is the earliest entry with `start >= now`, gaps are honest facts, not
  errors).
- `research.md` R4's target-resolution rules for `escalation_rules`: `user_reference` resolved from
  the reference itself with `email` left undefined rather than issuing `GET /users/{id}`,
  `schedule_reference` resolved to the current shift, unknown target types skipped not thrown, empty
  rules contributing no level.
- `research.md` R5 (identical credential guard and `ok === false` throw) and R6 (contract-spec files
  following `pagerduty-oncall.contract-spec.ts`). Both verified against the live adapter and its test.
- `contracts/pagerduty-adapter-reads.md`'s behavioral steps and its "Explicitly unchanged" section
  (`verify`, `readOnCall`, `capabilities`, `configSchema` all untouched). Its use of
  `ctx.nowMs ?? Date.now()` is valid: `VerifyContext.nowMs?: number` exists at
  `libs/integrations/src/types.ts` line 40.

**Stale / must be redone**:
- **`data-model.md`'s type names and person shape.** It names the adapter's new types `ScheduleShift`
  and `ScheduleResolution`, both of which now exist with DIFFERENT shapes in
  `libs/oncall/src/types.ts` (lines 78-98, landed after 058 was written), and it has the adapter
  returning `OnCallResponder[]` from `@landfall/oncall`, which `libs/integrations` cannot import.
  See R2. Rename and flatten.
- **`contracts/pagerduty-adapter-reads.md`'s method names.** It uses `readSchedules` /
  `readEscalationPolicy`; the feature spec's prose says `getSchedules` / `getEscalationPolicies`.
  Pick one in plan.md. `read*` matches the existing `readOnCall` and is the better choice.
- Its `data-model.md` line "`slackReachable`: this adapter sets 'unmatched'" is moot once the adapter
  stops returning `OnCallResponder` at all; Slack reachability is resolved in
  `OnCallService.mapResponders` (lines 153-165) and nowhere else.
- 058 correctly says it adds no persisted entity and no caller, deferring that to #213/#210. This
  feature IS that caller for the schedule half; the escalation-policy half stays deferred to #191
  (R11).

### `origin/059-oncall-room-surface` (unmerged, ~1136 files behind `dev`; two of its tasks landed on `dev` directly)

**Already landed on `dev`, do not redo**:
- T002: `ScheduleResolutionOutcome`, `ScheduleShift`, `ScheduleResolution`, `HandoffWarning`,
  `HandoffRecord` in `libs/oncall/src/types.ts` lines 69-125. Use them verbatim.
- T005a: `Organization.onCallHandoffWarningMinutes` + migration `0033_oncall_handoff_warning_minutes`.
  No migration is needed from this feature.

**Reusable as-is**:
- `research.md` R1 (two new event types rather than overloading `oncall.resolved`) and its reasoning.
  Still correct: `roster.ts`'s fold has live consumers in `oncall.service.ts` AND
  `incident-reader.ts` line 652.
- `research.md` R2 (stateless sweep, not an in-memory timer) and its explicit split: client-computed
  countdown for the live warning, server sweep for the durable event. Both still correct, though its
  premise that story #210 "already committed to the same sweep pattern" is only true on paper (R5:
  no such sweep exists in code).
- `contracts/oncall-schedule-events.md`'s two payload shapes. `oncall.handoff.occurred`'s payload
  matches `HandoffRecord` minus `seq` exactly, and its idempotency key format
  `${incidentId}:${scheduleRef}:${handoffAt}` is sound.
- `spec.md`'s FR set and edge cases, which the new spec has already absorbed.

**Stale / must be redone**:
- **T003 / `data-model.md`'s claim that `isOnCallEvent()` "picks them up automatically (no guard logic
  changes needed)".** False: `events.ts` lines 161-170 is a hand-written `||` chain over each
  constant. Both new types must be added to it explicitly. See R4.
- **T004's file path** `libs/oncall/test/events.spec.ts` does not exist; the convention is
  `<family>-events.spec.ts`. See R10.
- **T009's line reference** ("`integrations.service.ts` ~line 468") is stale; `readOnCall` is now at
  lines 632-640.
- **T013-T017 + T026 (the `w-oncall` canvas widget + `OnCallBody` + `planOnCallWidget`)**: still
  buildable (both target files exist) but superseded by the room-panel pattern, which did not exist
  in its current form when 059 was written. See R9.
- **T015's cross-module widget append** and **T031's `OnCallService.getScheduleResolution()` call from
  `incident-reader.ts`**: both add module edges that the in-place fold avoids. `incident-reader.ts`
  already imports `@landfall/oncall` directly and folds one bounded timeline read; use that. See R8.
- **T022's claim that the org lookup is available "via the existing `OrganizationsService`/org lookup
  already available to `OnCallService`'s constructor scope"**: false. `OnCallService`'s constructor
  (`oncall.service.ts` lines 64-70) injects `IncidentsService`, `IntegrationsService`, `CommsService`,
  `EdgeShareService`, `AckTicketService` and nothing else; `OnCallModule` imports
  `IncidentsModule`, `IntegrationsModule`, `CommsModule`, `EdgeModule`. Reading the org column needs
  `PrismaService` injected directly plus `resolveTenantIdBySlug`/`orgByTenantId`, which is also the
  approach that avoids a new module edge (R7, and the same fix the Grandbo feature applied after its
  own module cycle).
- **T024's `OncallHandoffSweepProvider` as a "NestJS interval provider" mirroring "sibling #210's
  sweep shape"**: #210's sweep was never built (R5). Mirror
  `apps/core-api/src/edge/provisional-sweep.service.ts` instead, and remember `OnCallModule` must
  import `ScheduleModule.forRoot()` (it currently does not).
- **`research.md` R4 and every `[BLOCKED: #212]` marker**: obsolete. 058 shipped as docs only, so
  nothing is blocked on it merging; this feature implements both halves itself.
