// buzz.module.ts — the Buzz integration's server-side surface (feature
// 20260905-104436-buzz-acp-integration): the org's connection (admin routes,
// key custody in the secrets backend), the reactor that turns incident facts
// into posts through the comms gate, the retry sweep, and the canvas mirror.
// The inbound trigger route lives with the other triggers
// (`apps/core-api/src/triggers/buzz-webhook.controller.ts`), and the comms
// adapter is registered by CommsService — this module owns no egress of its
// own (research.md D10).
import { Module } from '@nestjs/common';
import { AuditModule } from '@landfall/observability';
import { IncidentsModule } from '../incidents/incidents.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { CommsModule } from '../comms/comms.module';
import { DashboardsModule } from '../dashboards/dashboards.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { BuzzConnectionController } from './buzz-connection.controller';
import { BuzzConnectionService } from './buzz-connection.service';
import { BuzzDeliveryRepository } from './buzz-delivery.repository';
import { BuzzPostPipeline } from './buzz-post.pipeline';
import { BuzzReactorService } from './buzz-reactor.service';
import { BuzzDeliverySweepService } from './buzz-delivery-sweep.service';
import { BuzzCanvasService } from './buzz-canvas.service';

@Module({
  imports: [AuditModule, IncidentsModule, IntegrationsModule, CommsModule, DashboardsModule],
  controllers: [BuzzConnectionController],
  providers: [
    SessionAuthGuard,
    BuzzConnectionService,
    BuzzDeliveryRepository,
    BuzzPostPipeline,
    BuzzReactorService,
    BuzzDeliverySweepService,
    BuzzCanvasService,
  ],
  exports: [BuzzConnectionService],
})
export class BuzzModule {}
