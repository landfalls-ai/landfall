// cluster-involvement.service.ts: a person adds a Kubernetes cluster to an investigation,
// or takes it out (specs/20261003-020000-k8s-cluster-agent, task S9; FR-008, FR-009).
//
//   involve     appends `cluster.involved { connectionId, cluster, reason: 'person' }`,
//               attributed to the person. Server-only as a TYPE (no client can post one);
//               this service is the server writing it, after checking the connection is the
//               organization's and the incident is open. Idempotent: a cluster already part
//               of the investigation is a 400 that says so, not a second card.
//   uninvolve   appends `cluster.uninvolved { connectionId, cluster }` (human-only, the
//               display name is stamped by `appendEvent`), only for a cluster the room has.
//
// Milestone 2 adds the other two reasons (`match`, `trigger`), written by the offer and
// trigger paths through the same event.
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService, withTenant } from '@landfall/persistence';
import type { TimelineEvent } from '@landfall/contracts';
import { IncidentsService } from '../incidents/incidents.service';
import { isIncidentOpen } from '../signals/incident-open.util';
import { ClusterInvolvementReader } from './cluster-involvement.reader';

const APPEND_ATTEMPTS = 5;

@Injectable()
export class ClusterInvolvementService {
  constructor(
    private readonly incidents: IncidentsService,
    private readonly prisma: PrismaService,
    private readonly reader: ClusterInvolvementReader,
  ) {}

  private async clusterLabel(tenantId: string, connectionId: string): Promise<string> {
    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.integrationConfig.findFirst({
        where: { tenantId, integrationId: 'kubernetes', connectionId, configured: true, scopeIncidentId: null },
        select: { label: true, nonSecrets: true },
      }),
    );
    if (!row) throw new NotFoundException(`no Kubernetes connection "${connectionId}" for this organization`);
    const name = (row.nonSecrets as Record<string, unknown> | null)?.['clusterName'];
    return (row.label ?? (typeof name === 'string' && name.trim() ? name.trim() : connectionId)).slice(0, 120);
  }

  async involve(slug: string, incidentId: string, connectionId: string, actor: string): Promise<TimelineEvent> {
    const tenantId = await this.incidents.resolveTenantId(slug);
    const cluster = await this.clusterLabel(tenantId, connectionId);
    if (!(await isIncidentOpen(this.prisma, tenantId, incidentId))) {
      throw new BadRequestException('this incident is resolved; a cluster can only be added to an open investigation');
    }
    if ((await this.reader.involved(tenantId, incidentId)).has(connectionId)) {
      throw new BadRequestException(`${cluster} is already part of this investigation`);
    }
    const user = await this.prisma.user.findUnique({ where: { id: actor }, select: { displayName: true, email: true } }).catch(() => null);
    const displayName = user?.displayName?.trim() || user?.email?.split('@')[0] || undefined;
    return this.append(slug, tenantId, incidentId, actor, 'cluster.involved', {
      connectionId,
      cluster,
      reason: 'person',
      ...(displayName ? { displayName } : {}),
    });
  }

  async uninvolve(slug: string, incidentId: string, connectionId: string, actor: string): Promise<TimelineEvent> {
    const tenantId = await this.incidents.resolveTenantId(slug);
    const live = (await this.reader.involved(tenantId, incidentId)).get(connectionId);
    if (!live) throw new BadRequestException(`the ${connectionId} cluster is not part of this investigation`);
    return this.append(slug, tenantId, incidentId, actor, 'cluster.uninvolved', { connectionId, cluster: live.cluster });
  }

  /** Append as `actor` with optimistic concurrency, re-reading the head on a 409. */
  private async append(
    slug: string,
    tenantId: string,
    incidentId: string,
    actor: string,
    type: 'cluster.involved' | 'cluster.uninvolved',
    payload: Record<string, unknown>,
  ): Promise<TimelineEvent> {
    for (let attempt = 1; ; attempt++) {
      const rows = await this.incidents.getTimelineByTenant(tenantId, incidentId);
      const expectedSeq = rows.reduce((max, e) => (typeof e.seq === 'number' && e.seq >= max ? e.seq + 1 : max), 0);
      try {
        return await this.incidents.appendEvent(slug, incidentId, { type, expectedSeq, payload }, actor);
      } catch (error) {
        if (!(error instanceof ConflictException) || attempt >= APPEND_ATTEMPTS) throw error;
      }
    }
  }
}
