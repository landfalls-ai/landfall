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
//
// Writes (T038, `POST/DELETE …/context/attachments`): `attach` validates a
// `context.attached` ref against what it names BEFORE the row exists — a repo
// in the GitHub connection's `repoMappings`, an element of the tenant's
// architecture map, a configured integration, an `artifact.shared` row of this
// incident, an incident of this tenant, an ordered window — enriches the label
// when the client sent none, and appends through `IncidentsService.appendEvent`
// (the public wrapper that stamps `displayName` from the session, never the
// edge driver). The element check reads `architecture_elements` directly
// through `withTenant` rather than `ArchitectureMapService.getMap`: this
// service may not add `ArchitectureMapModule` to `IncidentsModule`'s imports
// (the module file is owned elsewhere in this feature), and the direct RLS
// read is the same pattern the counts above already use.
import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { PrismaService, withTenant } from '@landfall/persistence';
import { projectAttachments, projectListening, type FrameAttachment, type FrameEvent } from '@landfall/context-frame';
import type { ContextAttachedPayload, TimelineEvent } from '@landfall/contracts';
import { IncidentsService } from './incidents.service';

/** `ContextAttachedPayloadSchema` minus the server-stamped `displayName`: the
 * body `POST …/context/attachments` accepts. */
export type AttachContextBody = ContextAttachedPayload extends infer P ? (P extends unknown ? Omit<P, 'displayName'> : never) : never;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LABEL_MAX = 120;
/** How many times an append is retried on a stale `expectedSeq` before the
 * 409 is surfaced — the same small budget `appendDeniedTimelineEvent` uses. */
const APPEND_ATTEMPTS = 3;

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

