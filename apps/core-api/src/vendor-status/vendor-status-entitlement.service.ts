// vendor-status-entitlement.service.ts — specs/20260825-vendor-status-watch (research.md R5;
// senior design review S3).
//
// ONE place a tenant's plan is checked against a `FlagsService` key, reused by all four surfaces
// this feature and S3's fix touch: `TenantCredentialResolver.resolve()` (checked GENERICALLY via
// `SourcePluginFactory.entitlementFlag`, never a `source === 'vendor-status'` branch — this
// codebase tests the resolver for exactly that, `source-factories.spec.ts`), the Watch
// Subscription config API (`VendorStatusController`), and `VendorStatusPollJob`'s per-tenant
// loop. A single implementation means these surfaces cannot silently disagree about what
// "entitled" means. `flagKey` defaults to this feature's own flag since every call site inside
// `vendor-status/` means that one; the resolver passes whichever factory declares.
import { Injectable } from '@nestjs/common';
import { PrismaService, withTenant } from '@landfall/persistence';
import { FlagsService } from '../flags/flags.service';

export const VENDOR_STATUS_WATCH_FLAG = 'vendor-status-watch';

@Injectable()
export class VendorStatusEntitlementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly flags: FlagsService,
  ) {}

  /**
   * NO SUBSCRIPTION ROW ⇒ NOT ENTITLED, the same default-deny `EntitlementsGuard` uses
   * (billing/entitlements.guard.ts) — an organization with no plan has no entitlements.
   */
  async isEntitled(tenantId: string, flagKey: string = VENDOR_STATUS_WATCH_FLAG): Promise<boolean> {
    const subscription = await withTenant(this.prisma, tenantId, (tx) =>
      tx.subscription.findUnique({ where: { tenantId }, include: { plan: true } }),
    );
    return this.flags.isEnabled(flagKey, { tenantId, plan: subscription?.plan ?? null }, false);
  }
}
