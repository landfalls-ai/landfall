import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { PrismaService } from '@landfall/persistence';
import { AuditService } from '@landfall/observability';
import { createHash } from 'node:crypto';

/** The tenant resolved from a presented ingest token, attached to the request. */
export interface TriggerOrg {
  id: string;
  slug: string;
}

/** Request shape the trigger ingest controller reads after the guard runs. */
export interface TriggerIngestRequest {
  headers: Record<string, string | string[] | undefined>;
  /** Populated by {@link IngestTokenGuard} on successful authentication. */
  triggerOrg?: TriggerOrg;
}

/**
 * Authenticates automated trigger ingest (`POST /triggers`) with a per-tenant
 * ingest token (feature 002, T014). Mirrors the SCIM token pattern: the
 * presented `Authorization: Bearer <token>` is SHA-256 hashed and matched
 * against an organization's stored `triggerIngestTokenHash`.
 *
 * Because the tenant is resolved FROM the token (the endpoint has no slug), a
 * token is intrinsically bound to exactly one tenant — it cannot act
 * cross-tenant. A missing token, a token matching no org (invalid, or a
 * previously-issued token that was rotated away), all yield a uniform 401 and
 * an audited rejection (FR-020/FR-026, constitution II).
 */
@Injectable()
export class IngestTokenGuard implements CanActivate {
  private readonly logger = new Logger(IngestTokenGuard.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<TriggerIngestRequest>();

    const token = this.extractBearerToken(request);
    if (!token) {
      await this.auditRejection(null, 'missing token');
      throw new UnauthorizedException('Missing trigger ingest token');
    }

    const presented = createHash('sha256').update(token).digest('hex');
    const org = await this.prisma.organization.findFirst({
      where: { triggerIngestTokenHash: presented },
      select: { id: true, slug: true },
    });

    if (!org) {
      this.logger.debug('Trigger ingest token matched no organization');
      await this.auditRejection(null, 'unknown/invalid token');
      throw new UnauthorizedException('Invalid trigger ingest token');
    }

    request.triggerOrg = { id: org.id, slug: org.slug };
    return true;
  }

  /** Best-effort audit of a rejected ingest attempt (never blocks the 401). */
  private async auditRejection(
    tenantId: string | null,
    reason: string,
  ): Promise<void> {
    try {
      await this.audit.record({
        tenantId,
        actorType: 'system',
        actorId: 'trigger-ingest',
        action: 'trigger.rejected',
        targetType: 'trigger',
        targetId: null,
        outcome: 'denied',
        metadata: { reason },
      });
    } catch (error) {
      this.logger.warn(
        `Failed to audit trigger rejection: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  private extractBearerToken(
    request: TriggerIngestRequest,
  ): string | undefined {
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
