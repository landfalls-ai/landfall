import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma, PrismaService, withTenant, type DbClient } from '@landfall/persistence';
import { subjectForEvent, type DomainEvent } from './domain-event';
import { EVENT_BUS, type EventBus } from './event-bus';

/** Default number of pending rows drained per {@link OutboxService.relayPendingEvents} pass. */
const DEFAULT_RELAY_BATCH = 100;

/** Consecutive failed publishes of one row before the relay logs it as stuck. */
const STUCK_AFTER_FAILURES = 10;

/** Bound on tracked failing rows; a row published elsewhere never clears here. */
const MAX_TRACKED_FAILURES = 1000;

type PendingRow = { id: string; payload: unknown };

/** Postgres `undefined_function` — the discovery resolver has not been migrated in. */
const UNDEFINED_FUNCTION = '42883';

function isUndefinedFunction(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    (error.meta as { code?: string } | undefined)?.code === UNDEFINED_FUNCTION
  );
}

/**
 * Transactional outbox for domain events.
 *
 * `enqueue` writes an `OutboxEvent` row inside the *same* transaction as the
 * domain write, so an event is persisted atomically with the state change it
 * describes (no dual-write race). A relay (`relayPendingEvents`) later reads
 * unpublished rows, publishes them to the bus behind {@link EVENT_BUS} (NATS
 * in production; pluggable-core T049), and marks
 * them published — publish-then-mark gives at-least-once delivery, so consumers
 * must be idempotent.
 *
 * ── RLS (#1303) ──────────────────────────────────────────────────────────
 * `outbox_events` is FORCE ROW LEVEL SECURITY, and the relay is a background
 * job with no tenant in hand — a bare cross-tenant read matches ZERO rows
 * under the `landfall_app` role, which silently starved every NATS consumer
 * on dev while passing every superuser-run local/CI test. The relay therefore
 * enumerates tenants with pending rows through migration 0032's SECURITY
 * DEFINER discovery function (the 0012 `landfall_list_slo_tenant_ids`
 * pattern) and re-enters RLS via `withTenant` per tenant for the actual
 * read + publish + mark. Where the function is genuinely absent (`db push`
 * schemas: local dev and CI, always superuser, no RLS in force) it falls
 * back to the original direct read — any other error propagates.
 *
 * ── Publish outside the transaction ──────────────────────────────────────
 * A pass reads a batch in one short transaction, publishes with no
 * transaction open, then marks the published rows in a second one. Holding
 * the transaction across the publishes let a slow NATS push it past Prisma's
 * interactive-transaction timeout: the publishes had gone out, the marks
 * rolled back, and the whole batch went out again next pass. The bus also
 * dedups by event id, so the remaining crash-between-publish-and-mark window
 * does not produce a second copy either.
 *
 * Each tenant is drained independently: one tenant's failure is logged and
 * the pass moves on to the next tenant. Within a tenant, a failed publish
 * stops that tenant's batch so events are never published out of order.
 */
