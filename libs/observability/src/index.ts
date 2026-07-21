// @situ/observability — Phase 2 Foundational (T010, T011, audit scaffold of T020).

// Health (liveness + readiness probes) — FR-004
export { HealthModule } from './health/health.module';
export {
  HealthController,
  ReadinessIndicator,
} from './health/health.controller';

// Structured logging
export {
  StructuredLogger,
  createLogger,
  type StructuredLogRecord,
} from './logging/structured-logger';
export { LoggerModule, STRUCTURED_LOGGER } from './logging/logger.module';

// Telemetry (minimal OpenTelemetry bootstrap; full pipeline in T083/US9)
export { initTelemetry, getTracer } from './telemetry';

// Audit-by-default
export {
  AuditInterceptor,
  type AuditRecord,
} from './audit/audit.interceptor';
export { AuditModule } from './audit/audit.module';
export {
  AuditService,
  type AuditEntryInput,
} from './audit/audit.service';
