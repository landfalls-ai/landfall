// workflows.module.ts — feature 20260818 (incident-lifecycle-workflows).
// `PrismaService`/the `EVENT_BUS` port come from the `@Global` PersistenceModule/
// EventsModule (same convention as OrgMemoryModule's own header comment).
// One-directional imports only — IncidentsModule/SignalsModule/
// RemediationModule/IntegrationsModule are all imported here; NONE of them
// import this module back, so there is no cycle (WorkflowStepRunnerService
// is event-bus-reactive, not directly injected into IncidentsService — see
// that service's own header comment for why).
import { Module } from '@nestjs/common';
import { IncidentsModule } from '../incidents/incidents.module';
import { SignalsModule } from '../signals/signals.module';
import { RemediationModule } from '../remediation/remediation.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { WorkflowConfigController } from './workflow-config.controller';
import { WorkflowConfigService } from './workflow-config.service';
import { WorkflowStepRunnerService } from './workflow-step-runner.service';

@Module({
  imports: [IncidentsModule, SignalsModule, RemediationModule, IntegrationsModule],
  controllers: [WorkflowConfigController],
  providers: [WorkflowConfigService, WorkflowStepRunnerService, SessionAuthGuard],
  // Nothing outside this module needs to inject either service — the runner
  // subscribes to the event bus itself (onModuleInit), and the config
  // service is only reached through this module's own controller.
  exports: [],
})
export class WorkflowsModule {}
