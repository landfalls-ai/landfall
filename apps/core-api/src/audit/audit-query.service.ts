import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, PrismaService, resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import { AuditService } from '@landfall/observability';
import type { AuditLogEntry } from '@landfall/contracts';

/** Role keys permitted to read a tenant's audit log (owner/admin only). */
const ADMIN_ROLE_KEYS = new Set(['owner', 'admin']);

/** Parsed, validated filters for an audit-log query. */
export interface AuditQueryFilter {
  actorId?: string;
  /** Inclusive lower bound on `occurredAt`. */
  from?: Date;
  /** Inclusive upper bound on `occurredAt`. */
  to?: Date;
  /** Feature 20260823-105523 (SC-002): an exact-match column filter — was
   * already on every row, just never queryable before this feature. */
  actorType?: string;
  /** Feature 20260823-105523 (SC-002): matches entries whose `metadata.
   * incidentId` equals this value (JSON-path filter — `metadata` carries no
   * dedicated column, per the existing `selfmon-reconcile.service.ts`
   * precedent for this exact filtering shape). */
  incidentId?: string;
}

/**
 * Reads a tenant's audit log (US9/T082). Access is restricted to active
 * owners/admins of the org; every query is tenant-scoped (RLS via
 * {@link withTenant} plus an explicit `tenantId` predicate) so no cross-tenant
 * entry is ever returned.
 */
@Injectable()
export class AuditQueryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Returns the tenant's audit entries matching `filter`, ordered by
   * `occurredAt` ascending. 404 if the slug is unknown; 403 (with a denied
   * audit entry) if the caller is not an active owner/admin.
   */
  async query(
    callerUserId: string,
    slug: string,
    filter: AuditQueryFilter,
  ): Promise<AuditLogEntry[]> {
    const tenantId = await this.resolveTenantId(slug);
    await this.requireAdmin(tenantId, callerUserId);

    return withTenant(this.prisma, tenantId, async (tx) => {
      const where: Prisma.AuditLogEntryWhereInput = { tenantId };
      if (filter.actorId) {
        where.actorId = filter.actorId;
      }
      if (filter.actorType) {
        where.actorType = filter.actorType as Prisma.AuditLogEntryWhereInput['actorType'];
      }
      if (filter.incidentId) {
        where.metadata = { path: ['incidentId'], equals: filter.incidentId };
      }
      if (filter.from || filter.to) {
        const occurredAt: Prisma.DateTimeFilter = {};
        if (filter.from) {
          occurredAt.gte = filter.from;
        }
        if (filter.to) {
          occurredAt.lte = filter.to;
        }
        where.occurredAt = occurredAt;
      }

      const rows = await tx.auditLogEntry.findMany({
        where,
        orderBy: { occurredAt: 'asc' },
      });
      return rows.map((row) => this.toContract(row));
    });
  }

  /** Parses an optional ISO-8601 query param into a Date (400 if malformed). */
  parseDate(value: string | undefined, name: string): Date | undefined {
    if (value === undefined) {
      return undefined;
    }
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException(`Invalid ISO-8601 date for "${name}"`);
    }
    return parsed;
  }

  private async resolveTenantId(slug: string): Promise<string> {
    // #1166: pre-tenant read — must go through the SECURITY DEFINER resolver,
    // or under the `landfall_app` FORCE-RLS role it matches zero rows and every
    // route here 404s for organizations that exist.
    const id = await resolveTenantIdBySlug(this.prisma, slug);
    if (!id) {
      throw new NotFoundException(`Organization not found: ${slug}`);
    }
    return id;
  }

  private async requireAdmin(
    tenantId: string,
    userId: string,
  ): Promise<void> {
    const membership = await withTenant(this.prisma, tenantId, (tx) =>
      tx.membership.findUnique({
        where: { tenantId_userId: { tenantId, userId } },
        include: { role: { select: { key: true } } },
      }),
    );

    const roleKey = membership?.role?.key;
    const authorized =
      membership?.status === 'active' &&
      roleKey !== undefined &&
      ADMIN_ROLE_KEYS.has(roleKey);

    if (!authorized) {
      await this.audit.record({
        tenantId,
        actorType: 'human',
        actorId: userId,
        action: 'audit.read',
        targetType: 'audit_log',
        outcome: 'denied',
      });
      throw new ForbiddenException(
        'You must be an owner or admin to read the audit log',
      );
    }
  }

  private toContract(row: {
    id: string;
    actorType: string;
    actorId: string;
    action: string;
    targetType: string | null;
    targetId: string | null;
    outcome: string;
    occurredAt: Date;
    metadata: Prisma.JsonValue | null;
  }): AuditLogEntry {
    return {
      id: row.id,
      actorType: row.actorType,
      actorId: row.actorId,
      action: row.action,
      targetType: row.targetType ?? undefined,
      targetId: row.targetId ?? undefined,
      outcome: row.outcome as AuditLogEntry['outcome'],
      occurredAt: row.occurredAt.toISOString(),
      // Feature 20260823-105523 (SC-002): only an object survives the
      // contract's `z.record(z.unknown())` shape — a scalar/array metadata
      // value (none exist today) would fail validation, so it's dropped
      // rather than shipped malformed.
      metadata:
        row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
          ? (row.metadata as Record<string, unknown>)
          : undefined,
    };
  }
}
