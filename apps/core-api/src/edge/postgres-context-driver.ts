// postgres-context-driver.ts — the CXI-1 reference driver (feature 117):
// ContextDriver implemented on today's Postgres/Redis stack, extracted from
// room-state.port.ts's presence code and edge.service.ts's former
// append()/nextSeq() pair, now made genuinely retry-safe (research.md R3).
//
// append(): serializes concurrent SAME-key calls with a per-(incident,key)
// Postgres advisory lock held for the whole check-then-write operation
// (the SAME pg_advisory_xact_lock pattern join-before-create.resolver.ts's
// withDeclarationLocks and selfmon.service.ts's alarm-key lock already use,
// and the fix spec 112's own review caught a check-then-act race with) —
// closes a real race an earlier draft of this design had (research.md R3's
// own incident-and-fix narrative). A DIFFERENT idempotency key racing for the
// SAME seq is a separate failure mode (two distinct logical writes, not a
// retry) and is handled by the existing seq-conflict retry loop, now living
// here instead of in EdgeService.
import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { Prisma, PrismaService, withTenant } from '@landfall/persistence';
import { REDIS_CLIENT } from '@landfall/kv';
import {
  ContextDriverConflictError,
  ContextDriverNotFoundError,
  type ContextDriver,
  type ContextScope,
  type DriverCapabilities,
  type DriverEvent,
  type AppendResult,
  type HeadResult,
  type PresenceRecord,
} from '@landfall/cxi';
import { IncidentsService } from '../incidents/incidents.service';
import { RealtimePublisher } from '../realtime/realtime.publisher';
import { errorMessage } from '../common/error-message';

const presenceKey = (tenantId: string, incidentId: string): string => `presence:${tenantId}:${incidentId}`;

/** What's actually stored per Redis hash field — the caller's `PresenceRecord`
 * plus the real expiry deadline `setPresence`'s `ttlMs` established, so
 * `listPresence` can filter it out on time (see `setPresence`'s own doc). */
interface StoredPresence {
  record: PresenceRecord;
  expiresAtMs: number;
}
const presenceField = (humanActorId: string, agentInstanceId: string): string => `${humanActorId}::${agentInstanceId}`;

/** Max attempts at the outer seq-conflict retry loop — same bound
 * `EdgeService.append()` used before this feature (6). */
const MAX_APPEND_ATTEMPTS = 6;

function toDriverEvent(e: { seq?: number | bigint; type?: string; actorType?: string; actorId?: string; occurredAt?: Date | string; payload?: unknown }): DriverEvent {
  return {
    seq: e.seq === undefined || e.seq === null ? undefined : Number(e.seq),
    type: e.type ?? '',
    actorType: e.actorType === 'human' || e.actorType === 'system' ? e.actorType : undefined,
    actorId: e.actorId,
    occurredAt: e.occurredAt ? (typeof e.occurredAt === 'string' ? e.occurredAt : e.occurredAt.toISOString()) : undefined,
    payload: (e.payload ?? {}) as Record<string, unknown>,
  };
}

@Injectable()
export class PostgresContextDriver implements ContextDriver {
  readonly name = 'postgres';
  private readonly logger = new Logger(PostgresContextDriver.name);

  constructor(
    @Inject(REDIS_CLIENT) private readonly client: Redis | null,
    private readonly prisma: PrismaService,
    private readonly incidents: IncidentsService,
    private readonly realtime: RealtimePublisher,
  ) {}

  capabilities(): DriverCapabilities {
    return { logConditionalAppend: true, presence: true, nativeTenantIsolation: true };
  }

  // ---- presence — near-verbatim extraction of room-state.port.ts's Redis code (research.md R4) ----

  /**
   * The process's shared `REDIS_CLIENT` (pluggable-core T045). The RAW client
   * rather than the `KeyValueStore` port because presence is a Redis HASH —
   * one field per (human, agent) pair, written concurrently by every
   * heartbeat — and the port has no hash operations; a get/modify/set of one
   * JSON blob would lose concurrent heartbeats. `KV_STORE=memory` provides no
   * client: presence then fails closed here, naming the selector, and the two
   * best-effort callers below degrade exactly as they do on a Redis outage.
   */
  private get redis(): Redis {
    if (!this.client) {
      throw new Error('edge presence needs the shared Redis client, but KV_STORE=memory provides none');
    }
    return this.client;
  }

