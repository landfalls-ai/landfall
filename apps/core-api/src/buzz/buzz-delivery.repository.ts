// buzz-delivery.repository.ts — the retry ledger over `buzz_deliveries` (feature
// 20260905-104436-buzz-acp-integration, research.md D11, data-model.md §2).
//
// A derived index, never the truth: every state change here is mirrored by a
// `buzz.post.recorded` / `buzz.post.failed` timeline event (Principle IV), and
// the table exists only so the sweep can find what to retry without replaying
// timelines. Every read and write goes through `withTenant` (RLS), and the row
// claim takes `pg_advisory_xact_lock(hashtext('buzz-delivery:' || id))` — the
// `triggers.service.ts` pattern — so two replicas never claim one row at the
// same instant, AND a claim leases the row (`lease_until` + `lease_token`) for
// the duration of the send: the lock ends with the claim transaction, but the
// relay round trip happens after it, and without the lease a slow send that
// outlived its backoff was re-claimed and posted twice (PR #2185 review). A
// row with an unexpired lease is invisible to `due()` and refused by `claim()`;
// every terminal mark requires the lease token it was claimed with.
import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Prisma, PrismaService, withTenant } from '@landfall/persistence';
import type { BuzzDeliveryKind } from '@landfall/contracts';

/** Attempt number → how long to wait before the next one (research.md D11). */
export const BACKOFF_MS: readonly number[] = [30_000, 120_000, 600_000, 3_600_000];
/** After this long since the first attempt, stop retrying (FR-018). */
export const ABANDON_AFTER_MS = 24 * 60 * 60 * 1000;

/** How long a claim owns the row: longer than the relay timeout plus the gate walk. */
export const LEASE_MS = 120_000;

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
  leaseUntil: Date | null;
  leaseToken: string | null;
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
  async claim(tenantId: string, id: string, leaseMs = LEASE_MS): Promise<BuzzDeliveryRow | null> {
    return withTenant(this.prisma, tenantId, async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`buzz-delivery:${id}`}))`;
      const row = await tx.buzzDelivery.findFirst({ where: { id, tenantId } });
      const now = Date.now();
      if (!row || row.status !== 'pending' || row.nextAttemptAt.getTime() > now) return null;
      if (row.leaseUntil && row.leaseUntil.getTime() > now) return null; // still in flight elsewhere
      const attempts = row.attempts + 1;
      return tx.buzzDelivery.update({
        where: { id },
        data: {
          attempts,
          nextAttemptAt: new Date(now + backoffFor(attempts)),
          leaseUntil: new Date(now + leaseMs),
          leaseToken: randomUUID(),
        },
      }) as Promise<BuzzDeliveryRow>;
    });
  }

  async due(tenantId: string, limit = 20): Promise<BuzzDeliveryRow[]> {
    return withTenant(this.prisma, tenantId, (tx) =>
      tx.buzzDelivery.findMany({
        where: {
          tenantId,
          status: 'pending',
          nextAttemptAt: { lte: new Date() },
          OR: [{ leaseUntil: null }, { leaseUntil: { lte: new Date() } }],
        },
        orderBy: { nextAttemptAt: 'asc' },
        take: limit,
      }),
    ) as Promise<BuzzDeliveryRow[]>;
  }

  /** Every terminal mark clears the lease and, when a token is given, only lands on the row that still holds it. */
  async markSent(
    tenantId: string,
    id: string,
    patch: { externalEventId: string | null; rootEventId?: string | null; commsMessageId?: string | null },
    leaseToken?: string | null,
  ): Promise<boolean> {
    return this.update(tenantId, id, { status: 'sent', lastError: null, ...patch, ...CLEAR_LEASE }, leaseToken);
  }

  async markSimulated(tenantId: string, id: string, commsMessageId?: string | null, leaseToken?: string | null): Promise<boolean> {
    return this.update(tenantId, id, { status: 'simulated', lastError: null, ...(commsMessageId ? { commsMessageId } : {}), ...CLEAR_LEASE }, leaseToken);
  }

  /** Stays `pending` (the sweep retries) unless the 24 h budget is spent. */
  async markFailed(tenantId: string, id: string, error: string, createdAt: Date, commsMessageId?: string | null, leaseToken?: string | null): Promise<'pending' | 'abandoned'> {
    const abandoned = Date.now() - createdAt.getTime() > ABANDON_AFTER_MS;
    await this.update(
      tenantId,
      id,
      {
        status: abandoned ? 'abandoned' : 'pending',
        lastError: error.slice(0, 500),
        ...(commsMessageId ? { commsMessageId } : {}),
        ...CLEAR_LEASE,
      },
      leaseToken,
    );
    return abandoned ? 'abandoned' : 'pending';
  }

  async markAbandoned(tenantId: string, id: string, error: string, leaseToken?: string | null): Promise<void> {
    await this.update(tenantId, id, { status: 'abandoned', lastError: error.slice(0, 500), ...CLEAR_LEASE }, leaseToken);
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

  /** Returns whether a row was updated: false means the lease moved on (the token no longer matches). */
  private async update(tenantId: string, id: string, data: Prisma.BuzzDeliveryUpdateManyMutationInput, leaseToken?: string | null): Promise<boolean> {
    const res = await withTenant(this.prisma, tenantId, (tx) =>
      tx.buzzDelivery.updateMany({ where: { id, tenantId, ...(leaseToken ? { leaseToken } : {}) }, data }),
    );
    return res.count > 0;
  }
}

const CLEAR_LEASE = { leaseUntil: null, leaseToken: null } as const;
