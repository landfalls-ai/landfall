// cluster-agents.module.ts: the session-facing half of the cluster agent feature
// (specs/20261003-020000-k8s-cluster-agent): the administrator's token routes and cluster
// list (S3), a person involving or uninvolving a cluster (S9), and the liveness sweep (S5).
// Mounted in core-api's root (the routes) and the background-worker's (the sweep, which
// `ScheduledJobRegistry` runs only where `BACKGROUND_ROLES` includes `sweeps`). The agent's
// own protocol is `ClusterAgentProtocolModule`, which this module does not import.
import { Module } from '@nestjs/common';
import { IncidentsModule } from '../incidents/incidents.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { ClusterAgentCoreModule } from './cluster-agent-core.module';
import { ClusterAgentAdminController, MysqlAgentAdminController } from './cluster-agent-admin.controller';
import { ClusterAgentAdminService } from './cluster-agent-admin.service';
import { ClusterAgentSweepJob } from './cluster-agent-sweep.job';
import { ClusterInvolvementController } from './cluster-involvement.controller';
import { ClusterInvolvementService } from './cluster-involvement.service';

@Module({
  imports: [ClusterAgentCoreModule, IntegrationsModule, IncidentsModule],
  controllers: [ClusterAgentAdminController, MysqlAgentAdminController, ClusterInvolvementController],
  providers: [ClusterAgentAdminService, ClusterInvolvementService, ClusterAgentSweepJob, SessionAuthGuard],
})
export class ClusterAgentsModule {}
