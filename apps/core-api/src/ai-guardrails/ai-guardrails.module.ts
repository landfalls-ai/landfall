import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { AiGuardrailExceptionFilter } from './ai-guardrail-exception.filter';
import { AuditModule as ObservabilityAuditModule } from '@landfall/observability';
import { SharedRateWindow } from '../diagnosis/shared-rate-window';
import { AiGuardrailsService } from './ai-guardrails.service';
import { AiModelLimiter } from './ai-model-limiter';

/**
 * specs/20261010-cost-guardrails: the guard every model call site asks, and the fair-share limiter.
 *
 * NOT @Global on purpose. Each module that makes a model call imports this one explicitly, so a
 * process whose module graph reaches a call site always gets the guard: the API, the background worker
 * and the realtime gateway each build their own graph, and a global module is only present where
 * something imported it. The guard is injected `@Optional()` so a unit spec can build a service
 * without it, and `ai-guardrails-wiring.spec.ts` proves it resolves in the real graphs.
 *
 * It has no controller, so importing it never adds a route to a process that only wanted the guard
 * (the background worker's HTTP listener exists for health checks alone). The admin usage read lives in
 * `AiUsageModule` (ai-usage.module.ts), which only the API imports.
 */
@Module({
  imports: [ObservabilityAuditModule],
  // SharedRateWindow only needs the shared Redis client, which is a global provider. Providing it here
  // is the same arrangement as ArchitectureModule: its only state is a warn-once flag.
  // The filter adds `Retry-After` to a refused call (a rolling window, a cooldown, the global cap). APP_FILTER
  // is app wide, and it only ever matches AiGuardrailException, so it changes nothing else.
  providers: [AiGuardrailsService, AiModelLimiter, SharedRateWindow, { provide: APP_FILTER, useClass: AiGuardrailExceptionFilter }],
  exports: [AiGuardrailsService],
})
export class AiGuardrailsModule {}
