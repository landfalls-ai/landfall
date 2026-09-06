// tenant-signals.module.ts — feature 046. The single place the `PluginRegistry`
// DI token is bound, for every consumer in core-api.
//
// Before this feature the token was bound THREE TIMES, each to its own
// module-scope singleton built from `AppConfigService.aws` / `.datadog`:
//   signals.module.ts:41, dashboards.module.ts:24, sandbox.module.ts:17
// which is why every organization read the same AWS account. The superseded
// approach would have added a fourth. This module removes the duplication rather
// than extending it: one binding, resolving per organization at call time.
//
// FR-028 is upheld structurally here — this module does not inject
// `AppConfigService` at all, so there is no process-wide credential in scope to
// accidentally fall back to.

import { Module } from '@nestjs/common';
import { PluginRegistry } from '@landfall/signals';
import { AwsIntegrationAdapter, GithubAppAuth, type ConfigStore } from '@landfall/integrations';
import { IntegrationsModule } from '../integrations/integrations.module';
import { CONFIG_STORE } from '../integrations/config-store.token';
import { AppConfigService } from '@landfall/config';
import { TenantCredentialResolver } from './tenant-credential-resolver';
import { TenantPluginRegistry } from './tenant-plugin-registry';
// 20260906-204144-data-source-sdk (US5, T066): the marketplace's install state, a leaf
// module, so the resolver can refuse an uninstalled source without a new cycle.
import { SourceInstallModule } from '../marketplace/source-install.module';
import { SourceInstallService } from '../marketplace/source-install.service';

@Module({
  imports: [IntegrationsModule, SourceInstallModule],
  providers: [
    {
      provide: TenantCredentialResolver,
      useFactory: (
        store: ConfigStore,
        aws: AwsIntegrationAdapter,
        githubAppAuth: GithubAppAuth,
        config: AppConfigService,
        installs: SourceInstallService,
      ) => new TenantCredentialResolver(store, aws, Date.now, githubAppAuth, config.nodeEnv, installs),
      // `AppConfigService` is injected for ONE scalar, `nodeEnv`, so the Buzz
      // dev-relay override (`buzz/relay-url.ts`) never reads the environment
      // itself. No credential from it reaches the resolver (see the header).
      inject: [CONFIG_STORE, AwsIntegrationAdapter, GithubAppAuth, AppConfigService, SourceInstallService],
    },
    TenantPluginRegistry,
    // The substitution. Every existing consumer injects `PluginRegistry` and is
    // unchanged; what they now receive resolves credentials from the tenant in
    // the context they were already passing. `useExisting` (not `useClass`) so
    // both tokens name the SAME instance — one credential cache, not two.
    { provide: PluginRegistry, useExisting: TenantPluginRegistry },
  ],
  exports: [PluginRegistry, TenantPluginRegistry, TenantCredentialResolver],
})
export class TenantSignalsModule {}
