// @landfall/observability — Phase 2 Foundational (T010, T011, audit scaffold of T020).

// Health (liveness + readiness probes) — FR-004
export {
  HealthModule,
  type HealthModuleAsyncOptions,
} from './health/health.module';
export {
  HealthController,
  ReadinessIndicator,
} from './health/health.controller';
// Readiness contract: each service declares the dependencies that gate its own
// `/health/ready` (issue #161).
export {
  DEFAULT_READINESS_TIMEOUT_MS,
  READINESS_CHECKS,
  READINESS_TIMEOUT_MS,
  ReadinessTimeoutError,
  prismaReadinessCheck,
  runReadinessCheck,
  type ReadinessCheck,
} from './health/readiness';

// Structured logging
export {
  StructuredLogger,
  createLogger,
  type StructuredLogRecord,
} from './logging/structured-logger';
export { LoggerModule, STRUCTURED_LOGGER } from './logging/logger.module';

// Telemetry — real OpenTelemetry SDK bootstrap + OTLP export pipeline (T083/US9)
export { initTelemetry, shutdownTelemetry, getTracer } from './telemetry';

// Distributed trace-context propagation (W3C traceparent) across services.
export {
  injectTraceContext,
  extractTraceContext,
  tracedFetch,
  withSpan,
  markActiveSpanError,
  setActiveSpanAttribute,
} from './propagation';
export { TraceContextMiddleware } from './trace-context.middleware';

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
// The audit sink port (pluggable-core US5 / T114): `AuditService.record`
// delegates to whatever `AUDIT_SINK` resolves to. The conformance suite is NOT
// on this barrel — import it from `@landfall/observability/conformance`.
export {
  AUDIT_SINK,
  AuditSinkUnavailableError,
  type AuditSink,
  type AuditSinkCapabilities,
} from './audit/audit-sink';
export { PostgresAuditSink } from './audit/postgres-audit-sink';
export {
  InMemoryAuditSink,
  type InMemoryAuditSinkOptions,
} from './audit/in-memory-audit-sink';
export { FanOutAuditSink } from './audit/fan-out-audit-sink';
export {
  AUDIT_FANOUT_SINKS,
  resolveAuditSink,
  type AuditSinkConfig,
} from './audit/resolve-audit-sink';
// Tamper-evidence: hash-chain verifier + canonical hashing helpers (T081).
export {
  verifyAuditChain,
  verifyAuditEntries,
  type AuditChainEntry,
  type AuditChainResult,
} from './audit/audit.verify';
export {
  computeEntryHash,
  canonicalJson,
  type AuditHashFields,
} from './audit/audit.hash';

// Scheduled jobs — single-owner cron registry (specs/20260906-202137-pluggable-core R11).
export {
  DEFAULT_JOB_LOCK_TTL_MS,
  SCHEDULED_JOB_METADATA_KEY,
  SCHEDULED_JOB_REGISTRY_OPTIONS,
  ScheduledJobProvider,
  ScheduledJobRegistry,
  jobLockKey,
  type JobResult,
  type JobState,
  type ScheduledJob,
  type ScheduledJobRegistryOptions,
} from './schedule';
