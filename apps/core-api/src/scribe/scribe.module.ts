// scribe.module.ts — postmortem consolidation (feature 008). Event-sourced on the
// incident timeline (imports IncidentsModule); the draft is projected by
// @landfall/scribe. Read-only — no external publish (feature 009).
import { Module } from '@nestjs/common';
import { IncidentsModule } from '../incidents/incidents.module';
// Landfall Edge T190: export-to-file rides the SHIPPED artifact mechanism
// (feature 025) rather than a new download path — FR-049 requires exactly that.
// `ArtifactsModule.register()` is re-registered here rather than the service
// being re-provided: Nest keys a dynamic module on its class plus its metadata,
// so this resolves to the SAME module instance AppModule already registered.
// Re-providing `ArtifactsService` in this module would give it a second Redis
// client and a second object-store binding, which is the thing feature 051's
// ObjectStoreModule extraction exists to prevent (SC-011).
import { ArtifactsModule } from '../artifacts/artifacts.module';
// Feature 20260904-095747 (D4, research R4): `GovernanceService.optionsFor`
// supplies the real gate and roster the record is folded with. No cycle:
// nothing in VettingModule's import chain (Edge → Triggers → Diagnosis →
// OrgMemory) imports ScribeModule — only AppModule and DemoModule do.
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { ScribeController } from './scribe.controller';
import { ScribeService } from './scribe.service';

@Module({
  imports: [IncidentsModule, ArtifactsModule.register()],
  controllers: [ScribeController],
  providers: [ScribeService, SessionAuthGuard],
  exports: [ScribeService],
})
export class ScribeModule {}
