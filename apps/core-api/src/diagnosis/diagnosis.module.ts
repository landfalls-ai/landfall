import { Module } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { IncidentsModule } from '../incidents/incidents.module';
import { DashboardsModule } from '../dashboards/dashboards.module';
import { SignalsModule } from '../signals/signals.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
// feature 034: both agent-context assembly boundaries need the tenant's
// EFFECTIVE admission gate (product switch AND tenant flag) before they can
// filter a turn's context. VettingModule exports AdmissionService for exactly
// this — the same module that already owns the quarantine half of the filter.
import { VettingModule } from '../vetting/vetting.module';
// Feature 054: ports.orgMemory (diagnosis) and the chat lookup both call
// OrgMemoryReadService — the one read seam every consumer shares (R14).
import { OrgMemoryModule } from '../org-memory/org-memory.module';
// specs/20260921-101054-war-room-chat-context (FR-025, R9): the versioned
// instructions document. AgentDefinitionService writes through it and the run
// composes `orgInstructions` from it. InstructionsModule imports nothing from
// this app's cycle-prone modules, so this edge is safe.
import { InstructionsModule } from '../instructions/instructions.module';
// specs/20261010-cost-guardrails: the guard DiagnosisService and ChatReactionService ask before a model
// call. It imports only the observability audit module, so this edge cannot close a cycle.
import { AiGuardrailsModule } from '../ai-guardrails/ai-guardrails.module';
import { DiagnosisController } from './diagnosis.controller';
import { DiagnosisLauncher } from './diagnosis-launcher';
import { DiagnosisService } from './diagnosis.service';
import { ChatReactionService } from './chat-reaction.service';
import { SharedRateWindow } from './shared-rate-window';
// Feature 20260819 (Org-Editable Agent Definitions, "Beacon"): needs no new
// module import — AgentDefinitionService only depends on the global
// PrismaService and the ESM dynamic import already used by DiagnosisService.
import { AgentDefinitionController } from './agent-definition.controller';
import { AgentDefinitionService } from './agent-definition.service';
// pluggable-core T020: the CJS half of the model-provider port. The resolver
// owns the single table of per-provider defaults and the timeline label;
// DiagnosisService and ChatReactionService inject the token and hand its
// `config` to the ESM engine's buildModel(config).
import { MODEL_PROVIDER } from './model-provider.token';
import { resolveModelProvider } from './resolve-model-provider';
// specs/20260921-101054-war-room-chat-context (FR-026): reads the alert-linked
// runbooks at run start through @landfall/net-policy; depends on the global
// AppConfigService only.
import { RunbookReaderService } from './runbook-reader.service';

@Module({
  imports: [IncidentsModule, DashboardsModule, SignalsModule, VettingModule, OrgMemoryModule, InstructionsModule, AiGuardrailsModule],
  controllers: [DiagnosisController, AgentDefinitionController],
  // ChatReactionService (feature 026) subscribes to incident events on the global
  // NATS bus at init and reacts to human chat questions. SharedRateWindow
  // (feature 20260818-202035, T002) is its cross-instance-safe rate limiter.
  // 20260825-service-extraction-roadmap US1: DiagnosisLauncher is the ONLY
  // sanctioned run starter (inline vs queue per DIAGNOSIS_EXECUTION); it is
  // what call sites import, while DiagnosisService.startRun/executeRun stay
  // reachable for the launcher and the background worker's consumer alone.
  providers: [
    DiagnosisService,
    DiagnosisLauncher,
    ChatReactionService,
    AgentDefinitionService,
    SessionAuthGuard,
    SharedRateWindow,
    RunbookReaderService,
    { provide: MODEL_PROVIDER, useFactory: resolveModelProvider, inject: [AppConfigService] },
  ],
  exports: [DiagnosisService, DiagnosisLauncher, MODEL_PROVIDER],
})
export class DiagnosisModule {}
