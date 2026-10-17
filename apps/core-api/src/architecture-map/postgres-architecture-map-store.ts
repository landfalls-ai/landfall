// postgres-architecture-map-store.ts — the production ArchitectureMapStore
// over architecture_sources/architecture_events/architecture_elements/
// architecture_relationships/architecture_conflicts (data-model.md).
// architecture_events is the append-only source of truth; the element/
// relationship tables are projections this store keeps in sync inline —
// never independently mutated (Constitution IV), mirroring
// postgres-memory-store.ts's own applyWrite/appendEventWithRetry shape.
//
// The match/conflict/deletion DECISION is made by @landfall/architecture-map's
// pure, unit-tested functions (matching.ts, data-model.md §7, senior design
// review M9) — this file only applies whatever that decision says, via
// Prisma. No parallel matching logic exists here.
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Prisma, PrismaService, withTenant } from '@landfall/persistence';
import {
  decideDeletion,
  decideElementMatch,
  decideObservation,
  decideRelationshipMatch,
  findObservedElement,
  normalizeElementKey,
  relationshipKeyOf,
  withAttestation,
  withoutAttestation,
  type ArchitectureConflict,
  type ArchitectureElement,
  type ArchitectureElementType,
  type ArchitectureEvent,
  type ArchitectureEventType,
  type ArchitectureEvidence,
  type ArchitectureExternalKind,
  type ArchitectureMapStore,
  type ArchitectureRelationship,
  type ArchitectureSource,
  type ArchitectureTargetType,
  type CreateSourceInput,
  type IncidentObservationInput,
  type IncidentObservationResult,
  type MemoryConfidence,
  type ProcessProfile,
  type ObservationEvidence,
} from '@landfall/architecture-map';

const MAX_APPEND_ATTEMPTS = 6;

