import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { PersistenceModule } from '@landfall/persistence';
import { AuditInterceptor } from './audit.interceptor';
import { AuditService } from './audit.service';

/**
 * Registers the {@link AuditInterceptor} globally so that every state-changing
 * HTTP request is audited by default, and provides the {@link AuditService}
 * used to persist records to the append-only audit store. Import this module
 * once in the root application module.
 */
@Module({
  imports: [PersistenceModule],
  providers: [
    AuditService,
    AuditInterceptor,
    {
      provide: APP_INTERCEPTOR,
      useClass: AuditInterceptor,
    },
  ],
  exports: [AuditInterceptor, AuditService],
})
export class AuditModule {}
