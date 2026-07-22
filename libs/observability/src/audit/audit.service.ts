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
   * NOTE: under READ COMMITTED, two concurrent audit writes to the *same*
   * tenant could both read the same tail and fork the chain (both link to the
   * same `prevHash`). Strict correctness would require serializing writes per
   * chain (e.g. an advisory lock or SERIALIZABLE). This best-effort behaviour is
   * acceptable for now — audit writes are already best-effort/non-blocking.
   */
  private async append(
    tx: Prisma.TransactionClient,
    tenantId: string | null,
    occurredAt: Date,
    metadata: Prisma.JsonValue | null,
    entry: AuditEntryInput,
  ): Promise<void> {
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
