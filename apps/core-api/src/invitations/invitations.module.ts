import { Module } from '@nestjs/common';
import { AuditModule } from '@landfall/observability';
import { InvitationsController } from './invitations.controller';
import { InvitationsService } from './invitations.service';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';

/**
 * Teammate invitations module (US3). Provides invite/list/revoke/accept.
 * Relies on the global PersistenceModule (Prisma), EventsModule (OutboxService)
 * and AppConfigModule; imports AuditModule for the audit writer.
 */
@Module({
  imports: [AuditModule],
  controllers: [InvitationsController],
  providers: [InvitationsService, SessionAuthGuard],
})
export class InvitationsModule {}
