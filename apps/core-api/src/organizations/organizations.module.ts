import { Module } from '@nestjs/common';
import { AuditModule } from '@landfall/observability';
import { OrganizationsController } from './organizations.controller';
import { GuestJoinController } from './guest-join.controller';
import { GovernanceSettingsController } from './governance-settings.controller';
import { MembersController } from './members.controller';
import { OrganizationsService } from './organizations.service';
import { PlansSeedService } from './plans-seed.service';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { DemoModule } from '../demo/demo.module';

/**
 * Organizations/tenancy module (US2). Provides org provisioning + reads and
 * seeds the minimal plan set. Relies on the global PersistenceModule (Prisma)
 * and EventsModule (OutboxService); imports AuditModule for the audit writer.
 * Imports DemoModule (feature 036) so org creation can trigger the first-run
 * guided demo seed — the dependency runs this direction only (DemoModule does
 * NOT import OrganizationsModule) to avoid a circular module graph.
 */
@Module({
  imports: [AuditModule, DemoModule],
  controllers: [OrganizationsController, GuestJoinController, GovernanceSettingsController, MembersController],
  providers: [OrganizationsService, PlansSeedService, SessionAuthGuard],
  exports: [OrganizationsService],
})
export class OrganizationsModule {}
