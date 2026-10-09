// sandbox.module.ts — provides the sandbox engine.
//
// Feature 046 (FR-014/FR-040): this module used to build a `PluginRegistry` from
// `AppConfigService.aws` / `.datadog` — the THIRD of three module-scope
// singletons that made every organization read the same AWS account, and the one
// that ran in a separate process from the request that authorized it.
//
// It is gone. The worker holds no provider credentials, no secret-store access,
// no database access and no network path to any cloud provider. It presents a
// capability token to Landfall and Landfall makes the provider call. Note what
// this module still does not import: `@landfall/signals`. The absence is the
// assertion (SC-021).
//
// Pluggable-core (T059): `AppConfigService` is read again, for two values only,
// neither of them a provider credential: `widgetDataEndpoint` (previously a raw
// `process.env.WIDGET_DATA_ENDPOINT` read) and `widgetExecutor.workerToken` (the
// bearer core-api presents on publish/render). It arrives through the global
// `AppConfigModule.forRoot()` in the app module.
import { Module } from '@nestjs/common';
import { SandboxController } from './sandbox.controller';
import { SandboxService } from './sandbox.service';
import { WorkerTokenGuard } from './worker-token.guard';

@Module({
  controllers: [SandboxController],
  providers: [SandboxService, WorkerTokenGuard],
  exports: [SandboxService],
})
export class SandboxModule {}
