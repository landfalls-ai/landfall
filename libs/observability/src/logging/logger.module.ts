import { Global, Module } from '@nestjs/common';
import { createLogger, StructuredLogger } from './structured-logger';

/**
 * Injection token for the shared structured logger instance.
 */
export const STRUCTURED_LOGGER = 'STRUCTURED_LOGGER';

/**
 * Global module that provides a structured JSON {@link StructuredLogger}.
 *
 * Consumers can inject the logger via the {@link STRUCTURED_LOGGER} token or the
 * {@link StructuredLogger} class.
 */
@Global()
@Module({
  providers: [
    StructuredLogger,
    {
      provide: STRUCTURED_LOGGER,
      useFactory: () => createLogger(),
    },
  ],
  exports: [StructuredLogger, STRUCTURED_LOGGER],
})
export class LoggerModule {}
