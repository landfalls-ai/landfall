// gateway application root module — the edge/BFF (T023).
//
// Wires the shared foundations (config + health/observability), the auth layer
// (path-based `/o/:slug` tenant resolution + JWT verification), and per-edge
// rate limiting (FR-010). The TenantContextMiddleware runs on every route so
// the resolved tenant is available to guards and route handlers.
//
// TODO: route proxying/composition to core-api and billing is added here once
// those downstream endpoints land; the gateway does not proxy yet.
import { MiddlewareConsumer, Module, NestModule, RequestMethod } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuthModule, TenantContextMiddleware } from '@landfall/auth';
import { AppConfigModule } from '@landfall/config';
import { AuditModule, HealthModule } from '@landfall/observability';
import { WhoAmIController } from './whoami.controller';

@Module({
  imports: [
    AppConfigModule.forRoot(),
    HealthModule,
    AuditModule,
    AuthModule.forRoot(),
    ThrottlerModule.forRoot([{ ttl: 60000, limit: 100 }]),
  ],
  controllers: [WhoAmIController],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply(TenantContextMiddleware)
      .forRoutes({ path: '*', method: RequestMethod.ALL });
  }
}