  /**
   * Per-record TTL is real, not advisory (contracts/cxi-driver-interface.md:
   * "MUST NOT appear in a listPresence() call made sufficiently after ttlMs
   * has elapsed" — caught by the conformance suite when an earlier draft of
   * this method only set a coarse HASH-level Redis EXPIRE, which cannot
   * honor a per-call ttlMs shorter than whatever some OTHER record in the
   * same hash already requested). The expiry is embedded in the stored JSON
   * and enforced by `listPresence` filtering it out — the SAME pattern
   * `InMemoryContextDriver` already uses, so both drivers agree on what "TTL
   * expiry" means. The hash-level Redis EXPIRE below is a generous backstop
   * only (an abandoned incident's presence data does not live forever), NOT
   * the mechanism that makes any individual record disappear on time.
   */
  async setPresence(scope: ContextScope, record: PresenceRecord, ttlMs: number): Promise<void> {
    try {
      const stored: StoredPresence = { record, expiresAtMs: Date.now() + ttlMs };
      await this.redis.hset(presenceKey(scope.tenantId, scope.incidentId), presenceField(record.humanActorId, record.agentInstanceId), JSON.stringify(stored));
      await this.redis.expire(presenceKey(scope.tenantId, scope.incidentId), Math.max(24 * 60 * 60, Math.ceil(ttlMs / 1000)));
    } catch (e) {
      this.logger.warn(`presence write failed for ${scope.incidentId}: ${errorMessage(e)}`);
    }
  }

  async listPresence(scope: ContextScope): Promise<PresenceRecord[]> {
    let raw: Record<string, string>;
    try {
      raw = await this.redis.hgetall(presenceKey(scope.tenantId, scope.incidentId));
    } catch (e) {
      this.logger.warn(`presence read failed for ${scope.incidentId}, treating as unknown: ${errorMessage(e)}`);
      return [];
    }
    const now = Date.now();
    const out: PresenceRecord[] = [];
    for (const json of Object.values(raw)) {
      try {
        const stored = JSON.parse(json) as StoredPresence;
        if (stored.expiresAtMs > now) out.push(stored.record);
      } catch {
        // a corrupt entry must not fail the read; skip it, it self-heals on
        // the next heartbeat write.
      }
    }
    return out;
  }

  // ---- durable reads ----

  /**
   * A SECOND, storage-implementation-independent isolation check (FR-011/
   * FR-012, spec.md Assumptions: "this feature adds a second... check rather
   * than replacing the existing one") — an EXPLICIT `tenantId` filter in the
   * SQL WHERE clause itself, never relying solely on RLS session-variable
   * scoping. `getTimelineByTenant`/`appendEventInTx` already run inside
   * `withTenant`, which is correct and sufficient in production (real RLS,
   * `landfall_app`); this exists because it is NOT sufficient to prove in
   * THIS repo's own Testcontainers integration harness, which connects as
   * the Postgres superuser and therefore bypasses RLS entirely regardless of
   * `FORCE ROW LEVEL SECURITY` — the SAME known, already-documented
   * limitation feature 043's plan.md records ("RLS is inert on dev...the
   * adversarial battery runs with RLS explicitly disabled"). Caught live by
   * this feature's own conformance suite, not assumed: an earlier draft
   * relied on RLS alone and a cross-tenant `read()` in the test harness
   * returned real data instead of refusing.
   */
  private async verifyScope(scope: ContextScope): Promise<void> {
    const match = await withTenant(this.prisma, scope.tenantId, (tx) =>
      tx.incident.findFirst({ where: { id: scope.incidentId, tenantId: scope.tenantId }, select: { id: true } }),
    );
    if (!match) throw new ContextDriverNotFoundError(scope);
  }

