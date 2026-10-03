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
// FACTORIES are registered — the nine original sources plus the generic MCP source.
// Adding a source is one factory file in `libs/signals` and one line here.
//
// 20260906-204144-data-source-sdk (US5, T066), rebased onto the above: also where the
// remote and fake source factories join the list, and where the marketplace's
// `SourceInstallService` is handed to the resolver so a resolution can be refused
// `not-installed`.

import { Module } from '@nestjs/common';
import {
  // epic #275
  AzureMonitorSourceFactory,
  GcpMonitoringSourceFactory,
  BuzzSourceFactory,
  CloudWatchSourceFactory,
  CoralogixSourceFactory,
  // 641-cortex-xdr-integration (epic #641): Palo Alto Cortex XDR, its own dedicated connection.
  CortexXdrSourceFactory,
  DatadogSourceFactory,
  // specs/20261003-020000-k8s-cluster-agent: a cluster running the Landfall cluster agent.
  KubernetesSourceFactory,
  MysqlSourceFactory,
  type AgentRelay,
  FakeSourceFactory,
  GithubSourceFactory,
  GrafanaSourceFactory,
  // 627-aws-security-signals
  GuardDutySourceFactory,
  SecurityHubSourceFactory,
  WafV2SourceFactory,
  LokiSourceFactory,
  McpSourceFactory,
  PluginRegistry,
  PrometheusSourceFactory,
  RemoteSourceFactory,
  SentrySourceFactory,
  SourcePluginFactoryRegistry,
  VendorStatusSourceFactory,
} from '@landfall/signals';
import { AwsIntegrationAdapter, GithubAppAuth, type ConfigStore } from '@landfall/integrations';
import { IntegrationsModule } from '../integrations/integrations.module';
import { CONFIG_STORE } from '../integrations/config-store.token';
// feature 091 (GitHub issue #308, epic #307): the dependency-free invalidation
// hub. Injected here as one more OPTIONAL factory dependency so the resolver
// can register itself once built — never injected into TenantCredentialResolver
// itself (see credential-invalidation-hub.ts's header for why that distinction
// is the whole fix for the senior design review's M1 finding).
import {
  CREDENTIAL_CACHE_INVALIDATOR,
  type CredentialCacheInvalidator,
} from '../integrations/credential-cache-invalidator.token';
import { AppConfigService } from '@landfall/config';
import { TenantCredentialResolver } from './tenant-credential-resolver';
import { TenantPluginRegistry } from './tenant-plugin-registry';
// 20260906-204144-data-source-sdk (US5, T066): the marketplace's install state, a leaf
// module, so the resolver can refuse an uninstalled source without a new cycle.
import { SourceInstallModule } from '../marketplace/source-install.module';
import { SourceInstallService } from '../marketplace/source-install.service';
// specs/20260825-vendor-status-watch (senior design review S1/S3): the read port for the
// vendor-status plugin (depends only on the global PrismaService — no module import needed)
// and the shared entitlement gate.
import { VendorStatusReadStoreService } from '../vendor-status/vendor-status-read-store.service';
import { VendorStatusEntitlementService } from '../vendor-status/vendor-status-entitlement.service';
// specs/20261003-020000-k8s-cluster-agent (S6/S8): the agent relay the kubernetes factory reads
// through, and the involvement reader SignalsService gates kubernetes sources with. A leaf
// module (Prisma and the KV ports are global), so it adds no edge to the cycle-prone graph,
// and binding it HERE is what binds it in core-api, the background-worker and trigger-ingest.
import { ClusterAgentCoreModule } from '../cluster-agents/cluster-agent-core.module';
import { AGENT_RELAY } from '../cluster-agents/agent-relay.service';

/** The telemetry sources this deployment offers. A duplicate source id throws at
 * boot (`SourcePluginFactoryRegistry.register`), never silently replaces. */
