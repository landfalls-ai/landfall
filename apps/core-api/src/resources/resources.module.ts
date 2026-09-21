// resources.module.ts — specs/20260921-112107-widget-resource-identity (T011).
// The organisation's per-entity resource page. Imports ArchitectureMapModule
// for the ARCHITECTURE_MAP_STORE token (`findElementByKeys`, research.md R4);
// PersistenceModule/AuthModule are @Global. SessionAuthGuard is provided here
// the way IncidentsModule/HeartbeatsModule provide it for their own controllers.
import { Module } from '@nestjs/common';
import { ArchitectureMapModule } from '../architecture-map/architecture-map.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { ResourcesController } from './resources.controller';
import { ResourcesService } from './resources.service';

@Module({
  imports: [ArchitectureMapModule],
  controllers: [ResourcesController],
  providers: [ResourcesService, SessionAuthGuard],
  exports: [ResourcesService],
})
export class ResourcesModule {}
