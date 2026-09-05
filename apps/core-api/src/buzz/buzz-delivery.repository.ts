// buzz-delivery.repository.ts — the retry ledger over `buzz_deliveries` (feature
// 20260905-104436-buzz-acp-integration, research.md D11, data-model.md §2).
//
// A derived index, never the truth: every state change here is mirrored by a
// `buzz.post.recorded` / `buzz.post.failed` timeline event (Principle IV), and
// the table exists only so the sweep can find what to retry without replaying
// timelines. Every read and write goes through `withTenant` (RLS), and the row
// claim takes `pg_advisory_xact_lock(hashtext('buzz-delivery:' || id))` — the
// `triggers.service.ts` pattern — so N replicas never send one delivery twice.
import { Injectable } from '@nestjs/common';
import { Prisma, PrismaService, withTenant } from '@landfall/persistence';
import type { BuzzDeliveryKind } from '@landfall/contracts';

/** Attempt number → how long to wait before the next one (research.md D11). */
export const BACKOFF_MS: readonly number[] = [30_000, 120_000, 600_000, 3_600_000];
/** After this long since the first attempt, stop retrying (FR-018). */
export const ABANDON_AFTER_MS = 24 * 60 * 60 * 1000;

export function backoffFor(attempts: number): number {
  return BACKOFF_MS[Math.min(Math.max(attempts, 1), BACKOFF_MS.length) - 1];
}

export interface BuzzDeliveryRow {
  id: string;
  tenantId: string;
  incidentId: string;
  sourceSeq: number;
  kind: BuzzDeliveryKind;
  commsMessageId: string | null;
  status: 'pending' | 'sent' | 'failed' | 'abandoned' | 'simulated';
  attempts: number;
  nextAttemptAt: Date;
  rootEventId: string | null;
  replyToEventId: string | null;
  externalEventId: string | null;
  payloadHash: string;
  lastError: string | null;
  createdAt: Date;
}

export interface NewDelivery {
  tenantId: string;
  incidentId: string;
  sourceSeq: number;
  kind: BuzzDeliveryKind;
  payloadHash: string;
  rootEventId?: string | null;
  replyToEventId?: string | null;
}

@Injectable()
export class BuzzDeliveryRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Idempotent on `(tenant, incident, sourceSeq, kind)`: a redelivered event finds its row. */
  async upsertPending(input: NewDelivery): Promise<BuzzDeliveryRow> {
    return withTenant(this.prisma, input.tenantId, (tx) =>
      tx.buzzDelivery.upsert({
        where: {
          tenantId_incidentId_sourceSeq_kind: {
            tenantId: input.tenantId,
            incidentId: input.incidentId,
            sourceSeq: input.sourceSeq,
            kind: input.kind,
          },
        },
        create: {
          tenantId: input.tenantId,
          incidentId: input.incidentId,
          sourceSeq: input.sourceSeq,
          kind: input.kind,
          payloadHash: input.payloadHash,
          rootEventId: input.rootEventId ?? null,
          replyToEventId: input.replyToEventId ?? null,
          nextAttemptAt: new Date(),
        },
        update: {},
      }),
    ) as Promise<BuzzDeliveryRow>;
  }

  /**
   * Claim one pending, due row for an attempt. Under the advisory lock the row
   * is re-read, so two replicas racing for it see the first one's claim. Returns
   * the row with `attempts` already incremented and `nextAttemptAt` pushed out
   * by the backoff, or null when nothing was there to claim.
   */
  async claim(tenantId: string, id: string): Promise<BuzzDeliveryRow | null> {
    return withTenant(this.prisma, tenantId, async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`buzz-delivery:${id}`}))`;
      const row = await tx.buzzDelivery.findFirst({ where: { id, tenantId } });
      if (!row || row.status !== 'pending' || row.nextAttemptAt.getTime() > Date.now()) return null;
      const attempts = row.attempts + 1;
      return tx.buzzDelivery.update({
        where: { id },
        data: { attempts, nextAttemptAt: new Date(Date.now() + backoffFor(attempts)) },
      }) as Promise<BuzzDeliveryRow>;
    });
  }

  async due(tenantId: string, limit = 20): Promise<BuzzDeliveryRow[]> {
    return withTenant(this.prisma, tenantId, (tx) =>
      tx.buzzDelivery.findMany({
        where: { tenantId, status: 'pending', nextAttemptAt: { lte: new Date() } },
        orderBy: { nextAttemptAt: 'asc' },
        take: limit,
      }),
    ) as Promise<BuzzDeliveryRow[]>;
  }

  async markSent(tenantId: string, id: string, patch: { externalEventId: string | null; rootEventId?: string | null; commsMessageId?: string | null }): Promise<void> {
    await this.update(tenantId, id, { status: 'sent', lastError: null, ...patch });
  }

  async markSimulated(tenantId: string, id: string, commsMessageId?: string | null): Promise<void> {
    await this.update(tenantId, id, { status: 'simulated', lastError: null, ...(commsMessageId ? { commsMessageId } : {}) });
  }

  /** Stays `pending` (the sweep retries) unless the 24 h budget is spent. */
  async markFailed(tenantId: string, id: string, error: string, createdAt: Date, commsMessageId?: string | null): Promise<'pending' | 'abandoned'> {
    const abandoned = Date.now() - createdAt.getTime() > ABANDON_AFTER_MS;
    await this.update(tenantId, id, {
      status: abandoned ? 'abandoned' : 'pending',
      lastError: error.slice(0, 500),
      ...(commsMessageId ? { commsMessageId } : {}),
    });
    return abandoned ? 'abandoned' : 'pending';
  }

  async markAbandoned(tenantId: string, id: string, error: string): Promise<void> {
    await this.update(tenantId, id, { status: 'abandoned', lastError: error.slice(0, 500) });
  }

  /** The incident's thread root: the first delivery that reached the relay. */
  async rootFor(tenantId: string, incidentId: string): Promise<string | null> {
    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.buzzDelivery.findFirst({
        where: { tenantId, incidentId, status: 'sent', OR: [{ rootEventId: { not: null } }, { externalEventId: { not: null } }] },
        orderBy: { createdAt: 'asc' },
        select: { rootEventId: true, externalEventId: true },
      }),
    );
    return row?.rootEventId ?? row?.externalEventId ?? null;
  }

  /** The most recent canvas delivery's content hash for a tenant (skip-if-unchanged). */
  async lastCanvasHash(tenantId: string): Promise<string | null> {
    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.buzzDelivery.findFirst({
        where: { tenantId, kind: 'canvas', status: { in: ['sent', 'simulated'] } },
        orderBy: { createdAt: 'desc' },
        select: { payloadHash: true },
      }),
    );
    return row?.payloadHash ?? null;
  }

  async byId(tenantId: string, id: string): Promise<BuzzDeliveryRow | null> {
    return withTenant(this.prisma, tenantId, (tx) => tx.buzzDelivery.findFirst({ where: { id, tenantId } })) as Promise<BuzzDeliveryRow | null>;
  }

  private async update(tenantId: string, id: string, data: Prisma.BuzzDeliveryUpdateInput): Promise<void> {
    await withTenant(this.prisma, tenantId, (tx) => tx.buzzDelivery.updateMany({ where: { id, tenantId }, data }));
  }
}
