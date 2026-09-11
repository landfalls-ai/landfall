// architecture-map.service.ts — upload orchestration (FR-001 through FR-006,
// FR-022) and the read/correction surface the controller delegates to.
// Extraction itself never runs here — this service only validates, stores
// (raw bytes, admin-only per the operator's retention decision), and
// outbox-enqueues; ArchitectureIngestConsumerService (background-worker)
// does the actual extraction (research.md R21/S2).
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { OutboxService, type DomainEvent } from '@landfall/events';
import { PrismaService, resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import {
  ARCHITECTURE_MAP_STORE,
  architectureDocKey,
  checkArchitectureUploadPolicy,
  contentAddress,
  extForArchitectureContentType,
  isDuplicateUpload,
  type ArchitectureConflict,
  type ArchitectureElement,
  type ArchitectureMapStore,
  type ArchitectureRelationship,
  type ArchitectureSource,
} from '@landfall/architecture-map';
import { Inject } from '@nestjs/common';
import { ObjectStore } from '../object-store/object-store.port';
import { ARCHITECTURE_INGEST_REQUESTED } from './architecture-ingest-consumer.service';

export interface UploadArchitectureDocInput {
  filename: string;
  contentType: string;
  dataBase64: string;
  domain: 'code' | 'infrastructure' | 'security';
  supersedesSourceId?: string | null;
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

    const policy = checkArchitectureUploadPolicy({ contentType: body.contentType, size: bytes.length, domain: body.domain, supersedesSourceIdExists });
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
    return this.store.listSources(tenantId);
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
    const [elements, relationships] = await Promise.all([this.store.listActiveElements(tenantId), this.store.listActiveRelationships(tenantId)]);
    const survivingElementKeys = elements.filter((e) => !e.sourceIds.every((id) => id === sourceId)).map((e) => e.elementKey);
    const survivingRelationshipKeys = relationships.filter((r) => !r.sourceIds.every((id) => id === sourceId)).map((r) => r.relationshipKey);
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
