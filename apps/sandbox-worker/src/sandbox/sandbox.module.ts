// sandbox.module.ts — provides the sandbox engine, with the credential wall
// backed by feature-002's PluginRegistry (built from config, credentials owned
// by the plugins — never handed to the engine).
import { Module } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { PluginRegistry, createPluginRegistry } from '@landfall/signals';
import { SandboxController } from './sandbox.controller';
import { SandboxService } from './sandbox.service';

@Module({
  controllers: [SandboxController],
  providers: [
    SandboxService,
    {
      provide: PluginRegistry,
      useFactory: (config: AppConfigService) =>
        createPluginRegistry({ aws: config.aws, datadog: config.datadog }),
      inject: [AppConfigService],
    },
  ],
  exports: [SandboxService],
})
export class SandboxModule {}
