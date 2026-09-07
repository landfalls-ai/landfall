import { Inject, Injectable } from '@nestjs/common';
import { AUDIT_SINK, type AuditEntryInput, type AuditSink } from './audit-sink';

export type { AuditEntryInput } from './audit-sink';

/**
 * The audit writer every importer injects. Since pluggable-core T114 it owns
 * no persistence of its own: `record` delegates to the sink bound at
 * {@link AUDIT_SINK} (`PostgresAuditSink` by default; `InMemoryAuditSink` or a
 * `FanOutAuditSink` by selector, see `resolve-audit-sink.ts`). The class stays
 * so its importers and the global `AuditInterceptor` are untouched.
 */
@Injectable()
export class AuditService {
  constructor(@Inject(AUDIT_SINK) private readonly sink: AuditSink) {}

  /** The sink this service writes to (for diagnostics and specs). */
  get sinkName(): string {
    return this.sink.name;
  }

  record(entry: AuditEntryInput): Promise<void> {
    return this.sink.record(entry);
  }
}
