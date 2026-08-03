// object-store.module.ts — the shared byte-storage provider (feature 051,
// research §2). Both ArtifactsModule and VoiceModule import this rather than
// each providing their own S3 binding, so exactly ONE ObjectStore adapter is
// bound across the whole application (asserted structurally, SC-011).
import { Module } from '@nestjs/common';
import { ObjectStore } from './object-store.port';
import { S3ObjectStore } from './s3-object-store';

@Module({
  providers: [{ provide: ObjectStore, useClass: S3ObjectStore }],
  exports: [ObjectStore],
})
export class ObjectStoreModule {}