@Injectable()
export class OutboxService {
  private readonly logger = new Logger(OutboxService.name);
  /** Consecutive publish failures per row id, for the stuck-row log. */
  private readonly failures = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    @Inject(EVENT_BUS) private readonly bus: EventBus,
  ) {}

  /**
   * Persists `event` to the outbox within the caller-provided transaction
   * handle `tx`. Must be called inside the transaction that performs the domain
   * write so the two commit together.
   *
   * The full envelope is stored in the `payload` column so the relay can
   * republish it losslessly; the scalar columns (`type`, `streamKey`, `seq`,
   * `occurredAt`) are denormalized for indexing and ordering.
   */
  async enqueue(tx: DbClient, event: DomainEvent): Promise<void> {
    // Assign a monotonic per-(tenant, stream) sequence within this transaction,
    // rather than trusting the caller's `event.seq`. Computed as MAX(seq)+1 for
    // the stream so ordering is meaningful. NOTE: for strict correctness under
    // highly-concurrent writers to the same stream, back this with a unique
    // constraint on (tenant_id, stream_key, seq) + retry, or a DB sequence.
    const agg = await tx.outboxEvent.aggregate({
      _max: { seq: true },
      where: { tenantId: event.tenantId, streamKey: event.streamKey },
    });
    const seq = (agg._max.seq ?? 0n) + 1n;
    const stored: DomainEvent = { ...event, seq: Number(seq) };

    await tx.outboxEvent.create({
      data: {
        id: event.id,
        tenantId: event.tenantId,
        type: event.type,
        streamKey: event.streamKey,
        seq,
        payload: stored as unknown as Prisma.InputJsonValue,
        occurredAt: new Date(event.occurredAt),
      },
    });
  }

  /**
   * Publishes all currently-unpublished outbox rows to the bus, oldest first,
   * marking each published after a successful publish. Returns the number of
   * events relayed. Safe to run repeatedly / concurrently with at-least-once
   * semantics (a crash between publish and mark simply redelivers).
   */
  async relayPendingEvents(batchSize = DEFAULT_RELAY_BATCH): Promise<number> {
    const tenantIds = await this.listPendingTenantIds();
    if (tenantIds === undefined) {
      // Pre-0032 schema (db push / local / CI, always superuser) — RLS is not
      // in force there, so the direct cross-tenant read is both correct and
      // the only option.
      return this.relayDirect(batchSize);
    }

    let relayed = 0;
    for (const tenantId of tenantIds) {
      try {
        relayed += await this.relayTenant(tenantId, batchSize);
      } catch (error) {
        this.logger.warn(
          `outbox relay failed for tenant ${tenantId}; continuing with the next tenant: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
    if (relayed > 0) {
      this.logger.log(`Relayed ${relayed} outbox event(s) to NATS`);
    }
    return relayed;
  }

  /**
   * Tenant ids with unpublished rows, seen past RLS via the SECURITY DEFINER
   * discovery function. `undefined` ⇒ the function is absent (pre-0032
   * schema) and the caller must use the direct path.
   */
  private async listPendingTenantIds(): Promise<string[] | undefined> {
    try {
      const rows = await this.prisma.$queryRaw<Array<{ tenant_id: string }>>`
        SELECT tenant_id FROM landfall_list_pending_outbox_tenant_ids()
      `;
      return rows.map((r) => r.tenant_id);
    } catch (error) {
      if (isUndefinedFunction(error)) return undefined;
      throw error;
    }
  }

  /** Drains one tenant's pending rows inside that tenant's own RLS scope. */
  private async relayTenant(tenantId: string, batchSize: number): Promise<number> {
    const pending = await withTenant(this.prisma, tenantId, (tx) =>
      tx.outboxEvent.findMany({
        where: { publishedAt: null },
        orderBy: [{ occurredAt: 'asc' }, { seq: 'asc' }],
        take: batchSize,
        select: { id: true, payload: true },
      }),
    );
    const published = await this.publishInOrder(pending);
    if (published.length > 0) {
      await withTenant(this.prisma, tenantId, (tx) =>
        tx.outboxEvent.updateMany({
          where: { id: { in: published } },
          data: { publishedAt: new Date() },
        }),
      );
    }
    return published.length;
  }

  /**
   * Publishes `rows` in order with no transaction open, stopping at the first
   * failure so later events never overtake an earlier one. Returns the ids
   * that were published.
   */
  private async publishInOrder(rows: PendingRow[]): Promise<string[]> {
    const published: string[] = [];
    for (const row of rows) {
      const event = row.payload as DomainEvent;
      try {
        await this.bus.publish(subjectForEvent(event), event);
      } catch (error) {
        this.recordFailure(row.id, event, error);
        break;
      }
      this.failures.delete(row.id);
      published.push(row.id);
    }
    return published;
  }

  private recordFailure(rowId: string, event: DomainEvent, error: unknown): void {
    if (!this.failures.has(rowId) && this.failures.size >= MAX_TRACKED_FAILURES) this.failures.clear();
    const count = (this.failures.get(rowId) ?? 0) + 1;
    this.failures.set(rowId, count);
    const reason = error instanceof Error ? error.message : String(error);
    const where = `outbox row ${rowId} (${event.type}, tenant ${event.tenantId})`;
    if (count >= STUCK_AFTER_FAILURES) {
      this.logger.error(
        `${where} has failed to publish ${count} times in a row and is holding back its tenant's later events: ${reason}`,
      );
    } else {
      this.logger.warn(`${where} failed to publish (attempt ${count}); will retry: ${reason}`);
    }
  }

  /** The original single-query relay — valid only where RLS is not enforced. */
  private async relayDirect(batchSize: number): Promise<number> {
    const pending = await this.prisma.outboxEvent.findMany({
      where: { publishedAt: null },
      orderBy: [{ occurredAt: 'asc' }, { seq: 'asc' }],
      take: batchSize,
      select: { id: true, payload: true },
    });

    // Grouped by tenant so one tenant's failed publish stops only its own rows,
    // as on the RLS path.
    const byTenant = new Map<string, PendingRow[]>();
    for (const row of pending) {
      const tenantId = (row.payload as unknown as DomainEvent).tenantId;
      byTenant.set(tenantId, [...(byTenant.get(tenantId) ?? []), row]);
    }
    const published: string[] = [];
    for (const rows of byTenant.values()) published.push(...(await this.publishInOrder(rows)));
    if (published.length > 0) {
      await this.prisma.outboxEvent.updateMany({
        where: { id: { in: published } },
        data: { publishedAt: new Date() },
      });
    }
    const relayed = published.length;

    if (relayed > 0) {
      this.logger.log(`Relayed ${relayed} outbox event(s) to NATS`);
    }
    return relayed;
  }
}
