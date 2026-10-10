import { Module } from '@nestjs/common';
import { AuditModule as ObservabilityAuditModule } from '@landfall/observability';
import { OnboardingModule } from '../onboarding/onboarding.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { AiGuardrailsModule } from './ai-guardrails.module';
import { AiUsageController } from './ai-usage.controller';

/**
 * The admin-only usage read (`GET /o/:slug/ai-usage`). Imported by the API's AppModule only.
 *
 * Its own file, not part of ai-guardrails.module.ts, on purpose: OnboardingModule imports the guard module
 * (for the organizations-per-person cap), and this module imports OnboardingModule (for MeService), so
 * keeping both in one file closed a require cycle that Nest reported as an undefined import.
 */
@Module({
  imports: [AiGuardrailsModule, ObservabilityAuditModule, OnboardingModule],
  controllers: [AiUsageController],
  providers: [SessionAuthGuard],
})
export class AiUsageModule {}
