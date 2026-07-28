// slo.module.ts — SLO / error-budget engine (feature 032, Slice A+B of GitHub
// issue #107). Reuses the existing SignalsModule's `PluginRegistry`
// credential-proxy (no new credentialed client, no new integration) and
// `@nestjs/schedule` (a first-party Nest building block, not a bespoke timer)
// for the evaluator tick. No new deployable service; relies on the global
// PersistenceModule (Prisma) and AuthModule (PoliciesGuard).
import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { SignalsModule } from '../signals/signals.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { SloController } from './slo.controller';
import { SloDefinitionsService } from './slo-definitions.service';
import { SloEvaluatorService } from './slo-evaluator.service';
import { SloBurnRateCache } from './slo-burn-rate.cache';

@Module({
  imports: [ScheduleModule.forRoot(), SignalsModule],
  controllers: [SloController],
  providers: [SloDefinitionsService, SloEvaluatorService, SloBurnRateCache, SessionAuthGuard],
  exports: [SloDefinitionsService, SloEvaluatorService, SloBurnRateCache],
})
export class SloModule {}
