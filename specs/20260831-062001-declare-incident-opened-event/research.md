# Phase 0 Research: Manual Declare Appends `incident.opened`

No `NEEDS CLARIFICATION` markers were left in `spec.md` — the two design questions that came up
while writing it were resolved against live source rather than deferred, and are recorded here
with the evidence.

## R1 — Where does `create()`'s transaction boundary actually end, and can the new append live in it?

**Decision**: Append `incident.opened` inside `createIncident(tx)` in
`apps/core-api/src/incidents/incidents.service.ts:184-212`, immediately after the
`IncidentMetrics` row is created and before the closure returns, gated on `source === 'manual'`
(see R3 for why `demo` is excluded alongside `trigger`, revising this research's original,
too-broad assumption).

**Rationale**: `create()` already distinguishes "caller supplied its own transaction" (`tx`
parameter) from "open one via `withTenant`" — both paths funnel through the same
`createIncident` closure (line 219-221: `tx ? await createIncident(tx) : await
withTenant(this.prisma, tenantId, createIncident)`). Appending inside that closure means the
event, the incident row, and the metrics row all commit or roll back together, satisfying FR-002
without adding a second transaction or a post-commit compensating write. The append needs the
already-created `created.id`/`created.number`, both available in scope at that point.

**Alternatives considered**:
- *Append after `create()` returns, from the call site (`DeclareIncidentButton`'s controller
  action / `IncidentsController.create()`)*: rejected — this is exactly the shape of bug the issue
  reports (`LiveIncident.tsx`'s onboarding composer already does this ad hoc, and it's not the
  primary path). A second, non-transactional call reintroduces the "row committed, event append
  fails" partial-failure window FR-002 exists to close.
- *Append via a separate `appendEvent()`/`appendEventInTx()` call right after `createIncident(tx)`
  returns, still inside `create()`*: viable, but `appendEventInTx` does more than this needs
  (existence re-check, full `refreshProjections`, outbox enqueue, realtime push) for an event being
  appended to a fresh, empty-of-listeners incident inside the same transaction that just created
  it. A direct `tx.timelineEvent.create()` matching the pattern already used in
  `appendEventInTxImpl` (line 366-376) is simpler and keeps the surface area of the change to the
  `create()` method itself. Revisit only if a reviewer/implementer finds a concrete reason the
  refold/outbox side effects are actually needed at creation time (none identified in this
  research).

## R2 — Does excluding `source: 'trigger'` actually protect what it claims to?

**Decision**: Confirmed — exclude `source: 'trigger'` from the new append entirely (FR-003).

**Evidence** (read against live source, not assumed):
- `apps/core-api/src/triggers/triggers.service.ts:58-59`: `TriggersService.ingest`'s own docblock
  states it "appends `incident.triggered` (the first timeline event, FR-002) and
  `severity.proposed` (FR-003)" — i.e. feature 002's own numbering already treats
  `incident.triggered` as seq 0 by contract, not by accident.
- `apps/core-api/src/triggers/opsgenie-link.spec.ts:630,641`: asserts
  `appendSystemEvent.mock.calls[0][2].expectedSeq).toBe(2)` after two prior events — a test that
  would break (off-by-one) if `create()` silently inserted an event before the trigger path's own
  first append.
- `apps/core-api/src/triggers/pagerduty-webhook.spec.ts:582`: `expect(dto.expectedSeq).toBe(5)` —
  same class of hardcoded-seq dependency.
- `apps/core-api/src/triggers/pagerduty.service.ts:188` and `github.service.ts:123`: raw SQL
  filtering `type = 'incident.triggered'` to look up an incident by external alert id — unaffected
  by seq shifting per se, but confirms `incident.triggered` is load-bearing identification, not
  cosmetic.
