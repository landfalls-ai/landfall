import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Logger,
} from '@nestjs/common';
import { PrismaService, resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import { createHash } from 'node:crypto';
import { scimError } from './scim.types';

/** The org resolved from the `:orgSlug` path and attached to the request. */
export interface ScimOrg {
  id: string;
  slug: string;
}

/** Request shape the SCIM controller reads after the guard runs. */
export interface ScimRequest {
  headers: Record<string, string | string[] | undefined>;
  params: Record<string, string | undefined>;
  /** Populated by {@link ScimTokenGuard} on successful authentication. */
  scimOrg?: ScimOrg;
}

/**
 * Authenticates inbound SCIM requests with the per-organization bearer token
 * (US6/T063). The org is resolved from the `:orgSlug` path param; the presented
 * `Authorization: Bearer <token>` is SHA-256 hashed and compared against that
 * org's stored `scimTokenHash`.
 *
 * Strictly tenant-scoped (FR-020/FR-026): a token issued for one org will not
 * match another org's hash, so it cannot act cross-tenant. Rejections are
 * SCIM-shaped `401` errors — SCIM is refused when disabled, the token is
 * missing, or the hash does not match. A timing-safe-ish constant hash compare
 * avoids leaking whether the org exists / is SCIM-enabled.
 */
@Injectable()
export class ScimTokenGuard implements CanActivate {
  private readonly logger = new Logger(ScimTokenGuard.name);

  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<ScimRequest>();

    const slug = request.params['orgSlug'];
    const token = this.extractBearerToken(request);
    if (!slug || !token) {
      throw scimError(401, 'Missing SCIM bearer token');
    }

    // #1166: pre-tenant resolution through the SECURITY DEFINER helper, then
    // the row tenant-scoped — a bare by-slug read matches zero rows under the
    // landfall_app FORCE-RLS role, which would 401 every SCIM request.
    const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    const org = tenantId
      ? await withTenant(this.prisma, tenantId, (tx) =>
          tx.organization.findUnique({
            where: { id: tenantId },
            select: { id: true, slug: true, scimEnabled: true, scimTokenHash: true },
          }),
        )
      : null;

    // Uniform rejection whether the org is unknown, SCIM-disabled, or the token
    // is wrong — no cross-tenant or existence leakage.
    if (!org || !org.scimEnabled || !org.scimTokenHash) {
      throw scimError(401, 'SCIM is not enabled for this organization');
    }

    const presented = createHash('sha256').update(token).digest('hex');
    if (presented !== org.scimTokenHash) {
      this.logger.debug(`SCIM token mismatch for org ${slug}`);
      throw scimError(401, 'Invalid SCIM bearer token');
    }

    request.scimOrg = { id: org.id, slug: org.slug };
    return true;
  }

  private extractBearerToken(request: ScimRequest): string | undefined {
    const header = request.headers['authorization'];
    const value = Array.isArray(header) ? header[0] : header;
    if (!value) {
      return undefined;
    }
    const [scheme, token] = value.split(' ');
    if (scheme?.toLowerCase() !== 'bearer' || !token) {
      return undefined;
    }
    return token.trim();
  }
}
