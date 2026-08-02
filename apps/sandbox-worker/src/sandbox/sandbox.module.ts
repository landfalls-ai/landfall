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
// this module no longer imports: `@landfall/signals`, `AppConfigService`. The
// absence is the assertion (SC-021).
import { Module } from '@nestjs/common';
import { SandboxController } from './sandbox.controller';
import { SandboxService } from './sandbox.service';

@Module({
  controllers: [SandboxController],
  providers: [SandboxService],
  exports: [SandboxService],
})
export class SandboxModule {}
