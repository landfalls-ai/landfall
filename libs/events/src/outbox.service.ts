import { Injectable, Logger } from '@nestjs/common';
import { Prisma, PrismaService, type DbClient } from '@landfall/persistence';
import { subjectForEvent, type DomainEvent } from './domain-event';
import { NatsEventBus } from './nats-event-bus';

/** Default number of pending rows drained per {@link OutboxService.relayPendingEvents} pass. */
const DEFAULT_RELAY_BATCH = 100;

/**
 * Transactional outbox for domain events.
 *
 * `enqueue` writes an `OutboxEvent` row inside the *same* transaction as the
 * domain write, so an event is persisted atomically with the state change it
 * describes (no dual-write race). A relay (`relayPendingEvents`) later reads
 * unpublished rows, publishes them to NATS via {@link NatsEventBus}, and marks
 * them published — publish-then-mark gives at-least-once delivery, so consumers
 * must be idempotent.
 */
@Injectable()
export class OutboxService {
  private readonly logger = new Logger(OutboxService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly bus: NatsEventBus,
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
