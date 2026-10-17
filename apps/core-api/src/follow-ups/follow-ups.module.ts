// follow-ups.module.ts: specs/20261017-120818-jira-follow-ups. Follow-ups are
// event-sourced on the incident timeline (IncidentsModule); a Jira push is a
// comms message (CommsModule); Jira access comes from IntegrationsModule. The
// status sweep (`ownedBy: 'sweeps'`) is registered here and acts only in the
// process holding that role (worker-app.module.ts imports this module too).
import { Module } from '@nestjs/common';
import { IncidentsModule } from '../incidents/incidents.module';
import { CommsModule } from '../comms/comms.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { FollowUpsController } from './follow-ups.controller';
import { FollowUpsService } from './follow-ups.service';
import { FollowUpJiraSyncJob } from './follow-up-jira-sync.job';

@Module({
  imports: [IncidentsModule, CommsModule, IntegrationsModule],
  controllers: [FollowUpsController],
  providers: [FollowUpsService, FollowUpJiraSyncJob, SessionAuthGuard],
  exports: [FollowUpsService],
})
export class FollowUpsModule {}
