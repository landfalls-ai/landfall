// vendor-status.plugin.ts — specs/20260825-vendor-status-watch.
//
// Read-only plugin for the `vendor-status` source (research.md R3): current status of the
// third-party providers this tenant watches, reached through the platform's existing dynamic
// signal-catalog mechanism with zero agent-side special-casing (FR-018). `kind: 'changes'` — a
// state-transition read, the same descriptor-only kind GitHub's plugin uses, needing no new
// capability interface (`MetricsSource`/`LogsSource` are the only two with one).
//
// Unlike every other plugin, `invoke()` never calls the vendor at read time — the poller
// (`VendorStatusPollJob`, core-api) is what talks to the vendor and caches advisories in
// Postgres; an agent's query here is a tenant-scoped SELECT through `VendorStatusStorePort`
// (store-port.ts), cheap by construction (FR-018's "reachable during any investigation").

import type { VendorStatusProvider } from '@landfall/contracts';
import { isVendorStatusProvider } from '@landfall/contracts';
import type { OperationDescriptor, RawResult, TenantContext } from '../../model/raw';
import { rawResult, type SourcePlugin } from '../plugin';
import type { VendorStatusStorePort } from './store-port';

export interface VendorStatusPluginConfig {
  store: VendorStatusStorePort;
}

export class VendorStatusSourcePlugin implements SourcePlugin {
  readonly source = 'vendor-status';

  constructor(private readonly config: VendorStatusPluginConfig) {}

  operations(): OperationDescriptor[] {
    return [
      {
        operation: 'listWatchedProviders',
        kind: 'changes',
        description: "This tenant's configured vendor-status watches (provider, response level, enabled).",
        params: {},
      },
      {
        operation: 'getProviderStatus',
        kind: 'changes',
        description: "One watched provider's currently open advisories, verbatim from its own status feed.",
        params: { provider: 'one of the VENDOR_STATUS_PROVIDERS ids, e.g. cloudflare' },
      },
      {
        operation: 'listOpenAdvisories',
        kind: 'changes',
        description: 'Open advisories across every provider this tenant watches.',
        params: {},
      },
    ];
  }

  async invoke(operation: string, params: Record<string, unknown>, ctx: TenantContext): Promise<RawResult> {
    switch (operation) {
      case 'listWatchedProviders':
        return rawResult(this.source, operation, params, await this.config.store.listWatchedProviders(ctx.tenantId));
      case 'getProviderStatus':
        return this.getProviderStatus(params, ctx);
      case 'listOpenAdvisories':
        return rawResult(this.source, operation, params, await this.config.store.listOpenAdvisories(ctx.tenantId));
      default:
        throw new Error(`Unknown vendor-status operation: ${operation}`);
    }
  }

  private async getProviderStatus(params: Record<string, unknown>, ctx: TenantContext): Promise<RawResult> {
    const providerParam = params['provider'];
    const provider = typeof providerParam === 'string' ? providerParam : '';
    if (!isVendorStatusProvider(provider)) {
      return {
        source: this.source,
        operation: 'getProviderStatus',
        params,
        fetchedAt: new Date().toISOString(),
        raw: null,
        partial: true,
        error: `not-watched: "${provider}" is not a recognized vendor-status provider`,
      };
    }
    const watched = await this.config.store.listWatchedProviders(ctx.tenantId);
    const subscription = watched.find((w) => w.provider === provider);
    if (!subscription?.enabled) {
      return {
        source: this.source,
        operation: 'getProviderStatus',
        params,
        fetchedAt: new Date().toISOString(),
        raw: null,
        partial: true,
        error: `not-watched: this organization has no enabled watch for "${provider}"`,
      };
    }
    const advisories = await this.config.store.listOpenAdvisories(ctx.tenantId, provider as VendorStatusProvider);
    return rawResult(this.source, 'getProviderStatus', params, advisories);
  }
}
