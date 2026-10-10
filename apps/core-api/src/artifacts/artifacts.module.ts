// artifacts.module.ts — shared artifacts (feature 025). Event-sourced on the
// incident timeline (imports IncidentsModule for IncidentsService); artifact
// BYTES live in an S3-compatible object store behind the ObjectStore port
// (adopted component, Constitution I). Feature 051 extracted the S3 binding
// into a shared ObjectStoreModule (both this module and VoiceModule import
// it) rather than each providing its own — so exactly one adapter is bound
// across the whole application (SC-011).
//
// 20260825-service-extraction-roadmap US5: now a dynamic `register()` (the
// selfmon/tenant-idp pattern, evaluated AFTER AppConfigModule.forRoot() in
// AppModule's imports array — never an import-time flag read) so the
// presigned-grant controller exists ONLY when ARTIFACT_DIRECT_UPLOAD_ENABLED
// is 'true'. The base64 ArtifactsController is unconditional, as always.
import { Module, type DynamicModule } from '@nestjs/common';
import { validatedFlag } from '@landfall/config';
import { IncidentsModule } from '../incidents/incidents.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { ObjectStoreModule } from '../object-store/object-store.module';
// specs/20261010-cost-guardrails: the per-organization cap on shared files (count and bytes).
import { AiGuardrailsModule } from '../ai-guardrails/ai-guardrails.module';
import { ArtifactGrantsController } from './artifact-grants.controller';
import { ArtifactsController } from './artifacts.controller';
import { ArtifactsService } from './artifacts.service';

@Module({})
export class ArtifactsModule {
  static register(): DynamicModule {
    const directUpload = validatedFlag('ARTIFACT_DIRECT_UPLOAD_ENABLED');
    return {
      module: ArtifactsModule,
      imports: [IncidentsModule, ObjectStoreModule, AiGuardrailsModule],
      controllers: directUpload
        ? [ArtifactsController, ArtifactGrantsController]
        : [ArtifactsController],
      providers: [ArtifactsService, SessionAuthGuard],
      exports: [ArtifactsService],
    };
  }
}
