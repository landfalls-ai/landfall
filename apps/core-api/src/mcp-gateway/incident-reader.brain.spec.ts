// incident-reader.brain.spec.ts: specs/20261002-second-brain-vault (task B4,
// contracts/vault.md section 4). The four second brain reads END TO END inside
// the process: the real dispatcher, the real reader, the real vault service
// and renderer over an in-memory brain. What is asserted is what a connected
// client receives, including the one property that matters most here: a
// result leaves through the connector's own no-raw-identifier assertion
// untouched, even when a quoted finding carries an id or a credential.
import { randomUUID } from 'node:crypto';
import { InMemoryMemoryRetriever, InMemoryMemoryStore, type MemoryWrite } from '@landfall/org-memory';
import { dispatchTool, type SessionScope, type ToolResult } from '@landfall/mcp-gateway';
import { MemoryEntryPresenter } from '../org-memory/memory-entry-presenter';
import { OrgMemoryReadService } from '../org-memory/org-memory-read.service';
import { MemoryVaultService } from '../org-memory/memory-vault.service';
import { McpIncidentReader } from './incident-reader';

const INCIDENTS = new Map<string, { id: string; number: number; title: string; status: string; createdAt: Date; metrics: null }>();

jest.mock('@landfall/persistence', () => ({
  PrismaService: class {},
  Prisma: {},
  orgByTenantId: async () => ({ name: 'Acme', slug: 'acme' }),
  withTenant: async (_prisma: unknown, _tenantId: string, fn: (tx: unknown) => unknown) =>
    fn({
      incident: { findMany: async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.flatMap((id) => (INCIDENTS.has(id) ? [INCIDENTS.get(id)] : [])) },
      timelineEvent: { findMany: async () => [] },
    }),
}));
jest.mock('@landfall/observability', () => ({ AuditService: class {} }));
jest.mock('../architecture-map/architecture-map.service', () => ({ ArchitectureMapService: class {} }));

const TENANT = 't-acme';
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i;
const scope = (over: Partial<SessionScope> = {}): SessionScope => ({ sub: 'u-1', displayName: 'Priya', kind: 'member', tenantId: TENANT, slug: 'acme', orgName: 'Acme', scopes: ['mcp:read'], grantId: 'g-1', incidentScope: 'organization', ...over });
const body = (result: ToolResult): Record<string, unknown> => JSON.parse(result.content[0].text) as Record<string, unknown>;

async function setup() {
  INCIDENTS.clear();
  const incidentId = randomUUID();
  INCIDENTS.set(incidentId, { id: incidentId, number: 12, title: 'Checkout 5xx', status: 'resolved', createdAt: new Date('2026-09-20T14:00:00.000Z'), metrics: null });
  const store = new InMemoryMemoryStore();
  const read = new OrgMemoryReadService(store, new InMemoryMemoryRetriever(store));
  const presenter = new MemoryEntryPresenter({} as never, read, store);
  const lessonId = randomUUID();
  const write: MemoryWrite = {
    kind: 'create',
    entryId: lessonId,
    subjectType: 'service',
    subjectKey: 'checkout-api',
    tags: ['checkout'],
    title: 'checkout-api exhausts its pool',
    summary: 'When concurrency exceeds the pool, checkout-api returns 5xx.',
    confidence: 'unconfirmed',
    sourceIncidentId: incidentId,
    sourceClaimRef: { incidentId, seq: 7 },
    learned: {
      lens: 'stability',
      reasoning: 'The finding ties the 5xx to the pool.',
      // A finding that quotes a request id and a bearer credential, as real findings do.
      evidence: [{ incidentId, seq: 7, quote: `pool exhausted under load, request ${randomUUID()} with eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJlLWJ5dGVz`, at: '2026-09-20T14:05:00.000Z' }],
    },
  };
  await store.applyWrite(TENANT, write, 'system:learning');
  const review = {
    id: randomUUID(),
    incidentId,
    closeSeq: 40,
    status: 'complete' as const,
    generatedBy: 'model' as const,
    draft: {} as never,
    createdAt: new Date('2026-09-20T15:10:00.000Z'),
    review: { narrative: [{ text: 'The pool ran out under load.', evidence: [{ seq: 7, quote: 'pool exhausted under load' }] }], lessons: [{ entryId: lessonId, lens: 'stability', title: 'checkout-api exhausts its pool', outcome: 'new', evidence: [{ seq: 7, quote: 'pool exhausted under load' }] }] } as never,
  };
  const reviews = { listComplete: jest.fn(async () => [review]) };
  const vault = new MemoryVaultService(
    {} as never,
    { webBaseUrl: 'https://app.landfalls.ai' } as never,
    store,
    presenter,
    reviews as never,
    { getPicture: jest.fn(async () => ({ nodes: [], edges: [] })) } as never,
    { listActiveElements: jest.fn(async () => []), listEvidence: jest.fn(async () => []) } as never,
    { list: jest.fn(async () => []) } as never,
    { record: jest.fn() } as never,
  );
  const reader = new McpIncidentReader({} as never, {} as never, {} as never, {} as never, {} as never, {} as never, vault);
  return { reader, vault, reviews, incidentId, lessonId };
}

