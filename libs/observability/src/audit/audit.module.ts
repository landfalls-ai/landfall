import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { AuditInterceptor } from './audit.interceptor';

/**
 * Registers the {@link AuditInterceptor} globally so that every state-changing
 * HTTP request is audited by default. Import this module once in the root
 * application module.
 */
@Module({
  providers: [
    AuditInterceptor,
    {
      provide: APP_INTERCEPTOR,
      useClass: AuditInterceptor,
    },
  ],
  exports: [AuditInterceptor],
})
export class AuditModule {}
