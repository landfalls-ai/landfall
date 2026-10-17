// process-subscriptions.repository.ts — specs/20261017-business-impact-v2 slice 6.
//
// Channels an administrator subscribed to a business process (migration 0082). The subscription is the approved
// rule for automatic updates (constitution v2.3.3). Every read and write runs inside `withTenant`.
import { Injectable } from '@nestjs/common';
import { PrismaService, withTenant } from '@landfall/persistence';

export interface ProcessSubscription {
  elementId: string;
  channel: string;
}

@Injectable()
export class ProcessSubscriptionsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async list(tenantId: string): Promise<ProcessSubscription[]> {
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.businessProcessSubscription.findMany({ where: { tenantId }, orderBy: [{ elementId: 'asc' }, { channel: 'asc' }] }),
    );
    return rows.map((r) => ({ elementId: r.elementId, channel: r.channel }));
  }

  /** `false` when it already existed. */
  async add(tenantId: string, elementId: string, channel: string, createdBy: string | null): Promise<boolean> {
    const existing = await withTenant(this.prisma, tenantId, (tx) => tx.businessProcessSubscription.findFirst({ where: { tenantId, elementId, channel } }));
    if (existing) return false;
    await withTenant(this.prisma, tenantId, (tx) => tx.businessProcessSubscription.create({ data: { tenantId, elementId, channel, createdBy } }));
    return true;
  }

  /** `true` when a subscription was removed. */
  async remove(tenantId: string, elementId: string, channel: string): Promise<boolean> {
    const r = await withTenant(this.prisma, tenantId, (tx) => tx.businessProcessSubscription.deleteMany({ where: { tenantId, elementId, channel } }));
    return r.count > 0;
  }
}
