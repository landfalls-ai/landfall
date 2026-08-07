// artifacts.module.ts — shared artifacts (feature 025). Event-sourced on the
// incident timeline (imports IncidentsModule for IncidentsService); artifact
// BYTES live in an S3-compatible object store behind the ObjectStore port
// (adopted component, Constitution I). Feature 051 extracted the S3 binding
// into a shared ObjectStoreModule (both this module and VoiceModule import
// it) rather than each providing its own — so exactly one adapter is bound
// across the whole application (SC-011).
import { Module } from '@nestjs/common';
import { IncidentsModule } from '../incidents/incidents.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { ObjectStoreModule } from '../object-store/object-store.module';
import { ArtifactsController } from './artifacts.controller';
import { ArtifactsService } from './artifacts.service';

@Module({
  imports: [IncidentsModule, ObjectStoreModule],
  controllers: [ArtifactsController],
  providers: [ArtifactsService, SessionAuthGuard],
  exports: [ArtifactsService],
})
export class ArtifactsModule {}
