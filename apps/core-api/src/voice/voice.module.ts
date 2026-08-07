import { Module } from '@nestjs/common';
import { IncidentsModule } from '../incidents/incidents.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { VoiceController } from './voice.controller';
import { VoiceService } from './voice.service';

/**
 * War-room voice module (feature 020b; real-adapter credential resolution added
 * by feature 051). Room/token orchestration (simulated media adapter by default;
 * a real LiveKit adapter when an organization configures one), consent-gated
 * recording lifecycle, transcript segment ingestion as voice.* timeline events,
 * and a read-only voice summary. Reuses IncidentsService (exported by
 * IncidentsModule) for the audited append path, and IntegrationsService
 * (exported by IntegrationsModule) to resolve a tenant's LiveKit/Whisper
 * connection — no module cycle: IntegrationsModule does not import VoiceModule.
 */
@Module({
  imports: [IncidentsModule, IntegrationsModule],
  controllers: [VoiceController],
  providers: [VoiceService, SessionAuthGuard],
})
export class VoiceModule {}
