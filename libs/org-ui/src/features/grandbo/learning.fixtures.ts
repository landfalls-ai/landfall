// learning.fixtures.ts: one small organization's incident memory, shaped exactly
// like specs/20261002-second-brain-learning-cycle/contracts/rest.md.
//
// Used by the component tests here, by the learning review's test, and by the
// web app's Playwright spec (which answers the stubbed API with these), so the
// unit tests, the end-to-end test and the screenshots all look at the same
// contract-shaped data. Types only are imported, so the Playwright runner can
// load this file without the app's module graph.
import type {
  ArchitecturePictureView,
  ArchitectureWhy,
  GrandboEntry,
  Improvement,
  IncidentLearning,
  MemoryEntryDetail,
} from '../../api';

export const INC_41 = { incidentId: '019fb74a-0041-7f40-92ca-d30af26ff741', incidentDisplayId: 'ACME-41' };
export const INC_44 = { incidentId: '019fb74a-0044-7f40-92ca-d30af26ff744', incidentDisplayId: 'ACME-44' };
export const INC_47 = { incidentId: '019fb74a-0047-7f40-92ca-d30af26ff747', incidentDisplayId: 'ACME-47' };

const base = {
  tags: [] as string[],
  confidence: 'established' as const,
  status: 'active' as const,
  revision: 1,
  createdAt: '2026-09-12T10:40:00.000Z',
  updatedAt: '2026-09-28T16:05:00.000Z',
};

export const POOL: GrandboEntry = {
  ...base,
  id: '019fb74a-aaaa-7f40-92ca-d30af26ff701',
  subjectType: 'service',
  subjectKey: 'checkout-api',
  tags: ['checkout-api', 'pool', 'config'],
  title: 'A connection pool of zero crash-loops checkout-api',
  summary: 'When the database pool size is set to zero, checkout-api fails its readiness probe and restarts until the setting is reverted.',
  revision: 4,
  sourceIncidents: [INC_41, INC_44, INC_47],
  kind: 'lesson',
  lens: 'stability',
  maturity: 'established',
  corroborations: 3,
  uses: { total: 3, helped: 2, wrong: 0 },
  contested: false,
  evidenceCount: 4,
  humanCorrected: false,
  supersededBy: null,
  lastConfirmedAt: '2026-09-28T16:05:00.000Z',
};

export const CANARY: GrandboEntry = {
  ...base,
  id: '019fb74a-aaaa-7f40-92ca-d30af26ff702',
  subjectType: 'service',
  subjectKey: 'checkout-api',
  tags: ['deploy', 'canary'],
  title: 'The canary gate only checks global 5xx',
  summary: 'A deploy that breaks one region passes the canary gate, because the gate reads the global error rate.',
  sourceIncidents: [INC_44, INC_47],
  kind: 'lesson',
  lens: 'response',
  maturity: 'growing',
  corroborations: 2,
  uses: { total: 1, helped: 0, wrong: 0 },
  contested: true,
  evidenceCount: 2,
  humanCorrected: false,
  supersededBy: null,
  lastConfirmedAt: '2026-09-28T16:05:00.000Z',
};

export const ACQUIRER: GrandboEntry = {
  ...base,
  id: '019fb74a-aaaa-7f40-92ca-d30af26ff703',
  subjectType: 'vendor',
  subjectKey: 'card-acquirer',
  tags: ['payments', 'vendor'],
  title: 'Acquirer brownouts show up as payments-api latency',
  summary: 'When the card acquirer slows down, payments-api p99 rises before any error is returned.',
  sourceIncidents: [INC_44],
  kind: 'lesson',
  lens: 'continuity',
  maturity: 'seedling',
  corroborations: 1,
  uses: { total: 0, helped: 0, wrong: 0 },
  contested: false,
  evidenceCount: 1,
  humanCorrected: false,
  supersededBy: null,
  lastConfirmedAt: '2026-09-20T09:12:00.000Z',
};

