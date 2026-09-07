import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma, PrismaService, withTenant, type DbClient } from '@landfall/persistence';
import { subjectForEvent, type DomainEvent } from './domain-event';
import { EVENT_BUS, type EventBus } from './event-bus';

/** Default number of pending rows drained per {@link OutboxService.relayPendingEvents} pass. */
const DEFAULT_RELAY_BATCH = 100;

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
 */
@Injectable()
export class OutboxService {
  private readonly logger = new Logger(OutboxService.name);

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
      relayed += await this.relayTenant(tenantId, batchSize);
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
    return withTenant(this.prisma, tenantId, async (tx) => {
      const pending = await tx.outboxEvent.findMany({
        where: { publishedAt: null },
        orderBy: [{ occurredAt: 'asc' }, { seq: 'asc' }],
        take: batchSize,
      });
      let relayed = 0;
      for (const row of pending) {
        const event = row.payload as unknown as DomainEvent;
        await this.bus.publish(subjectForEvent(event), event);
        await tx.outboxEvent.update({
          where: { id: row.id },
          data: { publishedAt: new Date() },
        });
        relayed += 1;
      }
      return relayed;
    });
  }

  /** The original single-query relay — valid only where RLS is not enforced. */
  private async relayDirect(batchSize: number): Promise<number> {
    const pending = await this.prisma.outboxEvent.findMany({
      where: { publishedAt: null },
      orderBy: [{ occurredAt: 'asc' }, { seq: 'asc' }],
      take: batchSize,
    });

    let relayed = 0;
    for (const row of pending) {
      const event = row.payload as unknown as DomainEvent;
      await this.bus.publish(subjectForEvent(event), event);
      await this.prisma.outboxEvent.update({
        where: { id: row.id },
        data: { publishedAt: new Date() },
      });
      relayed += 1;
    }

    if (relayed > 0) {
      this.logger.log(`Relayed ${relayed} outbox event(s) to NATS`);
    }
    return relayed;
  }
}
