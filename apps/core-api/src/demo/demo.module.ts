// demo.module.ts — feature 036: the first-run guided demo. Seeds ONE synthetic
// incident (+ the hosted LocalStack's CTF flags) on org creation, and gates the
// investigator's start behind the dual-connection wizard (hosted LocalStack
// reachable + coding agent joined). Event-sourced on the incident timeline
// (imports IncidentsModule for IncidentsService); no new persistence.
import { Module } from '@nestjs/common';
import { IncidentsModule } from '../incidents/incidents.module';
import { DiagnosisModule } from '../diagnosis/diagnosis.module';
import { ScribeModule } from '../scribe/scribe.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { DemoController } from './demo.controller';
import { DemoSeedService } from './demo-seed.service';
import { DemoConnectionService } from './demo-connection.service';
import { DemoAutoArchiveService } from './demo-auto-archive.service';

@Module({
  // Agent-join detection reuses presenceFromTimeline() directly (a pure function
  // over the timeline, not EdgeService) — no EdgeModule import needed.
  // Feature 046 (FR-013): the demo sandbox is seeded as an ORDINARY AWS
  // integration connection through the same service an administrator uses — hence
  // the IntegrationsModule import, and hence no demo-specific provider anywhere.
  imports: [IncidentsModule, DiagnosisModule, ScribeModule, IntegrationsModule],
  controllers: [DemoController],
  providers: [DemoSeedService, DemoConnectionService, DemoAutoArchiveService, SessionAuthGuard],
  exports: [DemoSeedService, DemoConnectionService],
})
export class DemoModule {}
