// source-install.service.ts, 20260906-204144-data-source-sdk (US5, T066; research R8,
// data-model §3): the one reader and writer of `source_installs`, the per-organization
// install state the marketplace manages.
//
// Every enforcement point (the wizard listing and `configure`, the credential resolver's
// catalog and reads, the remote trigger door) asks THIS service, and every answer goes
// through `resolveInstalled()` from `@landfall/contracts`, so "no row" reads as installed
// everywhere. The reads are deliberately NOT cached: an uninstall must refuse the very
// next read (spec US5 scenario 2), and the resolver's own 60-second credential cache would
// otherwise keep serving a source the admin just removed. One indexed unique-key read per
// check is the price, and it is paid only on the tenant path.
import { Injectable } from '@nestjs/common';
import { PrismaService, withTenant } from '@landfall/persistence';
import { resolveInstalled } from '@landfall/contracts';

/** One organization's stored choice for one source (never absent-as-default; see `isInstalled`). */
export interface SourceInstallRow {
  sourceId: string;
  installed: boolean;
  changedBy: string;
  changedAt: Date;
}

/** The result of one install-state write, for the audit row. */
export interface SourceInstallChange {
  before: boolean;
  after: boolean;
}

@Injectable()
export class SourceInstallService {
  constructor(private readonly prisma: PrismaService) {}

  /** Whether `sourceId` (an integration id) is installed for the tenant. No row means installed. */
  async isInstalled(tenantId: string, sourceId: string): Promise<boolean> {
    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.sourceInstall.findUnique({
        where: { tenantId_sourceId: { tenantId, sourceId } },
        select: { installed: true },
      }),
    );
    return resolveInstalled(row);
  }

  /** The integration ids the tenant has explicitly uninstalled (the only rows that hide anything). */
  async uninstalledSourceIds(tenantId: string): Promise<Set<string>> {
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.sourceInstall.findMany({ where: { tenantId, installed: false }, select: { sourceId: true } }),
    );
    return new Set(rows.map((r) => r.sourceId));
  }

  /** Every explicit row for the tenant, keyed by source id (for the marketplace listing). */
  async rowsFor(tenantId: string): Promise<Map<string, SourceInstallRow>> {
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.sourceInstall.findMany({
        where: { tenantId },
        select: { sourceId: true, installed: true, changedBy: true, changedAt: true },
      }),
    );
    return new Map(rows.map((r) => [r.sourceId, r]));
  }

  /**
   * Upsert the tenant's choice for one source. Returns the before/after pair the
   * caller audits; `before` is resolved through the same no-row-means-installed rule.
   */
  async setInstalled(tenantId: string, sourceId: string, installed: boolean, changedBy: string): Promise<SourceInstallChange> {
    return withTenant(this.prisma, tenantId, async (tx) => {
      const existing = await tx.sourceInstall.findUnique({
        where: { tenantId_sourceId: { tenantId, sourceId } },
        select: { installed: true },
      });
      const before = resolveInstalled(existing);
      const changedAt = new Date();
      await tx.sourceInstall.upsert({
        where: { tenantId_sourceId: { tenantId, sourceId } },
        create: { tenantId, sourceId, installed, changedBy, changedAt },
        update: { installed, changedBy, changedAt },
      });
      return { before, after: installed };
    });
  }
}
