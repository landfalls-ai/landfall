// store-port.ts — specs/20260825-vendor-status-watch (senior design review, S1).
//
// This is the FIRST `SourcePlugin` reading Postgres directly rather than calling a vendor API at
// invoke-time (the poller, not the agent's query, talks to the vendor — research.md R3). This lib
// never imports core-api/Prisma (the file header on `factory.ts` says so explicitly), so the
// plugin needs a narrow read port instead, handed in via `FactoryDeps.vendorStatusStore` the same
// way `aws`/`githubAppAuth` are. Core-api's `VendorStatusReadStoreService`
// (`apps/core-api/src/vendor-status/vendor-status-read-store.service.ts`) implements this against
// Prisma + `withTenant`.
import type { VendorStatusProvider } from '@landfall/contracts';

export interface VendorStatusWatchedProviderRow {
  provider: VendorStatusProvider;
  responseLevel: 'notify' | 'auto-incident';
  enabled: boolean;
}

export interface VendorAdvisoryRow {
  provider: VendorStatusProvider;
  providerAdvisoryId: string;
  title: string;
  impact: string;
  providerStatus: string;
  affectedComponents: Array<{ id: string; name: string; status: string }>;
  url: string;
  publishedAt: string;
  providerUpdatedAt: string;
  resolvedAt: string | null;
}

export interface VendorStatusStorePort {
  /** This tenant's `vendor_watch_subscriptions` rows (enabled or not — the caller decides what
   * "watched" means for its own purpose). */
  listWatchedProviders(tenantId: string): Promise<VendorStatusWatchedProviderRow[]>;
  /** Open advisories (`resolvedAt` null) for one provider, or across every provider this tenant
   * has an ENABLED subscription for when `provider` is omitted. */
  listOpenAdvisories(tenantId: string, provider?: VendorStatusProvider): Promise<VendorAdvisoryRow[]>;
}
