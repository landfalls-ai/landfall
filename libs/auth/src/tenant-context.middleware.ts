import { Injectable, Logger, NestMiddleware } from '@nestjs/common';
import { PrismaService, resolveTenantIdBySlug } from '@landfall/persistence';
import { TenantContext } from './tenant-context';
import type { AuthenticatedRequest } from './types';

/** Matches the organization slug in a `/o/:slug` path segment. */
const ORG_SLUG_PATH_RE = /(?:^|\/)o\/([^/?#]+)/;

/**
 * Resolves the tenant for the request (T017, FR-021).
 *
 * Reads the organization slug from the `/o/:slug` path segment (or the
 * `x-org-slug` header), then looks up the organization by slug to populate the
 * request-scoped {@link TenantContext} (`slug` + `tenantId`). If the org cannot
 * be resolved — unknown slug or a DB error — the tenant is left unset, and a
 * downstream guard or route decides how to react. The lookup is defensive: it
 * never throws out of the middleware.
 */
@Injectable()
export class TenantContextMiddleware implements NestMiddleware {
  private readonly logger = new Logger(TenantContextMiddleware.name);

  constructor(
    private readonly tenantContext: TenantContext,
    private readonly prisma: PrismaService,
  ) {}

  async use(
    req: AuthenticatedRequest,
    _res: unknown,
    next: (error?: unknown) => void,
  ): Promise<void> {
    req.tenantContext = this.tenantContext;

    const slug = this.extractSlug(req);
    if (slug) {
      this.tenantContext.setSlug(slug);
      const tenantId = await this.resolveTenantId(slug);
      if (tenantId) {
        this.tenantContext.setTenantId(tenantId);
      }
    }

    next();
  }

  private extractSlug(req: AuthenticatedRequest): string | undefined {
    const headerSlug = req.headers['x-org-slug'];
    const fromHeader = Array.isArray(headerSlug) ? headerSlug[0] : headerSlug;
    if (fromHeader) {
      return fromHeader.trim();
    }

    const path = req.originalUrl ?? req.url ?? req.path ?? '';
    const match = ORG_SLUG_PATH_RE.exec(path);
    return match?.[1] ? decodeURIComponent(match[1]) : undefined;
  }

  /**
   * Looks up the organization id by slug. Returns `undefined` on miss/error.
   *
   * Goes through {@link resolveTenantIdBySlug} (the `SECURITY DEFINER`
   * resolver) rather than a direct `organizations` read: this runs BEFORE any
   * tenant is established, so under the least-privilege `landfall_app` role a
   * direct query is default-denied by RLS and resolves nothing — which is what
   * made every org-scoped route 403 on `dev`.
   */
  private async resolveTenantId(slug: string): Promise<string | undefined> {
    try {
      return await resolveTenantIdBySlug(this.prisma, slug);
    } catch (error) {
      this.logger.warn(
        `Tenant lookup failed for slug "${slug}": ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return undefined;
    }
  }
}
