import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, PrismaService, resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import { AuditService } from '@landfall/observability';
import { AUDIT_EXPORT_CAP, type AuditExportFormat, type AuditLogEntry, type AuditLogPage } from '@landfall/contracts';
import { requireOrgAdmin } from '../organizations/org-admin';

export interface AuditQueryFilter {
  actorId?: string;
  from?: Date;
  to?: Date;
  actorType?: string;
  incidentId?: string;
  /** Feature 20260904-091743. */
  outcome?: 'allowed' | 'denied';
  /** specs/20261018-ui-overhaul (R7): leave out machine-generated, repeating traffic. */
  routine?: 'hide';
}

/**
 * specs/20261018-ui-overhaul (research R7): request paths that clients call on a
 * timer, so their audit rows are routine traffic rather than something a person
 * did. The global audit interceptor records `targetId` as the request's
 * `originalUrl` (`libs/observability/src/audit/audit.interceptor.ts`) and these
 * callers send no query string, so a suffix match is exact. Chosen from the real
 * distribution (local, 2026-10-18): edge heartbeats alone were ~54k rows, then
 * widget data refreshes, presence, the cluster agent's poll and heartbeat, and
 * the room's polled on-call resolution. `/ping` is a heartbeat monitor's own
 * check-in (`POST /o/:slug/heartbeats/:name/ping`, the only route that ends so);
 * its name is a path segment, so only the suffix is stable. `/widget-data` is
 * the org-less, token-authenticated route sandboxed widget code refreshes
 * through. The suffix hides a row only when its request was allowed: a refused
 * or failed request on any of these paths always stays in the log
 * (`auditWhere`), because a probe of a routine path looks exactly like routine
 * traffic except for the refusals. A ping the guard rejects never reaches the
 * interceptor (it writes `heartbeat.ping.rejected` itself). Token issuance and
 * signal reads are NOT here: they are security-relevant even when frequent.
 */
export const ROUTINE_AUDIT_TARGET_SUFFIXES: readonly string[] = [
  '/edge/heartbeat',
  '/edge/presence/heartbeat',
  '/edge/presence/leave',
  '/widgets/data',
  '/widget-data',
  '/agents/v1/heartbeat',
  '/agents/v1/poll',
  '/oncall/schedule-resolution',
  '/ping',
];

/** The tenant-scoped `where` for a filter. Pure, so the filter rules are unit-tested. */
export function auditWhere(tenantId: string, filter: AuditQueryFilter): Prisma.AuditLogEntryWhereInput {
  const where: Prisma.AuditLogEntryWhereInput = { tenantId };
  if (filter.actorId) where.actorId = filter.actorId;
  if (filter.actorType) where.actorType = filter.actorType as Prisma.AuditLogEntryWhereInput['actorType'];
  if (filter.outcome) where.outcome = filter.outcome;
  if (filter.incidentId) where.metadata = { path: ['incidentId'], equals: filter.incidentId };
  if (filter.from || filter.to) {
    const occurredAt: Prisma.DateTimeFilter = {};
    if (filter.from) occurredAt.gte = filter.from;
    if (filter.to) occurredAt.lte = filter.to;
    where.occurredAt = occurredAt;
  }
  // `NOT [a, b]` is "neither a nor b"; rows with no targetId (signal reads,
  // mapping passes) compare as null, not true, so they are explicitly kept. A
  // denied row is kept whatever its path: hiding routine traffic must never hide
  // a refusal (a revoked token polling in a loop reads as routine until you look
  // at the outcome).
  if (filter.routine === 'hide') {
    where.OR = [
      { targetId: null },
      { outcome: 'denied' },
      { NOT: ROUTINE_AUDIT_TARGET_SUFFIXES.map((suffix) => ({ targetId: { endsWith: suffix } })) },
    ];
  }
  return where;
}

export interface AuditPageOptions {
  /** 1–500; default 100. */
  limit?: number;
  /** Opaque, from a previous page's `nextCursor`. */
  cursor?: string;
}

