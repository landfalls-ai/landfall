// heartbeat-ping.guard.ts — specs/066-tenant-heartbeats (epic #199, story #224). Authenticates
// `POST /o/:slug/heartbeats/:name/ping` using the same ingest-token posture as `POST /triggers`
// (FR-007), verified against the route's own `:slug` (research.md R2/R3).
//
// FR-008/FR-009: all three failure modes (missing/malformed token, right-token-wrong-tenant,
// unknown heartbeat name) throw the SAME byte-identical `UnauthorizedException` body/status —
// research.md's S4 correction: this is NEW work this feature builds, NOT inherited from
// `TriggerWebhookGuard.verifyIngestToken`, whose own two failure modes ARE distinguishable
// (`'Missing trigger ingest token'` vs `'Invalid trigger ingest token'`).
import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { PrismaService, resolveOrgByIngestTokenHash } from '@landfall/persistence';
import { AuditService } from '@landfall/observability';
import type { TriggerOrg } from '../triggers/ingest-token.guard';

export interface HeartbeatPingRequest {
  headers: Record<string, string | string[] | undefined>;
  params: { slug: string; name: string };
  triggerOrg?: TriggerOrg;
}

const UNAUTHORIZED = { error: 'unauthorized' };

@Injectable()
export class HeartbeatPingGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<HeartbeatPingRequest>();
    const token = this.extractBearerToken(request);
    if (!token) {
      await this.auditRejection(request, 'missing token');
      throw new UnauthorizedException(UNAUTHORIZED);
    }

    const presented = createHash('sha256').update(token).digest('hex');
    const org = await resolveOrgByIngestTokenHash(this.prisma, presented);
    if (!org) {
      await this.auditRejection(request, 'unknown/invalid token');
      throw new UnauthorizedException(UNAUTHORIZED);
    }

    if (org.slug !== request.params.slug) {
      // FR-008: right token, wrong tenant named in the URL — same rejection as an unresolvable
      // token, so the response never distinguishes "no such org for this token" from "wrong
      // tenant in the URL."
      await this.auditRejection(request, 'right-token-wrong-tenant', org.id);
      throw new UnauthorizedException(UNAUTHORIZED);
    }

    const heartbeat = await this.prisma.heartbeat.findFirst({
      where: { tenantId: org.id, name: request.params.name },
      select: { id: true },
    });
    if (!heartbeat) {
      // FR-009: no oracle for heartbeat-name enumeration — same rejection as steps above.
      await this.auditRejection(request, 'unknown heartbeat name', org.id);
      throw new UnauthorizedException(UNAUTHORIZED);
    }

    request.triggerOrg = { id: org.id, slug: org.slug };
    return true;
  }

  private extractBearerToken(request: HeartbeatPingRequest): string | undefined {
    const header = request.headers['authorization'];
    const value = Array.isArray(header) ? header[0] : header;
    if (!value || !value.toLowerCase().startsWith('bearer ')) return undefined;
    const token = value.slice(7).trim();
    return token.length > 0 ? token : undefined;
  }

  /** Best-effort audit of a rejected ping (research.md S4) — never blocks the uniform 401. The
   * REAL reason is recorded here (operator-facing, via the audit log) even though the HTTP
   * response never reveals it (attacker-facing). */
  private async auditRejection(request: HeartbeatPingRequest, reason: string, tenantId: string | null = null): Promise<void> {
    try {
      await this.audit.record({
        tenantId,
        actorType: 'system',
        actorId: 'heartbeat-ping',
        action: 'heartbeat.ping.rejected',
        targetType: 'heartbeat',
        targetId: request.params?.name ?? null,
        outcome: 'denied',
        metadata: { reason, slug: request.params?.slug },
      });
    } catch {
      // Best-effort — an audit-write failure must never turn into a 500 for a rejected ping.
    }
  }
}
