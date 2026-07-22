import { Module } from '@nestjs/common';
import { IncidentsController } from './incidents.controller';
import { IncidentsService } from './incidents.service';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';

/**
 * Incident event backbone module (US7). Provides create / append-event /
 * get-timeline / get-state over an append-only, per-incident-ordered event
 * stream. Relies on the global PersistenceModule (Prisma), EventsModule
 * (OutboxService) and AuthModule (OpenFgaService/PoliciesGuard).
 */
@Module({
  controllers: [IncidentsController],
  providers: [IncidentsService, SessionAuthGuard],
  exports: [IncidentsService],
})
export class IncidentsModule {}
