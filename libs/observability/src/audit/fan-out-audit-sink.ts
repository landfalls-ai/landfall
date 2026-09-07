// fan-out-audit-sink.ts — one primary, N secondaries (pluggable-core T114,
// spec US5 scenario 4). `record` awaits the primary and returns its result; a
// secondary is then handed the same entry and its failure is LOGGED, never
// thrown — a mirror must never break the audited action.
import { Logger } from '@nestjs/common';
import type { AuditEntryInput, AuditSink, AuditSinkCapabilities } from './audit-sink';

export class FanOutAuditSink implements AuditSink {
  readonly name: string;
  private readonly logger = new Logger(FanOutAuditSink.name);

  constructor(
    readonly primary: AuditSink,
    readonly secondaries: readonly AuditSink[],
  ) {
    this.name = `fan-out(${[primary, ...secondaries].map((s) => s.name).join('+')})`;
  }

  /** The trail's guarantees are the primary's; secondaries are mirrors. */
  capabilities(): AuditSinkCapabilities {
    return this.primary.capabilities();
  }

  async record(entry: AuditEntryInput): Promise<void> {
    const result = await this.primary.record(entry);
    await Promise.all(
      this.secondaries.map(async (sink) => {
        try {
          await sink.record(entry);
        } catch (err) {
          this.logger.warn(
            `secondary audit sink "${sink.name}" failed for action=${entry.action} actor=${entry.actorId}: ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
        }
      }),
    );
    return result;
  }
}
