// vetting.module.ts — wires the confidence & context-vetting feature (029). A
// thin NestJS module over the pure @landfall/vetting lib: the controller exposes
// flag/vote/restore/override/path + read projections; the service appends the
// event-sourced vetting events and applies the corroborated quarantine policy.
// Reuses IncidentsModule (timeline append/read + RLS tenancy + realtime fan-out).
//
// Feature 034 extends this SAME module rather than adding a sibling: admission
// (the gate IN) and quarantine (the way OUT) are one concern, they share one
// pure lib, and they compose in one `context-filter.ts`. Splitting them across
// two modules is exactly the drift the brief warned about.
import { Module } from '@nestjs/common';
import { AuditModule } from '@landfall/observability';
import { IncidentsModule } from '../incidents/incidents.module';
import { EdgeModule } from '../edge/edge.module';
import { SignalsModule } from '../signals/signals.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { VettingController } from './vetting.controller';
import { VettingService } from './vetting.service';
import { AdmissionController } from './admission.controller';
import { AdmissionPolicyController } from './admission-policy.controller';
import { ADMISSION_SERVICE, GOVERNANCE_SERVICE } from './injection-tokens';
import { AdmissionService } from './admission.service';
import { AdmissionGateService } from './admission-gate.service';
import { VerificationService } from './verification.service';
import { ParticipantActorService } from './participant-actor.service';
import { GovernanceController } from './governance.controller';
import { GovernanceService } from './governance.service';

@Module({
  // SignalsModule supplies the credential-proxied read the verification service
  // uses to re-resolve a claim's descriptor — the platform's own check, which is
  // what keeps auto-admission out of an agent's hands.
  // EdgeModule supplies the grant check that proves an AGENT — not the human
  // whose edge session it holds — is the one voting (#249). Safe to import: it
  // imports only IncidentsModule and nothing imports VettingModule back from
  // there, so this adds no cycle (unlike the AdmissionGateService case).
  // AuditModule supplies the AuditService `AdmissionPolicyController` writes
  // the semantic `governance.settings.changed` entry with (feature
  // 20260903-101046, research.md R8) — the `mcp.tool.call` precedent, so a mode
  // change is legible in the audit view rather than only as a PATCH URL. Same
  // import EdgeModule already carries for the guardrail journal.
  imports: [IncidentsModule, SignalsModule, EdgeModule, AuditModule],
  // Feature 20260903-101046 (shared-context governance): the governance READ
  // view lives in this same module for the reason 034 gave — admission (the
  // way in), quarantine (the way out) and now the view of what is in are one
  // concern over one pure lib. `GovernanceService` reads FR-030's roster off
  // EdgeModule's exported `JoinedHumansService` — the ONE instance the quorum
  // denominator uses — so the widget's "n of m humans" is the number the
  // verdict was actually computed against.
  controllers: [VettingController, AdmissionController, AdmissionPolicyController, GovernanceController],
  providers: [
    // Feature 20260904-095747: token aliases for lazy ModuleRef resolution from edge/ and scribe/ (see injection-tokens.ts).
    { provide: ADMISSION_SERVICE, useExisting: AdmissionService },
    { provide: GOVERNANCE_SERVICE, useExisting: GovernanceService },
    VettingService,
    AdmissionService,
    AdmissionGateService,
    VerificationService,
    ParticipantActorService,
    GovernanceService,
    SessionAuthGuard,
  ],
  exports: [ADMISSION_SERVICE, GOVERNANCE_SERVICE, VettingService, AdmissionService, GovernanceService],
})
export class VettingModule {}
