// sandbox-worker application root module.
// Inherits the shared foundations (config + health/observability) and mounts the
// sandbox execution module.
import { Module } from '@nestjs/common';
import { AppConfigModule } from '@landfall/config';
import { HealthModule } from '@landfall/observability';
import { SandboxModule } from './sandbox/sandbox.module';

@Module({
  imports: [AppConfigModule.forRoot(), HealthModule, SandboxModule],
})
export class AppModule {}
