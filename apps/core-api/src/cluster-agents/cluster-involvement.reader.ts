// cluster-involvement.reader.ts: which Kubernetes clusters an incident involves right now
// (specs/20261003-020000-k8s-cluster-agent, task S8; senior design review M1).
//
// A cluster is involved while the incident's timeline holds a `cluster.involved` for its
// connection with no later `cluster.uninvolved`, AND the incident is not resolved (FR-010:
// a resolved incident involves nothing; reopening it brings its clusters back, because the
// fold is over the timeline, not over a flag). One type-filtered read of the two event
// types plus the incident's status; no table of its own (Constitution IV).
//
// A leaf: Prisma only, so the relay (bound in every process that resolves plugins) and the
// signals service can both read it without a module edge into IncidentsModule.
import { Injectable } from '@nestjs/common';
import { PrismaService, withTenant } from '@landfall/persistence';
import { CLUSTER_EVENT_TYPES, foldClusterInvolvement, type LiveClusterInvolvement } from '@landfall/contracts';
import { DEFAULT_RESOLVED_STATUSES } from '@landfall/org-metrics';

const RESOLVED = new Set<string>(DEFAULT_RESOLVED_STATUSES);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The involvement rule as the signals service and the relay consume it. */
export interface ClusterInvolvementPort {
  /** Live involvements by connection id; empty for an unknown or resolved incident. */
  involved(tenantId: string, incidentId: string): Promise<Map<string, LiveClusterInvolvement>>;
}

export const CLUSTER_INVOLVEMENT = Symbol('CLUSTER_INVOLVEMENT');

@Injectable()
export class ClusterInvolvementReader implements ClusterInvolvementPort {
  constructor(private readonly prisma: PrismaService) {}

  async involved(tenantId: string, incidentId: string): Promise<Map<string, LiveClusterInvolvement>> {
    if (!UUID.test(incidentId)) return new Map();
    const { incident, rows } = await withTenant(this.prisma, tenantId, async (tx) => ({
      incident: await tx.incident.findFirst({ where: { id: incidentId, tenantId }, select: { status: true } }),
      rows: await tx.timelineEvent.findMany({
        where: { tenantId, incidentId, type: { in: [...CLUSTER_EVENT_TYPES] } },
        select: { seq: true, type: true, payload: true },
        orderBy: { seq: 'asc' },
      }),
    }));
    if (!incident || RESOLVED.has((incident.status ?? '').toLowerCase())) return new Map();
    return foldClusterInvolvement(rows);
  }
}
