// audit-sink.ts — the platform audit port (pluggable-core US5, research.md R22,
// contracts/phase-3-ports.md "AuditSink").
//
// The port is `record(entry)` ONLY: it is exactly the surface `AuditService` has
// always exposed to its 39 importers, so the service keeps its class and simply
// delegates. `verifyAuditChain` (audit.verify.ts) stays a pure function over the
// rows a sink produced and is deliberately NOT a port member — a sink that cannot
// be walked declares `capabilities().verifiable === false` and the conformance
// suite skips the chain checks instead of the port growing a read method.
//
// The dashboard-engine's per-render provenance line used to share this name; it
// is `RenderAuditSink` there now (T113).
import type { ActorType, AuditOutcome, Prisma } from '@landfall/persistence';

/**
 * Input for a single audit-log write. Mirrors the persisted `AuditLogEntry`
 * model but omits the tamper-evidence columns (`prevHash`/`entryHash`), which
 * are populated by the sink's hash chain (T081), not by callers.
 */
export interface AuditEntryInput {
  /**
   * Owning tenant. When set, the row is written under Row-Level Security via
   * `withTenant`. When null/undefined the write is platform-level and the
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
  /** Defaults to `now()` at write time when omitted. */
  occurredAt?: Date;
}

/** What a sink honestly promises about the trail it keeps. */
export interface AuditSinkCapabilities {
  /** Every entry's `entryHash` folds in the previous entry's hash (T081). */
  hashChained: boolean;
  /** The recorded rows can be read back and walked by `verifyAuditChain`. */
  verifiable: boolean;
}

/** The DI token `AuditService` resolves its sink through (`AUDIT_SINK` selector). */
export const AUDIT_SINK = Symbol('AUDIT_SINK');

export interface AuditSink {
  /** Stable, human-readable name: `postgres`, `memory`, `fan-out(...)`. */
  readonly name: string;
  capabilities(): AuditSinkCapabilities;
  /** Exactly `AuditService.record`'s signature. */
  record(entry: AuditEntryInput): Promise<void>;
}

/**
 * Thrown when a sink's backing store cannot take the write, or when the
 * resolver is asked for a production sink no backing store was provided for.
 */
export class AuditSinkUnavailableError extends Error {
  constructor(
    readonly sink: string,
    detail: string,
    options?: { cause?: unknown },
  ) {
    super(`audit sink "${sink}" unavailable: ${detail}`, options);
    this.name = 'AuditSinkUnavailableError';
  }
}
