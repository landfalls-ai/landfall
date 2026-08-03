// slo-definitions.service.ts — CRUD over SLO Definitions (feature 032, Slice A
// of GitHub issue #107). Tenant-scoped via `withTenant` (RLS), mirroring
// OrganizationsService's slug-resolve-then-tenant-scoped-write pattern. Every
// mutating call here goes through a guarded, PoliciesGuard-protected controller
// endpoint, so it is automatically recorded by the global AuditInterceptor —
// no bespoke audit/event code is needed (see spec.md Clarifications).
import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, PrismaService, withTenant, resolveTenantIdBySlug } from '@landfall/persistence';
import type { CreateSloDefinition, SloDefinitionView } from '@landfall/contracts';
import { TenantPluginRegistry } from '../signals/tenant-plugin-registry';

@Injectable()
export class SloDefinitionsService {
  // Injected by the base class token (which is what every module binds), but
  // typed as the per-tenant subtype because this service needs `listFor` —
  // feature 046 made "which sources exist" a per-organization question.
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: TenantPluginRegistry,
  ) {}

  async create(slug: string, input: CreateSloDefinition): Promise<SloDefinitionView> {
    const tenantId = await this.resolveTenantId(slug);

    // Fail fast: the SLO can never evaluate against a source that isn't
    // connected. Feature 046: "connected" is now a per-ORGANIZATION question —
    // `registry.list()` used to answer "what is this process wired to", which was
    // the same answer for every tenant and is why this check could pass for an
    // organization that had configured nothing.
    const connected = (await this.registry.listFor(tenantId)).some((p) => p.source === input.source);
    if (!connected) {
      throw new NotFoundException(`Unknown signal source: ${input.source}`);
    }

    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.sloDefinition.create({
        data: {
          tenantId,
          name: input.name,
          source: input.source,
          operation: input.operation,
          params: input.params as Prisma.InputJsonValue,
          totalCountPath: input.totalCountPath,
          badCountPath: input.badCountPath,
          objectiveBps: input.objectiveBps,
          windowDays: input.windowDays,
          startParamKey: input.startParamKey,
          endParamKey: input.endParamKey,
          timeParamEncoding: input.timeParamEncoding,
        },
      }),
    );
    return this.toView(row);
  }

  async list(slug: string): Promise<SloDefinitionView[]> {
    const tenantId = await this.resolveTenantId(slug);
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.sloDefinition.findMany({ where: { tenantId }, orderBy: { createdAt: 'asc' } }),
    );
    return rows.map((row) => this.toView(row));
  }

  async get(slug: string, id: string): Promise<SloDefinitionView> {
    const tenantId = await this.resolveTenantId(slug);
    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.sloDefinition.findUnique({ where: { id } }),
    );
    if (!row || row.tenantId !== tenantId) {
      throw new NotFoundException(`SLO not found: ${id}`);
    }
    return this.toView(row);
  }

  async delete(slug: string, id: string): Promise<void> {
    const tenantId = await this.resolveTenantId(slug);
    await withTenant(this.prisma, tenantId, async (tx) => {
      const existing = await tx.sloDefinition.findUnique({ where: { id } });
      if (!existing || existing.tenantId !== tenantId) {
        throw new NotFoundException(`SLO not found: ${id}`);
      }
      await tx.sloDefinition.delete({ where: { id } });
    });
  }

  /** All SLO Definitions across every tenant — used only by the evaluator's
   * scheduled tick (never exposed on a controller route).
   *
   * `slo_definitions` is FORCE ROW LEVEL SECURITY like every other tenant
   * table, so a bare cross-tenant `findMany()` under the least-privilege
   * `landfall_app` role (production's DB role) returns zero rows, not all
   * rows. Discover the tenant ids via the narrowly-scoped SECURITY DEFINER
   * function from migration 0012 (id-only, no row data exposed), then
   * re-enter RLS per tenant via `withTenant` for the actual read — mirrors
   * `resolveTenantId`'s slug-resolver pattern one level up.
   */
  async listAll(): Promise<Array<SloDefinitionView & { tenantId: string }>> {
    const tenantIds = await this.prisma.$queryRaw<Array<{ tenant_id: string }>>`
      SELECT * FROM landfall_list_slo_tenant_ids()
    `;

    const all: Array<SloDefinitionView & { tenantId: string }> = [];
    for (const { tenant_id: tenantId } of tenantIds) {
      const rows = await withTenant(this.prisma, tenantId, (tx) =>
        tx.sloDefinition.findMany({ where: { tenantId } }),
      );
      all.push(...rows.map((row) => ({ ...this.toView(row), tenantId: row.tenantId })));
    }
    return all;
  }

  /** Server-side only: maps an org slug to its tenant id. Public so the burn-rate
   * read path can key the shared cache by tenant. Never returned to a caller —
   * `SloDefinitionView` deliberately omits tenantId. */
  async resolveTenantId(slug: string): Promise<string> {
    const org = await resolveTenantIdBySlug(this.prisma, slug).then((id) =>
      id ? { id } : null,
    );
    if (!org) throw new NotFoundException(`Organization not found: ${slug}`);
    return org.id;
  }

  private toView(row: {
    id: string;
    name: string;
    source: string;
    operation: string;
    params: unknown;
    totalCountPath: string;
    badCountPath: string;
    objectiveBps: number;
    windowDays: number;
    startParamKey: string | null;
    endParamKey: string | null;
    timeParamEncoding: string;
    createdAt: Date;
    updatedAt: Date;
  }): SloDefinitionView {
    return {
      id: row.id,
      name: row.name,
      source: row.source,
      operation: row.operation,
      params: row.params as Record<string, unknown>,
      totalCountPath: row.totalCountPath,
      badCountPath: row.badCountPath,
      objectiveBps: row.objectiveBps,
      windowDays: row.windowDays,
      startParamKey: row.startParamKey,
      endParamKey: row.endParamKey,
      timeParamEncoding: row.timeParamEncoding as SloDefinitionView['timeParamEncoding'],
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