export const AUDIT_PAGE_DEFAULT = 100;
export const AUDIT_PAGE_MAX = 500;

type Row = {
  id: string;
  actorType: string;
  actorId: string;
  action: string;
  targetType: string | null;
  targetId: string | null;
  outcome: string;
  occurredAt: Date;
  metadata: Prisma.JsonValue | null;
};

/**
 * Owner/admin-only, tenant-scoped audit reads (US9/T082), extended by feature
 * 20260904-091743 with a paged, newest-first view, display names, and a capped
 * export that is itself recorded. The caller passes a RESOLVED user id (see
 * `org-admin.ts`); a refusal records a denied entry under the action attempted.
 *
 * `query()` keeps its original bare-array ascending result for the callers
 * that predate paging (the GitHub connection panel, several integration
 * specs, the OpenAPI document); `queryPage()` is the new shape.
 */
const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Rows the unpaged `GET /o/:slug/audit` answers at most (newest first, then reversed to ascending). */
export const AUDIT_BARE_CAP = 1000;

@Injectable()
export class AuditQueryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async query(callerUserId: string, slug: string, filter: AuditQueryFilter): Promise<AuditLogEntry[]> {
    const tenantId = await this.resolveTenantId(slug);
    await requireOrgAdmin(this.prisma, this.audit, tenantId, callerUserId, 'audit.read');
    return withTenant(this.prisma, tenantId, async (tx) => {
      // The unpaged shape kept for its remaining callers, but capped: on dev this
      // answered the whole log (22,497 rows) as one array (2026-09-04). The newest
      // AUDIT_BARE_CAP rows, still ascending. Anything larger is the paged route.
      const rows = await tx.auditLogEntry.findMany({ where: this.where(tenantId, filter), orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], take: AUDIT_BARE_CAP });
      return rows.reverse().map((row) => this.toContract(row));
    });
  }

  async queryPage(callerUserId: string, slug: string, filter: AuditQueryFilter, page: AuditPageOptions): Promise<AuditLogPage> {
    const tenantId = await this.resolveTenantId(slug);
    await requireOrgAdmin(this.prisma, this.audit, tenantId, callerUserId, 'audit.read');
    const limit = Math.min(Math.max(page.limit ?? AUDIT_PAGE_DEFAULT, 1), AUDIT_PAGE_MAX);
    const after = page.cursor ? decodeCursor(page.cursor) : null;
    return withTenant(this.prisma, tenantId, async (tx) => {
      const where = this.where(tenantId, filter);
      const rows = await tx.auditLogEntry.findMany({
        where: after
          ? { AND: [where, { OR: [{ occurredAt: { lt: after.occurredAt } }, { occurredAt: after.occurredAt, id: { lt: after.id } }] }] }
          : where,
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
      });
      const pageRows = rows.slice(0, limit);
      const items = await this.withDisplayNames(tx, pageRows.map((r) => this.toContract(r)));
      const last = pageRows[pageRows.length - 1];
      return { items, nextCursor: rows.length > limit && last ? encodeCursor(last.occurredAt, last.id) : null };
    });
  }

  /**
   * Up to {@link AUDIT_EXPORT_CAP} entries, newest first. The rows are queried
   * FIRST and the `audit.exported` entry recorded AFTER, so the file never
   * contains its own record and `count` is exact.
   */
  async exportRows(
    callerUserId: string,
    slug: string,
    filter: AuditQueryFilter,
    format: AuditExportFormat,
  ): Promise<{ rows: AuditLogEntry[]; capped: boolean; tenantId: string }> {
    const tenantId = await this.resolveTenantId(slug);
    await requireOrgAdmin(this.prisma, this.audit, tenantId, callerUserId, 'audit.exported');
    const result = await withTenant(this.prisma, tenantId, async (tx) => {
      const rows = await tx.auditLogEntry.findMany({
        where: this.where(tenantId, filter),
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
        take: AUDIT_EXPORT_CAP + 1,
      });
      const capped = rows.length > AUDIT_EXPORT_CAP;
      const items = await this.withDisplayNames(tx, rows.slice(0, AUDIT_EXPORT_CAP).map((r) => this.toContract(r)));
      return { rows: items, capped };
    });
    await this.audit.record({
      tenantId,
      actorType: 'human',
      actorId: callerUserId,
      action: 'audit.exported',
      targetType: 'organization',
      targetId: tenantId,
      outcome: 'allowed',
      metadata: {
        format,
        filter: serializableFilter(filter),
        count: result.rows.length,
        capped: result.capped,
      },
    });
    return { ...result, tenantId };
  }

  parseDate(value: string | undefined, name: string): Date | undefined {
    if (value === undefined) return undefined;
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) throw new BadRequestException(`Invalid ISO-8601 date for "${name}"`);
    return parsed;
  }

  private where(tenantId: string, filter: AuditQueryFilter): Prisma.AuditLogEntryWhereInput {
    return auditWhere(tenantId, filter);
  }


  /** `users` is a global table (no RLS), the same read `IncidentsService` does to stamp names. */
  private async withDisplayNames(tx: Prisma.TransactionClient, items: AuditLogEntry[]): Promise<AuditLogEntry[]> {
    // Only UUID-shaped ids reach the users table: the global interceptor
    // records some human requests with actorId "anonymous" (seen on dev,
    // 2026-09-04), and Postgres refuses a non-UUID in a uuid comparison, which
    // took the whole page down with it.
    const ids = [...new Set(items.filter((i) => i.actorType === 'human' && i.actorId && UUID_SHAPE.test(i.actorId)).map((i) => i.actorId as string))];
    if (ids.length === 0) return items;
    const users = await tx.user.findMany({ where: { id: { in: ids } }, select: { id: true, displayName: true, email: true } });
    const names = new Map(users.map((u) => [u.id, u.displayName?.trim() || u.email]));
    return items.map((i) => (i.actorType === 'human' && i.actorId && names.has(i.actorId) ? { ...i, actorDisplayName: names.get(i.actorId) } : i));
  }

  private async resolveTenantId(slug: string): Promise<string> {
    // #1166: pre-tenant read — must go through the SECURITY DEFINER resolver,
    // or under the `landfall_app` FORCE-RLS role it matches zero rows and every
    // route here 404s for organizations that exist.
    const id = await resolveTenantIdBySlug(this.prisma, slug);
    if (!id) throw new NotFoundException(`Organization not found: ${slug}`);
    return id;
  }

  private toContract(row: Row): AuditLogEntry {
    const metadata =
      row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
        ? (row.metadata as Record<string, unknown>)
        : undefined;
    const incidentId = typeof metadata?.['incidentId'] === 'string' ? (metadata['incidentId'] as string) : undefined;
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
      metadata,
      ...(incidentId ? { incidentId } : {}),
    };
  }
}

export function encodeCursor(occurredAt: Date, id: string): string {
  return Buffer.from(`${occurredAt.toISOString()}|${id}`, 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string): { occurredAt: Date; id: string } {
  const raw = Buffer.from(cursor, 'base64url').toString('utf8');
  const idx = raw.indexOf('|');
  const occurredAt = new Date(raw.slice(0, idx));
  const id = raw.slice(idx + 1);
  if (idx < 0 || Number.isNaN(occurredAt.getTime()) || !id) throw new BadRequestException('Invalid cursor');
  return { occurredAt, id };
}

function serializableFilter(filter: AuditQueryFilter): Record<string, string> {
  const out: Record<string, string> = {};
  if (filter.from) out.from = filter.from.toISOString();
  if (filter.to) out.to = filter.to.toISOString();
  if (filter.actorId) out.actorId = filter.actorId;
  if (filter.actorType) out.actorType = filter.actorType;
  if (filter.outcome) out.outcome = filter.outcome;
  if (filter.incidentId) out.incidentId = filter.incidentId;
  if (filter.routine) out.routine = filter.routine;
  return out;
}