/** Two refs name the same thing when every key matches as a trimmed string. */
function sameRef(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]);
  for (const k of keys) {
    if (String(a?.[k] ?? '').trim() !== String(b?.[k] ?? '').trim()) return false;
  }
  return true;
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

  /**
   * `POST /o/:slug/incidents/:id/context/attachments`: validate the ref,
   * enrich the label, append `context.attached` as `actor`. Every rejection is
   * a 400 with a plain reason; an unknown incident 404s through the timeline
   * read exactly as the sources read does.
   */
  async attach(slug: string, incidentId: string, actor: string, body: AttachContextBody): Promise<TimelineEvent> {
    const tenantId = await this.incidents.resolveTenantId(slug);
    const timeline = (await this.incidents.getTimelineByTenant(tenantId, incidentId)) as unknown as FrameEvent[];
    const enriched = await this.resolveLabel(slug, tenantId, incidentId, timeline, body);
    const label = (body.label ?? '').trim() || enriched;

    // Attaching something the room already has is a no-op, not a second chip.
    // A `window` is exempt: the projection deliberately lets a newer window
    // replace the older one, so re-attaching a DIFFERENT window is meaningful.
    // Found while screenshotting: attaching the same source twice left two
    // identical chips in the strip and in every later brief.
    if (body.kind !== 'window') {
      const live = projectAttachments(timeline).find(
        (a) => a.kind === body.kind && sameRef(a.ref, body.ref as Record<string, unknown>),
      );
      if (live) throw new BadRequestException(`already attached: ${live.label}`);
    }

    const payload: Record<string, unknown> = { kind: body.kind, ref: body.ref, label: label.slice(0, LABEL_MAX) };
    return this.append(slug, incidentId, actor, 'context.attached', payload, timeline);
  }

  /**
   * `DELETE /o/:slug/incidents/:id/context/attachments/:attachedSeq`: append
   * `context.detached { attachedSeq }`. 400 when `attachedSeq` is not a LIVE
   * attachment (never attached, already detached, or a window an attached
   * newer window implicitly replaced) — the same fold the roster reads.
   */
  async detach(slug: string, incidentId: string, actor: string, attachedSeq: number): Promise<TimelineEvent> {
    if (!Number.isInteger(attachedSeq) || attachedSeq < 0) throw new BadRequestException('attachedSeq must be a non-negative integer');
    const tenantId = await this.incidents.resolveTenantId(slug);
    const timeline = (await this.incidents.getTimelineByTenant(tenantId, incidentId)) as unknown as FrameEvent[];
    if (!projectAttachments(timeline).some((a) => a.seq === attachedSeq)) {
      throw new BadRequestException(`not a live attachment: ${attachedSeq}`);
    }
    return this.append(slug, incidentId, actor, 'context.detached', { attachedSeq }, timeline);
  }

  /** The label the room shows when the client sent none — and, as a side
   * effect, the existence check for every ref kind (data-model.md
   * "Validation rules"). Throws 400 when the ref names nothing. */
  private async resolveLabel(
    slug: string,
    tenantId: string,
    incidentId: string,
    timeline: readonly FrameEvent[],
    body: AttachContextBody,
  ): Promise<string> {
    switch (body.kind) {
      case 'repo': {
        const { owner, repo } = body.ref;
        const known = await this.repos(tenantId, undefined);
        const hit = known.find((r) => r.owner.toLowerCase() === owner.toLowerCase() && r.repo.toLowerCase() === repo.toLowerCase());
        if (!hit) throw new BadRequestException(`unknown repository: ${owner}/${repo}`);
        return `${hit.owner}/${hit.repo}`;
      }
      case 'component': {
        const { elementId } = body.ref;
        const element = UUID_RE.test(elementId)
          ? await withTenant(this.prisma, tenantId, (tx) =>
              tx.architectureElement.findFirst({
                where: { id: elementId, tenantId, status: { not: 'deleted' } },
                select: { title: true },
              }),
            )
          : null;
        if (!element) throw new BadRequestException(`unknown component: ${elementId}`);
        return element.title;
      }
      case 'source': {
        const { source, connection } = body.ref;
        const configured = await this.integrations(tenantId);
        const hit = configured.find((i) => i.source === source && (connection === undefined || i.connection === connection));
        if (!hit) throw new BadRequestException(`unknown source: ${source}${connection ? `/${connection}` : ''}`);
        return hit.label;
      }
      case 'window': {
        const { since, until } = body.ref;
        const a = Date.parse(since);
        const b = Date.parse(until);
        if (!Number.isFinite(a) || !Number.isFinite(b) || a >= b) {
          throw new BadRequestException('window must have since before until');
        }
        return `${since} to ${until}`;
      }
      case 'artifact': {
        const { artifactId } = body.ref;
        const shared = timeline.find((e) => e.type === 'artifact.shared' && e.payload?.['artifactId'] === artifactId);
        if (!shared) throw new BadRequestException(`unknown artifact: ${artifactId}`);
        const filename = shared.payload?.['filename'];
        return typeof filename === 'string' && filename ? filename : artifactId;
      }
      case 'past_incident': {
        const { incidentId: pastId } = body.ref;
        if (pastId === incidentId) throw new BadRequestException('an incident cannot attach itself');
        // `findFirst` with an explicit `tenantId`, not `findUnique` on the id
        // alone. RLS is the outer guard, but this read must not DEPEND on it:
        // an integration test that attached another organization's incident id
        // from this room got a 201 back when the filter was implicit, so the
        // tenant predicate belongs in the query as well (Principle II,
        // defence in depth, and the shape every sibling case here already uses).
        const past = UUID_RE.test(pastId)
          ? await withTenant(this.prisma, tenantId, (tx) =>
              tx.incident.findFirst({ where: { id: pastId, tenantId }, select: { title: true } }),
            )
          : null;
        if (!past) throw new BadRequestException(`unknown incident: ${pastId}`);
        // `getDisplayId` 404s on a cross-tenant id; the read above already
        // proved the row is this tenant's, so a miss here is a real error.
        const displayId = await this.incidents.getDisplayId(slug, pastId);
        const title = past.title?.trim();
        return title ? `${displayId}: ${title}` : displayId;
      }
    }
  }

  /** Append as the human `actor` with optimistic concurrency: `expectedSeq`
   * is the head of the timeline already read, re-read on a 409 up to
   * {@link APPEND_ATTEMPTS} times. */
  private async append(
    slug: string,
    incidentId: string,
    actor: string,
    type: 'context.attached' | 'context.detached',
    payload: Record<string, unknown>,
    timeline: readonly FrameEvent[],
  ): Promise<TimelineEvent> {
    let rows = timeline;
    for (let attempt = 1; ; attempt++) {
      const expectedSeq = rows.reduce((max, e) => (typeof e.seq === 'number' && e.seq >= max ? e.seq + 1 : max), 0);
      try {
        return await this.incidents.appendEvent(slug, incidentId, { type, expectedSeq, payload }, actor);
      } catch (error) {
        if (!(error instanceof ConflictException) || attempt >= APPEND_ATTEMPTS) throw error;
        const tenantId = await this.incidents.resolveTenantId(slug);
        rows = (await this.incidents.getTimelineByTenant(tenantId, incidentId)) as unknown as FrameEvent[];
      }
    }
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
        // Organization-level connections only: one scoped to a single incident room
        // (a demo sandbox, `scopeIncidentId`) is not something to attach elsewhere.
        where: { tenantId, configured: true, integrationId: { not: EGRESS_FLAG_ID }, scopeIncidentId: null },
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
