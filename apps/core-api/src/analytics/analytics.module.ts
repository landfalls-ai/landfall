// analytics.module.ts — feature 102.
//
// GLOBAL on purpose. The emitter is reached from auth, onboarding,
// organizations, incidents, invitations and remediation, and requiring each of
// those modules to import it would mean a forgotten import is a silently
// missing event — which is the exact failure this feature exists to eliminate.
// It exports nothing else and holds no state that could couple those modules
// together, so the usual objection to a global module does not apply.
//
// The listener is registered here too. It subscribes to the incident event bus
// and is the entirety of the war-room story (research R1).

import { Global, Module } from '@nestjs/common';
import { EventsModule } from '@landfall/events';
import { AnalyticsService } from './analytics.service';
import { IncidentAnalyticsListener } from './incident-analytics.listener';

@Global()
@Module({
  imports: [EventsModule],
  providers: [AnalyticsService, IncidentAnalyticsListener],
  exports: [AnalyticsService],
})
export class AnalyticsModule {}