export const DEPENDS: GrandboEntry = {
  ...base,
  id: '019fb74a-aaaa-7f40-92ca-d30af26ff704',
  subjectType: 'dependency',
  subjectKey: 'payments-db',
  tags: ['checkout-api', 'payments-db'],
  title: 'checkout-api writes orders straight to payments-db',
  summary: 'Order writes go from checkout-api to payments-db with no queue in between, so a database stall stops checkout.',
  sourceIncidents: [INC_41],
  kind: 'lesson',
  lens: 'architecture',
  maturity: 'seedling',
  corroborations: 1,
  uses: { total: 0, helped: 0, wrong: 0 },
  contested: false,
  evidenceCount: 1,
  humanCorrected: false,
  supersededBy: null,
  lastConfirmedAt: '2026-09-12T10:40:00.000Z',
};

/** Added by a person, before self-learning: no evidence behind it. */
export const NAT: GrandboEntry = {
  ...base,
  id: '019fb74a-aaaa-7f40-92ca-d30af26ff705',
  subjectType: 'dependency',
  subjectKey: 'nat-gateway',
  tags: ['network', 'nat'],
  title: 'One NAT gateway serves every zone',
  summary: 'All outbound traffic leaves through a single NAT gateway in zone a.',
  sourceIncidents: [],
  createdByName: 'Dana Ops',
  kind: 'fact',
  lens: null,
  maturity: 'growing',
  corroborations: 0,
  uses: { total: 0, helped: 0, wrong: 0 },
  contested: false,
  evidenceCount: 0,
  humanCorrected: true,
  supersededBy: null,
  lastConfirmedAt: null,
};

/** Replaced by CANARY after a later incident contradicted it. */
export const OLD_CANARY: GrandboEntry = {
  ...base,
  id: '019fb74a-aaaa-7f40-92ca-d30af26ff706',
  subjectType: 'service',
  subjectKey: 'checkout-api',
  tags: ['deploy', 'canary'],
  title: 'The canary gate catches every bad deploy',
  summary: 'A failing deploy is stopped at the canary stage before it reaches all regions.',
  status: 'downgraded',
  sourceIncidents: [INC_41],
  kind: 'lesson',
  lens: 'response',
  maturity: 'retired',
  corroborations: 1,
  uses: { total: 1, helped: 0, wrong: 1 },
  contested: false,
  evidenceCount: 1,
  humanCorrected: false,
  supersededBy: CANARY.id,
  lastConfirmedAt: '2026-09-12T10:40:00.000Z',
};

/** Filed under the incident it came from: its subject is a machine key, which no heading may print. */
export const FROM_INCIDENT: GrandboEntry = {
  ...base,
  id: '019fb74a-aaaa-7f40-92ca-d30af26ff707',
  subjectType: 'other',
  subjectKey: `incident-${INC_44.incidentId}`,
  tags: ['paging'],
  title: 'The first page went to the wrong rotation',
  summary: 'The payments alert paged the platform rotation, and the payments on-call joined eleven minutes later.',
  sourceIncidents: [INC_44],
  kind: 'lesson',
  lens: 'response',
  maturity: 'seedling',
  corroborations: 1,
  uses: { total: 0, helped: 0, wrong: 0 },
  contested: false,
  evidenceCount: 1,
  humanCorrected: false,
  supersededBy: null,
  lastConfirmedAt: '2026-09-20T09:12:00.000Z',
};

export const ENTRIES: GrandboEntry[] = [POOL, CANARY, ACQUIRER, DEPENDS, NAT, OLD_CANARY, FROM_INCIDENT];