  async read(scope: ContextScope, opts?: { sinceSeq?: number; types?: readonly string[] }): Promise<DriverEvent[]> {
    await this.verifyScope(scope);
    let rows: Awaited<ReturnType<IncidentsService['getTimelineByTenant']>>;
    try {
      // types pushed down as a WHERE clause (research.md R13) — an
      // optimization only, never a behavior change: identical to filtering
      // the unfiltered result client-side, just cheaper.
      rows = await this.incidents.getTimelineByTenant(scope.tenantId, scope.incidentId, undefined, opts?.types);
    } catch (e) {
      // getTimelineByTenant throws NotFoundException for an unknown/cross-
      // tenant incidentId (assertIncidentExists, inside withTenant/RLS) —
      // translate to the driver's own error type (research.md R9). Any OTHER
      // error (a genuine DB failure) propagates as-is, never mis-labeled.
      if (isNotFoundError(e)) throw new ContextDriverNotFoundError(scope);
      throw e;
    }
    const events = rows.map(toDriverEvent);
    if (typeof opts?.sinceSeq !== 'number') return events;
    return events.filter((e) => typeof e.seq === 'number' && e.seq > opts.sinceSeq!);
  }

  async head(scope: ContextScope): Promise<HeadResult> {
    const events = await this.read(scope); // reuses read()'s NotFound translation
    if (!events.length) return { seq: -1, version: -1, freshnessMs: 0 };
    const last = events[events.length - 1];
    const occurredMs = last.occurredAt ? Date.parse(last.occurredAt) : NaN;
    const freshnessMs = Number.isFinite(occurredMs) ? Math.max(0, Date.now() - occurredMs) : 0;
    return { seq: last.seq ?? -1, version: last.seq ?? -1, freshnessMs };
  }

  // ---- durable append (research.md R3) ----

  /**
   * Named limitation (Fable review, research.md R13), not a bug in THIS
   * feature's own caller: `appendEventInTx`'s other post-commit effects —
   * `resolvedNotice` (the incident-resolved email, only ever produced for a
   * `status.changed` event) and the `chat.message` displayName stamp (only
   * ever applied by `appendEvent`'s own wrapper, never by `appendEventInTx`
   * directly) — are silently NOT reproduced here. Harmless today because
   * this driver is wired only from `EdgeService`, whose own append() only
   * ever sends `edge.*` types (R1/R11) — never `status.changed` or
   * `chat.message`. A FUTURE caller appending either type through this
   * "generic-looking" contract would silently lose both effects; this is
   * recorded here rather than guarded in code, because a hardcoded
   * `edge.*`-prefix check inside a driver that is meant to be storage-
   * agnostic would be the wrong layer to own EdgeService's own event
   * vocabulary — the guard belongs at the call site if a future feature
   * ever adds one.
   */
  async append(scope: ContextScope, event: DriverEvent, idempotencyKey: string, expectedSeq?: number): Promise<AppendResult> {
    for (let attempt = 0; attempt < MAX_APPEND_ATTEMPTS; attempt += 1) {
      try {
        return await this.attemptAppend(scope, event, idempotencyKey, expectedSeq);
      } catch (e) {
        if (e instanceof SeqConflict) continue; // a DIFFERENT idempotency key raced for the same seq — retry with a fresh one
        throw e;
      }
    }
    throw new ContextDriverConflictError(scope, expectedSeq ?? -1);
  }