export function buildSourceFactoryRegistry(): SourcePluginFactoryRegistry {
  return new SourcePluginFactoryRegistry()
    .register(new CloudWatchSourceFactory())
    // 627-aws-security-signals: grouped with CloudWatch — all four share the 'aws' integration
    // (same position/order as libs/signals/src/registry/default-factories.ts).
    .register(new GuardDutySourceFactory())
    .register(new SecurityHubSourceFactory())
    .register(new WafV2SourceFactory())
    .register(new DatadogSourceFactory())
    .register(new CoralogixSourceFactory())
    // epic #275: Azure Monitor / Log Analytics and GCP Cloud Monitoring / Cloud Logging.
    .register(new AzureMonitorSourceFactory())
    .register(new GcpMonitoringSourceFactory())
    .register(new GithubSourceFactory())
    .register(new SentrySourceFactory())
    .register(new PrometheusSourceFactory())
    .register(new LokiSourceFactory())
    .register(new GrafanaSourceFactory())
    .register(new BuzzSourceFactory())
    // pluggable-core US4: any MCP server over Streamable HTTP, read-only tools only.
    .register(new McpSourceFactory())
    // 20260906-204144-data-source-sdk: a developer-hosted service over the Landfall
    // Source Protocol, and the dev-only fake source (reachable only once the fake
    // integration adapter is itself registered under LANDFALL_FAKE_SOURCE=1).
    .register(new RemoteSourceFactory())
    .register(new FakeSourceFactory())
    // specs/20260825-vendor-status-watch: no credential — status feeds are public.
    .register(new VendorStatusSourceFactory())
    // 641-cortex-xdr-integration: appended last, matching every other new source's
    // own precedent (same position/order as libs/signals/src/registry/default-factories.ts).
    .register(new CortexXdrSourceFactory())
    // specs/20261003-020000-k8s-cluster-agent: read through the agent relay, only for incidents
    // the cluster is involved in (same position/order as default-factories.ts).
    .register(new KubernetesSourceFactory())
    .register(new MysqlSourceFactory());
}

@Module({
  imports: [IntegrationsModule, SourceInstallModule, ClusterAgentCoreModule],
  providers: [
    { provide: SourcePluginFactoryRegistry, useFactory: buildSourceFactoryRegistry },
    VendorStatusReadStoreService,
    VendorStatusEntitlementService,
    {
      provide: TenantCredentialResolver,
      useFactory: (
        store: ConfigStore,
        aws: AwsIntegrationAdapter,
        githubAppAuth: GithubAppAuth,
        config: AppConfigService,
        factories: SourcePluginFactoryRegistry,
        installs: SourceInstallService,
        vendorStatusEntitlement: VendorStatusEntitlementService,
        vendorStatusStore: VendorStatusReadStoreService,
        invalidator?: CredentialCacheInvalidator,
        agentRelay?: AgentRelay,
      ) => {
        const resolver = new TenantCredentialResolver(
          store,
          aws,
          Date.now,
          githubAppAuth,
          config.nodeEnv,
          factories,
          installs,
          vendorStatusEntitlement,
          vendorStatusStore,
          config.integrationsPrivateHttp,
          agentRelay,
        );
        // feature 091: register with the hub AFTER the resolver is fully
        // built — a plain method call on an already-constructed object, not a
        // DI edge, so this creates no provider-graph cycle (senior design
        // review M1). `invalidator` is undefined whenever
        // CredentialInvalidationModule isn't loaded (e.g. an isolated compile
        // of just this module) — registration is skipped, the resolver itself
        // is unaffected either way.
        invalidator?.register((tenantId, integrationId) =>
          resolver.invalidate(tenantId, integrationId),
        );
        return resolver;
      },
      // `AppConfigService` is injected for `nodeEnv`, so the Buzz dev-relay
      // override (`buzz/relay-url.ts`) and the remote source's plaintext-endpoint
      // gate never read the environment themselves, and for the deployment's
      // plain-http-to-private gate (`integrationsPrivateHttp`: listed org ids and
      // CIDRs, no secret). No credential from it reaches the resolver (see the header).
      inject: [
        CONFIG_STORE,
        AwsIntegrationAdapter,
        GithubAppAuth,
        AppConfigService,
        SourcePluginFactoryRegistry,
        SourceInstallService,
        VendorStatusEntitlementService,
        VendorStatusReadStoreService,
        { token: CREDENTIAL_CACHE_INVALIDATOR, optional: true },
        { token: AGENT_RELAY, optional: true },
      ],
    },
    TenantPluginRegistry,
    // The substitution. Every existing consumer injects `PluginRegistry` and is
    // unchanged; what they now receive resolves credentials from the tenant in
    // the context they were already passing. `useExisting` (not `useClass`) so
    // both tokens name the SAME instance — one credential cache, not two.
    { provide: PluginRegistry, useExisting: TenantPluginRegistry },
  ],
  exports: [PluginRegistry, TenantPluginRegistry, TenantCredentialResolver, SourcePluginFactoryRegistry, ClusterAgentCoreModule],
})
export class TenantSignalsModule {}