export const POOL_DETAIL: MemoryEntryDetail = {
  entry: POOL,
  reasoning:
    'Three incidents showed the same sequence: the pool size reached zero, readiness failed, and the service restarted until the value was put back. No incident showed checkout-api surviving a pool of zero.',
  evidence: [
    {
      ...INC_41,
      incidentTitle: 'Checkout 5xx after a config change',
      seq: 18,
      quote: 'checkout-api pods restart every 40 seconds; the readiness probe fails on "pool exhausted, size=0".',
      at: '2026-09-12T10:21:00.000Z',
      stillAdmitted: true,
    },
    {
      ...INC_41,
      incidentTitle: 'Checkout 5xx after a config change',
      seq: 23,
      quote: 'Config diff at 10:02 sets DB_POOL_SIZE from 20 to 0 for checkout-api.',
      at: '2026-09-12T10:26:00.000Z',
      stillAdmitted: true,
    },
    {
      ...INC_44,
      incidentTitle: 'Payments latency during an acquirer brownout',
      seq: 31,
      quote: 'A retry storm drained the checkout-api pool to zero and the pods began restarting.',
      at: '2026-09-20T09:05:00.000Z',
      stillAdmitted: false,
    },
    {
      ...INC_47,
      incidentTitle: 'Checkout errors after a canary deploy',
      seq: 12,
      quote: 'The canary build shipped with DB_POOL_SIZE unset, which the service reads as zero.',
      at: '2026-09-28T15:48:00.000Z',
      stillAdmitted: true,
    },
  ],
  history: [
    { seq: 1, type: 'memory.entry.created', actor: 'system', at: '2026-09-12T10:40:00.000Z', summary: 'Learned from ACME-41.', ...INC_41 },
    { seq: 2, type: 'memory.entry.corroborated', actor: 'Learning pass', at: '2026-09-20T09:30:00.000Z', summary: 'ACME-44 showed the same thing.', ...INC_44 },
    {
      seq: 3,
      type: 'memory.entry.revised',
      actor: 'system',
      at: '2026-09-28T16:05:00.000Z',
      summary: 'ACME-47 showed an unset pool size is read as zero. The summary now says so.',
      ...INC_47,
      previous: {
        title: 'A connection pool of zero crash-loops checkout-api',
        summary: 'When the database pool size is set to zero, checkout-api restarts in a loop.',
      },
    },
    { seq: 4, type: 'memory.entry.evidence_withdrawn', actor: 'system', at: '2026-09-29T08:00:00.000Z', summary: 'A finding from ACME-44 was withdrawn. Two other incidents still support this.', ...INC_44 },
  ],
  links: [
    { direction: 'out', relation: 'confirms', reason: 'Both rest on the same crash in ACME-41.', entry: { id: DEPENDS.id, title: DEPENDS.title, maturity: 'seedling', status: 'active' } },
    { direction: 'in', relation: 'refines', reason: 'Adds how a bad pool size got past the deploy gate.', entry: { id: CANARY.id, title: CANARY.title, maturity: 'growing', status: 'active' } },
  ],
  citations: [
    { ...INC_44, citedAt: '2026-09-20T08:50:00.000Z', offeredVia: 'room-open', outcome: 'helped' },
    { ...INC_47, citedAt: '2026-09-28T15:40:00.000Z', offeredVia: 'query', outcome: 'helped' },
    { incidentId: '019fb74a-0049-7f40-92ca-d30af26ff749', incidentDisplayId: 'ACME-49', citedAt: '2026-10-01T11:00:00.000Z', offeredVia: 'room-open', outcome: null },
  ],
};

/** A hand-added thought: no reasoning, no evidence, one history row. */
export const NAT_DETAIL: MemoryEntryDetail = {
  entry: NAT,
  reasoning: null,
  evidence: [],
  history: [{ seq: 1, type: 'memory.entry.created', actor: 'Dana Ops', at: '2026-08-30T12:00:00.000Z', summary: 'Added by hand.' }],
  links: [],
  citations: [],
};

// ── Architecture ────────────────────────────────────────────────────────────

const node = (id: string, type: ArchitecturePictureView['nodes'][number]['type'], title: string, origins: string[], incidentCount: number): ArchitecturePictureView['nodes'][number] => ({
  id,
  key: title,
  type,
  title,
  confidence: origins.every((o) => o === 'incident') ? 'unconfirmed' : 'established',
  humanCorrected: false,
  origins,
  assumed: origins.every((o) => o === 'incident'),
  evidenceCount: incidentCount === 0 ? 0 : incidentCount + 1,
  incidentCount,
  lastObservedAt: incidentCount === 0 ? null : '2026-09-28T16:05:00.000Z',
});

