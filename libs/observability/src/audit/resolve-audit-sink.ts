// resolve-audit-sink.ts — the AUDIT_SINK selector (pluggable-core T114,
// research.md R22). Pure: takes the config slice and the DI-built Postgres sink,
// returns the sink `AuditService` delegates to. Unknown names fail loudly at
// startup naming the variable, the same way every other resolver in this
// feature does; `memory` refuses under NODE_ENV=production via the sink's own
// constructor guard.
import { AuditSinkUnavailableError, type AuditSink } from './audit-sink';
import { FanOutAuditSink } from './fan-out-audit-sink';
import { InMemoryAuditSink } from './in-memory-audit-sink';
import type { PostgresAuditSink } from './postgres-audit-sink';

/** The slice of `AppConfigService` the resolver reads (`config.auditSink`). */
export interface AuditSinkConfig {
  auditSink: { primary: string; fanout: string[] };
}

/** Names `AUDIT_SINK_FANOUT` may list today. */
export const AUDIT_FANOUT_SINKS = ['memory'] as const;

export function resolveAuditSink(
  config: AuditSinkConfig,
  postgres: PostgresAuditSink | null,
): AuditSink {
  const { primary: primaryName, fanout } = config.auditSink;

  let primary: AuditSink;
  switch (primaryName) {
    case 'postgres':
      if (!postgres) {
        throw new AuditSinkUnavailableError('postgres', 'AUDIT_SINK=postgres but no PostgresAuditSink was provided');
      }
      primary = postgres;
      break;
    case 'memory':
      primary = new InMemoryAuditSink();
      break;
    default:
      throw new Error(`AUDIT_SINK="${primaryName}" is not a known audit sink (expected "postgres" or "memory")`);
  }

  const secondaries = fanout.map((name): AuditSink => {
    switch (name) {
      case 'memory':
        return new InMemoryAuditSink();
      default:
        throw new Error(
          `AUDIT_SINK_FANOUT entry "${name}" is not a known audit sink (expected one of: ${AUDIT_FANOUT_SINKS.join(', ')})`,
        );
    }
  });

  return secondaries.length ? new FanOutAuditSink(primary, secondaries) : primary;
}
