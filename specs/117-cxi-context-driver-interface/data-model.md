# Phase 1 Data Model: CXI Context Driver Interface (CXI-1)

## The `ContextDriver` interface (`libs/cxi/src/driver.ts`)

Pure TypeScript, no NestJS/Prisma/Redis import — matches `libs/context-frame`'s existing purity discipline.

```ts
export interface ContextScope {
  readonly tenantId: string;
  readonly incidentId: string;
}

export interface DriverEvent {
  readonly seq?: number;              // absent when not yet assigned (a value being appended)
  readonly type: string;
  readonly actorType?: 'human' | 'system';
  readonly actorId?: string;
  readonly occurredAt?: string;       // ISO 8601
  readonly payload: Record<string, unknown>;
}

export interface AppendResult {
  readonly seq: number;
  readonly version: number;           // == seq (data-model note below)
}

export interface HeadResult {
  readonly seq: number;               // -1 when the incident has no durable events yet
  readonly version: number;
  readonly freshnessMs: number;       // now - last event's occurredAt; 0 when there are no events
}

export interface PresenceRecord {
  readonly humanActorId: string;
  readonly agentInstanceId: string;
  readonly displayName: string;
  readonly kind: 'member' | 'guest' | 'agent';
  readonly edgeAgentLabel?: string;
  readonly doing?: string;
  readonly lastActiveMs: number;
}

export interface DriverCapabilities {
  readonly logConditionalAppend: boolean;  // expectedSeq optimistic-concurrency support
  readonly presence: boolean;
  readonly nativeTenantIsolation: boolean; // false ⇒ app-level ContextScope check is load-bearing
}

export interface ContextDriver {
  readonly name: string; // 'postgres' | 'memory' — identifies which driver a Probe/log line came from

  capabilities(): DriverCapabilities;

  /**
   * Record a new durable event. `idempotencyKey` REQUIRED (FR-004) — a repeat
   * call with the same key against the same scope returns the ORIGINAL
   * {seq, version}, never a second row. `expectedSeq`, when supplied, is
   * optimistic concurrency: a driver declaring `logConditionalAppend` MUST
   * reject a stale expectedSeq distinguishably from a fresh append (research.md
   * R3's conformance test asserts this).
   */
  append(scope: ContextScope, event: DriverEvent, idempotencyKey: string, expectedSeq?: number): Promise<AppendResult>;

  /** Full timeline, or only what's newer than `sinceSeq` — STRICTLY INCREASING
   * seq order, never type-filtered (research.md R1: Read spans the whole
   * incident, not just the events this driver's own Append wrote). NOT
   * necessarily dense from zero: for a driver where other write paths ALSO
   * produce events in this scope (the Postgres driver — every other domain's
   * `IncidentsService.appendEvent()` calls land in the same timeline), a gap
   * between two of THIS driver's own appended seqs is expected and correct,
   * not a bug (research.md R1/R6). Throws a NotFound-shaped error for a scope
   * whose incidentId does not exist under that tenantId — this covers BOTH
   * "genuinely unknown" and "belongs to a different tenant" identically
   * (research.md R9; SC-004's refusal + FR-013's "preserve the existing 404"
   * are the same mechanism, not two). */
  read(scope: ContextScope, opts?: { sinceSeq?: number }): Promise<DriverEvent[]>;

  /** How current the durable log is — version/freshness only, never touched by
   * a presence write (FR-006). Same NotFound behavior as `read()` for an
   * unknown/cross-tenant scope. `seq`/`version` never decrease for a given
   * scope across calls, but are NOT promised to equal "how many events THIS
   * driver's own append() has produced" — see `read()`'s note above. */
  head(scope: ContextScope): Promise<HeadResult>;

  /** Best-effort; MUST NOT throw on a transient store failure — see
   * research.md R4 / 116's own "fail-as-miss, never fail-closed" precedent. */
  setPresence(scope: ContextScope, record: PresenceRecord, ttlMs: number): Promise<void>;
  listPresence(scope: ContextScope): Promise<PresenceRecord[]>;
}
```

### Field notes