const edge = (id: string, from: string, to: string, origins: string[], incidentCount: number): ArchitecturePictureView['edges'][number] => ({
  id,
  from,
  to,
  type: 'depends_on',
  origins,
  assumed: origins.every((o) => o === 'incident'),
  evidenceCount: incidentCount,
  incidentCount,
  lastObservedAt: incidentCount === 0 ? null : '2026-09-28T16:05:00.000Z',
});

export const EDGE_CHECKOUT_DB = 'rel-checkout-db';

export const PICTURE: ArchitecturePictureView = {
  nodes: [
    node('el-web', 'service', 'web-frontend', ['aws'], 0),
    node('el-checkout', 'service', 'checkout-api', ['aws', 'incident'], 3),
    node('el-payments', 'service', 'payments-api', ['aws', 'incident'], 2),
    node('el-canary', 'component', 'canary-gate', ['incident'], 1),
    node('el-db', 'data_store', 'payments-db', ['aws', 'incident'], 2),
    node('el-cache', 'data_store', 'session-cache', ['incident'], 1),
    node('el-acquirer', 'external_dependency', 'card-acquirer', ['incident'], 1),
    node('el-nat', 'component', 'nat-gateway', ['document'], 0),
    node('el-archive', 'data_store', 'Orders Archive Database', ['document'], 0),
  ],
  edges: [
    edge('rel-web-checkout', 'el-web', 'el-checkout', ['aws'], 0),
    edge('rel-checkout-payments', 'el-checkout', 'el-payments', ['document', 'incident'], 1),
    edge(EDGE_CHECKOUT_DB, 'el-checkout', 'el-db', ['incident'], 2),
    edge('rel-checkout-cache', 'el-checkout', 'el-cache', ['incident'], 1),
    edge('rel-canary-checkout', 'el-canary', 'el-checkout', ['incident'], 1),
    edge('rel-payments-acquirer', 'el-payments', 'el-acquirer', ['incident'], 1),
    edge('rel-payments-nat', 'el-payments', 'el-nat', ['document'], 0),
  ],
};

/** Why incident memory believes checkout-api depends on payments-db: assumed from two incidents. */
export const WHY_EDGE: ArchitectureWhy = {
  target: { kind: 'relationship', id: EDGE_CHECKOUT_DB, title: 'checkout-api depends on payments-db', type: 'depends_on', fromTitle: 'checkout-api', toTitle: 'payments-db', assumed: true },
  evidence: [
    {
      ...INC_41,
      incidentTitle: 'Checkout 5xx after a config change',
      seq: 18,
      quote: 'checkout-api pods restart every 40 seconds; the readiness probe fails on "pool exhausted, size=0".',
      reasoning: 'checkout-api holds a connection pool to payments-db and cannot become ready without it.',
      at: '2026-09-12T10:21:00.000Z',
    },
    {
      ...INC_47,
      incidentTitle: 'Checkout errors after a canary deploy',
      seq: 15,
      quote: 'Order writes from checkout-api time out against payments-db while the pool is empty.',
      reasoning: 'Order writes go straight from checkout-api to payments-db.',
      at: '2026-09-28T15:52:00.000Z',
    },
    // The server sends one row per quote; a second quote of the same observation repeats its reasoning.
    {
      ...INC_47,
      incidentTitle: 'Checkout errors after a canary deploy',
      seq: 17,
      quote: 'payments-db shows no connections from checkout-api between 15:44 and 15:51.',
      reasoning: 'Order writes go straight from checkout-api to payments-db.',
      at: '2026-09-28T15:54:00.000Z',
    },
  ],
  sources: [],
  history: [
    { at: '2026-09-12T10:40:00.000Z', type: 'architecture.relationship.assumed', summary: 'Assumed from ACME-41.' },
    { at: '2026-09-28T16:05:00.000Z', type: 'architecture.relationship.observed', summary: 'ACME-47 added as evidence.' },
  ],
};

