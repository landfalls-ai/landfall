import {
  CallHandler,
  ExecutionContext,
  Injectable,
  LoggerService,
  NestInterceptor,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { catchError, tap } from 'rxjs/operators';
import { PrismaService, resolveTenantIdBySlug } from '@landfall/persistence';
import { createLogger } from '../logging/structured-logger';
import { AuditService } from './audit.service';

/**
 * HTTP methods that mutate state and therefore require an audit record.
 */
const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Matches the organization slug in a `/o/:slug` path segment. Deliberately the
 * same expression `TenantContextMiddleware` uses — two different answers to
 * "which organization is this request about" is the class of bug this fixes.
 */
const ORG_SLUG_PATH_RE = /(?:^|\/)o\/([^/?#]+)/;

/** How long a resolved slug → tenant id mapping is reused. */
const SLUG_CACHE_TTL_MS = 60_000;

/** Cap on distinct slugs held at once, so an unknown-slug flood cannot grow the map. */
const SLUG_CACHE_MAX_ENTRIES = 500;

/**
 * Append-only audit record. Mirrors the fields required by the audit store.
 */
export interface AuditRecord {
  actor: string;
  action: string;
  target: string;
  tenant: string;
  outcome: 'success' | 'failure';
  timestamp: string;
  /**
   * Feature 103, FR-012. Present iff the request was authenticated by a
   * personal API key rather than a session — the specific `ApiKey.id`, so a
   * compromised-key investigation can distinguish its activity from the same
   * user's other credentials without a second, competing audit path.
   */
  apiKeyId?: string;
}

/**
 * Loosely-typed view of the incoming HTTP request. Kept local so the library
 * does not take a hard dependency on `express`/`fastify` typings.
 */
interface AuditableRequest {
  method?: string;
  originalUrl?: string;
  url?: string;
  path?: string;
  /**
   * Set by `SessionAuthGuard`, which runs BEFORE interceptors — so `tid` (the
   * feature-043 organization pin) is already populated by the time this reads it.
   */
  user?: { id?: string; sub?: string; tenantId?: string; tid?: string; apiKeyId?: string };
  headers?: Record<string, string | string[] | undefined>;
  tenantId?: string;
  /** Populated by `TenantContextMiddleware` where that middleware is mounted. */
  tenantContext?: { tenantId?: string };
}

/**
 * A record whose tenant is not resolved yet: an org slug still has to be looked up,
 * and that is async while `intercept()` is not.
 */
interface PendingAuditRecord extends Omit<AuditRecord, 'tenant'> {
  tenantId?: string;
  orgSlug?: string;
}

/**
 * Interceptor that enforces "audit-by-default": every state-changing HTTP
 * request (POST/PUT/PATCH/DELETE) produces an {@link AuditRecord} describing
 * who did what to which target, under which tenant, and whether it succeeded.
 *
 * Records are persisted to the append-only audit store via {@link AuditService}
 * and also emitted through the structured logger. Persistence is best-effort:
 * a store failure is logged but never propagated, so auditing can never break
 * the request it is observing.
 *
 * TODO (T081): the audit store is not yet hash-chained — each record must be
 * linked to the previous record's hash so the log is tamper-evident.
 */
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  private readonly logger: LoggerService = createLogger(AuditInterceptor.name);

  /** slug → tenant id (or a cached miss), see {@link AuditInterceptor.resolveSlug}. */
  private readonly slugCache = new Map<
    string,
    { tenantId: string | undefined; expiresAt: number }
  >();

  constructor(
    private readonly audit: AuditService,
    private readonly prisma: PrismaService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    const request = context.switchToHttp().getRequest<AuditableRequest>();
    const method = (request.method ?? '').toUpperCase();

    if (!STATE_CHANGING_METHODS.has(method)) {
      return next.handle();
    }

    const base = this.buildRecord(request, method);

    return next.handle().pipe(
      tap(() => this.emit({ ...base, outcome: 'success' })),
      catchError((err) => {
        this.emit({ ...base, outcome: 'failure' });
        throw err;
      }),
    );
  }

  private buildRecord(
    request: AuditableRequest,
    method: string,
  ): Omit<PendingAuditRecord, 'outcome'> {
    const actor = request.user?.id ?? request.user?.sub ?? 'anonymous';
    const target = request.originalUrl ?? request.url ?? 'unknown';

    return {
      actor,
      action: method,
      target,
      ...this.tenantOf(request),
      ...(request.user?.apiKeyId ? { apiKeyId: request.user.apiKeyId } : {}),
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * Which organization this request is about (issue #159).
   *
   * Every candidate the previous chain consulted was structurally empty in
   * `core-api`, so EVERY record landed on the platform chain with `tenantId: null`
   * and `GET /o/:slug/audit` — which filters on `tenantId` — returned none of them.
   * `SessionUser` has no `tenantId` field (it has `tid`, a different name);
   * `request.tenantId` was only ever set by `TenantContextMiddleware`, which was
   * mounted solely in the now-deleted `apps/gateway`; and `x-tenant-id` was sent by
   * nothing in the repo.
   *
   * The two that actually carry the answer, cheapest first:
   *  - `user.tid` — the feature-043 org pin, already a tenant id, already verified
   *    by the guard, and constrained by `assertOrgPin` to match the route. No lookup.
   *  - the `/o/:slug` path segment — the only signal a native (unpinned) session
   *    carries, and the shape the whole org-scoped API uses. Needs a lookup, so it
   *    is resolved later, off the request path.
   *
   * `x-tenant-id` is deliberately GONE rather than kept as a last resort: it was
   * dead input, and a caller-supplied tenant id on an audit record is a way to write
   * an entry attributed to an organization the caller has nothing to do with.
   */
  private tenantOf(request: AuditableRequest): { tenantId?: string; orgSlug?: string } {
    const known =
      request.user?.tenantId ??
      request.tenantContext?.tenantId ??
      request.tenantId ??
      request.user?.tid;
    if (known) return { tenantId: known };

    const path = request.originalUrl ?? request.url ?? request.path ?? '';
    const match = ORG_SLUG_PATH_RE.exec(path);
    const slug = match?.[1] ? decodeURIComponent(match[1]) : undefined;
    return slug ? { orgSlug: slug } : {};
  }

  private emit(record: PendingAuditRecord): void {
    // Best-effort: never let an audit-store failure break the request being
    // audited. The tenant lookup happens in here too, so it stays off the
    // response path.
    void this.persist(record);
  }

  private async persist(pending: PendingAuditRecord): Promise<void> {
    const tenantId = pending.tenantId ?? (await this.resolveSlug(pending.orgSlug));

    // Logged only once the tenant is known, so the log line and the stored row
    // agree — a log that said 'unknown' while the row said otherwise would be a
    // second, quietly-wrong source of truth.
    const record: AuditRecord = {
      actor: pending.actor,
      action: pending.action,
      target: pending.target,
      outcome: pending.outcome,
      timestamp: pending.timestamp,
      tenant: tenantId ?? 'unknown',
      ...(pending.apiKeyId ? { apiKeyId: pending.apiKeyId } : {}),
    };
    this.logger.log(record, 'audit');

    try {
      await this.audit.record({
        // No tenant resolved — a genuinely platform-level action (onboarding,
        // sign-in, an unauthenticated POST). Those belong on the platform chain.
        tenantId: tenantId ?? null,
        actorType: 'human',
        actorId: record.actor,
        action: record.action,
        targetType: null,
        targetId: record.target,
        outcome: record.outcome === 'success' ? 'allowed' : 'denied',
        // FR-012: threaded through so a request an API key authenticated is
        // traceable to that specific key, not merely to its owning user.
        metadata: {
          emittedAt: record.timestamp,
          ...(record.apiKeyId ? { apiKeyId: record.apiKeyId } : {}),
        },
        occurredAt: new Date(record.timestamp),
      });
    } catch (err) {
      this.logger.error(
        { err: err instanceof Error ? err.message : String(err), record },
        'audit-persist-failed',
      );
    }
  }

  /**
   * Slug → tenant id, memoised for {@link SLUG_CACHE_TTL_MS}.
   *
   * Without the cache this is a database round trip on every state-changing
   * request, since `/o/:slug/...` is the shape of nearly the whole API. The TTL is
   * short and bounded rather than permanent because a slug can be reassigned; the
   * same 60s window the tenant credential cache (feature 046) uses.
   *
   * A miss is cached too — otherwise a flood of requests naming a nonexistent
   * organization would be a free way to make Landfall query its own database.
   */
  private async resolveSlug(slug: string | undefined): Promise<string | undefined> {
    if (!slug) return undefined;

    const now = Date.now();
    const hit = this.slugCache.get(slug);
    if (hit && hit.expiresAt > now) return hit.tenantId;

    let tenantId: string | undefined;
    try {
      tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    } catch (err) {
      // An unresolved tenant must not lose the record: it still lands on the
      // platform chain, which is strictly better than dropping it.
      this.logger.error(
        { err: err instanceof Error ? err.message : String(err), slug },
        'audit-tenant-resolve-failed',
      );
      return undefined;
    }

    if (this.slugCache.size >= SLUG_CACHE_MAX_ENTRIES) this.slugCache.clear();
    this.slugCache.set(slug, { tenantId, expiresAt: now + SLUG_CACHE_TTL_MS });
    return tenantId;
  }
}