- `apps/core-api/src/incidents/incident-events.ts:227-246`: feature 040's own "additive repair"
  comment explicitly documents that the trigger path already gets `status: state.status ?? 'open'`
  folded from `incident.triggered` alone — i.e. the trigger path does not have the bug #2107
  describes. Confirmed independently by reading `libs/org-metrics/src/metrics.ts:56-57`, whose
  fold only reads `incident.opened`/`status.changed`, but the read-model refresh path
  (`incident-events.ts`) is what actually backs the persisted `Incident.status` column the
  dashboard reads, and that column already gets `'open'` for trigger-created incidents via the
  `incident.triggered` case.

**Alternatives considered**:
- *Append `incident.opened` before the trigger path's own events, shifting them to seq 1/2, and
  update every seq-dependent test*: rejected — touches well-tested, unrelated code for a path that
  is not broken, purely to make the fix "more uniform." Higher risk, zero user-facing benefit; the
  spec's Edge Cases section records this reasoning for anyone revisiting it.

## R3 — Does the demo-seed path (`source: 'demo'`) tolerate the shift from seq 0 to seq 1?

**Decision (revised)**: NO — exclude `source: 'demo'` from the new append too. This research's
first pass checked only the *fold* (`applyEvent`'s `demo.marked` case) and concluded there was no
seq dependency; that was an incomplete check. The actual seq dependency is in the *caller*, not
the fold.

**Evidence**: `apps/core-api/src/demo/demo-seed.service.ts:86-92` —
`DemoSeedService.seedFirstRunDemo()` calls `this.incidents.create(slug, actorUserId, undefined,
'demo')` and then immediately `this.incidents.appendEvent(slug, incident.id, { type:
'demo.marked', expectedSeq: 0, payload: {...} }, actorUserId)` — a **hardcoded** `expectedSeq: 0`,
not a computed "next free seq." `demo-seed.service.spec.ts:66-75` asserts this exact call
verbatim (`expect(appendEvent).toHaveBeenCalledWith(..., expect.objectContaining({ type:
'demo.marked', expectedSeq: 0, ... }), ...)`). If `create()` appended `incident.opened` at seq 0
for `source: 'demo'`, this hardcoded seq-0 append would collide with an already-taken seq — Prisma
raises P2002, `appendEventInTxImpl` translates that to a 409, and demo seeding (a first-run,
user-facing onboarding flow) would fail outright on every org. `applyEvent`'s own fold (checked in
the original pass) was never the risk; the caller's assumption about the timeline being empty at
that point was.

**Revised scope**: `source: 'demo'` is excluded from FR-001, same as `source: 'trigger'`, but for
a different, caller-side reason. Including it would require also changing
`DemoSeedService`'s hardcoded `expectedSeq: 0` to `1` (and updating its test) — a real, viable
follow-on fix, but a second service's tested behavior that issue #2107 never named. Left as a
recorded, not silently dropped, out-of-scope gap (see spec's Assumptions).

## R4 — Existing test coverage baseline

Confirmed against live source (no `incidents.service.spec.ts` unit file exists today —
`IncidentsService` is exercised through integration tests instead):

- `apps/core-api/test/integration/incidents.integration-spec.ts` — the primary extension point for
  FR-008's new assertions. Already covers append/state-fold behavior (`describe('incidents (US7)
  integration', ...)`); does not yet assert anything about a freshly-created incident's `status`
  before any event is appended — this is the gap FR-008 closes. New cases: (a) `POST
  /o/:slug/incidents` → immediately read state → `status === 'open'`, `severity === null`; (b) a
  regression case confirming a `source: 'trigger'`-created incident (via whatever existing
  trigger-ingest test helper creates one) still has `incident.triggered` at seq 0, unchanged.
- `libs/org-metrics/test/rollup.spec.ts` / `metrics.spec.ts` — extension point for SC-003:
  add a case with only an `incident.opened` event (no `status.changed`) and assert it lands in
  `byStatus.open`, not silently dropped.
- `apps/core-api/src/demo/demo-seed.service.spec.ts` — checked for existing seq-order assertions on
  `demo.marked`; found one (`expectedSeq: 0`, hardcoded), which is exactly R3's revised finding
  that ruled `source: 'demo'` out of this feature's scope.