/** Why incident memory believes payments-db exists: known from the cloud account, seen in two incidents. */
export const WHY_ELEMENT: ArchitectureWhy = {
  target: { kind: 'element', id: 'el-db', title: 'payments-db', type: 'data_store', summary: 'The Postgres cluster behind payments and order writes.', confidence: 'established', humanCorrected: false, assumed: false },
  evidence: [
    {
      ...INC_47,
      incidentTitle: 'Checkout errors after a canary deploy',
      seq: 15,
      quote: 'Order writes from checkout-api time out against payments-db while the pool is empty.',
      reasoning: 'The incident named payments-db as the store order writes go to.',
      at: '2026-09-28T15:52:00.000Z',
    },
  ],
  sources: [{ origin: 'aws', label: 'AWS account acme-prod', addedAt: '2026-08-25T09:00:00.000Z' }],
  history: [{ at: '2026-08-25T09:00:00.000Z', type: 'architecture.element.created', summary: 'Found in the AWS account acme-prod.' }],
};

// ── Improvements ────────────────────────────────────────────────────────────

const improvement = (over: Partial<Improvement> & Pick<Improvement, 'id' | 'title' | 'kind' | 'endState' | 'priority'>): Improvement => ({
  status: 'open',
  ownerName: null,
  linkUrl: null,
  sourceIncidentId: INC_47.incidentId,
  sourceIncidentDisplayId: INC_47.incidentDisplayId,
  sourceEntryId: null,
  sourceEntryTitle: null,
  createdAt: '2026-09-28T16:05:00.000Z',
  statusChangedAt: null,
  statusChangedBy: null,
  ...over,
});

export const IMPROVEMENTS: Improvement[] = [
  improvement({
    id: 'imp-1',
    title: 'Refuse to start checkout-api with a pool size of zero',
    kind: 'prevent',
    endState: 'A deploy with DB_POOL_SIZE unset or zero fails validation before any pod starts.',
    priority: 'p1',
    ownerName: 'Checkout team',
    linkUrl: 'https://tracker.example.com/CHK-812',
    sourceEntryId: POOL.id,
    sourceEntryTitle: POOL.title,
  }),
  improvement({
    id: 'imp-2',
    title: 'Make the canary gate read per-region error rates',
    kind: 'detect',
    endState: 'A canary that breaks one region is stopped within five minutes.',
    priority: 'p1',
    sourceEntryId: CANARY.id,
    sourceEntryTitle: CANARY.title,
  }),
  improvement({
    id: 'imp-3',
    title: 'Find out why retries drained the pool during the brownout',
    kind: 'investigate',
    endState: 'A written answer on whether the retry budget or the pool size was the limit.',
    priority: 'p2',
    sourceIncidentId: INC_44.incidentId,
    sourceIncidentDisplayId: INC_44.incidentDisplayId,
    createdAt: '2026-09-20T09:30:00.000Z',
  }),
  improvement({
    id: 'imp-4',
    title: 'Alert on payments-api p99 before errors start',
    kind: 'detect',
    endState: 'An alert fires when p99 doubles for three minutes.',
    priority: 'p3',
    sourceIncidentId: INC_44.incidentId,
    sourceIncidentDisplayId: INC_44.incidentDisplayId,
    sourceEntryId: ACQUIRER.id,
    sourceEntryTitle: ACQUIRER.title,
    createdAt: '2026-09-20T09:30:00.000Z',
  }),
];

export const IMPROVEMENT_DONE: Improvement = improvement({
  id: 'imp-5',
  title: 'Put the pool size back in the service defaults',
  kind: 'repair',
  endState: 'The default pool size is 20 in every environment.',
  priority: 'p1',
  status: 'done',
  ownerName: 'Dana Ops',
  statusChangedAt: '2026-09-13T08:00:00.000Z',
  statusChangedBy: 'Dana Ops',
  sourceIncidentId: INC_41.incidentId,
  sourceIncidentDisplayId: INC_41.incidentDisplayId,
});

// ── Learning review ─────────────────────────────────────────────────────────

