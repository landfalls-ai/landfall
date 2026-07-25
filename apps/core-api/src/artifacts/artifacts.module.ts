// artifacts.module.ts — shared artifacts (feature 025). Event-sourced on the
// incident timeline (imports IncidentsModule for IncidentsService); artifact
// BYTES live in an S3-compatible object store behind the ObjectStore port
// (adopted component, Constitution I) — the S3 adapter is the only registered
// binding, targeting LocalStack in dev/CI via AppConfigService.
import { Module } from '@nestjs/common';
import { IncidentsModule } from '../incidents/incidents.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { ArtifactsController } from './artifacts.controller';
import { ArtifactsService } from './artifacts.service';
import { ObjectStore } from './object-store.port';
import { S3ObjectStore } from './s3-object-store';

@Module({
  imports: [IncidentsModule],
  controllers: [ArtifactsController],
  providers: [
    ArtifactsService,
    SessionAuthGuard,
    { provide: ObjectStore, useClass: S3ObjectStore },
  ],
  exports: [ArtifactsService],
})
export class ArtifactsModule {}
