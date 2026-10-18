// Fixtures for the Architecture page's tests (specs/20261018-ui-overhaul, T075 and T076): a small map
// whose parts each exercise something: an assumed resource, a corrected one, a stale one, a dependency
// with a removed document behind it, a conflict on a dependency, one source of each interesting status.
import type {
  ArchitectureConflictView,
  ArchitectureElementView,
  ArchitecturePictureView,
  ArchitectureRelationshipView,
  ArchitectureSourceView,
  BusinessProcessView,
} from '../../api';

const NOW = Date.parse('2026-10-18T12:00:00.000Z');
const daysAgo = (d: number): string => new Date(NOW - d * 86_400_000).toISOString();

const element = (over: Partial<ArchitectureElementView> & Pick<ArchitectureElementView, 'id' | 'title' | 'elementType'>): ArchitectureElementView => ({
  tenantId: 't',
  externalKind: null,
  elementKey: over.title.toLowerCase().replace(/\s+/g, '-'),
  summary: '',
  confidence: 'established',
  status: 'active',
  revision: 1,
  sourceIds: [],
  lastObservedAt: daysAgo(2),
  humanCorrected: false,
  createdByUserId: null,
  createdByName: null,
  createdAt: daysAgo(30),
  updatedAt: daysAgo(2),
  ...over,
});

export const ELEMENTS: ArchitectureElementView[] = [
  element({ id: 'el-web', title: 'web-frontend', elementType: 'service', summary: 'The storefront.', sourceIds: ['s1'] }),
  element({ id: 'el-checkout', title: 'checkout-api', elementType: 'service', summary: 'Takes orders and calls payments.', humanCorrected: true, sourceIds: ['s1', 's2'] }),
  element({ id: 'el-payments', title: 'payments-api', elementType: 'service', confidence: 'unconfirmed', sourceIds: ['gone'] }),
  element({ id: 'el-db', title: 'payments-db', elementType: 'data_store', lastObservedAt: daysAgo(400) }),
  element({ id: 'el-acquirer', title: 'card-acquirer', elementType: 'external_dependency', externalKind: 'saas', confidence: 'unconfirmed' }),
];

const relationship = (id: string, from: string, to: string, confidence: 'established' | 'unconfirmed', over: Partial<ArchitectureRelationshipView> = {}): ArchitectureRelationshipView => ({
  id,
  tenantId: 't',
  fromElementId: from,
  toElementId: to,
  relationshipType: 'depends_on',
  relationshipKey: id,
  confidence,
  status: 'active',
  revision: 1,
  sourceIds: [],
  lastObservedAt: daysAgo(3),
  humanCorrected: false,
  createdByUserId: null,
  createdByName: null,
  createdAt: daysAgo(30),
  updatedAt: daysAgo(3),
  ...over,
});

export const RELATIONSHIPS: ArchitectureRelationshipView[] = [
  relationship('rel-web-checkout', 'el-web', 'el-checkout', 'established', { sourceIds: ['s1'] }),
  relationship('rel-checkout-payments', 'el-checkout', 'el-payments', 'established'),
  relationship('rel-checkout-db', 'el-checkout', 'el-db', 'unconfirmed'),
  relationship('rel-payments-acquirer', 'el-payments', 'el-acquirer', 'unconfirmed', { humanCorrected: true }),
];

const conflict = (id: string, targetType: 'element' | 'relationship', targetId: string, absent = false): ArchitectureConflictView => ({
  id,
  tenantId: 't',
  targetType,
  targetId,
  existingSnapshot: {},
  incomingSnapshot: absent ? { absent: true } : { title: 'x' },
  incomingSourceId: 's2',
  status: 'open',
  resolvedByUserId: null,
  resolvedAt: null,
  createdAt: daysAgo(1),
});

export const CONFLICTS: ArchitectureConflictView[] = [conflict('c1', 'element', 'el-payments'), conflict('c2', 'relationship', 'rel-checkout-db', true)];

const origins: Record<string, string[]> = {
  'el-web': ['aws'],
  'el-checkout': ['aws', 'incident'],
  'el-payments': ['incident'],
  'el-db': ['aws'],
  'el-acquirer': ['incident'],
};

export const PICTURE_VIEW: ArchitecturePictureView = {
  nodes: ELEMENTS.map((e) => ({
    id: e.id,
    key: e.elementKey,
    type: e.elementType,
    title: e.title,
    confidence: e.confidence,
    humanCorrected: e.humanCorrected,
    origins: origins[e.id],
    assumed: origins[e.id].every((o) => o === 'incident'),
    evidenceCount: 1,
    incidentCount: origins[e.id].includes('incident') ? 2 : 0,
    lastObservedAt: e.lastObservedAt,
  })),
  edges: RELATIONSHIPS.map((r) => ({
    id: r.id,
    from: r.fromElementId,
    to: r.toElementId,
    type: 'depends_on' as const,
    origins: r.confidence === 'established' ? ['aws'] : ['incident'],
    assumed: r.confidence !== 'established',
    evidenceCount: 1,
    incidentCount: r.confidence === 'established' ? 0 : 1,
    lastObservedAt: r.lastObservedAt,
  })),
};

const source = (over: Partial<ArchitectureSourceView> & Pick<ArchitectureSourceView, 'id' | 'status'>): ArchitectureSourceView => ({
  tenantId: 't',
  origin: 'upload',
  domain: 'infrastructure',
  filename: 'file.pdf',
  contentType: 'application/pdf',
  objectKey: `k/${over.id}`,
  redactedText: null,
  redactedSummary: null,
  sha256: 'x',
  sizeBytes: 100,
  failureReason: null,
  secretsRedactedCount: 0,
  supersedesSourceId: null,
  connectionId: null,
  integrationId: null,
  uploadedByUserId: 'u',
  uploadedByName: 'Dana Ops',
  createdAt: daysAgo(4),
  updatedAt: daysAgo(4),
  ...over,
});

export const SOURCES: ArchitectureSourceView[] = [
  source({ id: 's1', status: 'processed', filename: 'topology-2026.pdf', secretsRedactedCount: 2 }),
  source({ id: 's2', status: 'processed_empty', filename: 'infra-readme.md', domain: 'code', uploadedByName: 'Lee Oncall', createdAt: daysAgo(40) }),
  source({ id: 's3', status: 'failed', origin: 'derived', filename: null, redactedSummary: 'AWS account acme-prod', uploadedByName: null, objectKey: null, failureReason: 'The image could not be read.' }),
];

export const PROCESSES: BusinessProcessView[] = [
  {
    id: 'p1',
    title: 'Checkout',
    summary: 'Customers pay for their order.',
    confidence: 'established',
    profile: { owner: 'Payments team', criticalityTier: 1, rtoMinutes: 30, workaround: 'Take orders by phone', affectedWho: 'EU customers' },
    links: [
      { id: 'l1', toElementId: 'el-checkout', toTitle: 'checkout-api', confidence: 'established' },
      { id: 'l2', toElementId: 'el-db', toTitle: 'payments-db', confidence: 'unconfirmed' },
      { id: 'l3', toElementId: 'el-payments', toTitle: 'payments-api', confidence: 'established' },
    ],
  },
  {
    id: 'p2',
    title: 'Order tracking',
    summary: '',
    confidence: 'unconfirmed',
    profile: { owner: null, criticalityTier: null, rtoMinutes: null, workaround: null, affectedWho: null },
    links: [],
    findings: ['no-links', 'no-owner'],
  },
];