- **`version` == `seq` at the DRIVER level**: unchanged from feature 116's own decision (`room-state.port.ts`'s header comment) — a second counter that must always agree with `seq` would be a second, competing source of truth for no benefit. `AppendResult.version` and `HeadResult.version` both equal the corresponding `seq`; the field exists on the interface (not simply reusing `seq` everywhere) purely so a FUTURE driver whose native versioning genuinely differs from its seq (a real CXI-2/3 concern) has somewhere to report that without changing the interface shape — CXI-1 ships zero such driver. **This is NOT the same as `ContextFrame.version`** — see "The `readFrame`/`readDelta` mapping" below; a naive pass-through would silently shift an already-shipped, already-CLI-consumed field by one (research.md R10).
- **`DriverEvent.seq` optional on input, required on output**: an event handed to `append()` has no `seq` yet (the driver assigns it); every event returned by `read()` has one.
- **`idempotencyKey` is a plain string, generated server-side** (see research.md R3) — this feature does not thread a client-supplied key from `external/landfall-cli` through the HTTP layer; `EdgeService` generates one per logical operation and reuses it across its own internal seq-conflict retries. Its real production value is limited to that (a genuine end-to-end client retry is NOT deduplicated by this feature) — stated plainly in `plan.md`'s Summary, not only here.

### The `readFrame`/`readDelta` mapping (research.md R10 — corrects an earlier draft of this document)

`RoomStateService.readFrame()`/`readDelta()` do NOT pass `head()`'s `version`/`seq` straight through to `ContextFrame`/`FrameDelta`. Feature 116's already-shipped convention (confirmed in `room-state.port.ts`, unchanged by this feature) is:

```ts
const head = await driver.head(scope);
// ContextFrame:
frame.version = head.seq + 1;   // NOT head.version directly
frame.asOfSeq = head.seq;
frame.freshnessMs = head.freshnessMs;
// FrameDelta (readDelta):
delta.toVersion = <the highest seq among the events actually being returned>; // unchanged — computed from the visible/filtered event list, not from head() directly
```

## `ContextAppendIdempotency` (new Prisma model, one migration)

```prisma
/// Append-idempotency mapping for the CXI Postgres driver (feature 117, FR-004).
/// A dedup index only — never a source of truth for incident content, which
/// stays `TimelineEvent`. Tenant-scoped, RLS-protected, mirroring
/// `voice_recordings`'/`org_memory_events`'s existing shape (both new small
/// tables rather than widening a table every domain shares). `tenantId`/
/// `incidentId` are PLAIN scalar columns with no Prisma `@relation` — the
/// same choice `voice_recordings` already made for `incident_id` (confirmed
/// by reading `schema.prisma`, not assumed), which avoids adding a back-
/// relation field to `Organization`/`Incident` for a table only this
/// feature's driver ever queries. The real FK constraints are added via raw
/// SQL in the migration itself (Prisma's standard pattern for a scalar
/// column backed by a DB-level FK it doesn't model as a relation).
model ContextAppendIdempotency {
  id             String   @id @default(uuid(7)) @db.Uuid
  tenantId       String   @map("tenant_id") @db.Uuid
  incidentId     String   @map("incident_id") @db.Uuid
  idempotencyKey String   @map("idempotency_key")
  seq            BigInt
  createdAt      DateTime @default(now()) @map("created_at") @db.Timestamptz(6)

  @@unique([incidentId, idempotencyKey])
  @@index([tenantId])
  @@map("context_append_idempotency")
}
```

Migration SQL adds, after the `CREATE TABLE`: `ALTER TABLE context_append_idempotency ADD CONSTRAINT context_append_idempotency_tenant_fk FOREIGN KEY (tenant_id) REFERENCES organizations(id)`, and the same for `incident_id REFERENCES incidents(id)`. `FORCE ROW LEVEL SECURITY` applied in the same migration, same policy shape as `voice_recordings`/`org_memory_events`/`integration_configs` (tenant-scoped `landfall_app` role, `tenant_id = current_setting('app.tenant_id')::uuid`) — every raw SQL statement in `PostgresContextDriver.append()` runs INSIDE `withTenant`'s transaction (never a bare `prisma.$executeRaw` outside it), so RLS is always enforced, not merely assumed (research.md R9's own point: a raw statement outside `withTenant` under the least-privilege `landfall_app` role silently matches zero rows, which here would mean "always miss the idempotency check, always double-insert" — the exact class of bug `org-by-tenant-id.ts`'s own header comment warns about).

