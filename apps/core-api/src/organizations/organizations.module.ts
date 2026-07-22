import { Module } from '@nestjs/common';
import { AuditModule } from '@landfall/observability';
import { OrganizationsController } from './organizations.controller';
import { OrganizationsService } from './organizations.service';
import { PlansSeedService } from './plans-seed.service';

/**
 * Organizations/tenancy module (US2). Provides org provisioning + reads and
 * seeds the minimal plan set. Relies on the global PersistenceModule (Prisma)
 * and EventsModule (OutboxService); imports AuditModule for the audit writer.
 */
@Module({
  imports: [AuditModule],
  controllers: [OrganizationsController],
  providers: [OrganizationsService, PlansSeedService],
  exports: [OrganizationsService],
})
export class OrganizationsModule {}
