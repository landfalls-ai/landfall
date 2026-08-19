# Phase 0 Research: On-Call Escalation Loop — Standing Pre-Approval + Timer Sweep

**Feature**: `20260819-121251-oncall-escalation-loop` (GitHub epic #191, stories #210 + #211)
**Worktree read**: `/Users/pickjonathan/WorkSpace/landfall/.claude/worktrees/agent-a152d57c271d70ed0`
**Branch tip at time of research**: `d2bc3d9` (`20260819-121251-oncall-escalation-loop`, forked off `dev` after PR #1959)

Every decision below was verified by reading the live source in this worktree. Where a claim in
`spec.md`, in `specs/056-escalation-timer/`, or in the epic's issue text turned out to be wrong or
stale, that is called out explicitly rather than silently corrected — see **R11** for the
consolidated list of spec corrections the `/speckit.plan` step must carry back.

---

## R0 — What story #210 ACTUALLY shipped (baseline correction)

**Decision**: Treat story #210 as having shipped **four** pure primitives, not one, and treat all
four as dead-wired (referenced by unit tests only). The plan must not re-create any of them.

**Evidence** — the shipped surface in `libs/oncall/src/`:

| Primitive | File:line | Exact signature |
|---|---|---|
| `buildEscalationChain` | `libs/oncall/src/escalation.ts:55` | `(input: { policyRef?: string; policyLevels?: EscalationLevel[]; orgFallback?: OnCallResponder[] }) => EscalationChain` |
| `attemptedEscalationLevels` | `libs/oncall/src/escalation.ts:90` | `(events: OnCallEvent[]) => number[]` |
| `resolveNextEscalation` | `libs/oncall/src/escalation.ts:112` | `(chain: EscalationChain, events: OnCallEvent[] = []) => EscalationStep` |
| `escalationPagedEvent` | `libs/oncall/src/events.ts:89` | `(level: number, responderIds: string[], chainSource: EscalationChainSource, policyRef: string, at: string) => BuiltEvent` |
| `escalationExhaustedEvent` | `libs/oncall/src/events.ts:141` | `(resolutionSeq: number, levelsTried: number[], chainSource: EscalationChainSource, policyRef: string \| undefined, at: string) => BuiltEvent` |
| `escalationIdempotencyKey` | `libs/oncall/src/paging.ts:43` | `(incidentId: string, responderId: string, resolutionSeq: number, level: number) => string` |

Both event types are already in the vocabulary (`libs/oncall/src/events.ts:17` `escalationPaged:
'oncall.escalation.paged'`, `:32` `escalationExhausted: 'oncall.escalation.exhausted'`) and both are
already covered by `isOnCallEvent` (`events.ts:161-170`). All six are re-exported from
`libs/oncall/src/index.ts` (`export * from './events'`, `'./paging'`, `'./escalation'`).

**Dead-wiring confirmed by grep** — every non-`libs/oncall/src` reference to any of the six names is
a test file: `libs/oncall/test/escalation.spec.ts`, `libs/oncall/test/escalation-events.spec.ts`,
`libs/oncall/test/paging.spec.ts`. Zero references in `apps/`. `apps/core-api/src/oncall/oncall.service.ts`
imports from `@landfall/oncall` at lines 16-33 and imports **none** of them.

**Also confirmed absent** (grep across `apps/` + `libs/`, excluding `node_modules`): no
`escalation-sweep.ts`, no `escalation-config.service.ts`, no `escalation-config.controller.ts`, and
no symbol named `outstandingPages`, `isExhausted`, or `resolveNextResponder` anywhere in the repo.
`specs/056-escalation-timer/` was never implemented.

**Rationale**: `spec.md`'s Assumptions block says only "the pure chain-resolution logic … is already
shipped as a library function". That understates it: the exhaustion EVENT BUILDER and the
level-scoped IDEMPOTENCY KEY the sweep needs are already written and tested too. A plan that budgets
tasks for writing them would duplicate shipped, tested code.

---

## R1 — Sweep mechanism: `@nestjs/schedule` `@Cron`, 60s, Redis single-flight, SECURITY DEFINER tenant fan-out

**Decision**: `EscalationSweepService` in `apps/core-api/src/oncall/`, decorated
`@Cron(CronExpression.EVERY_MINUTE)`, importing `{ Cron, CronExpression } from '@nestjs/schedule'`.
`OnCallModule` adds `ScheduleModule.forRoot()` to its `imports` array. Tenant fan-out uses a new
`SECURITY DEFINER` discovery function, then re-enters RLS per tenant via `withTenant`. Overlapping
ticks are prevented by a Redis compare-and-delete tick lock, copied from `SloBurnRateCache`.

**Evidence — the decorator/module pattern is settled, seven live call sites**:

```
apps/core-api/src/slo/slo-evaluator.service.ts:10        import { Cron, CronExpression } from '@nestjs/schedule';
apps/core-api/src/slo/slo-evaluator.service.ts:46        @Cron(CronExpression.EVERY_5_MINUTES)
apps/core-api/src/selfmon/selfmon-reconcile.service.ts:101  @Cron(CronExpression.EVERY_10_MINUTES)
apps/core-api/src/edge/provisional-sweep.service.ts:68     @Cron(CronExpression.EVERY_10_MINUTES)
apps/core-api/src/voice/voice-retention.service.ts:86      @Cron(CronExpression.EVERY_HOUR)
apps/core-api/src/mcp-gateway/mcp-sweep.service.ts:29      @Cron(CronExpression.EVERY_DAY_AT_4AM)
apps/core-api/src/tenant-idp/cli-handoff-sweep.service.ts:31 @Cron(CronExpression.EVERY_DAY_AT_4AM)
apps/core-api/src/tenant-idp/domain-claim.service.ts:179   @Cron(CronExpression.EVERY_DAY_AT_4AM)
```

`ScheduleModule.forRoot()` is imported from **five** separate modules today
(`slo.module.ts:17`, `edge.module.ts:41`, `voice.module.ts:29`, `selfmon.module.ts:33`,
`tenant-idp.module.ts:70`, `mcp-gateway.module.ts:45`). `cli-handoff-sweep.service.ts:11-20`
documents this explicitly: *"importing it from more than one module is the standard,
documented-safe NestJS pattern for a `@Global()` dynamic module"*. So adding it to
`OnCallModule` is precedent-following, not a new global.

**60 seconds**: `CronExpression.EVERY_MINUTE` is the exact constant; no custom cron string needed.
`spec.md`'s 2026-08-19 clarification fixes it platform-wide (not per-org), which matches every
existing sweep — none of the seven above reads its interval from config.

**Tenant fan-out — the only correct shape under FORCE RLS.** The closest live precedent is
`SloDefinitionsService.listAll()` (`apps/core-api/src/slo/slo-definitions.service.ts:97-110`), whose
header comment states the failure mode verbatim:

> `slo_definitions` is FORCE ROW LEVEL SECURITY like every other tenant table, so a bare
> cross-tenant `findMany()` under the least-privilege `landfall_app` role (production's DB role)
> returns zero rows, not all rows.

Its body is the shape to copy exactly:

```ts
const tenantIds = await this.prisma.$queryRaw<Array<{ tenant_id: string }>>`
  SELECT * FROM landfall_list_slo_tenant_ids()
`;
for (const { tenant_id: tenantId } of tenantIds) {
  const rows = await withTenant(this.prisma, tenantId, (tx) => tx.sloDefinition.findMany({ where: { tenantId } }));
  ...
}
```

The function itself, `libs/persistence/prisma/migrations/0012_slo_tenant_discovery/migration.sql:14-27`:

```sql
CREATE OR REPLACE FUNCTION "landfall_list_slo_tenant_ids"()
  RETURNS TABLE(tenant_id uuid)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public
AS $$
  SELECT DISTINCT tenant_id FROM slo_definitions;
$$;
COMMENT ON FUNCTION "landfall_list_slo_tenant_ids"() IS '…';
GRANT EXECUTE ON FUNCTION "landfall_list_slo_tenant_ids"() TO "landfall_app";
```

Three further live instances of the identical shape confirm it is the house pattern:
`landfall_list_user_tenant_ids(uuid)` (0025), `landfall_list_expiring_voice_recording_tenant_ids(timestamptz)`
(0027), `landfall_list_pending_outbox_tenant_ids()` (0032, consumed at `libs/events/src/outbox.service.ts:118`).

**Proposed new function**: `landfall_list_open_incident_tenant_ids()` returning
`SELECT DISTINCT tenant_id FROM incidents WHERE status IS NULL OR lower(status) NOT IN ('resolved','closed')`.
Caveat the plan must record: `Incident.status` is an explicitly-labelled **read-model projection**
column (`libs/persistence/prisma/schema.prisma:664-665` — *"read-model columns (projected from
events, not authoritative)"*), so it is correct for **narrowing which tenants to look at** but must
never be the authority for "is this incident open" at escalation time. The authority is
`OnCallService.isOpen()` (`oncall.service.ts:78-86`), which folds `IncidentsService.getState()` and
returns `false` on any error — that is what FR-012 should be implemented against.

**Overlap safety (FR-010 / SC-002 / the "two sweep ticks overlap" edge case)**: copy
`SloBurnRateCache.acquireTick()` / `releaseTick()` (`apps/core-api/src/slo/slo-burn-rate.cache.ts`,
`TICK_LOCK_KEY = 'slo:evaluator:tick-lock'`, `TICK_LOCK_TTL_MS = 4 * 60 * 1000`, released via a
compare-and-delete Lua script so a holder can never release a lock it no longer owns). The header
comment records why: `deploy/helm/landfall/values.yaml` runs core-api with `hpa.minReplicas: 2`, so
N replicas run N ticks. For a 60s cron the lock TTL must be **shorter than 60s** — the file's own
reasoning is *"kept SHORTER than the cron interval so a holder that dies without releasing can never
block a whole extra tick"*. Redis is already a hard dependency (`RedisIoAdapter` in `main.ts`), so
this adds no infrastructure (Principle I).

Note the lock is a cost optimisation, **not** the correctness guarantee. Correctness comes from the
idempotency key (R3) and the timeline-derived fold (R5) — `selfmon-reconcile.service.ts:95-99`
documents the same posture explicitly ("with N replicas, N sweeps run … a duplicate sweep is
harmless — it just recomputes the same answer").

**Alternatives rejected**: per-incident `setTimeout` (does not survive restart; wrong under
`minReplicas: 2`); a Redis delay-queue / Temporal (new infrastructure for a problem four shipped
sweeps already solve — Principle I); granting the sweep's DB role RLS bypass (Principle II
anti-pattern, and 0012's comment is the postmortem of exactly why it isn't done).

---

## R2 — Persistence: migration `0045`, org COLUMNS for config, a new RLS table only for the approval

**Decision**: The next migration slot is **`0045`**. Put the per-org escalation configuration on
`organizations` as columns (one `INTEGER` + one `JSONB`), **not** a new table. Create exactly one new
tenant-scoped `FORCE ROW LEVEL SECURITY` table, for the standing approval + its grant/revoke history.

**Evidence — migration numbering.** `libs/persistence/prisma/migrations/` (directory listing, tail):

```
0040_context_append_idempotency
0041_github_installation_resolver
0042_org_memory_citations_and_manual
0043_workflow_config
0044_agent_instructions
migration_lock.toml
```

Last is `0044_agent_instructions`. Next is `0045_oncall_escalation_config_and_approval` (or similar).
**Renumbering warning, from live history**: `CLAUDE.md` records that the Beacon feature had to
renumber 0043→0044 at merge time because a sibling branch claimed 0043 first. Both `0043` and `0044`
landed on `dev` within the last 24h, so the plan should treat `0045` as provisional and re-check at
merge time.

**Evidence — per-org config belongs on `organizations`, not a new table.** Two migrations landed
after 056 was written that both chose columns, and one of them is the on-call feature's own sibling:

`libs/persistence/prisma/migrations/0033_oncall_handoff_warning_minutes/migration.sql` — story #213,
the *directly adjacent* on-call config:

```sql
ALTER TABLE "organizations"
  ADD COLUMN "on_call_handoff_warning_minutes" INTEGER;
```

with the header stating the exact reasoning this feature's `timeoutMinutes` needs:

> NULLABLE WITH NO DEFAULT, deliberately. NULL is not "unset pending a backfill": it is the valid,
> expected state meaning "use the platform default" (30 minutes). … The resolution (NULL -> platform
> default) therefore lives in the reading code, in one place. … No RLS policy change: this is a
> column on `organizations`, which IS the tenant row and is already covered by that table's existing
> policies.

The Prisma model side, `libs/persistence/prisma/schema.prisma:82-91`, adds the classification:

> Tenant CONFIGURATION, not incident-timeline truth, so a plain mutable column on `organizations`
> (same precedent as guestJoinEnabled / edgeAutoAttachEnabled) rather than an event or a table of
> its own.

`libs/persistence/prisma/migrations/0043_workflow_config/migration.sql` does the same for an
ordered/structured config: `ALTER TABLE "organizations" ADD COLUMN "workflow_config" JSONB;` with
schema comment at `schema.prisma:119-127` making the identical argument.

**Concrete proposal**:
```sql
ALTER TABLE "organizations" ADD COLUMN "escalation_timeout_minutes" INTEGER;   -- NULL ⇒ 5 (FR-016)
ALTER TABLE "organizations" ADD COLUMN "escalation_fallback_responders" JSONB; -- NULL ⇒ no fallback (FR-017/FR-018)
```
Prisma: `escalationTimeoutMinutes Int? @map("escalation_timeout_minutes")` and
`escalationFallbackResponders Json? @map("escalation_fallback_responders")`. Note `@db.Text` is
**invalid** in this schema (recorded in `CLAUDE.md` as a caught must-fix); `@map` is mandatory.

**Evidence — the approval DOES need its own table.** It carries who/when/version and a history of
grants and revocations (FR-001/FR-003/FR-006), which a single mutable column cannot express. The
mirror pattern is `libs/persistence/prisma/migrations/0042_org_memory_citations_and_manual/migration.sql`,
copied verbatim in shape:

```sql
CREATE TABLE "oncall_escalation_approvals" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    ...
    CONSTRAINT "oncall_escalation_approvals_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "oncall_escalation_approvals" ADD CONSTRAINT "oncall_escalation_approvals_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "oncall_escalation_approvals_tenant_id_idx" ON "oncall_escalation_approvals"("tenant_id");
ALTER TABLE "oncall_escalation_approvals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "oncall_escalation_approvals" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "oncall_escalation_approvals"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
```

The matching Prisma model shape is `OrgMemoryCitation` (`schema.prisma:1070-1092`): `id String @id
@default(uuid(7)) @db.Uuid`, `tenantId String @map("tenant_id") @db.Uuid`, timestamps
`@db.Timestamptz(6)`, `organization Organization @relation(fields: [tenantId], references: [id])`,
`@@index([tenantId])`, `@@map("oncall_escalation_approvals")`.

**Design note — history without an UPDATE.** Because FR-006 wants "its history", the cleanest shape
is **append-only rows** (one row per grant, one per revoke, ordered by `createdAt`), rather than one
mutable row with a `revokedAt`. That matches Principle IV and makes "who approved / who revoked /
which version" a pure fold. A `@@index([tenantId, createdAt])` serves the "latest row wins" read.

**Rejected**: 056's `data-model.md` proposal of a dedicated `OnCallEscalationConfig` table with
`@@unique([tenantId])`, justified there as *"consistent with the repo's existing precedent of small
dedicated per-capability config models"*. That justification is now **stale** — both post-056
per-org-config migrations (0033, 0043) chose organization columns, and 0033 is the on-call feature's
own sibling. See R8.

---

## R3 — `escalationIdempotencyKey` already exists; do not re-derive it

**Decision**: Use `escalationIdempotencyKey` exactly as shipped. No change to `paging.ts` is needed
for the key itself.

**Evidence** — `libs/oncall/src/paging.ts:20-22` (the base) and `:43-50` (the extension):

```ts
export function pagingIdempotencyKey(incidentId: string, responderId: string, resolutionSeq: number): string {
  return `${incidentId}:${responderId}:${resolutionSeq}`;
}

export function escalationIdempotencyKey(
  incidentId: string,
  responderId: string,
  resolutionSeq: number,
  level: number,
): string {
  return `${pagingIdempotencyKey(incidentId, responderId, resolutionSeq)}:L${level}`;
}
```

i.e. `inc123:PUSER1:12:L2` — asserted byte-for-byte at `libs/oncall/test/paging.spec.ts:145-148`.
The `:L` marker is deliberate (`paging.ts:39-42`): a level-1 escalation page can never collide with
the original unescalated page to the same responder in the same round.

**How the sweep enforces at-most-once with it.** Copy `OnCallService.pageResponders()`'s existing
mechanism verbatim (`apps/core-api/src/oncall/oncall.service.ts:353-357, 369-370`) — the timeline is
the dedupe store, not a table:

```ts
const existingKeys = new Set(
  tl.filter((e) => e.type === COMMS_EVENT_TYPES.drafted)
    .map((e) => String((e.payload as Record<string, unknown>).idempotencyKey ?? ''))
    .filter(Boolean),
);
...
if (existingKeys.has(key)) continue; // at-most-once per responder per round
```

`CommsService.draft()` accepts the key through its `extra` argument and merges it into the
`comms.message.drafted` payload (`apps/core-api/src/comms/comms.service.ts:85-95`), which is exactly
how feature 028's paging already threads `idempotencyKey`/`responderId`/`dashboardUrl` through
without a parallel event family.

**Correction to the task brief**: the brief framed R3 as "a sweep-level `escalationIdempotencyKey`
needs to extend `pagingIdempotencyKey` correctly". That work is already done and tested; the open
work is only the *call-site* dedupe loop above.

---

## R4 — Calling `buildEscalationChain` / `resolveNextEscalation`, and where each input comes from

**Decision**: The sweep composes them in this exact order, supplying `policyLevels: undefined` until
issue #193 lands (see R9), so today every org escalates along its own `orgFallback` list.

```ts
const chain = buildEscalationChain({
  policyRef: undefined,        // #193: PD policy id, once GET /escalation_policies exists
  policyLevels: undefined,     // #193: EscalationLevel[] resolved to named responders
  orgFallback: config.fallbackResponders,  // R2: organizations.escalation_fallback_responders
});
const step = resolveNextEscalation(chain, roundScopedTimelineEvents);
```

**Input shapes, exact.** `EscalationLevel` (`libs/oncall/src/types.ts:200-205`) is
`{ level: number; responders: OnCallResponder[] }`. `OnCallResponder` (`types.ts:40-49`) is
`{ responderId, displayName, email?, slackHandle?, slackReachable, role, escalationPolicyRef, provenance }`
where `provenance` is `{ lookupSeq: number; query: string }`. That means the org fallback list stored
in `escalation_fallback_responders` must be **materialisable into a full `OnCallResponder`** —
`buildEscalationChain` filters on `r.responderId` only (`escalation.ts:69`), but
`buildPagingNotification` reads `responder.slackReachable`, `responder.slackHandle`, and
`responder.role` (`paging.ts:83-90`) to pick the DM target. So the admin-entered fallback shape
should be `{ responderId, displayName, email? }` and the service should widen it, setting
`slackReachable`/`slackHandle` through the same simulation-vs-real branch `OnCallService.mapResponders()`
already uses (`oncall.service.ts:148-178`), and `provenance: { lookupSeq: <round>, query: 'org-fallback' }`.

**Outputs, exact.** `EscalationStep` (`types.ts:216-229`) carries
`{ outcome: 'next-level' | 'chain-exhausted' | 'no-chain', chainSource, policyRef, level: number | null,
responders: OnCallResponder[], attemptedLevels: number[], totalLevels, detail? }`. The three outcomes
map onto the spec's three behaviours with no adapter layer:

| `outcome` | Sweep behaviour | FR |
|---|---|---|
| `next-level` | draft + send the escalation page at `step.level` to `step.responders` | FR-008/FR-011 |
| `chain-exhausted` | append `escalationExhaustedEvent(round, step.attemptedLevels, step.chainSource, step.policyRef, at)` — **once** | FR-014/FR-015 |
| `no-chain` | honest "no chain configured", no page, no exhaustion event | FR-018 |

Note `resolveNextEscalation` picks *the lowest level not yet attempted*, not "one after the highest"
(`escalation.ts:104-110` explains why: an out-of-order append would otherwise skip a level forever).
The idempotency key is what stops a genuine double-page — the function itself is deliberately
re-offering.

**FR-020 ("lookup failed" ≠ "no policy configured") is NOT expressible in the shipped types.**
`EscalationChainSource` is `'pagerduty-policy' | 'org-fallback' | 'none'` (`types.ts:192`) and
`EscalationOutcome` is `'next-level' | 'chain-exhausted' | 'no-chain'` (`types.ts:197`). Neither
carries a `lookup-failed` variant. 056's `data-model.md` proposed exactly such a variant
(`{ outcome: 'lookup-failed'; detail }` plus a `substitutedAfterLookupFailure` flag) — that design is
still valid as *guidance*, but it describes a type union that does not exist. The plan must decide
one of: (a) keep the honest failure OUTSIDE the pure lib, recorded on the timeline event / logged by
the sweep (cheapest, no lib change, and consistent with `ResolutionOutcome`'s existing
`'lookup-failed'` at `types.ts:16` living on `OnCallResolution` rather than on the chain); or (b)
extend the union additively. Recommend (a) until #193 lands, since there is no lookup to fail today.

---

## R5 — Reading ack + join state: the TIMELINE path, not `RoomStateService`

**Decision**: The sweep reads ack/join through the same code `OnCallService.getJoinStates()` already
uses — `presenceFromTimeline()` + `joinStates()` + the round-scoped ack filter — **not** through
`apps/core-api/src/edge/room-state.port.ts`.

**The task brief's premise here is wrong and the plan must not follow it.** `room-state.port.ts`
(`RoomStateService`) is the *live* presence port: `listPresence()` delegates to an injected
`ContextDriver` (`room-state.port.ts:116-119`) whose records carry a 24h TTL
(`PRESENCE_RECORD_TTL_MS`, `:47`) and whose "active vs away" is a read-time classification against
`Date.now()` (`:71`). Nothing under `apps/core-api/src/oncall/` imports it. Using it would violate
FR-007 ("derive purely by reading the incident timeline … no escalation timer state may be held only
in process memory") and SC-005 (survives restart), because a Redis-expired presence entry would flip
a responder from joined to not-joined without anything having happened.

**The real path**, verified end to end:

- `apps/core-api/src/oncall/oncall-presence.ts:16-24` —
  `presenceFromTimeline(timeline: TimelineLike[], nowMs = Date.now()): PresenceEntry[]`, a thin wrapper
  over `projectPresence` from `@landfall/edge-consolidation`. Durable `edge.*` timeline events only.
- `libs/oncall/src/join-state.ts:103-118` —
  `joinStates(roster: OnCallResponder[], presence: PresenceEntry[], ackedResponderIds: ReadonlySet<string> = new Set()): JoinState[]`.
- `libs/oncall/src/join-state.ts:82-87` — the precedence rule:
  presence first (`joined-present` if any entry is `present`/`away`, else `joined-left`), and only
  with **zero** presence entries does an ack yield `'acknowledged'`; otherwise `'not-joined'`.
- `apps/core-api/src/oncall/oncall.service.ts:197-207` — the assembled read, which is the exact block
  the sweep should reuse:

```ts
const tl = await this.timeline(slug, incidentId);
const resolution = projectRoster(tl);
const presence = presenceFromTimeline(tl);
const acked = new Set(
  this.ackEvents(tl).filter((a) => a.resolutionSeq === resolution.lookupSeq).map((a) => a.responderId),
);
return { items: joinStates(resolution.responders, presence, acked) };
```

**"Outstanding, unanswered past timeout" therefore reduces to**: for the current round
(`resolution.lookupSeq`), for each paged responder, `JoinStatus === 'not-joined'` AND the `at`
timestamp on the `comms.message.drafted`/`sent` event carrying that responder's
`pagingIdempotencyKey` is older than `now - timeoutMinutes`. Acknowledgement is round-scoped by
`resolveAckState` (`libs/oncall/src/ack.ts:42-50`), so scenario 3 in User Story 2 ("acknowledges via
Slack seconds before the sweep") is already handled: `ackFromTicket` appends
`oncall.page.acknowledged` (`oncall.service.ts:268-287`) and the very next sweep's fresh timeline
read observes it. `JoinStatus` (`types.ts:23`) is `'not-joined' | 'acknowledged' | 'joined-present' |
'joined-left'` — only the first counts as unanswered.

**FR-012 (closed incidents)**: reuse `OnCallService.isOpen()` (`oncall.service.ts:78-86`) verbatim;
it lower-cases the projected status and returns `false` on any read error, which is the fail-closed
direction the spec wants.

---

## R6 — Audit for grant/revoke: the global `AuditInterceptor`, automatic, with one caveat

**Decision**: Put grant and revoke on `POST` / `DELETE` (or `PUT`) routes under `/o/:slug/…` and get
FR-005 for free. Write **no bespoke audit code**. Record who/when/version in the approval ROW itself,
because the interceptor does not capture bodies.

**Evidence — it is a global `APP_INTERCEPTOR`, not an opt-in decorator.**
`libs/observability/src/audit/audit.module.ts:17-23` registers
`{ provide: APP_INTERCEPTOR, useClass: AuditInterceptor }` with the comment *"Registers the
AuditInterceptor globally so that every state-changing HTTP request…"*. There is no
`@Audited()`-style decorator anywhere.

**What it does and does not record** (`libs/observability/src/audit/audit.interceptor.ts`):

- `:17` — `const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])`; a `GET` is
  never audited. So a read-only approval-status endpoint (FR-006) produces no audit row, correctly.
- `:135-136` — `actor = request.user?.id ?? request.user?.sub ?? 'anonymous'`; `target =
  request.originalUrl ?? request.url`.
- `:170-182` — tenant is `user.tid` when pinned, else resolved from the `/o/:slug` path segment via
  `ORG_SLUG_PATH_RE = /(?:^|\/)o\/([^/?#]+)/` and `resolveTenantIdBySlug`. **This is why the routes
  must live under `/o/:slug/…`** — anything else lands on the platform chain with `tenant: 'unknown'`.
- `:209-226` — the persisted record is `{tenantId, actorType:'human', actorId, action:<HTTP method>,
  targetType:null, targetId:<url>, outcome, metadata:{emittedAt, apiKeyId?}}`. **The request body is
  never captured.**

**Consequence the plan must carry**: 056's `contracts/escalation-timer.md` claimed *"Audited (actor,
old value, new value) by the existing global interceptor"*. That is **false** — old/new values are
not in the audit record. The version an approval covers, and the identity that granted or revoked it,
must be columns on the approval row (which FR-001/FR-003/FR-006 require anyway). The interceptor
gives the tamper-evident "someone POSTed to this URL at this time" chain; the row gives the semantics.

**Precedent for exactly this posture**: `apps/core-api/src/oncall/oncall-egress.controller.ts:1-6`
— *"the change is recorded by the global AuditInterceptor (same gate as the guest-join + SSO admin
settings)"* — and `apps/core-api/src/slo/slo-definitions.service.ts:4-6` — *"automatically recorded by
the global AuditInterceptor — no bespoke audit/event code is needed"*.

---

## R7 — Feature 009's version-invalidation-on-edit, concretely

**Decision**: Mirror feature 009's content-hash version + version-bound approval + explicit
mismatch reason. Three concrete pieces, all in `libs/comms/src/messages.ts`.

**1. The version is a deterministic hash of the canonical content** (`libs/comms/src/messages.ts:9-14`):

```ts
export function versionOf(channel: string, body: string): string {
  const canonical = `${channel} ${body}`;
  let h = 5381;
  for (let i = 0; i < canonical.length; i++) h = ((h << 5) + h + canonical.charCodeAt(i)) >>> 0;
  return `v${h.toString(16)}`;
}
```

DJB2, prefixed `v`, e.g. `v1a2b3c4d`. Nothing stores a monotonic counter — the version IS the content.

**2. The approval names the version it approves** (`messages.ts:21-23`):

```ts
export function approvedEvent(messageId: string, version: string, approvedBy: string, at: string): BuiltEvent {
  return { type: COMMS_EVENT_TYPES.approved, payload: { messageId, version, approvedBy, at } };
}
```

and the fold keeps `approvedVersion` distinct from the current `version` (`messages.ts:44-51`),
promoting to `status: 'approved'` only when `human && m.approvedVersion === m.version`.

**3. The gate refuses on mismatch with a NAMED reason** (`messages.ts:74-83`):

```ts
export function canSend(message: OutboundMessage | undefined, hasAdapter: boolean): SendGuardDecision {
  if (!message) return { ok: false, reason: 'unknown-message' };
  if (message.sent) return { ok: false, reason: 'already-sent' };
  if (!message.approvedByHuman) return { ok: false, reason: message.approvedVersion ? 'approver-not-human' : 'not-approved' };
  if (message.approvedVersion !== message.version) return { ok: false, reason: 'version-mismatch' };
  ...
}
```

`CommsService.send()` returns `{status:'rejected', reason: decision.reason}` rather than throwing
(`apps/core-api/src/comms/comms.service.ts:112`) — a named refusal, which is exactly the shape FR-009
asks for ("record a named reason on the timeline").

**Applied to the standing approval**: define
`escalationPolicyVersionOf(timeoutMinutes: number, fallbackResponders: FallbackResponder[]): string`
as the same DJB2 over a canonicalised string of the org's own stored configuration (timeout +
ordered responder ids). Store that string on the approval row. Validity is then a pure comparison —
`approval.policyVersion === escalationPolicyVersionOf(currentConfig)` — with no invalidation
trigger, no cascade, and no way for an edit to be missed. This directly satisfies FR-002 and the edge
case "an admin approves, a *different* admin later edits" (the identity of the editor is structurally
irrelevant because only content feeds the hash) and the 2026-08-19 clarification (PagerDuty content is
not in the hash, so PD-side edits never invalidate).

The refusal path (FR-009) then has three named reasons distinguishable on the timeline:
`no-approval`, `approval-revoked`, `approval-version-mismatch` — the same granularity `canSend`
distinguishes `not-approved` from `version-mismatch`.

---

## R8 — Reconciliation: `specs/056-escalation-timer/` vs. what is actually live

056 was written for story #210 alone, before #211 existed as a concept, and was never implemented.
Line-by-line verdict:

### Still valid — reuse as written

| 056 element | Status | Where it now points |
|---|---|---|
| R1: `@nestjs/schedule` `@Cron`, **60-second** interval, rejecting `setTimeout` and a delay-queue | **Valid**, reasoning intact | `CronExpression.EVERY_MINUTE`; see R1 |
| R2: `SECURITY DEFINER` tenant-discovery function mirroring `landfall_list_slo_tenant_ids`, then `withTenant` per tenant | **Valid**, still the exact house pattern | 0012/0025/0027/0032; see R1 |
| R4: extend `pagingIdempotencyKey` with `:L{level}` | **Valid and ALREADY IMPLEMENTED** | `paging.ts:43-50`; see R3 |
| R6: chain resolution takes already-resolved PD levels as plain input, never fetching | **Valid**; it is what shipped | `buildEscalationChain`'s `policyLevels` param |
| `data-model.md`: `oncall.escalation.exhausted` is a timeline event, not a table | **Valid and ALREADY IMPLEMENTED** | `events.ts:32,141` |
| `data-model.md`: escalation pages ride the feature-009 `comms.message.*` family with extra payload fields | **Valid**; `CommsService.draft()`'s `extra` arg is the mechanism | `comms.service.ts:85-95` |
| `contracts/`: admin config endpoints mirror `oncall-egress.controller.ts`'s guard stack | **Valid** | see R10 |

### Superseded or renamed — do NOT copy

| 056 name / claim | Reality |
|---|---|
| `libs/oncall/src/escalation-sweep.ts` with pure `outstandingPages(...)` and `isExhausted(...)` | **Never created.** Exhaustion is not a separate predicate: `resolveNextEscalation` returns `outcome: 'chain-exhausted'` directly (`escalation.ts:140-148`), so `isExhausted()` has no reason to exist. "Outstanding past timeout" is the only genuinely new pure logic, and it is a fold over `JoinStatus` + draft timestamps (R5) — it may live in `escalation.ts` or a small new pure module, but not under 056's names. |
| `resolveNextResponder()` | **Superseded by `resolveNextEscalation()`** (`escalation.ts:112`), which does strictly more: it returns a level's whole responder *array*, plus `attemptedLevels`/`totalLevels`/`chainSource`/`policyRef`/`detail`. |
| `EscalationChainResolution` union with `source: 'pagerduty' \| 'fallback-list'` and outcomes `'resolved' \| 'chain-exhausted' \| 'no-chain-configured' \| 'lookup-failed'` | **Superseded and RENAMED.** The shipped type is `EscalationStep` (`types.ts:216`) with `chainSource: 'pagerduty-policy' \| 'org-fallback' \| 'none'` (`:192`) and `outcome: 'next-level' \| 'chain-exhausted' \| 'no-chain'` (`:197`). Note `'resolved'`→`'next-level'`, `'no-chain-configured'`→`'no-chain'`, `'fallback-list'`→`'org-fallback'`, `'pagerduty'`→`'pagerduty-policy'`. **There is no `'lookup-failed'` variant** and no `substitutedAfterLookupFailure` flag — see R4. |
| `EscalationRoundState` interface (`currentLevel`, `pagedAt`, `acked`, `joined`, `timeoutMinutes`) | Never created. `acked`/`joined` collapse into the shipped `JoinStatus` four-state (`types.ts:23`), which is strictly richer (`joined-left` is a real, distinct state 056's two booleans cannot express). |
| `data-model.md`'s `levelsTried: number` (a **count**) | **Wrong.** The shipped `escalationExhaustedEvent` takes `levelsTried: number[]`, an ascending LIST, and `events.ts:125-131` explains why: *"On a timeline where levels were paged out of order, 'levels 1 and 3' and '2 levels' are different facts, and the first is the one a human needs."* |
| New `OnCallEscalationConfig` table with `@@unique([tenantId])`, justified as "the repo's precedent of small dedicated per-capability config models" | **Superseded.** Both post-056 per-org-config migrations chose `organizations` columns — including on-call's own sibling story #213 (0033). See R2. |
| `contracts/`: "Audited (actor, **old value, new value**) by the existing global interceptor" | **False.** `AuditInterceptor` never captures a request body. See R6. |
| R5's `StandingApprovalPort` as an external dependency to be `[BLOCKED: #211]` | **Obsolete framing.** #211 is *inside* this feature now, so the port and its implementation are both this plan's work — no blocking. The read shape 056 documented (`getValidApproval(tenantId) → {version} \| null`) is still a good internal seam. |
| R6's `EscalationPolicyPort` as `[BLOCKED: #212]` | Still a real external dependency, but the issue number has moved — the in-flight PD read work is **#193**, not #212. See R9. |

---

## R9 — PagerDuty escalation-policy read: confirmed ABSENT; design against the expected shape, do not block

**Decision**: Confirmed. `libs/integrations/src/pagerduty-adapter.ts` has **no** `GET /schedules`
and **no** `GET /escalation_policies`. Build the org-fallback branch end to end now; leave the
PD-policy branch as an unfilled `policyLevels` input (R4) that costs zero rework when #193 lands.

**Evidence — the file's complete public surface** (`libs/integrations/src/pagerduty-adapter.ts`):

- `:58` — `readonly capabilities = ['paging', 'oncall-read'] as const;` — no schedule/policy capability.
- `:78` — `verify(config, ctx)` → `GET https://api.pagerduty.com/abilities` only.
- `:99` — `readOnCall(config, q: OnCallQuery, ctx)` — the **only** read operation. Its query builder
  (`:105-107`) sets `earliest`, `escalation_policy_ids[]`, `service_ids[]`; its single HTTP call is
  `:109` — `this.clientFactory(token).get('/oncalls', { data })`.
- `OnCallQuery` (`:29-32`) is `{ escalationPolicyIds?: string[]; serviceIds?: string[] }` — it
  *filters by* a policy id the caller already knows; it never *resolves* a policy's levels.
- `OnCallReadResult` (`:24-27`) is `{ responders: OnCallReadResponder[]; outcome: 'resolved' | 'no-oncall' }` —
  a flat responder list with no level structure. `roleForLevel` (`:47-52`) maps PD's
  `escalation_level` to `'primary'|'secondary'|'other'` and then **discards the numeric level**.

Nothing anywhere in `libs/` or `apps/` references `/escalation_policies` or `/schedules`.
(`ScheduleResolution`/`ScheduleShift` exist in `libs/oncall/src/types.ts:69-98` as feature-059 *types*,
but no adapter produces them — another shipped-but-unwired surface.)

**The shape to design against** (the contract #193 should satisfy, documented here so the two plans
agree — this is 056's `EscalationPolicyPort` updated to the shipped vocabulary):

```ts
/** Resolve a PagerDuty escalation policy into ordered, responder-populated levels. */
resolveEscalationPolicy(
  slug: string,
  q: { escalationPolicyId?: string; serviceId?: string },
): Promise<
  | { outcome: 'resolved'; policyRef: string; levels: EscalationLevel[] }  // EscalationLevel from @landfall/oncall
  | { outcome: 'not-configured' }
  | { outcome: 'lookup-failed'; detail: string }
>;
```

`EscalationLevel[]` is what `buildEscalationChain({ policyLevels })` already accepts verbatim
(`escalation.ts:55-59`), so wiring #193 in later is a one-line change at the sweep's call site with
no change to `libs/oncall`. The `'lookup-failed'` outcome lives on this port (mirroring
`ResolutionOutcome` at `types.ts:16`, where the same honest-failure vocabulary already lives on the
*resolution* rather than on the chain) — see R4 for why it should not be pushed into
`EscalationOutcome`.

**Constitution note**: this feature adds no new externally-facing integration — it consumes the
existing, already-documented PagerDuty connector — so the v1.2.0 four-part integration gate
(docs page, dynamic agent access, incident-triggering, architecture page) does **not** apply.

---

## R10 — Exact guard stack, tenant-scoping helpers, and structural guards to satisfy

**Decision**: Copy `oncall-egress.controller.ts` for the admin surfaces and
`workflow-config.service.ts` for the config read/write; use `resolveTenantIdBySlug` / `withTenant` /
`orgByTenantId` from `@landfall/persistence` and never a bare organization read.

**Guard stack, verbatim from `apps/core-api/src/oncall/oncall-egress.controller.ts:7-16`:**

```ts
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';

@Controller('o/:slug/oncall/egress')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('admin', { objectType: 'organization', param: 'slug' })
```

Identical stack on the newest admin surface, `apps/core-api/src/workflows/workflow-config.controller.ts:10-12`.
For a member-readable route (FR-006's "read-only, other permitted roles"), the same stack with
`@RequirePermission('member', { objectType: 'organization', param: 'slug' })` — `oncall.controller.ts:12-14`.
`RequirePermission` is defined at `libs/auth/src/decorators.ts:73`; `SessionAuthGuard` at
`apps/core-api/src/onboarding/session-auth.guard.ts:101`, with `SessionUser`/`SessionRequest`
exported from the same file (`:33`, `:88`). `SessionAuthGuard` must also be listed in the module's
`providers` — `oncall.module.ts:30` already does this.

**Tenant scoping — the helper is `withTenant`, from `@landfall/persistence`.** Confirmed answer to
the brief's question. The three-helper set, used together:

```ts
import { PrismaService, orgByTenantId, resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
```
(exact import line, `apps/core-api/src/workflows/workflow-config.service.ts:5`).

- `resolveTenantIdBySlug(prisma, slug)` — slug → tenantId, via migration 0006's SECURITY DEFINER
  resolver. Used by `SloDefinitionsService.resolveTenantId` (`slo-definitions.service.ts:115-121`),
  `CommsService.resolveTenantId` (`comms.service.ts:148-154`), `IncidentsService.resolveTenantId`.
- `withTenant(prisma, tenantId, (tx) => …)` — opens a transaction with the `app.tenant_id` GUC set,
  which is what makes RLS pass. The receiver inside is `tx.`, never `prisma.`.
- `orgByTenantId(prisma, tenantId, select)` — reading the organization's own row when you hold only
  a tenant id (`libs/persistence/src/tenant/org-by-tenant-id.ts:26-37`); it is `withTenant` +
  `tx.organization.findUnique({ where: { id: tenantId }, select })`, returning `null` on any error.
  **This is the sweep's config read**, since the sweep holds tenant ids, not slugs:
  `orgByTenantId(this.prisma, tenantId, { escalationTimeoutMinutes: true, escalationFallbackResponders: true, slug: true })`
  — one call that also yields the `slug` every `OnCallService`/`IncidentsService`/`CommsService`
  method needs (`slugForTenant`'s exact implementation,
  `apps/core-api/src/workflows/workflow-step-runner.service.ts:98-101`).

**Structural guard that will fail the build if this is done wrong**:
`apps/core-api/src/no-bare-slug-org-reads.spec.ts` scans every non-spec `.ts` under
`apps/core-api/src` for three regexes — `organization.find(Unique|First)({ where: { slug` ,
`prisma.organization.find(Unique|First)({ where: { id`, and a `…Hash` variant. A sweep that reads
the org row with a bare `prisma.organization.findUnique` fails this spec, and would silently return
zero rows on dev/prod under `landfall_app`'s FORCE RLS. Also relevant:
`apps/core-api/src/app-module-graph.spec.ts` and `module-exports.spec.ts` (module wiring drift
alarms), and `apps/core-api/src/tenant-idp/identity-lookup-shape.spec.ts` (carries a
reviewed-and-justified list of sites doing direct identity lookups — a new site resolving an
approving admin's display name would need adding there, as the Grandbo feature had to).

**Display name for "who approved"**: `SessionUser.displayName` is optional and Keycloak-only
(`session-auth.guard.ts:33-40`) — a native session has none, so it would render a raw email.
`IncidentsService.appendEvent` solves this by resolving against `prisma.user`
(`incidents.service.ts:260-263`: `select: { displayName: true, email: true }`, then
`user?.displayName?.trim() || user?.email`). `CLAUDE.md` records that the Grandbo feature hit this
exact must-fix. Store both `approvedByUserId` and a resolved `approvedByName` on the approval row.

---

## R11 — Findings that require a `spec.md` correction

The `/speckit.plan` step should carry these back into `spec.md` rather than silently designing
around them.

1. **`escalationIdempotencyKey` and `escalationExhaustedEvent` already exist.** `spec.md`'s
   Assumptions block credits story #210 only with "the pure chain-resolution logic". It shipped the
   exhaustion event builder and the level-scoped idempotency key as well (R0). Nothing about the
   spec's requirements changes; the task budget does.

2. **REAL DEFECT — `oncall.escalation.paged` carries no `resolutionSeq`, so the shipped fold is
   incident-scoped, not round-scoped.** `escalationPagedEvent` (`events.ts:89-100`) writes
   `payload: { level, responderIds, chainSource, policyRef, at }`, and `attemptedEscalationLevels`
   (`escalation.ts:90-100`) filters on type and reads `payload.level` only. Its sibling
   `escalationExhaustedEvent` **does** take `resolutionSeq` (`events.ts:141`) — an asymmetry.

   Consequence: once an incident re-pages (a new `oncall.resolved` mints a new `lookupSeq` —
   `oncall.service.ts:117-121`), the fold still sees levels 1..N as "attempted" from the *previous*
   round, so `resolveNextEscalation` returns `chain-exhausted` immediately for the new round and the
   new round never escalates at all. That directly breaks **FR-010** ("idempotent per level per
   round"), **FR-015** ("at most once per escalation round"), **SC-002**, and **SC-003**, and it
   contradicts the Edge Case *"A responder acknowledges a previous round's page after a new round has
   already started — per the already-shipped round-scoping, this is not mistaken for…"* — the ack
   path is round-scoped (`ack.ts:42-50`), but the **escalation** path is not.

   Two viable fixes, both additive and backward-compatible (nothing consumes the payload yet, per
   R0): (a) add `resolutionSeq` to `escalationPagedEvent`'s payload and have
   `attemptedEscalationLevels` accept an optional round filter; or (b) have the sweep pre-filter the
   event list it passes to `resolveNextEscalation` to events at or after the current round's
   `lookupSeq`. (a) is preferred — it makes the timeline self-describing and matches
   `escalationExhaustedEvent`'s existing shape; (b) alone leaves a payload that cannot be audited
   round-by-round after the fact.

3. **FR-020's distinction is not representable in the shipped types.** `EscalationOutcome` has no
   `lookup-failed` variant and `EscalationChainSource` has no failure marker (R4). The spec should
   say where the honest "PD lookup failed, distinct from no PD configured" is recorded — the
   recommendation is: on the sweep's timeline event / the PD port's own return, not inside
   `EscalationStep`.

4. **056's "audited (old value, new value)" claim is false** and should not be inherited: the global
   `AuditInterceptor` records actor + HTTP method + URL + tenant + outcome only (R6).

5. **The sibling PD issue number in `spec.md`'s Assumptions is unnumbered but 056 names #212.** The
   in-flight PagerDuty read work is **#193** per this feature's own task framing. 056's `[BLOCKED:
   #212]` markers are stale (R8/R9).

6. **`spec.md` is silent on the "who approved" display-name trap** — a native (non-Keycloak) session
   has no `displayName`, so FR-006's "see … who approved" would render a raw email unless resolved
   server-side against `prisma.user` (R10).

---

## R12 — Constitution: Principle V, and how to record this feature's deliberate deviation

**Decision**: Record the standing pre-approval in the plan's Constitution Check as a **narrow,
explicitly-governed instance of Principle V's own named future exception**, with the guardrails
enumerated — not as a silent deviation and not as a claim that no deviation exists.

**Principle V, verbatim** (`.specify/memory/constitution.md:182-192`):

> ### V. Human-in-the-Loop for State-Changing Actions
>
> Agents and automation **propose**; humans **approve**. Every state-changing action (rollback,
> scale, failover, flag flip, cache invalidation, containment, plan change, etc.) MUST pass through
> an explicit human **approval gate with a dry-run preview** before execution. Automation MUST NOT
> write to production or mutate tenant state unattended. Access to external systems MUST be
> proxied, least-privilege, and auditable; actions MUST be reversible-by-design wherever possible.
> (Tiered auto-execute for well-worn, low-risk runbooks is a future, explicitly-governed exception,
> not a default.)
>
> **Rationale**: Trust in an agentic incident tool is front-loaded; unattended writes forfeit it.

**Other clauses that bear on it:**

- **Governance** (`:290-292`): *"every plan's Constitution Check and every PR review MUST verify
  compliance with these principles; deviations require explicit, documented justification.
  Complexity that violates a principle without justification MUST be rejected."* — so the plan's
  Complexity Tracking table is the required home for this, not a footnote.
- **SDD lifecycle** (`:238-240`): the plan MUST include a Constitution Check that *"justifies any
  deviation in a Complexity Tracking table"*.
- **Mandatory senior design review** (v1.3.0, `:241-256`): binding before `/speckit.tasks`, and
  explicitly charged with checking *reuse and mechanism claims against the actual source*. Given R0,
  R3, R5 and R11.2, this feature is precisely the class the gate exists for.
- **Platform Constraints** (`:220-225`): *"Compliance readiness: the audit trail, RBAC, approvals,
  and isolation are designed to support enterprise compliance evidence"* — which is why the approval
  needs an auditable, version-bound, revocable record rather than a boolean flag.
- **Definition of Done** (`:257`): *"authorization + audit cover the new action surface"*.
- **Principle II** (security first-class) and **III** (scale from day one) are what forbid the
  RLS-bypass and in-process-timer shortcuts rejected in R1/R2.
- **Principle IV** (event-sourced truth) is what FR-007's "derive from the timeline" implements, and
  is why R2 puts only *configuration* in mutable rows and leaves every *fact* on the timeline.

**The five guardrails that make this an instance of the named exception rather than a breach**, each
traceable to an FR and to shipped code:

1. The human decision is real, explicit, and per-organization (FR-001) — not an implicit default.
2. It is **content-bound**: any edit to the org's own escalation configuration invalidates it
   (FR-002, mechanism in R7) — the automation can never drift from what was approved.
3. It is revocable at any time, and revocation takes effect on the very next sweep tick, mid-chain
   included (FR-003 + the spec's own edge case).
4. The auto-executed action is the narrowest possible one: **notifying a human being**. It is not a
   production write, not a remediation, not a mutation of tenant state — it is the one action whose
   whole purpose is to put a human in the loop. Everything the room can actually *change* still
   passes the unmodified feature-007/009 approval gate.
5. Every grant, revocation, escalation, refusal and exhaustion is recorded — the first two through
   the global `AuditInterceptor` (R6), the last three as immutable timeline events (FR-009/FR-011/FR-014).

Absent the approval, the sweep must refuse and say so (FR-009), never fail open — which is the
posture `canSend`'s named-reason refusal already models (R7).
