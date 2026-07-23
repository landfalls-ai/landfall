// integrations.module.ts — Integrations framework surface (feature 018b). Provider
// registry + health-check endpoints; real provider adapters register in later waves.
import { Module } from '@nestjs/common';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { IntegrationsController } from './integrations.controller';
import { IntegrationsService } from './integrations.service';

@Module({
  controllers: [IntegrationsController],
  providers: [IntegrationsService, SessionAuthGuard],
  exports: [IntegrationsService],
})
export class IntegrationsModule {}
