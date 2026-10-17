// architecture-map.service.ts — upload orchestration (FR-001 through FR-006,
// FR-022) and the read/correction surface the controller delegates to.
// Extraction itself never runs here — this service only validates, stores
// (raw bytes, admin-only per the operator's retention decision), and
// outbox-enqueues; ArchitectureIngestConsumerService (background-worker)
// does the actual extraction (research.md R21/S2).
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { OutboxService, type DomainEvent } from '@landfall/events';
import { orgByTenantId, PrismaService, resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import {
  ARCHITECTURE_MAP_STORE,
  architectureDocKey,
  checkArchitectureUploadPolicy,
  contentAddress,
  extForArchitectureContentType,
  isDuplicateUpload,
  type ArchitectureConflict,
  type ArchitectureElement,
  type ArchitectureEvent,
  type ArchitectureMapStore,
  type ArchitectureRelationship,
  type ArchitectureSource,
} from '@landfall/architecture-map';
import { formatIncidentDisplayId } from '../incidents/incident-display-id';
import { isBusinessImpactEnabled } from '../business-impact/business-impact-flag';
import { isUuid } from '../common/is-uuid';
import { Inject } from '@nestjs/common';
import { ObjectStore } from '../object-store/object-store.port';
import { ARCHITECTURE_INGEST_REQUESTED } from './architecture-ingest-consumer.service';

export interface UploadArchitectureDocInput {
  filename: string;
  contentType: string;
  dataBase64: string;
  domain: 'code' | 'infrastructure' | 'security' | 'business';
  supersedesSourceId?: string | null;
}

// ── specs/20261002-second-brain-learning-cycle (contracts/rest.md section 3) ──

/** `GET /o/:slug/architecture-map/picture`. */
export interface ArchitecturePicture {
  nodes: Array<{
    id: string;
    key: string;
    type: ArchitectureElement['elementType'];
    title: string;
    confidence: string;
    humanCorrected: boolean;
    origins: string[];
    /** True when every origin is an incident: an assumption, drawn as one. */
    assumed: boolean;
    evidenceCount: number;
    incidentCount: number;
    lastObservedAt: string | null;
  }>;
  edges: Array<{
    id: string;
    from: string;
    to: string;
    type: 'depends_on';
    origins: string[];
    assumed: boolean;
    evidenceCount: number;
    incidentCount: number;
    lastObservedAt: string | null;
  }>;
}

/** `GET .../elements/:id/why` and `.../relationships/:id/why`. */
export interface ArchitectureWhy {
  target: {
    kind: 'element' | 'relationship';
    id: string;
    title: string;
    type: string;
    summary?: string | null;
    confidence?: string;
    humanCorrected?: boolean;
    fromTitle?: string;
    toTitle?: string;
    assumed: boolean;
  };
  evidence: Array<{ incidentId: string; incidentDisplayId: string | null; incidentTitle: string | null; seq: number; quote: string; reasoning: string; at: string }>;
  sources: Array<{ origin: string; label: string; addedAt: string }>;
  history: Array<{ at: string; type: string; summary: string }>;
}

/** Where a source comes from, as the picture names it: the integration for
 * something read from cloud inventory (`aws`), `document` for an upload,
 * `incident` for what an incident revealed. */
function originOf(source: ArchitectureSource): string {
  if (source.origin === 'incident') return 'incident';
  if (source.origin === 'upload') return 'document';
  return (source.integrationId ?? '').trim().toLowerCase() || 'inventory';
}

function sourceLabel(source: ArchitectureSource): string {
  if (source.origin === 'upload') return source.filename ?? 'Uploaded document';
  return source.redactedSummary ?? source.integrationId ?? (source.origin === 'incident' ? 'An incident' : 'Cloud inventory');
}

/** The distinct origins of a row's sources. A row a person created by hand
 * has no source at all, and says so. */
function originsOf(row: { sourceIds: string[]; createdByName: string | null }, sourceById: ReadonlyMap<string, ArchitectureSource>): string[] {
  const origins: string[] = [];
  for (const id of row.sourceIds) {
    const source = sourceById.get(id);
    if (!source) continue;
    const origin = originOf(source);
    if (!origins.includes(origin)) origins.push(origin);
  }
  if (origins.length === 0 && row.createdByName) origins.push('manual');
  return origins;
}

/** Assumed means: known ONLY from incidents. One document or one inventory
 * pass naming it makes it known. */
function isAssumed(origins: readonly string[]): boolean {
  return origins.length > 0 && origins.every((o) => o === 'incident');
}

function eventSummary(event: ArchitectureEvent, source: ArchitectureSource | undefined): string {
  const what = event.targetType === 'element' ? 'resource' : 'dependency';
  switch (event.eventType.split('.')[1]) {
    case 'created':
      if (!source) return `A person added this ${what}.`;
      if (source.origin === 'incident') return `Assumed from an incident: ${sourceLabel(source)}.`;
      return source.origin === 'upload' ? `Read from a document: ${sourceLabel(source)}.` : `Found in the inventory: ${sourceLabel(source)}.`;
    case 'revised':
      return source ? `Updated from ${source.origin === 'upload' ? 'a document' : 'the inventory'}: ${sourceLabel(source)}.` : `Updated.`;
    case 'observed':
      return source ? `Seen again in an incident: ${sourceLabel(source)}.` : 'Seen again in an incident.';
    case 'corrected':
      return 'Corrected by a person.';
    case 'conflict_flagged':
      return 'A source disagreed with what was recorded.';
    case 'deleted':
      return 'Removed.';
    case 'attestation_stale':
      return 'Not seen in the latest inventory pass.';
    default:
      return '';
  }
}

async function requireTenantId(prisma: PrismaService, slug: string): Promise<string> {
  const id = await resolveTenantIdBySlug(prisma, slug);
  if (!id) throw new NotFoundException(`Organization not found: ${slug}`);
  return id;
}

@Injectable()
export class ArchitectureMapService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly objectStore: ObjectStore,
    private readonly outbox: OutboxService,
    @Inject(ARCHITECTURE_MAP_STORE) private readonly store: ArchitectureMapStore,
  ) {}

  async upload(slug: string, userId: string, userName: string, body: UploadArchitectureDocInput): Promise<{ sourceId: string; status: string }> {
    const tenantId = await requireTenantId(this.prisma, slug);
    const bytes = Buffer.from(body.dataBase64, 'base64');

    let supersedesSourceIdExists = true;
    if (body.supersedesSourceId) {
      const prior = await this.store.getSource(tenantId, body.supersedesSourceId);
      supersedesSourceIdExists = prior !== null && prior.origin === 'upload';
    }

    const policy = checkArchitectureUploadPolicy({ contentType: body.contentType, size: bytes.length, domain: body.domain, supersedesSourceIdExists, allowBusinessDomain: isBusinessImpactEnabled() });
    if (!policy.ok) throw new BadRequestException({ code: policy.code, reason: policy.reason });

    const sha256 = contentAddress(bytes);

    // data-model.md §7a (M9): byte-identical re-upload is a documented no-op.
    const existingSources = await this.store.listSources(tenantId);
    const existingSha256s = existingSources.filter((s) => s.sha256).map((s) => s.sha256!);
    if (isDuplicateUpload(existingSha256s, sha256)) {
      const existing = existingSources.find((s) => s.sha256 === sha256)!;
      const created = await this.store.createUploadSource({
        tenantId, domain: body.domain, filename: body.filename, contentType: body.contentType,
        objectKey: null, sha256, sizeBytes: bytes.length, supersedesSourceId: null,
        uploadedByUserId: userId, uploadedByName: userName,
      });
      await this.store.markDuplicate(tenantId, created.id, existing.id);
      return { sourceId: created.id, status: 'duplicate' };
    }

    const sourceId = randomUUID();
    const ext = extForArchitectureContentType(body.contentType);
    const objectKey = architectureDocKey(tenantId, sourceId, sha256, ext);
    await this.objectStore.put(objectKey, bytes, body.contentType);

    const source = await this.store.createUploadSource({
      tenantId, domain: body.domain, filename: body.filename, contentType: body.contentType,
      objectKey, sha256, sizeBytes: bytes.length, supersedesSourceId: body.supersedesSourceId ?? null,
      uploadedByUserId: userId, uploadedByName: userName,
    });

    const event: DomainEvent = {
      id: randomUUID(),
      tenantId,
      type: ARCHITECTURE_INGEST_REQUESTED,
      streamKey: `architecture-source:${source.id}`,
      seq: 0,
      actorType: 'human',
      actorId: userId,
      payload: { tenantId, sourceId: source.id },
      occurredAt: new Date().toISOString(),
    };
    await withTenant(this.prisma, tenantId, (tx) => this.outbox.enqueue(tx, event));

    return { sourceId: source.id, status: 'pending' };
  }

  async listSources(slug: string): Promise<ArchitectureSource[]> {
    const tenantId = await requireTenantId(this.prisma, slug);
    // This list is the documents and connections a person manages. An
    // incident's source row (specs/20261002-second-brain-learning-cycle) is
    // not one of those: it is reached through a resource's "why", and
    // deleting it from here would retire everything the incident revealed.
    return (await this.store.listSources(tenantId)).filter((s) => s.origin !== 'incident');
  }

  async getSource(slug: string, sourceId: string): Promise<ArchitectureSource> {
    const tenantId = await requireTenantId(this.prisma, slug);
    const source = await this.store.getSource(tenantId, sourceId);
    if (!source) throw new NotFoundException(`source not found: ${sourceId}`);
    return source;
  }

  /** M4/S4/S10: admin-only, raw original bytes. */
  async downloadSource(slug: string, sourceId: string): Promise<{ bytes: Buffer; contentType: string; filename: string }> {
    const tenantId = await requireTenantId(this.prisma, slug);
    const source = await this.store.getSource(tenantId, sourceId);
    if (!source || !source.objectKey) throw new NotFoundException(`source not found: ${sourceId}`);
    const stored = await this.objectStore.get(source.objectKey);
    if (!stored) throw new NotFoundException(`source bytes not found: ${sourceId}`);
    return { bytes: stored.bytes, contentType: stored.contentType, filename: source.filename ?? 'architecture-document' };
  }

  async deleteSource(slug: string, sourceId: string): Promise<void> {
    const tenantId = await requireTenantId(this.prisma, slug);
    const source = await this.store.getSource(tenantId, sourceId);
    if (!source) throw new NotFoundException(`source not found: ${sourceId}`);
    const [elements, relationships, sources] = await Promise.all([
      this.store.listActiveElements(tenantId),
      this.store.listActiveRelationships(tenantId),
      this.store.listSources(tenantId),
    ]);
    // R9 (review round 2026-10-02): what survives is what ANOTHER document or
    // the inventory still attests. An incident that once saw the resource is
    // not attestation, so it is left out of this count (and the store's own
    // deletion decision ignores it the same way).
    const incidentSourceIds = new Set(sources.filter((s) => s.origin === 'incident').map((s) => s.id));
    const attestedElsewhere = (ids: readonly string[]): boolean => ids.some((id) => id !== sourceId && !incidentSourceIds.has(id));
    const survivingElementKeys = elements.filter((e) => attestedElsewhere(e.sourceIds)).map((e) => e.elementKey);
    const survivingRelationshipKeys = relationships.filter((r) => attestedElsewhere(r.sourceIds)).map((r) => r.relationshipKey);
    await this.store.applyDeletionPass(tenantId, sourceId, sourceId, survivingElementKeys, survivingRelationshipKeys);
    if (source.objectKey) await this.objectStore.delete(source.objectKey);
    await this.store.deleteSource(tenantId, sourceId);
  }

  async getMap(slug: string): Promise<{ elements: ArchitectureElement[]; relationships: ArchitectureRelationship[]; conflicts: ArchitectureConflict[] }> {
    const tenantId = await requireTenantId(this.prisma, slug);
    const [elements, relationships, conflicts] = await Promise.all([
      this.store.listActiveElements(tenantId),
      this.store.listActiveRelationships(tenantId),
      this.store.listConflicts(tenantId),
    ]);
    return { elements, relationships, conflicts };
  }

  // ── specs/20261002-second-brain-learning-cycle (FR-020) ────────────────────

  /**
   * The architecture the brain has pieced together, as nodes and edges: only
   * what is active, each marked `assumed` when it is known from incidents
   * alone, with how much evidence and how many incidents stand behind it.
   * An edge is drawn only between two nodes that are both in the picture.
   */
  async getPicture(slug: string): Promise<ArchitecturePicture> {
    const tenantId = await requireTenantId(this.prisma, slug);
    const [elements, relationships, sources, evidenceCounts] = await Promise.all([
      this.store.listActiveElements(tenantId),
      this.store.listActiveRelationships(tenantId),
      this.store.listSources(tenantId),
      // Counted by the database: the picture needs two numbers per target, not
      // every quoted finding of every incident.
      this.store.evidenceCounts(tenantId),
    ]);
    const sourceById = new Map(sources.map((s) => [s.id, s]));
    const countsByTarget = new Map(evidenceCounts.map((c) => [`${c.targetType}:${c.targetId}`, c]));
    const counts = (targetType: 'element' | 'relationship', id: string): { evidenceCount: number; incidentCount: number } => {
      const row = countsByTarget.get(`${targetType}:${id}`);
      return { evidenceCount: row?.evidenceCount ?? 0, incidentCount: row?.incidentCount ?? 0 };
    };

    const nodeIds = new Set(elements.map((e) => e.id));
    return {
      nodes: elements.map((e) => {
        const origins = originsOf(e, sourceById);
        return {
          id: e.id,
          key: e.elementKey,
          type: e.elementType,
          title: e.title,
          confidence: e.confidence,
          humanCorrected: e.humanCorrected,
          origins,
          assumed: isAssumed(origins),
          ...counts('element', e.id),
          lastObservedAt: e.lastObservedAt ?? null,
        };
      }),
      edges: relationships
        .filter((r) => nodeIds.has(r.fromElementId) && nodeIds.has(r.toElementId))
        .map((r) => {
          const origins = originsOf(r, sourceById);
          return {
            id: r.id,
            from: r.fromElementId,
            to: r.toElementId,
            type: 'depends_on' as const,
            origins,
            assumed: isAssumed(origins),
            ...counts('relationship', r.id),
            lastObservedAt: r.lastObservedAt ?? null,
          };
        }),
    };
  }

  /** Why the brain believes a resource exists: the findings, quoted, each
   * with its incident; where else it is known from; and its history. */
  async whyElement(slug: string, elementId: string): Promise<ArchitectureWhy> {
    const tenantId = await requireTenantId(this.prisma, slug);
    const element = isUuid(elementId) ? await this.store.getElement(tenantId, elementId) : null;
    if (!element || element.status === 'deleted') throw new NotFoundException(`element not found: ${elementId}`);
    const { sources, evidence, history, assumed } = await this.why(tenantId, 'element', element);
    return {
      target: {
        kind: 'element',
        id: element.id,
        title: element.title,
        type: element.elementType,
        summary: element.summary || null,
        confidence: element.confidence,
        humanCorrected: element.humanCorrected,
        assumed,
      },
      evidence,
      sources,
      history,
    };
  }

  /** Why the brain believes one resource depends on another. */
  async whyRelationship(slug: string, relationshipId: string): Promise<ArchitectureWhy> {
    const tenantId = await requireTenantId(this.prisma, slug);
    const relationship = isUuid(relationshipId) ? await this.store.getRelationship(tenantId, relationshipId) : null;
    if (!relationship || relationship.status === 'deleted') throw new NotFoundException(`relationship not found: ${relationshipId}`);
    const [from, to, rest] = await Promise.all([
      this.store.getElement(tenantId, relationship.fromElementId),
      this.store.getElement(tenantId, relationship.toElementId),
      this.why(tenantId, 'relationship', relationship),
    ]);
    const fromTitle = from?.title ?? 'A resource';
    const toTitle = to?.title ?? 'a resource';
    return {
      target: {
        kind: 'relationship',
        id: relationship.id,
        title: `${fromTitle} depends on ${toTitle}`,
        type: relationship.relationshipType,
        confidence: relationship.confidence,
        humanCorrected: relationship.humanCorrected,
        fromTitle,
        toTitle,
        assumed: rest.assumed,
      },
      evidence: rest.evidence,
      sources: rest.sources,
      history: rest.history,
    };
  }

  /** The three lists a "why" answer shares, for either kind of target. */
  private async why(
    tenantId: string,
    targetType: 'element' | 'relationship',
    row: Pick<ArchitectureElement, 'id' | 'sourceIds' | 'createdByName'>,
  ): Promise<Pick<ArchitectureWhy, 'evidence' | 'sources' | 'history'> & { assumed: boolean }> {
    const [evidence, events, allSources] = await Promise.all([
      this.store.listEvidence(tenantId, { targetType, targetId: row.id }),
      this.store.listEvents(tenantId, targetType, row.id),
      this.store.listSources(tenantId),
    ]);
    const sourceById = new Map(allSources.map((s) => [s.id, s]));
    const incidentIds = [...new Set(evidence.map((e) => e.incidentId))];
    const [org, incidents] = await Promise.all([
      orgByTenantId(this.prisma, tenantId, { name: true }),
      incidentIds.length
        ? withTenant(this.prisma, tenantId, (tx) => tx.incident.findMany({ where: { tenantId, id: { in: incidentIds } }, select: { id: true, number: true, title: true } }))
        : Promise.resolve([] as Array<{ id: string; number: number; title: string | null }>),
    ]);
    const incidentById = new Map(incidents.map((i) => [i.id, i]));
    const orgName = org?.name ?? '';

    return {
      assumed: isAssumed(originsOf(row, sourceById)),
      evidence: evidence.map((e) => {
        const incident = incidentById.get(e.incidentId);
        return {
          incidentId: e.incidentId,
          incidentDisplayId: incident ? formatIncidentDisplayId(orgName, incident.number) : null,
          incidentTitle: incident?.title ?? null,
          seq: e.seq,
          quote: e.quote,
          reasoning: e.reasoning,
          at: e.at,
        };
      }),
      sources: row.sourceIds.flatMap((id) => {
        const source = sourceById.get(id);
        return source ? [{ origin: originOf(source), label: sourceLabel(source), addedAt: source.createdAt }] : [];
      }),
      history: events.map((e) => ({ at: e.createdAt, type: e.eventType, summary: eventSummary(e, e.sourceId ? sourceById.get(e.sourceId) : undefined) })),
    };
  }

  /**
   * specs/20260825-vendor-status-watch (research.md R1/R1a; senior design review S6). The
   * vendor-status matcher's candidate set: this org's mapped external dependencies, excluding a
   * soft-deleted (`status: 'deleted'`) or conflicted (`status: 'conflicted'`) element — neither is
   * a dependency the org has currently confirmed exists in the shape stored.
   *
   * Takes `tenantId` directly, breaking from this service's own slug-based convention: this
   * method's only caller (`VendorStatusPollJob`) works from `tenantId` — the value the M1
   * SECURITY DEFINER tenant-discovery function returns — and has no slug to resolve from.
   */
  async listExternalDependencies(tenantId: string): Promise<ArchitectureElement[]> {
    const elements = await this.store.listActiveElements(tenantId);
    return elements.filter((e) => e.elementType === 'external_dependency' && e.status === 'active');
  }

  async correctElement(slug: string, elementId: string, patch: Record<string, unknown>, userId: string): Promise<ArchitectureElement> {
    const tenantId = await requireTenantId(this.prisma, slug);
    return this.store.correctElement(tenantId, elementId, patch, userId);
  }

  async correctRelationship(slug: string, relationshipId: string, patch: Record<string, unknown>, userId: string): Promise<ArchitectureRelationship> {
    const tenantId = await requireTenantId(this.prisma, slug);
    return this.store.correctRelationship(tenantId, relationshipId, patch, userId);
  }

  async createElement(slug: string, input: { elementType: ArchitectureElement['elementType']; elementKey: string; title: string; summary: string; externalKind?: NonNullable<ArchitectureElement['externalKind']> }, userId: string, userName: string): Promise<ArchitectureElement> {
    const tenantId = await requireTenantId(this.prisma, slug);
    const { element, conflict } = await this.store.upsertElement(tenantId, { ...input, externalKind: input.externalKind ?? undefined, confidence: 'established' }, `user:${userId}`, null);
    if (conflict) throw new ForbiddenException('a conflicting element already exists');
    // manual creation is always attributed
    return this.store.correctElement(tenantId, element.id, { createdByUserId: userId, createdByName: userName }, userId);
  }

  /** contracts/http-api.md `POST .../relationships` — the manual-creation
   * counterpart `createElement` above already had (tasks.md T038's own note:
   * "element creation shipped, relationship creation did not" — this closes
   * that gap using the same store primitives `createElement` already uses). */
  async createRelationship(slug: string, input: { fromElementId: string; toElementId: string }, userId: string, userName: string): Promise<ArchitectureRelationship> {
    const tenantId = await requireTenantId(this.prisma, slug);
    const { relationship, conflict } = await this.store.upsertRelationship(
      tenantId,
      { fromElementId: input.fromElementId, toElementId: input.toElementId, relationshipType: 'depends_on', confidence: 'established' },
      `user:${userId}`,
      null,
    );
    if (conflict) throw new ForbiddenException('a conflicting relationship already exists');
    return this.store.correctRelationship(tenantId, relationship.id, { createdByUserId: userId, createdByName: userName }, userId);
  }

  async resolveConflict(slug: string, conflictId: string, resolution: 'keep_existing' | 'accept_incoming', userId: string): Promise<void> {
    const tenantId = await requireTenantId(this.prisma, slug);
    await this.store.resolveConflict(tenantId, conflictId, resolution, userId);
  }
}
