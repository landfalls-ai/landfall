// aws-resource-access.module.ts — 604-aws-iam-onboarding (Story 5 / issue #609).
//
// A SEPARATE module from `IntegrationsModule`, deliberately (deviation from
// tasks.md's literal "register in integrations.module.ts" — recorded here
// because it fixes a real DI-graph conflict, not a stylistic choice):
// `AwsResourceAccessService` needs `TenantPluginRegistry` (research.md R7) so
// its two capability probes reuse the signals path's LocalStack endpoint
// override/credential chaining/cache instead of a hand-rolled AWS SDK client.
// `TenantPluginRegistry` is provided by `TenantSignalsModule`, which already
// imports `IntegrationsModule` (for `CONFIG_STORE`/`AwsIntegrationAdapter`).
// Importing `TenantSignalsModule` (or `SignalsModule`) BACK into
// `IntegrationsModule` would close the exact
// `SignalsModule -> TenantSignalsModule -> IntegrationsModule -> SignalsModule`
// cycle `integrations.module.ts`'s own header warns crash-looped core-api once
// already. A THIRD, new module importing both `IntegrationsModule` and
// `TenantSignalsModule` side by side does not recreate that cycle — the same
// fix `architecture.module.ts` already applies for the identical reason (see
// its header: "a new, separate module importing SignalsModule does not
// recreate it").
import { Module } from '@nestjs/common';
import { IntegrationsModule } from './integrations.module';
import { TenantSignalsModule } from '../signals/tenant-signals.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { AwsResourceAccessService } from './aws-resource-access.service';
import { AwsResourceAccessController } from './aws-resource-access.controller';

@Module({
  imports: [IntegrationsModule, TenantSignalsModule],
  controllers: [AwsResourceAccessController],
  // SessionAuthGuard is re-declared here rather than exported/imported from
  // elsewhere — the same pattern `SignalsModule` itself already uses for the
  // identical guard, since it depends only on the globally-provided
  // AppConfigService/PrismaService.
  providers: [AwsResourceAccessService, SessionAuthGuard],
})
export class AwsResourceAccessModule {}
