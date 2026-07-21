import { Injectable } from '@nestjs/common';
import {
  type ActorType,
  type AuditOutcome,
  Prisma,
  PrismaService,
  withTenant,
} from '@situ/persistence';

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
    const data: Prisma.AuditLogEntryUncheckedCreateInput = {
      tenantId: entry.tenantId ?? null,
      actorType: entry.actorType,
      actorId: entry.actorId,
      action: entry.action,
      targetType: entry.targetType ?? null,
      targetId: entry.targetId ?? null,
      outcome: entry.outcome,
      occurredAt: entry.occurredAt,
      // TODO(T081): compute the tamper-evident hash chain — link each entry to
      // the previous entry's hash (prevHash) and derive entryHash from the row
      // contents. Until then entryHash is an empty placeholder and prevHash is
      // left unset.
      entryHash: '',
    };

    if (entry.metadata !== undefined) {
      data.metadata = entry.metadata;
    }

    if (entry.tenantId) {
      await withTenant(this.prisma, entry.tenantId, (tx) =>
        tx.auditLogEntry.create({ data }),
      );
      return;
    }

    await this.prisma.auditLogEntry.create({ data });
  }
}
