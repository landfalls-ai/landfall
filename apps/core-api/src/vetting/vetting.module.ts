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
import { IncidentsModule } from '../incidents/incidents.module';
import { EdgeModule } from '../edge/edge.module';
import { SignalsModule } from '../signals/signals.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { VettingController } from './vetting.controller';
import { VettingService } from './vetting.service';
import { AdmissionController } from './admission.controller';
import { AdmissionPolicyController } from './admission-policy.controller';
import { AdmissionService } from './admission.service';
import { AdmissionGateService } from './admission-gate.service';
import { VerificationService } from './verification.service';
import { ParticipantActorService } from './participant-actor.service';

@Module({
  // SignalsModule supplies the credential-proxied read the verification service
  // uses to re-resolve a claim's descriptor — the platform's own check, which is
  // what keeps auto-admission out of an agent's hands.
  // EdgeModule supplies the grant check that proves an AGENT — not the human
  // whose edge session it holds — is the one voting (#249). Safe to import: it
  // imports only IncidentsModule and nothing imports VettingModule back from
  // there, so this adds no cycle (unlike the AdmissionGateService case).
  imports: [IncidentsModule, SignalsModule, EdgeModule],
  controllers: [VettingController, AdmissionController, AdmissionPolicyController],
  providers: [VettingService, AdmissionService, AdmissionGateService, VerificationService, ParticipantActorService, SessionAuthGuard],
  exports: [VettingService, AdmissionService],
})
export class VettingModule {}
