// real-architecture-map-write-port.ts — specs/20260825-architecture-map
// (plan.md's "M8 resolution, post-merge" note). Implements the sibling
// `20260825-architecture-auto-mapping` feature's ALREADY-MERGED, ALREADY-
// TESTED `ArchitectureMapWritePort` interface (`./architecture-map-write.port`
// — that feature's own token/shape, defined before this feature's own
// authoritative `contracts/architecture-map-write-port.md` existed), and
// translates every call onto THIS feature's canonical schema and matching
// algorithm (`@landfall/architecture-map`) via `PostgresArchitectureMapStore`.
//
// This is an ADAPTER, not a redesign of the auto-mapping feature's call
// sites: `AwsInferenceService`/`GithubInferenceService`/`MappingPassService`
// keep calling `upsertDerived`/`markNotObserved` exactly as they already do
// (flat `subjectKey`/`kind`/`attrs: Record<string, unknown>`), unmodified.
// `libs/architecture-map`'s own contract stays the clean, authoritative shape
// for any FUTURE consumer; retrofitting it onto working, tested code here
// would be a needless, riskier rewrite for an aesthetic-only gain.
//
// subjectKey parsing is grounded in the real, shipped `subject-key.ts`
// builders — `service:aws:<connId>:<acctId>:ecs:<cluster>/<name>`,
// `service:github:<connId>:repo:<repoFullName>[/<subPath>]`,
// `ext:aws:<connId>:<acctId>:<resourceType>:<resourceId>`,
// `ext:github:<connId>:saas:<vendor>`, and a relationship key
// `<fromSubjectKey>-><toSubjectKey>` — never invented independently of that
// file.
import { Injectable, Logger } from '@nestjs/common';
import type {
  ArchitectureMapWritePort,
  MarkNotObservedInput,
  UpsertDerivedInput,
  UpsertDerivedResult,
} from './architecture-map-write.port';
import type { ArchitectureElementType, ArchitectureExternalKind } from '@landfall/architecture-map';
import { PostgresArchitectureMapStore } from '../architecture-map/postgres-architecture-map-store';

/** Parsed provenance out of a shipped subjectKey's own prefix convention
 * (subject-key.ts). Falls back to 'unknown' rather than throwing — a
 * provenance string this adapter cannot parse must never crash a Mapping
 * Pass (this feature's own FR-018-equivalent posture: derivation degrades,
 * it never blocks). */
function parseProvenance(subjectKey: string): { integrationId: string; connectionId: string } {
  const segments = subjectKey.split(':');
  const provider = segments[1] ?? 'unknown';
  if (provider === 'aws') {
    const connectionId = segments[2] ?? 'unknown';
    const accountId = segments[3];
    return { integrationId: 'aws', connectionId: accountId && accountId !== connectionId ? `${connectionId}:${accountId}` : connectionId };
  }
  if (provider === 'github') {
    return { integrationId: 'github', connectionId: segments[2] ?? 'unknown' };
  }
  return { integrationId: provider, connectionId: segments[2] ?? 'unknown' };
}

function mapElementType(attrs: Record<string, unknown>, subjectKey: string): { elementType: ArchitectureElementType; externalKind?: ArchitectureExternalKind } {
  const raw = String(attrs.elementType ?? '');
  if (raw === 'external-managed') return { elementType: 'external_dependency', externalKind: 'managed' };
  if (raw === 'external-saas') return { elementType: 'external_dependency', externalKind: 'saas' };
  if (raw === 'service' || raw === 'component' || raw === 'data_store' || raw === 'external_dependency') {
    return { elementType: raw as ArchitectureElementType };
  }
  // Fall back to the subjectKey's own prefix (subject-key.ts: 'ext:' vs 'service:'/others).
  return subjectKey.startsWith('ext:') ? { elementType: 'external_dependency' } : { elementType: 'service' };
}

function titleFor(attrs: Record<string, unknown>, subjectKey: string): string {
  if (typeof attrs.name === 'string' && attrs.name) return attrs.name;
  if (typeof attrs.vendor === 'string' && attrs.vendor) return attrs.vendor;
  return subjectKey.split(/[:/]/).pop() ?? subjectKey;
}

