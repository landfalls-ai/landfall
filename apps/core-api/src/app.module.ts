// core-api application root module.
// Wires the shared foundations every service inherits (config + health/observability).
import { Module } from '@nestjs/common';
import { AppConfigModule } from '@situ/config';
import { AuditModule, HealthModule } from '@situ/observability';
import { AppController } from './app.controller';

@Module({
  imports: [AppConfigModule.forRoot(), HealthModule, AuditModule],
  controllers: [AppController],
})
export class AppModule {}
