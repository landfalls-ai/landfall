// mapping-pass-read.service.ts — 20260825-architecture-auto-mapping (T012).
//
// CORE-API-SAFE: read-only Prisma access via `withTenant`, no `SignalsService`/
// `SharedRateWindow`/`DISTRIBUTED_LOCK` dependency at all (the process-boundary split,
// contracts/mapping-pass-lifecycle.md) — this file is safe to wire into core-api's own
// `AppModule` because nothing in it ever makes a provider call.
import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService, resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import type { MappingPassView, ObservationView } from './mapping-pass.types';

function toMappingPassView(row: {
  id: string;
  trigger: string;
  status: string;
  startedAt: Date;
  finishedAt: Date | null;
  providerBudgets: unknown;
  skipped: unknown;
  summary: unknown;
}): MappingPassView {
  return {
    id: row.id,
    trigger: row.trigger as MappingPassView['trigger'],
    status: row.status as MappingPassView['status'],
    startedAt: row.startedAt.toISOString(),
    finishedAt: row.finishedAt ? row.finishedAt.toISOString() : null,
    providerBudgets: (row.providerBudgets ?? {}) as MappingPassView['providerBudgets'],
    skipped: (row.skipped ?? []) as MappingPassView['skipped'],
    ...(row.summary ? { summary: row.summary as NonNullable<MappingPassView['summary']> } : {}),
  };
}

@Injectable()
export class MappingPassReadService {
  constructor(private readonly prisma: PrismaService) {}

  private async tenantIdFor(slug: string): Promise<string> {
    const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    if (!tenantId) throw new NotFoundException({ error: 'organization_not_found' });
    return tenantId;
  }

  /** contracts/on-demand-rescrape-api.md: `GET /o/:slug/architecture/mapping-passes/:id`. */
  async getView(slug: string, id: string): Promise<MappingPassView> {
    const tenantId = await this.tenantIdFor(slug);
    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.mappingPass.findFirst({ where: { id, tenantId } }),
    );
    if (!row) throw new NotFoundException({ error: 'mapping_pass_not_found' });
    return toMappingPassView(row);
  }

  /** contracts/on-demand-rescrape-api.md: `GET /o/:slug/architecture/mapping-passes`. */
  async listRecent(slug: string): Promise<MappingPassView[]> {
    const tenantId = await this.tenantIdFor(slug);
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.mappingPass.findMany({ where: { tenantId }, orderBy: { startedAt: 'desc' }, take: 20 }),
    );
    return rows.map(toMappingPassView);
  }

  /**
   * contracts/on-demand-rescrape-api.md: `GET /o/:slug/architecture/mapping-passes/
   * observations/:id`. Added during this implementer's own `/speckit.analyze` self-review to
   * close an SC-003 gap: an attestation's `observationId` had nothing to resolve it back to
   * content a human (or the sibling feature's eventual map viewer) could inspect. A
   * cross-tenant or missing id 404s — never another org's row (RLS via `withTenant`).
   */
  async getObservation(slug: string, id: string): Promise<ObservationView> {
    const tenantId = await this.tenantIdFor(slug);
    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.observation.findFirst({ where: { id, tenantId } }),
    );
    if (!row) throw new NotFoundException({ error: 'observation_not_found' });
    return {
      id: row.id,
      mappingPassId: row.mappingPassId,
      source: row.source,
      operation: row.operation,
      params: row.params as Record<string, unknown>,
      observedSummary: row.observedSummary as Record<string, unknown>,
      matchScore: row.matchScore,
      mapSubjectRef: row.mapSubjectRef,
      createdAt: row.createdAt.toISOString(),
    };
  }
}