const LESSON = 'lessons/checkout-api exhausts its pool.md';

describe('the second brain over the hosted connector', () => {
  it('brain_index lists every page by path and returns index.md, with no internal id', async () => {
    const { reader } = await setup();
    const res = await dispatchTool('brain_index', {}, scope(), reader);
    expect(res.isError).toBeUndefined();
    const view = body(res) as { generatedAt: string; pages: Array<{ path: string; title: string; kind: string; summary: string }>; index: string };
    expect(Number.isNaN(Date.parse(view.generatedAt))).toBe(false);
    expect(view.pages.map((p) => p.path)).toEqual(expect.arrayContaining(['Start here.md', 'AGENTS.md', 'index.md', LESSON, 'incidents/Acme 12 Checkout 5xx.md', 'skills/brain-query/SKILL.md']));
    expect(Object.keys(view.pages[0]).sort()).toEqual(['kind', 'path', 'summary', 'title']);
    expect(view.index).toContain('# Index');
    expect(view.index).toContain('[[lessons/checkout-api exhausts its pool|checkout-api exhausts its pool]]');
    expect(res.content[0].text).not.toMatch(UUID);
  });

  it('brain_search finds the lesson by a word of its title and returns a snippet', async () => {
    const { reader } = await setup();
    const res = await dispatchTool('brain_search', { query: 'pool', limit: 3 }, scope(), reader);
    const { results } = body(res) as { results: Array<{ path: string; title: string; kind: string; summary: string; snippet: string }> };
    expect(results.length).toBeLessThanOrEqual(3);
    expect(results[0]).toMatchObject({ path: LESSON, kind: 'lesson', title: 'checkout-api exhausts its pool' });
    expect(results[0].snippet.toLowerCase()).toContain('pool');
    expect(body(await dispatchTool('brain_search', { query: 'zzzzqqqq' }, scope(), reader))).toMatchObject({ results: [] });
  });

  it('brain_read returns the page the download holds, minus its id, with links and quoted evidence', async () => {
    const { reader, vault, lessonId, incidentId } = await setup();
    const res = await dispatchTool('brain_read', { path: LESSON }, scope(), reader);
    expect(res.isError).toBeUndefined();
    const view = body(res) as { path: string; title: string; kind: string; markdown: string; outgoing: Array<{ path: string; title: string }>; backlinks: Array<{ path: string; title: string }> };
    expect(view).toMatchObject({ path: LESSON, title: 'checkout-api exhausts its pool', kind: 'lesson' });
    expect(view.markdown).toContain('maturity: seedling');
    expect(view.markdown).toContain('> pool exhausted under load, request (id) with (redacted)');
    expect(view.markdown).toContain('[[incidents/Acme 12 Checkout 5xx#^ev-7|Acme 12, finding 7]]');
    expect(view.outgoing).toEqual(expect.arrayContaining([{ path: 'incidents/Acme 12 Checkout 5xx.md', title: 'Acme 12: Checkout 5xx' }]));
    expect(view.backlinks).toEqual(expect.arrayContaining([{ path: 'index.md', title: 'Index' }]));
    for (const link of view.backlinks) expect(Object.keys(link).sort()).toEqual(['path', 'title']);
    // No handle but the path: neither id reaches the client under any key.
    expect(view).not.toHaveProperty('entryId');
    expect(view).not.toHaveProperty('incidentId');
    expect(res.content[0].text).not.toContain(lessonId);
    expect(res.content[0].text).not.toContain(incidentId);
    expect(res.content[0].text).not.toMatch(UUID);

    // SC-004: the same page as the download's, which differs only by carrying its id.
    const download = (await vault.vault('acme', TENANT, { ids: 'include' })).files.find((f) => f.path === LESSON)!;
    const withoutId = download.content.split('\n').filter((line) => !line.startsWith('landfall_id: ')).join('\n');
    const masked = withoutId.replace(new RegExp(UUID.source, 'gi'), '(id)').replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, '(redacted)');
    expect(view.markdown).toBe(masked);
  });

  it('brain_read answers an unknown path with the nearest pages, and reads a skill by its path', async () => {
    const { reader } = await setup();
    const miss = body(await dispatchTool('brain_read', { path: 'lessons/checkout-api exhausts the pool.md' }, scope(), reader));
    expect(miss).toMatchObject({ found: false, nearest: expect.arrayContaining([{ path: LESSON, title: 'checkout-api exhausts its pool' }]) });
    const skill = body(await dispatchTool('brain_read', { path: 'skills/brain-query/SKILL.md' }, scope(), reader));
    expect(skill.markdown).toContain('name: brain-query');
    expect(skill.markdown).toContain('# Answer a question from the brain');
  });

  it('brain_recent_changes lists what changed, newest first, each with the page it is about', async () => {
    const { reader } = await setup();
    const { changes } = body(await dispatchTool('brain_recent_changes', { limit: 10 }, scope(), reader)) as { changes: Array<{ date: string; action: string; title: string; path: string }> };
    expect(changes).toEqual(
      expect.arrayContaining([
        { date: '2026-09-20', action: 'reviewed', title: 'Acme 12: Checkout 5xx', path: 'incidents/Acme 12 Checkout 5xx.md' },
        expect.objectContaining({ action: 'learned', title: 'checkout-api exhausts its pool', path: LESSON }),
      ]),
    );
    expect(body(await dispatchTool('brain_recent_changes', { limit: 1 }, scope(), reader)).changes).toHaveLength(1);
  });

  it('refuses an incident-scoped grant before anything is read or rendered', async () => {
    const { reader, reviews } = await setup();
    const pinned = scope({ incidentScope: { incidentId: 'incident-42' } });
    for (const [name, args] of [['brain_index', {}], ['brain_search', { query: 'pool' }], ['brain_read', { path: LESSON }], ['brain_recent_changes', {}]] as const) {
      const res = await dispatchTool(name, args, pinned, reader);
      expect(res.isError).toBe(true);
      expect(body(res).error).toBe('not permitted: this connection is scoped to one incident');
    }
    expect(reviews.listComplete).not.toHaveBeenCalled();
  });

  it('renders once for a session that makes several reads', async () => {
    const { reader, reviews } = await setup();
    await dispatchTool('brain_index', {}, scope(), reader);
    await dispatchTool('brain_search', { query: 'pool' }, scope(), reader);
    await dispatchTool('brain_read', { path: LESSON }, scope(), reader);
    expect(reviews.listComplete).toHaveBeenCalledTimes(1);
  });
});
