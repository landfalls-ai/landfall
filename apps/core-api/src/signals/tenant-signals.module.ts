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
//
// pluggable-core US4 (research R16): this module is also where the telemetry SOURCE
// FACTORIES are registered — the nine existing sources plus the generic MCP source.
// Adding a source is one factory file in `libs/signals` and one line here.

import { Module } from '@nestjs/common';
import {
  BuzzSourceFactory,
  CloudWatchSourceFactory,
  CoralogixSourceFactory,
  DatadogSourceFactory,
  GithubSourceFactory,
  GrafanaSourceFactory,
  LokiSourceFactory,
  McpSourceFactory,
  PluginRegistry,
  PrometheusSourceFactory,
  SentrySourceFactory,
  SourcePluginFactoryRegistry,
} from '@landfall/signals';
import { AwsIntegrationAdapter, GithubAppAuth, type ConfigStore } from '@landfall/integrations';
import { IntegrationsModule } from '../integrations/integrations.module';
import { CONFIG_STORE } from '../integrations/config-store.token';
import { AppConfigService } from '@landfall/config';
import { TenantCredentialResolver } from './tenant-credential-resolver';
import { TenantPluginRegistry } from './tenant-plugin-registry';

/** The telemetry sources this deployment offers. A duplicate source id throws at
 * boot (`SourcePluginFactoryRegistry.register`), never silently replaces. */
export function buildSourceFactoryRegistry(): SourcePluginFactoryRegistry {
  return new SourcePluginFactoryRegistry()
    .register(new CloudWatchSourceFactory())
    .register(new DatadogSourceFactory())
    .register(new CoralogixSourceFactory())
    .register(new GithubSourceFactory())
    .register(new SentrySourceFactory())
    .register(new PrometheusSourceFactory())
    .register(new LokiSourceFactory())
    .register(new GrafanaSourceFactory())
    .register(new BuzzSourceFactory())
    // pluggable-core US4: any MCP server over Streamable HTTP, read-only tools only.
    .register(new McpSourceFactory());
}

@Module({
  imports: [IntegrationsModule],
  providers: [
    { provide: SourcePluginFactoryRegistry, useFactory: buildSourceFactoryRegistry },
    {
      provide: TenantCredentialResolver,
      useFactory: (
        store: ConfigStore,
        aws: AwsIntegrationAdapter,
        githubAppAuth: GithubAppAuth,
        config: AppConfigService,
        factories: SourcePluginFactoryRegistry,
      ) => new TenantCredentialResolver(store, aws, Date.now, githubAppAuth, config.nodeEnv, factories),
      // `AppConfigService` is injected for ONE scalar, `nodeEnv`, so the Buzz
      // dev-relay override (`buzz/relay-url.ts`) never reads the environment
      // itself. No credential from it reaches the resolver (see the header).
      inject: [CONFIG_STORE, AwsIntegrationAdapter, GithubAppAuth, AppConfigService, SourcePluginFactoryRegistry],
    },
    TenantPluginRegistry,
    // The substitution. Every existing consumer injects `PluginRegistry` and is
    // unchanged; what they now receive resolves credentials from the tenant in
    // the context they were already passing. `useExisting` (not `useClass`) so
    // both tokens name the SAME instance — one credential cache, not two.
    { provide: PluginRegistry, useExisting: TenantPluginRegistry },
  ],
  exports: [PluginRegistry, TenantPluginRegistry, TenantCredentialResolver, SourcePluginFactoryRegistry],
})
export class TenantSignalsModule {}
