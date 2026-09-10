// mapping-pass-trigger.service.ts — 20260825-architecture-auto-mapping (T013).
//
// CORE-API-SAFE: creates the MappingPass row and outbox-enqueues the job envelope — never
// calls the heavy `MappingPassService.runOne()` itself (senior design review M6, research
// R16). Modeled directly on `DiagnosisLauncher`'s own outbox-enqueue shape
// (apps/core-api/src/diagnosis/diagnosis-launcher.ts), the one existing precedent for "a
// core-api HTTP request hands off real work to a background-role process".
import { randomUUID } from 'node:crypto';
import { Injectable, NotFoundException } from '@nestjs/common';
import { OutboxService, type DomainEvent } from '@landfall/events';
import { PrismaService, resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import {
  mappingPassStreamKey,
  MAPPING_PASS_REQUESTED_EVENT,
  type MappingPassRequestedPayload,
  type MappingPassTrigger,
} from './mapping-pass.types';
import { MappingPassReadService } from './mapping-pass-read.service';

@Injectable()
export class MappingPassTriggerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    private readonly reader: MappingPassReadService,
  ) {}

  /**
   * contracts/on-demand-rescrape-api.md: `POST /o/:slug/architecture/mapping-passes`.
   *
   * Inside one `withTenant` transaction: if a pass for this org is already `running`, return
   * ITS id (never a duplicate enqueue for a normal double-click — `on-demand-rescrape-api.md`'s
   * "still 202, never 409" semantics); otherwise create the `MappingPass` row (status
   * `'running'`) and outbox-enqueue an `architecture.mapping-pass.requested` event referencing
   * it, atomic with the row's creation.
   *
   * This is the DB-level, fast-path dedup check; the actual correctness backstop against a
   * genuine race (e.g. the daily sweep reaching this org at the same moment) is the per-org
   * `DistributedLock` inside `MappingPassService.runOne()` itself
   * (contracts/mapping-pass-lifecycle.md) — this method never needs to take that lock, since it
   * never runs the pass.
   */
  async enqueue(slug: string, trigger: MappingPassTrigger): Promise<{ mappingPassId: string; status: string }> {
    const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    if (!tenantId) throw new NotFoundException({ error: 'organization_not_found' });

    return withTenant(this.prisma, tenantId, async (tx) => {
      const existing = await tx.mappingPass.findFirst({
        where: { tenantId, status: 'running' },
        orderBy: { startedAt: 'desc' },
      });
      if (existing) {
        return { mappingPassId: existing.id, status: existing.status };
      }

      const created = await tx.mappingPass.create({
        data: {
          tenantId,
          trigger,
          status: 'running',
          providerBudgets: {},
          skipped: [],
        },
      });

      const requestedAt = new Date().toISOString();
      const event: DomainEvent = {
        id: randomUUID(),
        tenantId,
        type: MAPPING_PASS_REQUESTED_EVENT,
        streamKey: mappingPassStreamKey(created.id),
        seq: 0, // assigned by OutboxService.enqueue
        actorType: 'system',
        actorId: 'architecture-mapper',
        payload: { tenantId, mappingPassId: created.id } satisfies MappingPassRequestedPayload,
        occurredAt: requestedAt,
      };
      await this.outbox.enqueue(tx, event);

      return { mappingPassId: created.id, status: created.status };
    });
  }

  /** Convenience pass-through so the controller only needs one injected service for reads. */
  getView(slug: string, id: string) {
    return this.reader.getView(slug, id);
  }
}
