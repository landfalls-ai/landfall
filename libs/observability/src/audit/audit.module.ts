import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { AppConfigService } from '@landfall/config';
import { PersistenceModule } from '@landfall/persistence';
import { AuditInterceptor } from './audit.interceptor';
import { AuditService } from './audit.service';
import { AUDIT_SINK } from './audit-sink';
import { PostgresAuditSink } from './postgres-audit-sink';
import { resolveAuditSink } from './resolve-audit-sink';

/**
 * Registers the {@link AuditInterceptor} globally so that every state-changing
 * HTTP request is audited by default, and provides the {@link AuditService}
 * used to persist records to the append-only audit store. Import this module
 * once in the root application module.
 *
 * Pluggable-core T114: the store behind `AuditService` is the sink bound at
 * {@link AUDIT_SINK}, chosen by `AUDIT_SINK` / `AUDIT_SINK_FANOUT`
 * (`AppConfigService.auditSink`). `AppConfigModule` is global, so the config
 * service is injectable here without importing it.
 */
@Module({
  imports: [PersistenceModule],
  providers: [
    PostgresAuditSink,
    {
      provide: AUDIT_SINK,
      useFactory: (config: AppConfigService, postgres: PostgresAuditSink) => resolveAuditSink(config, postgres),
      inject: [AppConfigService, PostgresAuditSink],
    },
    AuditService,
    AuditInterceptor,
    {
      provide: APP_INTERCEPTOR,
      useClass: AuditInterceptor,
    },
  ],
  exports: [AuditInterceptor, AuditService, AUDIT_SINK, PostgresAuditSink],
})
export class AuditModule {}
