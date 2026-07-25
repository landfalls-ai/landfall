import { Module } from '@nestjs/common';
import { AuditModule } from '@landfall/observability';
import { OrganizationsController } from './organizations.controller';
import { GuestJoinController } from './guest-join.controller';
import { OrganizationsService } from './organizations.service';
import { PlansSeedService } from './plans-seed.service';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';

/**
 * Organizations/tenancy module (US2). Provides org provisioning + reads and
 * seeds the minimal plan set. Relies on the global PersistenceModule (Prisma)
 * and EventsModule (OutboxService); imports AuditModule for the audit writer.
 */
@Module({
  imports: [AuditModule],
  controllers: [OrganizationsController, GuestJoinController],
  providers: [OrganizationsService, PlansSeedService, SessionAuthGuard],
  exports: [OrganizationsService],
})
export class OrganizationsModule {}