export const REVIEW: IncidentLearning = {
  status: 'complete',
  review: {
    id: 'rev-47',
    incidentId: INC_47.incidentId,
    incidentDisplayId: INC_47.incidentDisplayId,
    closeSeq: 64,
    generatedBy: 'model',
    createdAt: '2026-09-28T16:05:00.000Z',
    narrative: [
      { text: 'A canary build of checkout-api shipped without a database pool size.', evidence: [{ seq: 12, quote: 'The canary build shipped with DB_POOL_SIZE unset, which the service reads as zero.' }] },
      { text: 'The canary pods crash-looped in one region while the global error rate stayed under the gate.', evidence: [{ seq: 14, quote: 'eu-west canary pods restart every 40 seconds; global 5xx is 0.4%.' }] },
      { text: 'The deploy was rolled back by hand and checkout recovered.', evidence: [] },
    ],
    contributingFactors: [
      { text: 'The service reads an unset pool size as zero.', evidence: [{ seq: 12, quote: 'The canary build shipped with DB_POOL_SIZE unset, which the service reads as zero.' }] },
      { text: 'The canary gate reads the global error rate only.', evidence: [{ seq: 14, quote: 'eu-west canary pods restart every 40 seconds; global 5xx is 0.4%.' }] },
    ],
    wentWell: [{ text: 'The room was offered the pool lesson when it opened and checked the pool size first.', evidence: [{ seq: 9, quote: 'Checking DB_POOL_SIZE first, as incident memory suggested.' }] }],
    timings: { acknowledgeMs: 95_000, diagnoseMs: 11 * 60_000, mitigateMs: null, resolveMs: 27 * 60_000 },
    lessons: [
      {
        entryId: POOL.id,
        lens: 'stability',
        title: POOL.title,
        statement: POOL.summary,
        reasoning: 'This incident showed an unset pool size is read as zero, which sharpens the earlier lesson.',
        subject: { type: 'service', key: 'checkout-api', label: 'checkout-api' },
        outcome: 'refined',
        evidence: [{ seq: 12, quote: 'The canary build shipped with DB_POOL_SIZE unset, which the service reads as zero.' }],
      },
      {
        entryId: CANARY.id,
        lens: 'response',
        title: CANARY.title,
        statement: CANARY.summary,
        reasoning: 'A regional crash loop passed the gate, which an earlier lesson said could not happen.',
        subject: { type: 'service', key: 'checkout-api', label: 'checkout-api' },
        outcome: 'contested',
        evidence: [{ seq: 14, quote: 'eu-west canary pods restart every 40 seconds; global 5xx is 0.4%.' }],
        relatesTo: { entryId: OLD_CANARY.id, title: OLD_CANARY.title, relation: 'contradicts', reason: 'The gate let a regional failure through.' },
      },
    ],
    architecture: {
      elements: [
        { elementId: 'el-canary', key: 'canary-gate', type: 'component', title: 'canary-gate', reasoning: 'The findings name a gate that decides whether a deploy continues.', isNew: true, evidence: [{ seq: 14, quote: 'eu-west canary pods restart every 40 seconds; global 5xx is 0.4%.' }] },
        { elementId: 'el-db', key: 'payments-db', type: 'data_store', title: 'payments-db', reasoning: 'Already known. This incident was added as evidence.', isNew: false, evidence: [{ seq: 15, quote: 'Order writes from checkout-api time out against payments-db while the pool is empty.' }] },
      ],
      relationships: [
        { relationshipId: EDGE_CHECKOUT_DB, fromTitle: 'checkout-api', toTitle: 'payments-db', reasoning: 'Order writes go straight from checkout-api to payments-db.', isNew: false, evidence: [{ seq: 15, quote: 'Order writes from checkout-api time out against payments-db while the pool is empty.' }] },
        { relationshipId: 'rel-canary-checkout', fromTitle: 'canary-gate', toTitle: 'checkout-api', reasoning: 'The gate reads checkout-api error rates to decide.', isNew: true, evidence: [{ seq: 14, quote: 'eu-west canary pods restart every 40 seconds; global 5xx is 0.4%.' }] },
      ],
    },
    recommendations: [
      { improvementId: 'imp-1', kind: 'prevent', title: 'Refuse to start checkout-api with a pool size of zero', endState: 'A deploy with DB_POOL_SIZE unset or zero fails validation before any pod starts.', priority: 'p1' },
      { improvementId: 'imp-2', kind: 'detect', title: 'Make the canary gate read per-region error rates', endState: 'A canary that breaks one region is stopped within five minutes.', priority: 'p1' },
    ],
    dropped: 1,
  },
};
