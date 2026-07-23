// scribe.module.ts — postmortem consolidation (feature 008). Event-sourced on the
// incident timeline (imports IncidentsModule); the draft is projected by
// @landfall/scribe. Read-only — no external publish (feature 009).
import { Module } from '@nestjs/common';
import { IncidentsModule } from '../incidents/incidents.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { ScribeController } from './scribe.controller';
import { ScribeService } from './scribe.service';

@Module({
  imports: [IncidentsModule],
  controllers: [ScribeController],
  providers: [ScribeService, SessionAuthGuard],
  exports: [ScribeService],
})
export class ScribeModule {}
