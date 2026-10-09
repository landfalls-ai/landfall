// outage-log.ts — "log once per outage" for the fail-open Redis
// implementations (pluggable-core T043; data-model.md Phase 1 shapes).
//
// Today every Redis site warns on EVERY failed call (`rate limit storage
// unavailable for <key>, failing open: ...`); with one shared client that
// would multiply a single outage into one line per call site per request.
// This tracks the outage as a state: the first failure warns, later failures
// during the same outage are silent, and the first success afterwards logs
// the recovery so an operator can bound the window from the log alone.
import type { Logger } from '@nestjs/common';
import { errorMessage } from '../common/error-message';

export class OutageLog {
  private inOutage = false;

  constructor(
    private readonly logger: Logger,
    private readonly what: string,
  ) {}

  failed(operation: string, error: unknown): void {
    if (this.inOutage) return;
    this.inOutage = true;
    this.logger.warn(
      `${this.what} unavailable during ${operation}, failing open: ${errorMessage(error)}`,
    );
  }

  succeeded(): void {
    if (!this.inOutage) return;
    this.inOutage = false;
    this.logger.log(`${this.what} reachable again`);
  }
}
