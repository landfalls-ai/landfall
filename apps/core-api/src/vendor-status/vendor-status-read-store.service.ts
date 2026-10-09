// vendor-status-read-store.service.ts — specs/20260825-vendor-status-watch (senior design
// review, S1). Implements the lib-side `VendorStatusStorePort` against Prisma + `withTenant`.
//
// Depends ONLY on `PrismaService` (a global provider — no module import needed to use it) — no
// dependency on `TriggersModule` or the full `VendorStatusModule`, so wiring this into
// `TenantSignalsModule` (for the signal-catalog plugin) never risks a module cycle with the
// feature's own controller/poll-job module.
import { Injectable } from '@nestjs/common';
import { PrismaService, withTenant } from '@landfall/persistence';
import { isVendorStatusProvider, type VendorStatusProvider } from '@landfall/contracts';
import type {
  VendorAdvisoryRow,
  VendorStatusStorePort,
  VendorStatusWatchedProviderRow,
} from '@landfall/signals';

@Injectable()
export class VendorStatusReadStoreService implements VendorStatusStorePort {
  constructor(private readonly prisma: PrismaService) {}

  async listWatchedProviders(tenantId: string): Promise<VendorStatusWatchedProviderRow[]> {
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.vendorWatchSubscription.findMany({ where: { tenantId } }),
    );
    return rows
      .filter((row) => isVendorStatusProvider(row.provider))
      .map((row) => ({
        provider: row.provider as VendorStatusProvider,
        responseLevel: row.responseLevel as 'notify' | 'auto-incident',
        enabled: row.enabled,
      }));
  }

  async listOpenAdvisories(tenantId: string, provider?: VendorStatusProvider): Promise<VendorAdvisoryRow[]> {
    const providers = provider
      ? [provider]
      : (await this.listWatchedProviders(tenantId)).filter((w) => w.enabled).map((w) => w.provider);
    if (providers.length === 0) return [];
    // vendor_advisories is GLOBAL (no tenant column, no RLS, data-model.md §1) — read directly,
    // never through withTenant.
    const rows = await this.prisma.vendorAdvisory.findMany({
      where: { provider: { in: providers }, resolvedAt: null },
      orderBy: { publishedAt: 'desc' },
    });
    return rows.map((row) => ({
      provider: row.provider as VendorStatusProvider,
      providerAdvisoryId: row.providerAdvisoryId,
      title: row.title,
      impact: row.impact,
      providerStatus: row.providerStatus,
      affectedComponents: row.affectedComponents as Array<{ id: string; name: string; status: string }>,
      url: row.url,
      publishedAt: row.publishedAt.toISOString(),
      providerUpdatedAt: row.providerUpdatedAt.toISOString(),
      resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
    }));
  }
}
