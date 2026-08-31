# Phase 0 Research: Manual Declare Appends `incident.opened`

**Revised 2026-08-31 after the mandatory senior design review** (constitution v1.3.0) found the
first draft's chosen gate (`source === 'manual'`) and mechanism (a bare `tx.timelineEvent.create()`)
both defective. This revision keeps the original R1-R4 for the record, marks what changed, and
adds R5-R7 for the corrected design. No `NEEDS CLARIFICATION` markers remain in `spec.md`.

## R1 — Where does `create()`'s transaction boundary end, and can the new append live in it? (REVISED)

**Original decision (superseded)**: insert a bare `tx.timelineEvent.create()` row directly inside
`createIncident(tx)`.

**Why superseded**: the design review found this cannot satisfy the spec's own FR-004 (every read
surface shows `status: "open"`) or SC-003 (the metrics rollup picks it up). The denormalized
`Incident.status`/`severity`/`title` columns and the `IncidentMetrics.status` rollup column are
written ONLY by `IncidentsService.refreshProjections()` (`incidents.service.ts:874-893` in the
pre-review line numbering) — a private method that refolds the FULL timeline and writes both
projections in one pass. A bare insert never calls it, so `status` would still read `null` from
`POST .../incidents`, `GET .../incidents` (list), and `GET .../metrics` — only `GET .../state`
(which refolds live on every read) would show `"open"`. That is a NEW three-way inconsistency,
arguably worse than today's uniform `null`.

**Revised decision**: call the existing `appendEventInTx(tx, tenantId, incidentId, dto, actorType,
actorId)` (`incidents.service.ts:322-340`, wrapping the traced `appendEventInTxImpl`) from inside
`createIncident(tx)`, immediately after `tx.incident.create()` and `tx.incidentMetrics.create()`,
passing `{ type: 'incident.opened', expectedSeq: 0, payload: {} }`, `'human'`, `actor`. This is
the SAME append core every human/system timeline write already goes through
(`appendEvent`/`appendSystemEvent`), so it gets, for free: the existence check, the insert,
`number` auto-stamped into the payload (the existing `dto.type === 'incident.opened' ? {
...dto.payload, number: existing.number } : dto.payload` logic at what was line 361-364),
`refreshProjections()` (both denormalized columns AND the metrics rollup), and the outbox
`DomainEvent` enqueue (R6). `DbClient = PrismaClient | Prisma.TransactionClient`
(`libs/persistence/src/tenant/with-tenant.ts:4`), so the `tx: Prisma.TransactionClient` already in
scope inside `createIncident` is directly assignable — no type friction.

