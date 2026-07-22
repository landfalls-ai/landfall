import { PrismaService, withTenant } from '@landfall/persistence';
import { computeEntryHash } from './audit.hash';

/** Outcome of a chain walk: `ok:false` pinpoints the first bad entry. */
export interface AuditChainResult {
  ok: boolean;
  /** Id of the first entry whose recomputed hash/linkage did not match. */
  brokenAtId?: string;
}

/**
 * Walks a tenant's audit entries in append order (uuid7 `id` ascending — the
 * true insertion order, robust to `occurredAt` values) and recomputes each
 * `entryHash` from the row contents plus the running previous hash.
 *
 * Because each hash folds in the previous entry's hash, this detects:
 *   - silent alteration of any field bound into the hash, and
 *   - deletion of an interior entry (the following entry's recomputed hash no
 *     longer matches, since its real predecessor is gone).
 *
 * Pass `tenantId = null` to verify the platform-level chain (`tenant_id IS
 * NULL`); a non-null tenant is read inside {@link withTenant} for RLS scoping.
 */
export async function verifyAuditChain(
  prisma: PrismaService,
  tenantId: string | null,
): Promise<AuditChainResult> {
  const orderBy = { id: 'asc' as const };

  const entries = tenantId
    ? await withTenant(prisma, tenantId, (tx) =>
        tx.auditLogEntry.findMany({ where: { tenantId }, orderBy }),
      )
    : await prisma.auditLogEntry.findMany({
        where: { tenantId: null },
        orderBy,
      });

  let prevHash: string | null = null;
  for (const entry of entries) {
    const expected = computeEntryHash(
      {
        tenantId: entry.tenantId,
        actorType: entry.actorType,
        actorId: entry.actorId,
        action: entry.action,
        targetType: entry.targetType,
        targetId: entry.targetId,
        outcome: entry.outcome,
        occurredAt: entry.occurredAt,
        metadata: entry.metadata ?? null,
      },
      prevHash,
    );

    if (entry.entryHash !== expected) {
      return { ok: false, brokenAtId: entry.id };
    }
    prevHash = entry.entryHash;
  }

  return { ok: true };
}