**Write order inside `PostgresContextDriver.append()`** — corrected by review (research.md R3 has the full incident-and-fix narrative; restated here as the final design):

1. Inside ONE `withTenant(prisma, scope.tenantId, ...)` transaction: `SELECT pg_advisory_xact_lock(hashtextextended(incident_id || idempotency_key, 0))` — serializes every call sharing this `(incidentId, idempotencyKey)`; released automatically on commit/rollback.
2. `SELECT seq FROM context_append_idempotency WHERE incident_id = $1 AND idempotency_key = $2` — a hit (now guaranteed to be visible if a prior call already committed one, because the lock ordered the two) returns `{seq, version: seq}` immediately, no further writes.
3. On miss: `IncidentsService.appendEventInTx(tx, ...)` (research.md R2's new tx-scoped core) — today's existing `nextSeq()` (`_max(seq)` aggregate) + insert + retry-on-`ConflictException`, now running inside THIS transaction rather than its own.
4. `INSERT INTO context_append_idempotency (...) ON CONFLICT (incident_id, idempotency_key) DO UPDATE SET idempotency_key = EXCLUDED.idempotency_key RETURNING seq` — unreachable in the conflicting case in practice (the lock already prevented a second transaction from reaching this point before the first committed), kept as defense-in-depth using the ONE correct idiom for "return the existing row in one statement under any isolation level" (`DO NOTHING` + a separate re-read is NOT used — it can return nothing under `REPEATABLE READ`, research.md R3).
5. Commit. Realtime fan-out (already inside `appendEventInTx`'s caller contract — see R2) runs AFTER commit, matching `IncidentsService.appendEvent()`'s existing post-commit-effects ordering today.

## `libs/cxi`'s exported surface (`index.ts`)

```ts
export type { ContextScope, DriverEvent, AppendResult, HeadResult, PresenceRecord, DriverCapabilities, ContextDriver } from './driver';
export { InMemoryContextDriver } from './in-memory-driver';
export { runContextDriverConformance } from '../conformance/conformance-suite';
```

## What does NOT change

- `@landfall/context-frame`'s own types (`ContextFrame`, `FrameEvent`, `FrameDelta`, `FrameSearchHit`) — `RoomStateService` still assembles these the same way, just sourcing raw events from `ContextDriver.read()` instead of `IncidentsService.getTimeline()` directly, and presence from `ContextDriver.listPresence()` instead of raw `ioredis` calls.
- `contracts/edge-context-api.md` (116's HTTP contract: `GET .../context/frame|delta|search`) — byte-identical; this feature is entirely below that boundary.
- `TimelineEvent`'s own schema, every other domain's write path (findings via other modules, remediation, vetting, artifacts, scribe) — all still call `IncidentsService.appendEvent()`/`getTimeline()` exactly as today, unaware this feature exists.
- `apps/web`, `external/landfall-cli` — zero changes in either.

## What DOES change outside `apps/core-api/src/edge/` (corrects an earlier draft, which claimed zero — research.md R2)

- `IncidentsService` (`apps/core-api/src/incidents/incidents.service.ts`) gains two new INTERNAL, tenantId-keyed, transaction-scoped methods — `appendEventInTx`/`appendSystemEventInTx` and `getTimelineByTenant` — that its existing public, slug-based `appendEvent`/`appendSystemEvent`/`getTimeline` become thin wrappers over. Every existing caller of the public methods (there are many, across every domain) is unaffected — same signature, same behavior, same tests, unmodified. Only `PostgresContextDriver` calls the new tenantId-keyed cores directly.
- Three existing unit/structural specs are updated (not left byte-identical), each because they assert on the pre-refactor internal shape rather than an external contract — enumerated in `plan.md`'s Project Structure: `room-state-exclusivity.structural.spec.ts` (re-points its "only file X may touch `presence:` keys" guard at the new driver file, preserving the ONE-OWNER property, not weakening it), `room-state.port.spec.ts` (constructor gains the injected `ContextDriver`), `edge.service.spec.ts` (asserts against the driver call instead of `roomState.setPresence` directly).