**New wrinkle this introduces, and its fix**: `createIncident(tx)` currently returns `created`,
the raw row object from `tx.incident.create(...)`, captured BEFORE the append/refold runs. If the
append happens inside the same closure, that in-memory object is stale — its `status` field is
still `null` even though the DB row was just updated by `refreshProjections`'s
`tx.incident.update(...)`. Fix: after the append call (only when the opt-in signal was set),
re-read the row (`tx.incident.findUnique({ where: { id: created.id } })`) and return that instead
of the stale `created` object, so `create()`'s existing `return this.toIncidentView(incident,
org.name)` serializes the actually-refreshed row. This is a small, mechanical addition inside
`createIncident`, not a change to `create()`'s own outer shape.

**Alternatives considered**: a bare insert (rejected, above); a bare insert plus a hand-rolled
call to `refreshProjections` only (rejected — reinvents part of `appendEventInTxImpl` while still
missing the outbox enqueue R6 requires, for no simplicity benefit over calling the existing
wrapper directly).

## R2 — Trigger-path seq dependency: is exclusion justified, and by what evidence? (REVISED)

**Decision (unchanged)**: exclude the trigger-ingest path from the new append.

**What was wrong in the original citation**: the first draft cited `opsgenie-link.spec.ts:630,641`
and `pagerduty-webhook.spec.ts:582` as tests that would break. Re-verified during review: both
build their own fake/mocked transaction (`fakeTx({ events: [...] })` /
`appendSystemEvent.mock.calls[...]`) and never call `IncidentsService.create()` at all — neither
would actually break. The conclusion (exclude the trigger path) was still correct, but for
different, real reasons:

**Actual load-bearing evidence** (confirmed directly against source during this revision):
- `apps/core-api/src/triggers/triggers.service.ts:483-499` — `TriggersService.ingest` hardcodes
  `expectedSeq: 0` for `incident.triggered` and `expectedSeq: 1` for `severity.proposed`,
  immediately after `create()` returns. Not a computed "next free seq" — a literal `0`/`1`.
- `apps/core-api/src/selfmon/selfmon.service.ts:332,344-349` — a SEPARATE `create()` caller the
  first draft never identified at all (see R5). Passes `source: 'trigger'` explicitly and
  hardcodes `expectedSeq: 0` for its own `incident.triggered`-equivalent append, same shape as
  the trigger-ingest path.
- `apps/core-api/src/incidents/incident-events.ts`'s `incident.triggered` fold case (feature 040's
  "additive repair") already defaults `status: state.status ?? 'open'` — i.e. this path is not
  actually broken by #2107's bug today, which is the substantive reason (not merely "seq safety")
  it's out of scope.
- `pagerduty.service.ts`/`github.service.ts` filtering `type = 'incident.triggered'` in raw SQL —
  confirmed present, relevant to why that event type's presence/position is load-bearing beyond
  just tests, though not itself a seq-shift risk.

**Real integration-test surface this path (and every path through the controller) actually has**
— corrected and expanded from the original research, which checked only unit specs: see R2b.

### R2b — The real integration-test surface (new; the original research missed this entirely)

The controller endpoint (`IncidentsController.create()`, i.e. `POST /o/:slug/incidents`) is what
FR-002 designates as the ONLY caller getting the new opt-in. Every existing integration test that
calls that endpoint and then appends its own next event at a hardcoded `expectedSeq: 0` will see
that append collide with the new `incident.opened` and get a 409 — UNLESS updated. Confirmed
directly (file:line, re-verified against live source, not taken from a prior pass):

- `apps/core-api/test/integration/incidents.integration-spec.ts` — creates at line ~30, appends
  `incident.opened` at `expectedSeq: 0` (~line 53), asserts the full event-seq array
  `[0, 1, 2]` and type array `['incident.opened', 'severity.changed', 'status.changed']` (~line
  77-82), and a timeline-length assertion of `3` (~line 112).
- `apps/core-api/test/integration/resilience.integration-spec.ts`
- `apps/core-api/test/integration/incidents-list.integration-spec.ts`
- `apps/core-api/test/integration/realtime-split.integration-spec.ts`
- `apps/core-api/test/integration/realtime.integration-spec.ts`
- `apps/core-api/test/integration/lifecycle-emails.integration-spec.ts`
- `apps/core-api/test/integration/incident-number.integration-spec.ts` — additionally asserts the
  user-appended `incident.opened`'s payload carries `number: 5`; must confirm this still holds
  once IT becomes the seq-1 event (the new synthetic seq-0 `incident.opened` from `create()`
  itself also carries `number`, per R1 — two `incident.opened` events on one timeline is
  unusual but not invalid; `applyEvent`'s case is a plain override so the later one wins, which is
  what today's assertion already needs to keep meaning "the real one, not the synthetic one").
- `apps/core-api/test/integration/incident-pagination.integration-spec.ts`
- `apps/core-api/test/integration/mcp-connector.integration-spec.ts`
- `apps/core-api/test/integration/metrics.integration-spec.ts`
- `apps/core-api/test/integration/incident-metrics-rebuild.integration-spec.ts`
- `apps/core-api/test/integration/incident-metrics-projection.integration-spec.ts`

**Decision**: this is real, mechanical, but non-trivial work (~13 files) and is called out
explicitly as its own task group (FR-008, `tasks.md`) rather than left to be discovered mid-
implementation, per the design review's finding. Each file needs: its first hardcoded
`expectedSeq` bumped by one, and any assertion on an exact seq array / type array / timeline
length extended by one leading `incident.opened` entry.

**Also confirmed unaffected** (no seq assumption found): `apps/core-api/src/demo/demo-
seed.service.spec.ts` never calls the real `POST /o/:slug/incidents` endpoint (it unit-tests
`DemoSeedService` with a mocked `IncidentsService`), so it is not part of this list — see R3/R5
instead for why `DemoSeedService` itself is excluded from the fix's behavior, not its tests.

## R3 — Does the demo-seed path (`DemoSeedService`) need to change? (CONFIRMED, minor citation fix)

**Decision (unchanged)**: exclude `DemoSeedService`'s calls from the new append's behavior.

**Evidence** (line numbers corrected from the original pass): the create+append pair lives in the
PRIVATE `seedDemoIncident()` method (`demo-seed.service.ts:84-99` — not `seedFirstRunDemo()`
itself, which calls it at `demo-seed.service.ts:33`; `startDemo()` also reaches it, at `:61`).
`create()` at `:86`, then `appendEvent(..., { type: 'demo.marked', expectedSeq: 0, ... })` at
`:87-96` — a **hardcoded** `expectedSeq: 0`, asserted verbatim by
`demo-seed.service.spec.ts:66-75`. Since `DemoSeedService` does not set the new opt-in signal
(R5's FR-002), this is unaffected by construction — no behavior or test change needed here, unlike
R2b's controller-path tests.

## R4 — Existing test coverage baseline (unchanged, confirmed)

No `incidents.service.spec.ts` unit file exists — `IncidentsService` is exercised through
integration tests. `apps/core-api/test/integration/incidents.integration-spec.ts` is the primary
extension point for the new manual-declare assertions (FR-009a). `libs/org-metrics/test/
rollup.spec.ts`/`metrics.spec.ts` are pure-function tests of the fold logic ALONE — confirmed
during review that this is not sufficient evidence for SC-003, since the actual bug is upstream of
the fold (whether `IncidentMetrics.status` ever gets written), so SC-003's real test target is the
`GET /o/:slug/metrics` integration path (R2b's list), not `rollup.spec.ts`.

## R5 — A fifth `create()` caller the original research missed entirely (NEW)

**Finding** (senior design review): `IncidentsService.seedDemoIncidents()`
(`incidents.service.ts:607-624`) — the org-dashboard's bulk demo-incident seeder (feature 019c,
distinct from `DemoSeedService`'s first-run single-incident seed; gated behind
`config.seedDemoIncidents`/`SEED_DEMO_INCIDENTS`, called from
`apps/core-api/src/onboarding/onboarding.controller.ts:45-51`) — calls `this.create(slug,
actorUserId)` with **no `source` argument** (defaults to `'manual'`, per `create()`'s own
signature), then appends each demo incident's own fully-scripted timeline starting at `seq = 0`,
where `demos[i].events[0]` is ITSELF a real `{ type: 'incident.opened', payload: { title, status:
'open', severity } }` (`libs/simulation/src/demo-incidents.ts:32,42,50`).

**Why this matters**: the first draft's design (gate on `source === 'manual'`) would have made
`create()` insert its own synthetic, empty-payload `incident.opened` at seq 0 for this caller too
— colliding with the demo incident's own scripted `incident.opened` at the SAME seq. The resulting
`ConflictException` is caught and swallowed by `seedDemoIncidents()`'s own per-incident `try/catch`
(`:619-622`, `this.logger.warn(...)`), so the failure would not surface as a test failure or a
loud error — it would silently degrade every demo-seeded org's dashboard to incidents missing
their title, story, and severity, discoverable only by a human noticing.

**Resolution**: this is exactly why FR-001/FR-002 redesign the gate to an explicit opt-in signal
that ONLY `IncidentsController.create()` sets, rather than anything keyed on `source`.
`seedDemoIncidents()` needs zero code change — it simply never sets the new signal, so `create()`
behaves for it exactly as it does today. A new regression test (FR-009b) exercises this path
directly to make the guarantee explicit rather than implicit.

## R6 — Should the new event reach the transactional outbox like every other append? (NEW, resolved by R1)

**Decision**: yes, automatically, as a consequence of R1's revised mechanism. The original
research (bare insert) dismissed this ("an event being appended to a fresh, empty-of-listeners
incident") without weighing that the outbox is this codebase's durable integration seam
(`OutboxService.enqueue`, fanned out to `landfall.events.*.incident.*` for
`IncidentAnalyticsListener` and any other subscriber), not merely a live-listener optimization —
Principle IV's audit/provenance intent. By reusing `appendEventInTx` (R1), `incident.opened`
enqueues a `DomainEvent` exactly like every other timeline append, closing this gap without any
separate implementation work.

## R7 — Net effect on `IncidentsService.create()`'s resolved-email docblock claim (NEW, informational)

`incidents.service.ts`'s resolved-notification code path (`appendEventInTxImpl`, the
`humanActorIds` collection for the resolved-transition email) has a docblock elsewhere in the file
asserting the incident creator becomes a timeline "participant by construction" via their
`incident.opened` event. That claim is currently FALSE for every manually-declared incident today
(zero events, so no participant until someone chats). This feature makes that pre-existing
docblock claim true as a side effect, for the one path it changes. Not a requirement of this spec,
but worth noting for whoever next touches that code — not itself a needed fix.
