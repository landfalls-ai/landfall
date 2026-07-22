import { Injectable, LoggerService, LogLevel, Scope } from '@nestjs/common';
import { trace } from '@opentelemetry/api';

/**
 * Shape of a single structured log line emitted by {@link StructuredLogger}.
 */
export interface StructuredLogRecord {
  level: LogLevel;
  message: string;
  context?: string;
  timestamp: string;
  [key: string]: unknown;
}

/**
 * A {@link LoggerService} implementation that emits structured JSON log lines.
 *
 * Each entry contains, at minimum: `level`, `message`, `context` and
 * `timestamp`. Additional arguments passed to the log methods are collected
 * under a `details` field so downstream log processors receive machine-parseable
 * output rather than free-form text.
 */
@Injectable({ scope: Scope.TRANSIENT })
export class StructuredLogger implements LoggerService {
  constructor(private context?: string) {}

  setContext(context: string): void {
    this.context = context;
  }

  log(message: unknown, ...optionalParams: unknown[]): void {
    this.emit('log', message, optionalParams);
  }

  error(message: unknown, ...optionalParams: unknown[]): void {
    this.emit('error', message, optionalParams);
  }

  warn(message: unknown, ...optionalParams: unknown[]): void {
    this.emit('warn', message, optionalParams);
  }

  debug(message: unknown, ...optionalParams: unknown[]): void {
    this.emit('debug', message, optionalParams);
  }

  verbose(message: unknown, ...optionalParams: unknown[]): void {
    this.emit('verbose', message, optionalParams);
  }

  fatal(message: unknown, ...optionalParams: unknown[]): void {
    this.emit('fatal', message, optionalParams);
  }

  private emit(level: LogLevel, message: unknown, optionalParams: unknown[]): void {
    // Nest passes the context as the last string argument on some call paths.
    let context = this.context;
    const details = [...optionalParams];
    if (details.length > 0 && typeof details[details.length - 1] === 'string') {
      context = details.pop() as string;
    }

    const record: StructuredLogRecord = {
      level,
      message: this.stringifyMessage(message),
      context,
      timestamp: new Date().toISOString(),
    };

    // Correlate the log line with the active span so logs and traces can be
    // joined in the backend. No-op when no span is active (e.g. tracing off).
    const spanContext = trace.getActiveSpan()?.spanContext();
    if (spanContext) {
      record.traceId = spanContext.traceId;
      record.spanId = spanContext.spanId;
    }

    if (details.length > 0) {
      record.details = details.length === 1 ? details[0] : details;
    }

    const line = JSON.stringify(record);
    if (level === 'error' || level === 'fatal') {
      process.stderr.write(`${line}\n`);
    } else {
      process.stdout.write(`${line}\n`);
    }
  }

  private stringifyMessage(message: unknown): string {
    if (typeof message === 'string') {
      return message;
    }
    if (message instanceof Error) {
      return message.stack ?? message.message;
    }
    try {
      return JSON.stringify(message);
    } catch {
      return String(message);
    }
  }
}

/**
 * Factory for a structured JSON {@link LoggerService}.
 *
 * @param context optional logging context (typically a class or module name).
 */
export function createLogger(context?: string): LoggerService {
  return new StructuredLogger(context);
}