function toSource(row: {
  id: string; tenantId: string; origin: string; domain: string; filename: string | null;
  contentType: string | null; objectKey: string | null; sha256: string | null; sizeBytes: number | null;
  supersedesSourceId: string | null; uploadedByUserId: string | null; uploadedByName: string | null;
  connectionId: string | null; integrationId: string | null; redactedSummary: string | null;
  redactedText: string | null; status: string; failureReason: string | null; secretsRedactedCount: number;
  createdAt: Date; updatedAt: Date; incidentId?: string | null;
}): ArchitectureSource {
  return {
    id: row.id,
    tenantId: row.tenantId,
    origin: row.origin as ArchitectureSource['origin'],
    domain: row.domain as ArchitectureSource['domain'],
    filename: row.filename,
    contentType: row.contentType,
    objectKey: row.objectKey,
    redactedText: row.redactedText,
    redactedSummary: row.redactedSummary,
    sha256: row.sha256,
    sizeBytes: row.sizeBytes,
    status: row.status as ArchitectureSource['status'],
    failureReason: row.failureReason,
    secretsRedactedCount: row.secretsRedactedCount,
    supersedesSourceId: row.supersedesSourceId,
    connectionId: row.connectionId,
    integrationId: row.integrationId,
    incidentId: row.incidentId ?? null,
    uploadedByUserId: row.uploadedByUserId,
    uploadedByName: row.uploadedByName,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toElement(row: {
  id: string; tenantId: string; elementType: string; externalKind: string | null; elementKey: string;
  title: string; summary: string; confidence: string; status: string; revision: number;
  sourceIds: string[]; lastObservedAt: Date; humanCorrected: boolean;
  createdByUserId: string | null; createdByName: string | null; createdAt: Date; updatedAt: Date;
}): ArchitectureElement {
  return {
    id: row.id,
    tenantId: row.tenantId,
    elementType: row.elementType as ArchitectureElementType,
    externalKind: row.externalKind as ArchitectureExternalKind | null,
    elementKey: row.elementKey,
    title: row.title,
    summary: row.summary,
    confidence: row.confidence as MemoryConfidence,
    status: row.status as ArchitectureElement['status'],
    revision: row.revision,
    sourceIds: row.sourceIds,
    lastObservedAt: row.lastObservedAt.toISOString(),
    humanCorrected: row.humanCorrected,
    createdByUserId: row.createdByUserId,
    createdByName: row.createdByName,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toRelationship(row: {
  id: string; tenantId: string; fromElementId: string; toElementId: string; relationshipType: string;
  relationshipKey: string; confidence: string; status: string; revision: number; sourceIds: string[];
  lastObservedAt: Date; humanCorrected: boolean; createdByUserId: string | null; createdByName: string | null;
  createdAt: Date; updatedAt: Date;
}): ArchitectureRelationship {
  return {
    id: row.id,
    tenantId: row.tenantId,
    fromElementId: row.fromElementId,
    toElementId: row.toElementId,
    relationshipType: row.relationshipType as 'depends_on',
    relationshipKey: row.relationshipKey,
    confidence: row.confidence as MemoryConfidence,
    status: row.status as ArchitectureRelationship['status'],
    revision: row.revision,
    sourceIds: row.sourceIds,
    lastObservedAt: row.lastObservedAt.toISOString(),
    humanCorrected: row.humanCorrected,
    createdByUserId: row.createdByUserId,
    createdByName: row.createdByName,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toConflict(row: {
  id: string; tenantId: string; targetType: string; targetId: string; existingSnapshot: unknown;
  incomingSnapshot: unknown; incomingSourceId: string; status: string; resolvedByUserId: string | null;
  resolvedAt: Date | null; createdAt: Date;
}): ArchitectureConflict {
  return {
    id: row.id,
    tenantId: row.tenantId,
    targetType: row.targetType as ArchitectureConflict['targetType'],
    targetId: row.targetId,
    existingSnapshot: row.existingSnapshot as Record<string, unknown>,
    incomingSnapshot: row.incomingSnapshot as Record<string, unknown> | { absent: true },
    incomingSourceId: row.incomingSourceId,
    status: row.status as ArchitectureConflict['status'],
    resolvedByUserId: row.resolvedByUserId,
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

@Injectable()
export class PostgresArchitectureMapStore implements ArchitectureMapStore {
  readonly name = 'postgres';

  constructor(private readonly prisma: PrismaService) {}

  // -- events -----------------------------------------------------------

  private async appendEventWithRetry(
    tenantId: string,
    targetType: 'element' | 'relationship',
    targetId: string,
    eventType: ArchitectureEventType,
    actor: string,
    sourceId: string | null,
    payload: Record<string, unknown>,
  ): Promise<number> {
    for (let attempt = 0; attempt < MAX_APPEND_ATTEMPTS; attempt++) {
      try {
        return await withTenant(this.prisma, tenantId, async (tx) => {
          const last = await tx.architectureEvent.findFirst({
            where: { tenantId, targetType, targetId },
            orderBy: { seq: 'desc' },
            select: { seq: true },
          });
          const seq = (last?.seq ?? 0) + 1;
          await tx.architectureEvent.create({
            data: { tenantId, targetType, targetId, seq, eventType, actor, sourceId, payload: payload as Prisma.InputJsonValue },
          });
          return seq;
        });
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') continue;
        throw e;
      }
    }
    throw new ConflictException('architecture-map event append: seq allocation did not converge');
  }

  // -- sources ------------------------------------------------------------

  async createUploadSource(input: CreateSourceInput): Promise<ArchitectureSource> {
    const row = await withTenant(this.prisma, input.tenantId, (tx) =>
      tx.architectureSource.create({
        data: {
          id: randomUUID(),
          tenantId: input.tenantId,
          origin: 'upload',
          domain: input.domain,
          filename: input.filename,
          contentType: input.contentType,
          objectKey: input.objectKey,
          sha256: input.sha256,
          sizeBytes: input.sizeBytes,
          supersedesSourceId: input.supersedesSourceId,
          uploadedByUserId: input.uploadedByUserId,
          uploadedByName: input.uploadedByName,
          status: 'pending',
        },
      }),
    );
    return toSource(row);
  }

  async markDuplicate(tenantId: string, sourceId: string, existingSourceId: string): Promise<void> {
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.architectureSource.update({ where: { id: sourceId }, data: { status: 'duplicate', supersedesSourceId: existingSourceId } }),
    );
  }

  async markProcessing(tenantId: string, sourceId: string): Promise<void> {
    await withTenant(this.prisma, tenantId, (tx) => tx.architectureSource.update({ where: { id: sourceId }, data: { status: 'processing' } }));
  }

  async markProcessed(tenantId: string, sourceId: string, redactedText: string, secretsRedactedCount: number): Promise<void> {
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.architectureSource.update({ where: { id: sourceId }, data: { status: 'processed', redactedText, secretsRedactedCount } }),
    );
  }

  async markProcessedEmpty(tenantId: string, sourceId: string, reason: string): Promise<void> {
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.architectureSource.update({ where: { id: sourceId }, data: { status: 'processed_empty', failureReason: reason } }),
    );
  }

  async markFailed(tenantId: string, sourceId: string, reason: string): Promise<void> {
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.architectureSource.update({ where: { id: sourceId }, data: { status: 'failed', failureReason: reason } }),
    );
  }

  async getSource(tenantId: string, sourceId: string): Promise<ArchitectureSource | null> {
    const row = await withTenant(this.prisma, tenantId, (tx) => tx.architectureSource.findFirst({ where: { id: sourceId, tenantId } }));
    return row ? toSource(row) : null;
  }

  async listSources(tenantId: string): Promise<ArchitectureSource[]> {
    const rows = await withTenant(this.prisma, tenantId, (tx) => tx.architectureSource.findMany({ where: { tenantId }, orderBy: { createdAt: 'desc' } }));
    return rows.map(toSource);
  }

  async listStalledProcessing(tenantId: string, olderThan: Date): Promise<ArchitectureSource[]> {
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.architectureSource.findMany({ where: { tenantId, status: 'processing', updatedAt: { lt: olderThan } } }),
    );
    return rows.map(toSource);
  }

  async deleteSource(tenantId: string, sourceId: string): Promise<void> {
    await withTenant(this.prisma, tenantId, (tx) => tx.architectureSource.delete({ where: { id: sourceId } }));
  }

  // -- reads ----------------------------------------------------------------

  async listActiveElements(tenantId: string, opts: { includeProcesses?: boolean } = {}): Promise<ArchitectureElement[]> {
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.architectureElement.findMany({ where: { tenantId, status: 'active', ...(opts.includeProcesses ? {} : { elementType: { not: 'business_process' } }) } }),
    );
    return rows.map(toElement);
  }

  async listActiveRelationships(tenantId: string, opts: { includeProcesses?: boolean } = {}): Promise<ArchitectureRelationship[]> {
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.architectureRelationship.findMany({
        where: {
          tenantId,
          status: 'active',
          ...(opts.includeProcesses ? {} : { fromElement: { elementType: { not: 'business_process' } }, toElement: { elementType: { not: 'business_process' } } }),
        },
      }),
    );
    return rows.map(toRelationship);
  }

  // -- specs/20261017-business-process-impact -------------------------------

  async listProcessProfiles(tenantId: string): Promise<Record<string, ProcessProfile>> {
    const rows = await withTenant(this.prisma, tenantId, (tx) => tx.businessProcessProfile.findMany({ where: { tenantId } }));
    const out: Record<string, ProcessProfile> = {};
    for (const r of rows) {
      out[r.elementId] = { owner: r.owner, criticalityTier: r.criticalityTier, rtoMinutes: r.rtoMinutes, workaround: r.workaround, affectedWho: r.affectedWho };
    }
    return out;
  }

  async setProcessProfile(tenantId: string, elementId: string, profile: ProcessProfile, actor: string): Promise<ProcessProfile> {
    const element = await this.getElement(tenantId, elementId);
    if (!element || element.elementType !== 'business_process') throw new NotFoundException('process not found');
    // Event first, projection second: the log is the truth, the row is rebuildable from it.
    await this.appendEventWithRetry(tenantId, 'element', elementId, 'element.profile_updated', actor, null, { ...profile });
    const data = {
      owner: profile.owner,
      criticalityTier: profile.criticalityTier,
      rtoMinutes: profile.rtoMinutes,
      workaround: profile.workaround,
      affectedWho: profile.affectedWho,
    };
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.businessProcessProfile.upsert({ where: { elementId }, create: { elementId, tenantId, ...data }, update: data }),
    );
    return profile;
  }

  async getElement(tenantId: string, elementId: string): Promise<ArchitectureElement | null> {
    const row = await withTenant(this.prisma, tenantId, (tx) => tx.architectureElement.findFirst({ where: { id: elementId, tenantId } }));
    return row ? toElement(row) : null;
  }

  async getRelationship(tenantId: string, relationshipId: string): Promise<ArchitectureRelationship | null> {
    const row = await withTenant(this.prisma, tenantId, (tx) => tx.architectureRelationship.findFirst({ where: { id: relationshipId, tenantId } }));
    return row ? toRelationship(row) : null;
  }

  async findElementByKey(tenantId: string, elementType: ArchitectureElementType, elementKey: string): Promise<ArchitectureElement | null> {
    const row = await withTenant(this.prisma, tenantId, (tx) => tx.architectureElement.findFirst({ where: { tenantId, elementType, elementKey } }));
    return row ? toElement(row) : null;
  }

  async findElementByKeys(tenantId: string, keys: string[]): Promise<ArchitectureElement[]> {
    if (keys.length === 0) return [];
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.architectureElement.findMany({ where: { tenantId, elementKey: { in: keys }, status: 'active' } }),
    );
    return rows.map(toElement);
  }

  async findRelationshipByKey(tenantId: string, relationshipKey: string): Promise<ArchitectureRelationship | null> {
    const row = await withTenant(this.prisma, tenantId, (tx) => tx.architectureRelationship.findFirst({ where: { tenantId, relationshipKey } }));
    return row ? toRelationship(row) : null;
  }

  // -- upsert (data-model.md §7 / matching.ts) -------------------------------

  async upsertElement(
    tenantId: string,
    candidate: { elementType: ArchitectureElementType; elementKey: string; title: string; summary: string; externalKind?: ArchitectureExternalKind; confidence: MemoryConfidence },
    actor: string,
    sourceId: string | null,
  ): Promise<{ element: ArchitectureElement; conflict?: ArchitectureConflict }> {
    const existing = await this.findElementByKey(tenantId, candidate.elementType, candidate.elementKey);
    const decision = decideElementMatch(existing ?? undefined, candidate);

    if (decision.kind === 'conflict') {
      if (!existing) throw new Error('unreachable: conflict decided with no existing row');
      const conflict = await this.raiseConflict(tenantId, 'element', existing.id, existing, candidate, sourceId);
      return { element: existing, conflict };
    }

    if (decision.kind === 'create') {
      const id = randomUUID();
      const seq = await this.appendEventWithRetry(tenantId, 'element', id, 'element.created', actor, sourceId, { ...candidate });
      const row = await withTenant(this.prisma, tenantId, (tx) =>
        tx.architectureElement.create({
          data: {
            id, tenantId, elementType: candidate.elementType, externalKind: candidate.externalKind ?? null,
            elementKey: candidate.elementKey, title: candidate.title, summary: candidate.summary,
            confidence: candidate.confidence, status: 'active', revision: seq,
            sourceIds: sourceId ? [sourceId] : [], lastObservedAt: new Date(),
          },
        }),
      );
      return { element: toElement(row) };
    }

    // revise
    const target = existing!;
    const sourceIds = sourceId ? withAttestation(target.sourceIds, sourceId) : target.sourceIds;
    const seq = await this.appendEventWithRetry(tenantId, 'element', target.id, 'element.revised', actor, sourceId, { ...candidate });
    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.architectureElement.update({
        where: { id: target.id },
        data: {
          title: candidate.title, summary: candidate.summary, externalKind: candidate.externalKind ?? null,
          revision: seq, sourceIds, lastObservedAt: new Date(),
        },
      }),
    );
    return { element: toElement(row) };
  }

  async upsertRelationship(
    tenantId: string,
    candidate: { fromElementId: string; toElementId: string; relationshipType: 'depends_on'; confidence: MemoryConfidence },
    actor: string,
    sourceId: string | null,
  ): Promise<{ relationship: ArchitectureRelationship; conflict?: ArchitectureConflict }> {
    const relationshipKey = relationshipKeyOf(candidate.fromElementId, candidate.toElementId, candidate.relationshipType);
    const existing = await this.findRelationshipByKey(tenantId, relationshipKey);
    const decision = decideRelationshipMatch(existing ?? undefined);

    if (decision.kind === 'conflict') {
      if (!existing) throw new Error('unreachable: conflict decided with no existing row');
      const conflict = await this.raiseConflict(tenantId, 'relationship', existing.id, existing, candidate, sourceId);
      return { relationship: existing, conflict };
    }

    if (decision.kind === 'create') {
      const id = randomUUID();
      const seq = await this.appendEventWithRetry(tenantId, 'relationship', id, 'relationship.created', actor, sourceId, { ...candidate, relationshipKey });
      const row = await withTenant(this.prisma, tenantId, (tx) =>
        tx.architectureRelationship.create({
          data: {
            id, tenantId, fromElementId: candidate.fromElementId, toElementId: candidate.toElementId,
            relationshipType: candidate.relationshipType, relationshipKey, confidence: candidate.confidence,
            status: 'active', revision: seq, sourceIds: sourceId ? [sourceId] : [], lastObservedAt: new Date(),
          },
        }),
      );
      return { relationship: toRelationship(row) };
    }

    const target = existing!;
    const sourceIds = sourceId ? withAttestation(target.sourceIds, sourceId) : target.sourceIds;
    const seq = await this.appendEventWithRetry(tenantId, 'relationship', target.id, 'relationship.revised', actor, sourceId, { ...candidate, relationshipKey });
    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.architectureRelationship.update({ where: { id: target.id }, data: { revision: seq, sourceIds, lastObservedAt: new Date() } }),
    );
    return { relationship: toRelationship(row) };
  }

  private async raiseConflict(
    tenantId: string,
    targetType: 'element' | 'relationship',
    targetId: string,
    existing: ArchitectureElement | ArchitectureRelationship,
    incoming: Record<string, unknown>,
    incomingSourceId: string | null,
  ): Promise<ArchitectureConflict> {
    await this.appendEventWithRetry(tenantId, targetType, targetId, targetType === 'element' ? 'element.conflict_flagged' : 'relationship.conflict_flagged', 'system:conflict', incomingSourceId, { existing, incoming });
    if (targetType === 'element') {
      await withTenant(this.prisma, tenantId, (tx) => tx.architectureElement.update({ where: { id: targetId }, data: { status: 'conflicted' } }));
    } else {
      await withTenant(this.prisma, tenantId, (tx) => tx.architectureRelationship.update({ where: { id: targetId }, data: { status: 'conflicted' } }));
    }
    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.architectureConflict.create({
        data: {
          tenantId, targetType, targetId,
          existingSnapshot: existing as unknown as Prisma.InputJsonValue,
          incomingSnapshot: incoming as unknown as Prisma.InputJsonValue,
          incomingSourceId: incomingSourceId ?? targetId, // a manual correction has no incoming source; falls back defensively, never expected in practice
          status: 'open',
        },
      }),
    );
    return toConflict(row);
  }

  // -- human correction (FR-011/FR-012) --------------------------------------

  async correctElement(tenantId: string, elementId: string, patch: Record<string, unknown>, actorUserId: string): Promise<ArchitectureElement> {
    await this.appendEventWithRetry(tenantId, 'element', elementId, 'element.corrected', `user:${actorUserId}`, null, patch);
    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.architectureElement.update({ where: { id: elementId }, data: { ...patch, humanCorrected: true, status: (patch.status as string) ?? 'active' } as Prisma.ArchitectureElementUpdateInput }),
    );
    return toElement(row);
  }

  async correctRelationship(tenantId: string, relationshipId: string, patch: Record<string, unknown>, actorUserId: string): Promise<ArchitectureRelationship> {
    await this.appendEventWithRetry(tenantId, 'relationship', relationshipId, 'relationship.corrected', `user:${actorUserId}`, null, patch);
    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.architectureRelationship.update({ where: { id: relationshipId }, data: { ...patch, humanCorrected: true, status: (patch.status as string) ?? 'active' } as Prisma.ArchitectureRelationshipUpdateInput }),
    );
    return toRelationship(row);
  }

  // -- deletion pass (data-model.md §7d, S6) ---------------------------------

  async applyDeletionPass(
    tenantId: string,
    supersededSourceId: string,
    newSourceId: string,
    survivingElementKeys: readonly string[],
    survivingRelationshipKeys: readonly string[],
  ): Promise<void> {
    // R9 (review round 2026-10-02): an incident that once saw a resource does
    // not attest that the resource still exists. Without this, anything an
    // incident ever mentioned would survive every later revision of the
    // document that described it.
    const incidentSourceIds = new Set(
      (await withTenant(this.prisma, tenantId, (tx) => tx.architectureSource.findMany({ where: { tenantId, origin: 'incident' }, select: { id: true } }))).map((s) => s.id),
    );
    const elements = await withTenant(this.prisma, tenantId, (tx) =>
      tx.architectureElement.findMany({ where: { tenantId, status: 'active', sourceIds: { has: supersededSourceId } } }),
    );
    for (const row of elements) {
      if (survivingElementKeys.includes(row.elementKey)) continue;
      const decision = decideDeletion(row, supersededSourceId, incidentSourceIds);
      if (decision.kind === 'no_op') continue;
      if (decision.kind === 'shrink_sources') {
        const sourceIds = withoutAttestation(row.sourceIds, supersededSourceId);
        const seq = await this.appendEventWithRetry(tenantId, 'element', row.id, 'element.revised', `system:extraction:${newSourceId}`, newSourceId, { sourceIds });
        await withTenant(this.prisma, tenantId, (tx) => tx.architectureElement.update({ where: { id: row.id }, data: { sourceIds, revision: seq } }));
      } else if (decision.kind === 'delete') {
        const seq = await this.appendEventWithRetry(tenantId, 'element', row.id, 'element.deleted', `system:extraction:${newSourceId}`, newSourceId, { reason: 'absent_from_superseding_revision', supersededSourceId });
        await withTenant(this.prisma, tenantId, (tx) => tx.architectureElement.update({ where: { id: row.id }, data: { status: 'deleted', revision: seq } }));
      } else {
        await this.raiseConflict(tenantId, 'element', row.id, toElement(row), { absent: true }, newSourceId);
      }
    }

    const relationships = await withTenant(this.prisma, tenantId, (tx) =>
      tx.architectureRelationship.findMany({ where: { tenantId, status: 'active', sourceIds: { has: supersededSourceId } } }),
    );
    for (const row of relationships) {
      if (survivingRelationshipKeys.includes(row.relationshipKey)) continue;
      const decision = decideDeletion(row, supersededSourceId, incidentSourceIds);
      if (decision.kind === 'no_op') continue;
      if (decision.kind === 'shrink_sources') {
        const sourceIds = withoutAttestation(row.sourceIds, supersededSourceId);
        const seq = await this.appendEventWithRetry(tenantId, 'relationship', row.id, 'relationship.revised', `system:extraction:${newSourceId}`, newSourceId, { sourceIds });
        await withTenant(this.prisma, tenantId, (tx) => tx.architectureRelationship.update({ where: { id: row.id }, data: { sourceIds, revision: seq } }));
      } else if (decision.kind === 'delete') {
        const seq = await this.appendEventWithRetry(tenantId, 'relationship', row.id, 'relationship.deleted', `system:extraction:${newSourceId}`, newSourceId, { reason: 'absent_from_superseding_revision', supersededSourceId });
        await withTenant(this.prisma, tenantId, (tx) => tx.architectureRelationship.update({ where: { id: row.id }, data: { status: 'deleted', revision: seq } }));
      } else {
        await this.raiseConflict(tenantId, 'relationship', row.id, toRelationship(row), { absent: true }, newSourceId);
      }
    }
  }

  // -- conflicts --------------------------------------------------------------

  async listConflicts(tenantId: string): Promise<ArchitectureConflict[]> {
    const rows = await withTenant(this.prisma, tenantId, (tx) => tx.architectureConflict.findMany({ where: { tenantId, status: 'open' } }));
    return rows.map(toConflict);
  }

  async resolveConflict(tenantId: string, conflictId: string, resolution: 'keep_existing' | 'accept_incoming', actorUserId: string): Promise<void> {
    const conflict = await withTenant(this.prisma, tenantId, (tx) => tx.architectureConflict.findFirst({ where: { id: conflictId, tenantId } }));
    if (!conflict) throw new Error(`conflict not found: ${conflictId}`);

    if (resolution === 'keep_existing') {
      const model = conflict.targetType === 'element' ? 'architectureElement' : 'architectureRelationship';
      await withTenant(this.prisma, tenantId, (tx) => (tx as unknown as Record<string, { update: (args: unknown) => Promise<unknown> }>)[model].update({ where: { id: conflict.targetId }, data: { status: 'active' } }));
    } else {
      const incoming = conflict.incomingSnapshot as Record<string, unknown> | { absent: true };
      if ('absent' in incoming && incoming.absent) {
        if (conflict.targetType === 'element') await this.correctElement(tenantId, conflict.targetId, { status: 'deleted' }, actorUserId);
        else await this.correctRelationship(tenantId, conflict.targetId, { status: 'deleted' }, actorUserId);
      } else if (conflict.targetType === 'element') {
        await this.correctElement(tenantId, conflict.targetId, incoming, actorUserId);
      } else {
        await this.correctRelationship(tenantId, conflict.targetId, incoming, actorUserId);
      }
    }
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.architectureConflict.update({ where: { id: conflictId }, data: { status: 'resolved', resolvedByUserId: actorUserId, resolvedAt: new Date() } }),
    );
  }

  // -- observation from an incident (specs/20261002-second-brain-learning-cycle) --

  /** The one source row that stands for an incident. `upsert` on the unique
   * (tenant, incident) index, so two passes for the same incident share it. */
  private async incidentSourceId(tenantId: string, incidentId: string, label: string): Promise<string> {
    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.architectureSource.upsert({
        where: { tenantId_incidentId: { tenantId, incidentId } },
        create: { tenantId, origin: 'incident', domain: 'infrastructure', incidentId, redactedSummary: label, status: 'processed' },
        // A later close may know the incident by a better title.
        update: { redactedSummary: label },
      }),
    );
    return row.id;
  }

  /** Evidence rows for one target; the unique index makes a repeat a no-op.
   * Returns how many were actually new. */
  private async insertEvidence(
    tenantId: string,
    targetType: ArchitectureTargetType,
    targetId: string,
    incidentId: string,
    sourceId: string,
    reasoning: string,
    evidence: readonly ObservationEvidence[],
  ): Promise<number> {
    if (evidence.length === 0) return 0;
    const result = await withTenant(this.prisma, tenantId, (tx) =>
      tx.architectureEvidence.createMany({
        data: evidence.map((e) => {
          const at = new Date(e.at);
          return { tenantId, targetType, targetId, incidentId, seq: e.seq, quote: e.quote, reasoning, sourceId, at: Number.isNaN(at.getTime()) ? new Date() : at };
        }),
        skipDuplicates: true,
      }),
    );
    return result.count;
  }

  /**
   * FR-017/FR-018. See the port's doc for the contract. Everything that
   * decides is in `@landfall/architecture-map` (`findObservedElement`,
   * `decideObservation`); this method only applies the decision. It never
   * calls `upsertElement`/`upsertRelationship`: those can revise a row's text
   * and raise a conflict, and an unattended pass must do neither.
   */
  async observeFromIncident(tenantId: string, input: IncidentObservationInput): Promise<IncidentObservationResult> {
    const sourceId = await this.incidentSourceId(tenantId, input.incidentId, input.label);
    // Every status: a deleted element of the same name must be FOUND, so it is
    // skipped rather than recreated beside itself.
    const all = (await withTenant(this.prisma, tenantId, (tx) => tx.architectureElement.findMany({ where: { tenantId } }))).map(toElement);

    const elements: IncidentObservationResult['elements'] = [];
    /** Input key to the element it resolved to, for the relationships below. */
    const resolved = new Map<string, ArchitectureElement>();

    for (const candidate of input.elements) {
      const existing = findObservedElement(all, { key: candidate.key, title: candidate.title });
      const decision = decideObservation(existing);

      if (decision.kind === 'skip') {
        elements.push({ key: candidate.key, elementId: null, title: existing!.title, elementType: existing!.elementType, isNew: false });
        continue;
      }

      if (decision.kind === 'create') {
        const id = randomUUID();
        const elementKey = normalizeElementKey(candidate.key);
        const seq = await this.appendEventWithRetry(tenantId, 'element', id, 'element.created', input.actor, sourceId, {
          elementType: candidate.elementType,
          elementKey,
          title: candidate.title,
          externalKind: candidate.externalKind ?? null,
          confidence: 'unconfirmed',
          incidentId: input.incidentId,
          ...(input.closeSeq !== undefined ? { closeSeq: input.closeSeq } : {}),
          reasoning: candidate.reasoning,
        });
        const row = await withTenant(this.prisma, tenantId, (tx) =>
          tx.architectureElement.create({
            data: {
              id, tenantId, elementType: candidate.elementType, externalKind: candidate.externalKind ?? null,
              elementKey, title: candidate.title, summary: '',
              // An assumption from one incident, never an established fact.
              confidence: 'unconfirmed', status: 'active', revision: seq,
              sourceIds: [sourceId], lastObservedAt: new Date(),
            },
          }),
        );
        const created = toElement(row);
        all.push(created);
        resolved.set(candidate.key, created);
        await this.insertEvidence(tenantId, 'element', id, input.incidentId, sourceId, candidate.reasoning, candidate.evidence);
        elements.push({ key: candidate.key, elementId: id, title: created.title, elementType: created.elementType, isNew: true });
        continue;
      }

      const target = existing!;
      resolved.set(candidate.key, target);
      const added = await this.insertEvidence(tenantId, 'element', target.id, input.incidentId, sourceId, candidate.reasoning, candidate.evidence);
      if (decision.kind === 'observe' && (added > 0 || !target.sourceIds.includes(sourceId))) {
        // Title, summary, type, confidence and status are not in this update,
        // and never will be: an observation only adds.
        const seq = await this.appendEventWithRetry(tenantId, 'element', target.id, 'element.observed', input.actor, sourceId, {
          incidentId: input.incidentId,
          seqs: candidate.evidence.map((e) => e.seq),
          reasoning: candidate.reasoning,
        });
        await withTenant(this.prisma, tenantId, (tx) =>
          tx.architectureElement.updateMany({
            // Guarded again at write time: a correction that landed since the
            // read above must not be followed by any change to the row.
            where: { id: target.id, tenantId, humanCorrected: false, status: { not: 'deleted' } },
            data: { revision: seq, sourceIds: withAttestation(target.sourceIds, sourceId), lastObservedAt: new Date() },
          }),
        );
      }
      elements.push({
        key: candidate.key,
        elementId: target.id,
        title: target.title,
        elementType: target.elementType,
        isNew: await this.createdByThisClose(tenantId, 'element', target, sourceId, input.closeSeq),
      });
    }

    /** An endpoint is an element of this input, or one the map already holds. */
    const endpoint = (key: string): ArchitectureElement | undefined => {
      const fromInput = resolved.get(key) ?? [...resolved.entries()].find(([k]) => normalizeElementKey(k) === normalizeElementKey(key))?.[1];
      if (fromInput) return fromInput;
      const known = findObservedElement(all, { key, title: key });
      return known && known.status !== 'deleted' ? known : undefined;
    };

    const relationships: IncidentObservationResult['relationships'] = [];
    for (const candidate of input.relationships) {
      const from = endpoint(candidate.fromKey);
      const to = endpoint(candidate.toKey);
      const none = { fromKey: candidate.fromKey, toKey: candidate.toKey, relationshipId: null, fromTitle: from?.title ?? candidate.fromKey, toTitle: to?.title ?? candidate.toKey, isNew: false };
      if (!from || !to || from.id === to.id) {
        relationships.push(none);
        continue;
      }
      const relationshipKey = relationshipKeyOf(from.id, to.id, 'depends_on');
      const existing = (await this.findRelationshipByKey(tenantId, relationshipKey)) ?? undefined;
      const decision = decideObservation(existing);

      if (decision.kind === 'skip') {
        relationships.push(none);
        continue;
      }

      if (decision.kind === 'create') {
        const id = randomUUID();
        const seq = await this.appendEventWithRetry(tenantId, 'relationship', id, 'relationship.created', input.actor, sourceId, {
          fromElementId: from.id,
          toElementId: to.id,
          relationshipType: 'depends_on',
          relationshipKey,
          confidence: 'unconfirmed',
          incidentId: input.incidentId,
          ...(input.closeSeq !== undefined ? { closeSeq: input.closeSeq } : {}),
          reasoning: candidate.reasoning,
        });
        await withTenant(this.prisma, tenantId, (tx) =>
          tx.architectureRelationship.create({
            data: {
              id, tenantId, fromElementId: from.id, toElementId: to.id, relationshipType: 'depends_on', relationshipKey,
              confidence: 'unconfirmed', status: 'active', revision: seq, sourceIds: [sourceId], lastObservedAt: new Date(),
            },
          }),
        );
        await this.insertEvidence(tenantId, 'relationship', id, input.incidentId, sourceId, candidate.reasoning, candidate.evidence);
        relationships.push({ ...none, relationshipId: id, isNew: true });
        continue;
      }

      const target = existing!;
      const added = await this.insertEvidence(tenantId, 'relationship', target.id, input.incidentId, sourceId, candidate.reasoning, candidate.evidence);
      if (decision.kind === 'observe' && (added > 0 || !target.sourceIds.includes(sourceId))) {
        const seq = await this.appendEventWithRetry(tenantId, 'relationship', target.id, 'relationship.observed', input.actor, sourceId, {
          incidentId: input.incidentId,
          seqs: candidate.evidence.map((e) => e.seq),
          reasoning: candidate.reasoning,
        });
        await withTenant(this.prisma, tenantId, (tx) =>
          tx.architectureRelationship.updateMany({
            where: { id: target.id, tenantId, humanCorrected: false, status: { not: 'deleted' } },
            data: { revision: seq, sourceIds: withAttestation(target.sourceIds, sourceId), lastObservedAt: new Date() },
          }),
        );
      }
      relationships.push({ ...none, relationshipId: target.id, isNew: await this.createdByThisClose(tenantId, 'relationship', target, sourceId, input.closeSeq) });
    }

    return { sourceId, elements, relationships };
  }

  /**
   * Whether an existing row was created by THIS close of this incident: its
   * first event is a creation from the incident's own source, stamped with the
   * same close. A learning pass retried after a crash finds the rows its first
   * attempt created and must still report them as new, or the room's card
   * would say the incident revealed nothing. A later close of the same
   * incident stamped a different seq and does not count them again.
   */
  private async createdByThisClose(
    tenantId: string,
    targetType: 'element' | 'relationship',
    target: { id: string; sourceIds: string[] },
    sourceId: string,
    closeSeq: number | undefined,
  ): Promise<boolean> {
    if (closeSeq === undefined || !target.sourceIds.includes(sourceId)) return false;
    const first = await withTenant(this.prisma, tenantId, (tx) =>
      tx.architectureEvent.findFirst({ where: { tenantId, targetType, targetId: target.id }, orderBy: { seq: 'asc' }, select: { eventType: true, sourceId: true, payload: true } }),
    );
    if (!first || first.sourceId !== sourceId || !first.eventType.endsWith('.created')) return false;
    return (first.payload as Record<string, unknown> | null)?.['closeSeq'] === closeSeq;
  }

  /** Evidence counted by the database, one row per (target, incident). */
  async evidenceCounts(tenantId: string): Promise<Array<{ targetType: ArchitectureTargetType; targetId: string; evidenceCount: number; incidentCount: number }>> {
    const groups = await withTenant(this.prisma, tenantId, (tx) =>
      tx.architectureEvidence.groupBy({ by: ['targetType', 'targetId', 'incidentId'], where: { tenantId }, _count: { _all: true } }),
    );
    const byTarget = new Map<string, { targetType: ArchitectureTargetType; targetId: string; evidenceCount: number; incidentCount: number }>();
    for (const g of groups) {
      const key = `${g.targetType}:${g.targetId}`;
      const row = byTarget.get(key) ?? { targetType: g.targetType as ArchitectureTargetType, targetId: g.targetId, evidenceCount: 0, incidentCount: 0 };
      row.evidenceCount += g._count._all;
      row.incidentCount += 1;
      byTarget.set(key, row);
    }
    return [...byTarget.values()];
  }

  async listEvidence(tenantId: string, target?: { targetType: ArchitectureTargetType; targetId: string }): Promise<ArchitectureEvidence[]> {
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.architectureEvidence.findMany({
        where: { tenantId, ...(target ? { targetType: target.targetType, targetId: target.targetId } : {}) },
        orderBy: [{ at: 'asc' }, { seq: 'asc' }],
      }),
    );
    return rows.map((r) => ({
      id: r.id,
      tenantId: r.tenantId,
      targetType: r.targetType as ArchitectureTargetType,
      targetId: r.targetId,
      incidentId: r.incidentId,
      seq: r.seq,
      quote: r.quote,
      reasoning: r.reasoning,
      sourceId: r.sourceId,
      at: r.at.toISOString(),
      createdAt: r.createdAt.toISOString(),
    }));
  }

  async listEvents(tenantId: string, targetType: ArchitectureTargetType, targetId: string): Promise<ArchitectureEvent[]> {
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.architectureEvent.findMany({ where: { tenantId, targetType, targetId }, orderBy: { seq: 'asc' } }),
    );
    return rows.map((r) => ({
      id: r.id,
      tenantId: r.tenantId,
      targetType: r.targetType as ArchitectureTargetType,
      targetId: r.targetId,
      seq: r.seq,
      eventType: r.eventType as ArchitectureEventType,
      actor: r.actor,
      sourceId: r.sourceId,
      payload: (r.payload ?? {}) as Record<string, unknown>,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  // -- markNotObserved bookkeeping (M8/data-model.md §9) ---------------------

  async appendAttestationStale(tenantId: string, targetType: 'element' | 'relationship', targetId: string, actor: string, payload: Record<string, unknown>): Promise<void> {
    await this.appendEventWithRetry(tenantId, targetType, targetId, targetType === 'element' ? 'element.attestation_stale' : 'relationship.attestation_stale', actor, null, payload);
  }
}
