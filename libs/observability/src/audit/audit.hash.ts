import { createHash } from 'node:crypto';
import type { Prisma } from '@landfall/persistence';

/**
 * The subset of an audit entry that is bound into its tamper-evidence hash.
 * Every field a reader could care about is covered so that any silent
 * alteration (or deletion, via the chained {@link computeEntryHash} `prevHash`)
 * is detectable by {@link verifyAuditChain}.
 */
export interface AuditHashFields {
  tenantId: string | null;
  actorType: string;
  actorId: string;
  action: string;
  targetType: string | null;
  targetId: string | null;
  outcome: string;
  /** Resolved at write time (never left for the DB default) so the hash and the
   *  persisted value always agree on the exact instant. */
  occurredAt: Date;
  metadata: Prisma.JsonValue | null;
}

/**
 * Deterministic JSON serialization: object keys are emitted in sorted order at
 * every level (arrays keep their order). Two structurally-equal values always
 * produce byte-identical output, so the hash is stable across writes/reads.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

function canonicalize(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  const source = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(source).sort()) {
    sorted[key] = canonicalize(source[key]);
  }
  return sorted;
}

/**
 * Computes the tamper-evident `entryHash` for one audit row:
 *
 *   sha256( (prevHash ?? '') + '|' + canonicalJson(fields) )
 *
 * `prevHash` links the row to the previous entry in the same chain, so the
 * whole sequence is a hash chain: altering or removing any earlier entry
 * changes every subsequent recomputed hash.
 */
export function computeEntryHash(
  fields: AuditHashFields,
  prevHash: string | null,
): string {
  const payload = {
    tenantId: fields.tenantId,
    actorType: fields.actorType,
    actorId: fields.actorId,
    action: fields.action,
    targetType: fields.targetType,
    targetId: fields.targetId,
    outcome: fields.outcome,
    occurredAt: fields.occurredAt.toISOString(),
    metadata: fields.metadata ?? null,
  };
  return createHash('sha256')
    .update(`${prevHash ?? ''}|${canonicalJson(payload)}`)
    .digest('hex');
}
