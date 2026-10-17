// process-slo-bindings.repository.ts — specs/20261017-business-impact-v2 slice 2.
//
// Which of the organization's SLOs measure a business process (migration 0080). Every read and write runs
// inside `withTenant`, so row level security holds it to one organization even if a caller passed the wrong id.
import { Injectable } from '@nestjs/common';
import { PrismaService, withTenant } from '@landfall/persistence';

export interface ProcessSloBinding {
  elementId: string;
  sloId: string;
  authoritative: boolean;
}

@Injectable()
export class ProcessSloBindingsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async list(tenantId: string): Promise<ProcessSloBinding[]> {
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.businessProcessSloBinding.findMany({ where: { tenantId }, orderBy: [{ elementId: 'asc' }, { sloId: 'asc' }] }),
    );
    return rows.map((r) => ({ elementId: r.elementId, sloId: r.sloId, authoritative: r.authoritative }));
  }

  async listForSlo(tenantId: string, sloId: string): Promise<ProcessSloBinding[]> {
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.businessProcessSloBinding.findMany({ where: { tenantId, sloId }, orderBy: { elementId: 'asc' } }),
    );
    return rows.map((r) => ({ elementId: r.elementId, sloId: r.sloId, authoritative: r.authoritative }));
  }

  async upsert(tenantId: string, binding: ProcessSloBinding): Promise<void> {
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.businessProcessSloBinding.upsert({
        where: { elementId_sloId: { elementId: binding.elementId, sloId: binding.sloId } },
        create: { tenantId, elementId: binding.elementId, sloId: binding.sloId, authoritative: binding.authoritative },
        update: { authoritative: binding.authoritative },
      }),
    );
  }

  /** `true` when a binding was removed. */
  async remove(tenantId: string, elementId: string, sloId: string): Promise<boolean> {
    const r = await withTenant(this.prisma, tenantId, (tx) => tx.businessProcessSloBinding.deleteMany({ where: { tenantId, elementId, sloId } }));
    return r.count > 0;
  }
}
