import { Module } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';
import { HealthController, ReadinessIndicator } from './health.controller';

/**
 * Health module exposing liveness (`/health/live`) and readiness
 * (`/health/ready`) probes via `@nestjs/terminus`.
 */
@Module({
  imports: [TerminusModule],
  controllers: [HealthController],
  providers: [ReadinessIndicator],
})
export class HealthModule {}
