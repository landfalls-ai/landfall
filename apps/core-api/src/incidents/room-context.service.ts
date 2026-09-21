// room-context.service.ts — the room's scope in one read (feature
// 20260921-101054, research.md R8/R16, `contracts/http.md` `GET
// …/context/sources`): what a human pinned to the room (attachments), whether
// Beacon is listening to chat, how much organization memory the investigation
// has drawn on, which integrations the organization has connected, and which
// repositories map to the incident's service. Backs the roster strip's Sources
// group so the client makes one call instead of three.
//
// Reads, not writes: every number here is a projection over rows other paths
// own. The attachments/listening folds are `@landfall/context-frame`'s pure
// projections over the incident timeline; the counts are direct, RLS-scoped
// Prisma reads (`withTenant`) rather than calls into `IntegrationsService` /
// `OrgMemoryReadService`. That is deliberate: `IntegrationsModule` and
// `OrgMemoryModule` both import `IncidentsModule` (this service's own module),
// so importing either back would close a module cycle of the kind
// `github-repo-mapping.service.ts`'s header records as unresolvable by
// `forwardRef` once it spans three modules. The rows read here are the same
// Postgres-only rows those services read (`IntegrationsService.listProviders`
// is `store.list()` by design — never a secret value), so nothing is bypassed.
import { Injectable } from '@nestjs/common';
import { PrismaService, withTenant } from '@landfall/persistence';
import { projectAttachments, projectListening, type FrameAttachment, type FrameEvent } from '@landfall/context-frame';
import { IncidentsService } from './incidents.service';

/** Feature 028's internal on-call egress marker — never a registered provider. */
const EGRESS_FLAG_ID = 'oncall-egress';

export interface RoomSourceIntegration {
  /** The provider registry id (`aws`, `datadog`, `github`, …). */
  source: string;
  /** Which connection of that provider (`default` unless the org holds several). */
  connection: string;
  /** The human label an admin gave the connection, else the provider id. */
  label: string;
}

export interface RoomSourceRepo {
  owner: string;
  repo: string;
  service: string;
  status: 'confirmed' | 'pending-confirmation';
}

export interface RoomSources {
  attachments: FrameAttachment[];
  memoryInPlay: number;
  integrations: RoomSourceIntegration[];
  repos: RoomSourceRepo[];
  listening: boolean;
}

interface RepoMappingEntry {
  service?: unknown;
  owner?: unknown;
  repo?: unknown;
  status?: unknown;
}

/** The service the incident was opened against, from the `incident.triggered`
 * row (`entity: {kind:'service', id}`, the same read
 * `github-repo-mapping.service.ts`'s `knownServices` makes). `undefined` for a
 * web-declared incident or a non-service entity. */
export function incidentService(events: readonly FrameEvent[]): string | undefined {
  const triggered = events.find((e) => e.type === 'incident.triggered');
  const entity = triggered?.payload?.['entity'];
  if (!entity || typeof entity !== 'object') return undefined;
  const { kind, id } = entity as { kind?: unknown; id?: unknown };
  return kind === 'service' && typeof id === 'string' && id ? id : undefined;
}

/** The GitHub connection's `repoMappings` as roster rows, narrowed to `service`
 * when the incident names one. A legacy entry with no `status` (the manual
 * mapping UI never wrote one) is `confirmed`: FR-016 treats it as a human's
 * word. Malformed entries are skipped, never thrown on. */
export function repoRows(mappings: unknown, service: string | undefined): RoomSourceRepo[] {
  if (!Array.isArray(mappings)) return [];
  const out: RoomSourceRepo[] = [];
  for (const raw of mappings as RepoMappingEntry[]) {
    if (!raw || typeof raw !== 'object') continue;
    const { owner, repo, service: svc, status } = raw;
    if (typeof owner !== 'string' || typeof repo !== 'string' || typeof svc !== 'string' || !owner || !repo || !svc) continue;
    if (service !== undefined && svc !== service) continue;
    out.push({ owner, repo, service: svc, status: status === 'pending-confirmation' ? 'pending-confirmation' : 'confirmed' });
  }
  return out;
}

@Injectable()
export class RoomContextService {
  constructor(
    private readonly incidents: IncidentsService,
    private readonly prisma: PrismaService,
  ) {}

  /** `GET /o/:slug/incidents/:id/context/sources`. 404s on an unknown or
   * cross-tenant incident exactly as the timeline read does. */
  async sources(slug: string, incidentId: string): Promise<RoomSources> {
    const tenantId = await this.incidents.resolveTenantId(slug);
    const timeline = (await this.incidents.getTimelineByTenant(tenantId, incidentId)) as unknown as FrameEvent[];
    const [memoryInPlay, integrations, repos] = await Promise.all([
      this.memoryInPlay(tenantId, incidentId),
      this.integrations(tenantId),
      this.repos(tenantId, incidentService(timeline)),
    ]);
    return {
      attachments: projectAttachments(timeline),
      memoryInPlay,
      integrations,
      repos,
      listening: projectListening(timeline),
    };
  }

  /** How many memory entries this incident's investigation has cited
   * (`org_memory_citations`, one row per `(entry, citing incident)` — the
   * store's own idempotent `recordCitation`), so the count is entries, not
   * tool calls. */
  private memoryInPlay(tenantId: string, incidentId: string): Promise<number> {
    return withTenant(this.prisma, tenantId, (tx) =>
      tx.orgMemoryCitation.count({ where: { tenantId, citingIncidentId: incidentId } }),
    );
  }

  private async integrations(tenantId: string): Promise<RoomSourceIntegration[]> {
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.integrationConfig.findMany({
        where: { tenantId, configured: true, integrationId: { not: EGRESS_FLAG_ID } },
        orderBy: [{ integrationId: 'asc' }, { configuredAt: 'asc' }],
        select: { integrationId: true, connectionId: true, label: true },
      }),
    );
    return rows.map((r) => ({ source: r.integrationId, connection: r.connectionId, label: r.label?.trim() || r.integrationId }));
  }

  private async repos(tenantId: string, service: string | undefined): Promise<RoomSourceRepo[]> {
    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.integrationConfig.findFirst({
        where: { tenantId, integrationId: 'github', configured: true },
        orderBy: { configuredAt: 'asc' },
        select: { nonSecrets: true },
      }),
    );
    const nonSecrets = (row?.nonSecrets ?? {}) as { repoMappings?: unknown };
    return repoRows(nonSecrets.repoMappings, service);
  }
}
