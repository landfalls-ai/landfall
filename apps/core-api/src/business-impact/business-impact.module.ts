// business-impact.module.ts — specs/20261017-business-process-impact.
//
// DEFAULT-OFF: with BUSINESS_IMPACT_ENABLED unset the controllers are not registered, so the catalog,
// impact and report routes do not exist (404, not 403). The service is always provided so the manager
// brief can ask it lazily; the brief itself checks the same flag and then adds nothing at all.
import { Module, type Type } from '@nestjs/common';
import { IncidentsModule } from '../incidents/incidents.module';
import { ArchitectureMapModule } from '../architecture-map/architecture-map.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { BusinessCatalogController, BusinessImpactController } from './business-impact.controller';
import { BusinessImpactService } from './business-impact.service';
import { ProcessSloBindingsRepository } from './process-slo-bindings.repository';
import { ProcessSubscriptionsRepository } from './process-subscriptions.repository';
import { isBusinessImpactEnabled } from './business-impact-flag';

const controllers: Type<unknown>[] = isBusinessImpactEnabled() ? [BusinessCatalogController, BusinessImpactController] : [];

@Module({
  imports: [IncidentsModule, ArchitectureMapModule],
  controllers,
  providers: [BusinessImpactService, ProcessSloBindingsRepository, ProcessSubscriptionsRepository, SessionAuthGuard],
  exports: [BusinessImpactService],
})
export class BusinessImpactModule {}
