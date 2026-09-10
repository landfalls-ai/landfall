import { computeTags } from '@landfall/org-memory';
import { adaptArchitectureElement, adaptArchitectureRelationship, isArchitectureEntryId } from '../src/relevance-adapter';
import type { ArchitectureElement, ArchitectureRelationship } from '../src/types';

const NOW = new Date('2026-09-10T00:00:00.000Z');

const baseElement: ArchitectureElement = {
  id: 'el-1',
  tenantId: 't1',
  elementType: 'service',
  externalKind: null,
  elementKey: 'checkout',
  title: 'Checkout Service',
  summary: 'Handles checkout and payment orchestration',
  confidence: 'established',
  status: 'active',
  revision: 1,
  sourceIds: ['src-1'],
  lastObservedAt: '2026-09-01T00:00:00.000Z',
  humanCorrected: false,
  createdByUserId: null,
  createdByName: null,
  createdAt: '2026-09-01T00:00:00.000Z',
  updatedAt: '2026-09-01T00:00:00.000Z',
};

describe('adaptArchitectureElement (data-model.md §6, M1/M5/M6)', () => {
  it('produces a synthetic, recognizably-prefixed id (M6)', () => {
    const entry = adaptArchitectureElement(baseElement, () => [], NOW);
    expect(entry.id).toBe('arch:element:el-1');
    expect(isArchitectureEntryId(entry.id)).toBe(true);
  });

  it('computes tags at read time identically to computeTags over title+summary (M1)', () => {
    const entry = adaptArchitectureElement(baseElement, () => [], NOW);
    expect(entry.tags).toEqual(computeTags(`${baseElement.title} ${baseElement.summary}`));
  });

  it('maps external_dependency to subjectType vendor, everything else to service', () => {
    const vendor = adaptArchitectureElement({ ...baseElement, elementType: 'external_dependency' }, () => [], NOW);
    expect(vendor.subjectType).toBe('vendor');
    const service = adaptArchitectureElement(baseElement, () => [], NOW);
    expect(service.subjectType).toBe('service');
  });

  it('computes ageDays from lastObservedAt, and resolves sourceDocumentTitles (M5)', () => {
    const entry = adaptArchitectureElement(baseElement, (ids) => ids.map((id) => `Doc for ${id}`), NOW);
    expect(entry.ageDays).toBe(9); // 2026-09-01 -> 2026-09-10
    expect(entry.sourceDocumentTitles).toEqual(['Doc for src-1']);
  });

  it('never carries sourceIncidentIds (an architecture fact is not incident-provenanced)', () => {
    const entry = adaptArchitectureElement(baseElement, () => [], NOW);
    expect(entry.sourceIncidentIds).toEqual([]);
  });
});

describe('adaptArchitectureRelationship', () => {
  const rel: ArchitectureRelationship = {
    id: 'rel-1',
    tenantId: 't1',
    fromElementId: 'el-1',
    toElementId: 'el-2',
    relationshipType: 'depends_on',
    relationshipKey: 'el-1::depends_on::el-2',
    confidence: 'unconfirmed',
    status: 'active',
    revision: 1,
    sourceIds: [],
    lastObservedAt: '2026-09-05T00:00:00.000Z',
    humanCorrected: false,
    createdByUserId: null,
    createdByName: null,
    createdAt: '2026-09-05T00:00:00.000Z',
    updatedAt: '2026-09-05T00:00:00.000Z',
  };

  it('produces a synthetic relationship id and subjectType dependency', () => {
    const entry = adaptArchitectureRelationship(rel, () => [], NOW);
    expect(entry.id).toBe('arch:relationship:rel-1');
    expect(entry.subjectType).toBe('dependency');
    expect(entry.subjectKey).toBe('el-1::depends_on::el-2');
  });
});
