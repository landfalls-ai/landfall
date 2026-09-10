// postgres-architecture-map-write-port.ts — implements ArchitectureMapWritePort
// (contracts/architecture-map-write-port.md, senior design review M8) — the
// authoritative interface the sibling 20260825-architecture-auto-mapping
// feature (#2028) must conform to. Goes through the EXACT SAME
// upsertElement/upsertRelationship decision path an uploaded document's
// re-ingestion uses (PostgresArchitectureMapStore) — no parallel matching
// logic for the derived path.
import { Injectable } from '@nestjs/common';
import { Prisma, PrismaService, withTenant } from '@landfall/persistence';
import {
  UnknownElementKeyError,
  type ArchitectureMapWritePort,
  type MarkNotObservedInput,
  type UpsertDerivedInput,
  type UpsertDerivedResult,
} from '@landfall/architecture-map';
import { PostgresArchitectureMapStore } from './postgres-architecture-map-store';

@Injectable()
export class PostgresArchitectureMapWritePort implements ArchitectureMapWritePort {
  constructor(
    private readonly prisma: PrismaService,
    private readonly store: PostgresArchitectureMapStore,
  ) {}

  /** One ArchitectureSource per (tenantId, integrationId, connectionId),
   * upserted — never one per call/observation (data-model.md §1/§9). */
  private async resolveDerivedSourceId(tenantId: string, integrationId: string, connectionId: string): Promise<string> {
    const existing = await withTenant(this.prisma, tenantId, (tx) =>
      tx.architectureSource.findFirst({ where: { tenantId, origin: 'derived', integrationId, connectionId } }),
    );
    if (existing) return existing.id;
    const created = await withTenant(this.prisma, tenantId, (tx) =>
      tx.architectureSource.create({
        data: {
          tenantId, origin: 'derived', domain: 'infrastructure', integrationId, connectionId,
          redactedSummary: `${integrationId} (${connectionId})`, status: 'processed',
        },
      }),
    );
    return created.id;
  }

  async upsertDerived(input: UpsertDerivedInput): Promise<UpsertDerivedResult> {
    if (input.confidenceState !== 'unconfirmed') {
      throw new Error(`ArchitectureMapWritePort.upsertDerived: confidenceState must be 'unconfirmed', got '${input.confidenceState}'`);
    }
    const sourceId = await this.resolveDerivedSourceId(input.tenantId, input.origin.integrationId, input.origin.connectionId);
    const actor = `system:derivation:${input.origin.connectionId}:${input.attestations[0]?.mappingPassId ?? 'unknown'}`;

    // Bump the connection-level source's updatedAt on every attesting pass —
    // this IS this row's own staleness signal (data-model.md §1).
    await withTenant(this.prisma, input.tenantId, (tx) => tx.architectureSource.update({ where: { id: sourceId }, data: { updatedAt: new Date() } }));

    if (input.kind === 'element') {
      const { element, conflict } = await this.store.upsertElement(
        input.tenantId,
        { elementType: input.elementType, elementKey: input.elementKey, title: input.title, summary: input.summary ?? '', externalKind: input.externalKind, confidence: 'unconfirmed' },
        actor,
        sourceId,
      );
      return conflict ? { written: false, conflict: true } : { written: true, elementId: element.id };
    }

    // relationship: resolve both endpoints by elementKey (sequencing requirement, M8).
    const from = await this.findAnyType(input.tenantId, input.fromElementKey);
    if (!from) throw new UnknownElementKeyError(input.fromElementKey);
    const to = await this.findAnyType(input.tenantId, input.toElementKey);
    if (!to) throw new UnknownElementKeyError(input.toElementKey);

    const { relationship, conflict } = await this.store.upsertRelationship(
      input.tenantId,
      { fromElementId: from.id, toElementId: to.id, relationshipType: input.relationshipType, confidence: 'unconfirmed' },
      actor,
      sourceId,
    );
    return conflict ? { written: false, conflict: true } : { written: true, relationshipId: relationship.id };
  }

  /** elementKey matching is by (tenantId, elementKey) alone from the write
   * port's point of view — it does not know which of the 4 elementTypes the
   * caller used, so it checks all of them. Kept private/small since the
   * store's own indexed lookup is (tenantId, elementType, elementKey). */
  private async findAnyType(tenantId: string, elementKey: string) {
    for (const elementType of ['service', 'component', 'data_store', 'external_dependency'] as const) {
      const found = await this.store.findElementByKey(tenantId, elementType, elementKey);
      if (found) return found;
    }
    return null;
  }

  async markNotObserved(input: MarkNotObservedInput): Promise<void> {
    // Bookkeeping-only (never deletes, never touches status/sourceIds/
    // lastObservedAt) — data-model.md §9, the sibling feature's own FR-016.
    const actor = `system:derivation:${input.origin.connectionId}:${input.asOfPassId}`;
    if (input.subject.kind === 'element') {
      const el = await this.findAnyType(input.tenantId, input.subject.elementKey);
      if (!el) return; // nothing to mark stale — not an error, per the port's contract
      await this.appendAttestationStale(input.tenantId, 'element', el.id, actor, input);
    } else {
      const from = await this.findAnyType(input.tenantId, input.subject.fromElementKey);
      const to = await this.findAnyType(input.tenantId, input.subject.toElementKey);
      if (!from || !to) return;
      const rel = await this.store.findRelationshipByKey(input.tenantId, `${from.id}::${input.subject.relationshipType}::${to.id}`);
      if (!rel) return;
      await this.appendAttestationStale(input.tenantId, 'relationship', rel.id, actor, input);
    }
  }

  private async appendAttestationStale(tenantId: string, targetType: 'element' | 'relationship', targetId: string, actor: string, input: MarkNotObservedInput): Promise<void> {
    const last = await withTenant(this.prisma, tenantId, (tx) => tx.architectureEvent.findFirst({ where: { tenantId, targetType, targetId }, orderBy: { seq: 'desc' }, select: { seq: true } }));
    const seq = (last?.seq ?? 0) + 1;
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.architectureEvent.create({
        data: { tenantId, targetType, targetId, seq, eventType: `${targetType}.attestation_stale`, actor, sourceId: null, payload: { asOfPassId: input.asOfPassId, origin: { ...input.origin } } as Prisma.InputJsonValue },
      }),
    );
  }
}
