import { Injectable, LoggerService, LogLevel, Scope } from '@nestjs/common';
import { trace } from '@opentelemetry/api';
import { logs, SeverityNumber, type Logger as OtelLogger } from '@opentelemetry/api-logs';

/** The instrumentation scope of every log record the structured logger emits. */
export const OTEL_LOGGER_NAME = '@landfall/observability';

/** Nest's levels → OTel severity (number and text). `log` is INFO; `verbose` is TRACE. */
const OTEL_SEVERITY: Record<LogLevel, { number: SeverityNumber; text: string }> = {
  verbose: { number: SeverityNumber.TRACE, text: 'TRACE' },
  debug: { number: SeverityNumber.DEBUG, text: 'DEBUG' },
  log: { number: SeverityNumber.INFO, text: 'INFO' },
  warn: { number: SeverityNumber.WARN, text: 'WARN' },
  error: { number: SeverityNumber.ERROR, text: 'ERROR' },
  fatal: { number: SeverityNumber.FATAL, text: 'FATAL' },
};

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

    this.emitOtel(level, record);
  }

  /**
   * The same record as an OTel log record, through the global `LoggerProvider`. With no SDK,
   * or with `OTEL_LOGS_EXPORTER=none` (the default), that provider has no processor and this
   * is a no-op. The SDK stamps the ACTIVE span's trace and span ids on the record, so the
   * backend joins it to the request's trace without parsing the line. Never throws: a log
   * call must not fail because telemetry did.
   */
  private emitOtel(level: LogLevel, record: StructuredLogRecord): void {
    try {
      const severity = OTEL_SEVERITY[level] ?? OTEL_SEVERITY.log;
      const attributes: Record<string, string> = {};
      if (record.context) attributes['log.context'] = record.context;
      if (record.details !== undefined) attributes['details'] = detailsText(record.details);
      otelLogger().emit({
        severityNumber: severity.number,
        severityText: severity.text,
        body: record.message,
        attributes,
      });
    } catch {
      // Telemetry is best-effort; the stdout line above is the record of truth.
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

/** The structured logger's OTel logger, looked up per call so a provider registered after
 * the first log line (the SDK starts in `bootstrap()`) is used from then on. */
function otelLogger(): OtelLogger {
  return logs.getLogger(OTEL_LOGGER_NAME);
}

/** `details` as one string attribute: a string as it is, anything else as JSON. */
function detailsText(details: unknown): string {
  if (typeof details === 'string') return details;
  try {
    return JSON.stringify(details) ?? String(details);
  } catch {
    return String(details);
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
