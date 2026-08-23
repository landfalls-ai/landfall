// signals-proxy-grant.service.ts — feature 20260823-105523.
//
// THE UNIT OF PROXIED-SIGNALS ACCESS for an Edge Bridge investigator. Minted
// on `join` (skipped for guests — see `EdgeService.join`), revoked on
// `leave` or on the incident resolving (`IncidentResolveRevocationListener`,
// defense-in-depth). `SignalsController.invoke` checks `isLive` fresh on
// every request — a not-yet-revoked row is not, by itself, taken as proof
// access should still be granted; the controller also re-checks the
// incident's own status (`incident-open.util.ts`) on every call, which is
// what makes revocation effective even if this row's `revokedAt` write is
// delayed or the NATS listener is down.
import { Injectable } from '@nestjs/common';
import { PrismaService, withTenant } from '@landfall/persistence';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

@Injectable()
export class SignalsProxyGrantService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Mint (or re-arm, if this exact investigator previously left and rejoined
   * with a NEW agent instance id — the unique key includes it, so this is
   * never a resurrection of a revoked grant) a live grant for one
   * investigator's edge session in one incident.
   */
  async mint(
    tenantId: string,
    incidentId: string,
    humanActorId: string,
    agentInstanceId: string,
  ): Promise<void> {
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.signalsProxyGrant.upsert({
        where: {
          tenantId_incidentId_humanActorId_agentInstanceId: {
            tenantId,
            incidentId,
            humanActorId,
            agentInstanceId,
          },
        },
        create: { tenantId, incidentId, humanActorId, agentInstanceId },
        // A duplicate `join` call for the SAME instance id (retry, double
        // click) re-arms rather than erroring — matches `join`'s own
        // idempotent-on-retry behavior elsewhere in this feature area.
        update: { revokedAt: null },
      }),
    );
  }

  /**
   * Live means: a row exists for this exact tuple AND it is not revoked. A
   * malformed `agentInstanceId` (not a UUID — e.g. a caller guessing, or a
   * stale value from before a `leave`) can never match a real grant, so it
   * fails closed to `false` rather than letting Postgres's own UUID-cast
   * error surface as a 500 — the caller sees the same denial either way.
   */
  async isLive(
    tenantId: string,
    incidentId: string,
    humanActorId: string,
    agentInstanceId: string,
  ): Promise<boolean> {
    if (!isUuid(agentInstanceId)) return false;
    const grant = await withTenant(this.prisma, tenantId, (tx) =>
      tx.signalsProxyGrant.findUnique({
        where: {
          tenantId_incidentId_humanActorId_agentInstanceId: {
            tenantId,
            incidentId,
            humanActorId,
            agentInstanceId,
          },
        },
        select: { revokedAt: true },
      }),
    );
    return grant !== null && grant.revokedAt === null;
  }

  /** Revoke the one grant matching an investigator's `leave`. */
  async revoke(
    tenantId: string,
    incidentId: string,
    humanActorId: string,
    agentInstanceId: string,
  ): Promise<void> {
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.signalsProxyGrant.updateMany({
        where: { tenantId, incidentId, humanActorId, agentInstanceId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    );
  }

  /** Revoke every still-live grant for an incident — the incident-resolve sweep. */
  async revokeAllForIncident(tenantId: string, incidentId: string): Promise<void> {
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.signalsProxyGrant.updateMany({
        where: { tenantId, incidentId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    );
  }
}