  /** One transaction: advisory-lock the (incidentId, idempotencyKey) pair,
   * check the idempotency table, and on a miss insert BOTH the timeline row
   * (via IncidentsService.appendEventInTx — the SAME transaction, not a
   * second independent one, research.md R2) and the idempotency mapping.
   * Throws `SeqConflict` (internal, caught by the retry loop above) on a
   * genuine seq collision from a DIFFERENT concurrent append. */
  private async attemptAppend(scope: ContextScope, event: DriverEvent, idempotencyKey: string, expectedSeq?: number): Promise<AppendResult> {
    let outcome: { seq: number; version: number; isReplay: boolean; published?: Awaited<ReturnType<IncidentsService['appendEventInTx']>>['event'] };
    try {
      outcome = await withTenant(this.prisma, scope.tenantId, async (tx) => {
        // The same explicit, RLS-independent scope check `read()` runs via
        // `verifyScope` — inlined here (same transaction) rather than a
        // second round trip, since append already opens one.
        const inScope = await tx.incident.findFirst({ where: { id: scope.incidentId, tenantId: scope.tenantId }, select: { id: true } });
        if (!inScope) throw new ContextDriverNotFoundError(scope);

        // Transaction-scoped — released automatically on commit/rollback, so
        // a second call sharing this key only proceeds once the first's row
        // (if any) is already committed and visible to the SELECT below.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${scope.incidentId} || ${idempotencyKey}, 0))`;

        const existing = await tx.contextAppendIdempotency.findUnique({
          where: { incidentId_idempotencyKey: { incidentId: scope.incidentId, idempotencyKey } },
        });
        if (existing) {
          const seq = Number(existing.seq);
          // A REPLAY — nothing new was written, so nothing new is published
          // (research.md's own "idempotent replay returns the ORIGINAL
          // result" contract; publishing again would be a duplicate
          // realtime broadcast for an event the room already saw).
          return { seq, version: seq, isReplay: true };
        }

        const nextSeqRow = await tx.timelineEvent.aggregate({ where: { incidentId: scope.incidentId }, _max: { seq: true } });
        const nextSeq = nextSeqRow._max.seq === null || nextSeqRow._max.seq === undefined ? 0 : Number(nextSeqRow._max.seq) + 1;
        // expectedSeq, when supplied, must equal nextSeq exactly — any other
        // value is a stale conditional-append conflict. This is a check, not
        // a choice: `seq` below is always nextSeq by the time it's used
        // (expectedSeq itself is only ever nextSeq if this line doesn't throw).
        if (typeof expectedSeq === 'number' && expectedSeq !== nextSeq) {
          throw new ContextDriverConflictError(scope, expectedSeq);
        }

        const { event: appended } = await this.incidents.appendEventInTx(
          tx,
          scope.tenantId,
          scope.incidentId,
          { type: event.type, expectedSeq: nextSeq, payload: event.payload },
          'human',
          event.actorId ?? '',
        );

        const seq = appended.seq ?? nextSeq;
        // Correctness here rests ENTIRELY on the advisory lock above, not on
        // this statement: it has no RETURNING (a bare $executeRaw discards
        // any result), and ON CONFLICT DO UPDATE here is a no-op write (the
        // key is set to its own conflicting value) — it does NOT reconcile
        // `seq` to whichever row actually won a race. That's fine ONLY
        // because the lock already makes this branch unreachable: a second
        // transaction sharing this (incidentId, idempotencyKey) cannot reach
        // this INSERT until the first has committed and its row is visible
        // to the SELECT near the top of this function, which returns early.
        // Kept as defense-in-depth against a corrupted/bypassed lock, the
        // same "belt and suspenders" posture timeline_events' own
        // UNIQUE(incident_id, seq) constraint already provides — not as a
        // second correctness mechanism in its own right.
        await tx.$executeRaw`INSERT INTO context_append_idempotency (id, tenant_id, incident_id, idempotency_key, seq)
          VALUES (gen_random_uuid(), ${scope.tenantId}::uuid, ${scope.incidentId}::uuid, ${idempotencyKey}, ${seq})
          ON CONFLICT (incident_id, idempotency_key) DO UPDATE SET idempotency_key = EXCLUDED.idempotency_key`;

        return { seq, version: seq, isReplay: false, published: appended };
      });
    } catch (e) {
      if (e instanceof ContextDriverConflictError) throw e;
      if (isNotFoundError(e)) throw new ContextDriverNotFoundError(scope);
      if (isSeqCollision(e)) throw new SeqConflict();
      throw e;
    }

    // Fan out AFTER commit — the SAME post-commit-effects ordering
    // IncidentsService.appendEvent()'s own wrapper already uses (research.md
    // R2). A REAL, review-caught omission in an earlier draft of this method:
    // calling appendEventInTx() directly (to get the atomic-with-idempotency
    // transaction R3 requires) bypasses appendEvent()'s wrapper entirely,
    // which is the ONLY place the realtime publish used to happen — found by
    // running edge-live-investigation.integration-spec.ts (feature 021's own
    // cross-instance-fan-out gate), not assumed fixed by inspection.
    if (!outcome.isReplay && outcome.published) {
      this.realtime.publishIncidentEvent(scope.tenantId, scope.incidentId, outcome.published);
    }
    return { seq: outcome.seq, version: outcome.version };
  }
}

/** Internal-only: a genuine seq collision from a DIFFERENT concurrent append
 * (not this call's own idempotency key) — caught by `append()`'s outer retry
 * loop, never surfaced to a caller. */
class SeqConflict extends Error {}

function isNotFoundError(e: unknown): boolean {
  return e instanceof NotFoundException;
}

function isSeqCollision(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
}
