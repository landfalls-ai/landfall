import { Injectable } from '@nestjs/common';
import {
  type ActorType,
  type AuditOutcome,
  Prisma,
  PrismaService,
  withTenant,
} from '@landfall/persistence';
import { computeEntryHash } from './audit.hash';

/**
 * Input for a single audit-log write. Mirrors the persisted `AuditLogEntry`
 * model but omits the tamper-evidence columns (`prevHash`/`entryHash`), which
 * are populated by the hash-chain task (T081), not by callers.
 */
export interface AuditEntryInput {
  /**
   * Owning tenant. When set, the row is written under Row-Level Security via
   * {@link withTenant}. When null/undefined the write is platform-level and the
   * persisted `tenantId` is null.
   */
  tenantId?: string | null;
  actorType: ActorType;
  actorId: string;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  outcome: AuditOutcome;
  metadata?: Prisma.InputJsonValue;
  /** Defaults to `now()` in the database when omitted. */
  occurredAt?: Date;
}

/**
 * Persists append-only audit records to the `audit_log_entries` table.
 *
 * Tenant-scoped entries are written inside {@link withTenant} so PostgreSQL
 * Row-Level Security isolates them to the owning tenant; platform-level entries
 * (no tenant) are written directly with `tenant_id` null.
 */
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(entry: AuditEntryInput): Promise<void> {
    const tenantId = entry.tenantId ?? null;
    // Resolve the timestamp at write time (never leave it to the DB default):
    // the hash binds `occurredAt`, so the stored value and the hashed value
    // must be the exact same instant for {@link verifyAuditChain} to agree.
    const occurredAt = entry.occurredAt ?? new Date();
    const metadata: Prisma.JsonValue | null =
      entry.metadata !== undefined ? (entry.metadata as Prisma.JsonValue) : null;

    // The tenant chain (RLS-scoped) and the platform chain (tenant_id IS NULL)
    // are independent hash chains, so a chain-consistent write reads the most
    // recent entry of the SAME chain and links to its `entryHash`.
    if (tenantId) {
      await withTenant(this.prisma, tenantId, (tx) =>
        this.append(tx, tenantId, occurredAt, metadata, entry),
      );
      return;
    }

    // Platform-level: no tenant GUC needed, but still read-latest + insert in
    // one transaction so the chain link is computed against a stable tail.
    await this.prisma.$transaction((tx) =>
      this.append(tx, null, occurredAt, metadata, entry),
    );
  }

  /**
   * Read-latest + insert for a single chain, inside the caller's transaction.
   *
   * ⚠️ THE CHAIN-FORK EXPOSURE THIS NOTE USED TO DESCRIBE IS NOW CLOSED, and it
   * was closed rather than re-inherited because Landfall Edge's Full-tier
   * guardrail changed the traffic pattern the old note was reasoned against.
   *
   * The note read: *"under READ COMMITTED, two concurrent audit writes to the
   * SAME tenant could both read the same tail and fork the chain… This
   * best-effort behaviour is acceptable for now — audit writes are already
   * best-effort/non-blocking."* That reasoning holds for SPARSE writers, which
   * is what this chain had: a sign-in, a member change, an occasional proxied
   * signal call.
   *
   * Landfall Edge (20260831-105509, T167) makes it a per-tool-call decision
   * stream from every attached responder laptop, FLUSHED IN BURSTS after a
   * partition — plan.md's Complexity Tracking carries that as a rider on the
   * recorded Principle-IV deviation, with two acceptable resolutions: serialize
   * per chain, or explicitly re-record the widened exposure. THIS IS THE FIRST.
   *
   * `pg_advisory_xact_lock` over the chain identity, taken BEFORE the tail read
   * and released automatically on commit or rollback (the same pattern
   * `postgres-context-driver.ts:248` and `join-before-create.resolver.ts:309`
   * already use in this repo). Concurrent writers to one chain queue instead of
   * both linking to the same `prevHash`; writers to DIFFERENT tenants take
   * different lock keys and do not contend at all. The platform chain
   * (`tenantId IS NULL`) gets its own fixed key, since it is a real second chain
   * with the same failure mode.
   *
   * Cost, stated rather than glossed: an audit write now waits behind another
   * write to the same tenant's chain. That is a bounded, same-transaction wait,
   * and it is the correct trade — a forked hash chain is not "slightly wrong",
   * it is a tamper-evidence guarantee that silently no longer holds, and
   * `verifyAuditChain` would report the whole chain broken from the fork
   * onwards.
   */
  private async append(
    tx: Prisma.TransactionClient,
    tenantId: string | null,
    occurredAt: Date,
    metadata: Prisma.JsonValue | null,
    entry: AuditEntryInput,
  ): Promise<void> {
    // ⚠️ BEFORE THE READ, NOT AFTER IT. A lock taken after the tail read would
    // serialize the INSERT while leaving the read that decides `prevHash`
    // unprotected — which is the fork, untouched, with a lock in front of it.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`audit-chain:${tenantId ?? 'platform'}`}, 0))`;

    // Chain order is uuid7 `id` (monotonic with insertion time), so the tail is
    // the highest id in this chain.
    const previous = await tx.auditLogEntry.findFirst({
      where: { tenantId },
      orderBy: { id: 'desc' },
      select: { entryHash: true },
    });
    const prevHash = previous?.entryHash ?? null;

    const entryHash = computeEntryHash(
      {
        tenantId,
        actorType: entry.actorType,
        actorId: entry.actorId,
        action: entry.action,
        targetType: entry.targetType ?? null,
        targetId: entry.targetId ?? null,
        outcome: entry.outcome,
        occurredAt,
        metadata,
      },
      prevHash,
    );

    const data: Prisma.AuditLogEntryUncheckedCreateInput = {
      tenantId,
      actorType: entry.actorType,
      actorId: entry.actorId,
      action: entry.action,
      targetType: entry.targetType ?? null,
      targetId: entry.targetId ?? null,
      outcome: entry.outcome,
      occurredAt,
      prevHash,
      entryHash,
    };
    if (entry.metadata !== undefined) {
      data.metadata = entry.metadata;
    }

    await tx.auditLogEntry.create({ data });
  }
}