/** A short, generic summary from whatever extra context fields the inference
 * service supplied — never a fixed per-provider template (this adapter must
 * not need updating every time a new attrs field is added upstream). */
function summaryFor(attrs: Record<string, unknown>): string {
  const skip = new Set(['elementType', 'name', 'vendor', 'relationshipType', 'fromSubjectKey', 'toSubjectKey']);
  return Object.entries(attrs)
    .filter(([k, v]) => !skip.has(k) && v !== undefined && v !== null)
    .map(([k, v]) => `${k}: ${v}`)
    .join(', ');
}

@Injectable()
export class RealArchitectureMapWritePort implements ArchitectureMapWritePort {
  private readonly logger = new Logger(RealArchitectureMapWritePort.name);

  constructor(private readonly store: PostgresArchitectureMapStore) {}

  async upsertDerived(input: UpsertDerivedInput): Promise<UpsertDerivedResult> {
    const provenance = parseProvenance(input.subjectKey);
    const actor = `system:derivation:${provenance.connectionId}:${input.attestations[0]?.mappingPassId ?? 'unknown'}`;

    if (input.kind === 'element') {
      const { elementType, externalKind } = mapElementType(input.attrs, input.subjectKey);
      const { conflict } = await this.store.upsertElement(
        input.tenantId,
        { elementType, elementKey: input.subjectKey, title: titleFor(input.attrs, input.subjectKey), summary: summaryFor(input.attrs), externalKind, confidence: 'unconfirmed' },
        actor,
        null,
      );
      return conflict ? { written: false, conflict: true } : { written: true };
    }

    // relationship: attrs carries fromSubjectKey/toSubjectKey verbatim (aws-inference.service.ts,
    // github-inference.service.ts) — both MUST already have been upserted as elements in this
    // same pass, mirroring this feature's own sequencing requirement
    // (contracts/architecture-map-write-port.md).
    const fromKey = String(input.attrs.fromSubjectKey ?? '');
    const toKey = String(input.attrs.toSubjectKey ?? '');
    const from = await this.findElementAnyType(input.tenantId, fromKey);
    const to = await this.findElementAnyType(input.tenantId, toKey);
    if (!from || !to) {
      this.logger.warn(`upsertDerived (relationship): endpoint not found (from=${fromKey} to=${toKey}) — skipped, not written`);
      return { written: false };
    }
    const { conflict } = await this.store.upsertRelationship(
      input.tenantId,
      { fromElementId: from.id, toElementId: to.id, relationshipType: 'depends_on', confidence: 'unconfirmed' },
      actor,
      null,
    );
    return conflict ? { written: false, conflict: true } : { written: true };
  }

  async markNotObserved(input: MarkNotObservedInput): Promise<void> {
    // The shipped interface carries only a bare subjectKey with no element/
    // relationship discriminant (plan.md's "M8 resolution" note records this
    // as a disclosed gap) — resolve by checking known element keys first;
    // a relationship subjectKey this adapter cannot otherwise identify is a
    // no-op, logged, never thrown. markNotObserved never deletes either way
    // (FR-016), so a missed bookkeeping opportunity here is never an
    // incorrect mutation.
    const element = await this.findElementAnyType(input.tenantId, input.subjectKey);
    if (!element) {
      this.logger.debug(`markNotObserved: subjectKey ${input.subjectKey} did not match a known element — likely a relationship subjectKey this adapter cannot resolve; no-op`);
      return;
    }
    const provenance = parseProvenance(input.subjectKey);
    await this.store.appendAttestationStale(
      input.tenantId,
      'element',
      element.id,
      `system:derivation:${provenance.connectionId}:${input.asOfPassId}`,
      { asOfPassId: input.asOfPassId },
    );
  }

  private async findElementAnyType(tenantId: string, elementKey: string) {
    for (const elementType of ['service', 'component', 'data_store', 'external_dependency'] as const) {
      const found = await this.store.findElementByKey(tenantId, elementType, elementKey);
      if (found) return found;
    }
    return null;
  }
}
