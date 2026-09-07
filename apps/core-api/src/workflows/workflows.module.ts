// workflows.module.ts — feature 20260818 (incident-lifecycle-workflows).
// `PrismaService`/the `EVENT_BUS` port come from the `@Global` PersistenceModule/
// EventsModule (same convention as OrgMemoryModule's own header comment).
// One-directional imports only — IncidentsModule/SignalsModule/
// RemediationModule/IntegrationsModule are all imported here; NONE of them
// import this module back, so there is no cycle (the workflow runner is
// event-bus-reactive, not directly injected into IncidentsService — see
// that service's own header comment for why).
//
// pluggable-core T118 (research R24): the runner is a port. WORKFLOW_RUNNER is
// bound from `config.workflowRunner` (`steps` = WorkflowStepRunnerService,
// `memory` = the recording runner), and WorkflowStepSubscriber owns the NATS
// subscription and calls whichever runner is bound.
import { Module } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { IncidentsModule } from '../incidents/incidents.module';
import { SignalsModule } from '../signals/signals.module';
import { RemediationModule } from '../remediation/remediation.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { resolveWorkflowRunner } from './resolve-workflow-runner';
import { WORKFLOW_RUNNER } from './runner.port';
import { WorkflowConfigController } from './workflow-config.controller';
import { WorkflowConfigService } from './workflow-config.service';
import { WorkflowStepRunnerService } from './workflow-step-runner.service';
import { WorkflowStepSubscriber } from './workflow-step-subscriber';

@Module({
  imports: [IncidentsModule, SignalsModule, RemediationModule, IntegrationsModule],
  controllers: [WorkflowConfigController],
  providers: [
    WorkflowConfigService,
    WorkflowStepRunnerService,
    { provide: WORKFLOW_RUNNER, useFactory: resolveWorkflowRunner, inject: [AppConfigService, WorkflowStepRunnerService] },
    WorkflowStepSubscriber,
    SessionAuthGuard,
  ],
  // Nothing outside this module needs to inject any of these — the subscriber
  // listens to the event bus itself (onModuleInit), and the config service is
  // only reached through this module's own controller.
  exports: [],
})
export class WorkflowsModule {}
