// incident-reader.brain.spec.ts: specs/20261002-second-brain-vault (task B4,
// contracts/vault.md section 4). The four incident memory reads END TO END inside
// the process: the real dispatcher, the real reader, the real vault service
// and renderer over an in-memory brain. What is asserted is what a connected
// client receives, including the one property that matters most here: a
// result leaves through the connector's own no-raw-identifier assertion
// untouched, even when a quoted finding carries an id or a credential.
import { randomUUID } from 'node:crypto';
import { InMemoryMemoryRetriever, InMemoryMemoryStore, type MemoryWrite } from '@landfall/org-memory';
import { BRAIN_FOLDERS, BRAIN_INDEX_PREVIEW, BRAIN_LINKS_MAX, dispatchTool, type SessionScope, type ToolResult } from '@landfall/mcp-gateway';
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

/**
 * A brain the size the review worried about, and then five times that: `n`
 * lessons learned from forty reviewed incidents, with titles and statements
 * as long as real ones. Built through the real store, presenter and renderer.
 */
async function largeBrain(n: number) {
  INCIDENTS.clear();
  const store = new InMemoryMemoryStore();
  const read = new OrgMemoryReadService(store, new InMemoryMemoryRetriever(store));
  const presenter = new MemoryEntryPresenter({} as never, read, store);
  const incidentIds = Array.from({ length: 40 }, (_, i) => {
    const id = randomUUID();
    INCIDENTS.set(id, { id, number: i + 1, title: `Checkout degraded for customers in region ${i + 1} after the weekly deploy`, status: 'resolved', createdAt: new Date(Date.UTC(2026, 0, 1 + i)), metrics: null });
    return id;
  });
  for (let i = 0; i < n; i += 1) {
    const incidentId = incidentIds[i % incidentIds.length];
    await store.applyWrite(
      TENANT,
      {
        kind: 'create',
        entryId: randomUUID(),
        subjectType: 'service',
        subjectKey: `service-${i % 60}`,
        tags: [],
        title: `Lesson ${String(i).padStart(3, '0')}: connection pools run dry when a cold deploy meets peak traffic on service-${i % 60}`,
        summary: `When service-${i % 60} is redeployed during peak traffic its connection pool starts empty, every request opens a new connection, and the database refuses connections until the pool has warmed up again.`,
        confidence: 'unconfirmed',
        sourceIncidentId: incidentId,
        sourceClaimRef: { incidentId, seq: i + 1 },
        learned: { lens: 'stability', reasoning: 'The finding ties the refused connections to the cold pool.', evidence: [{ incidentId, seq: i + 1, quote: `Connections refused on service-${i % 60} for ninety seconds after the deploy finished, while the pool was still empty.`, at: '2026-09-20T14:05:00.000Z' }] },
      },
      'system:learning',
    );
  }
  const reviews = incidentIds.map((incidentId) => ({
    id: randomUUID(),
    incidentId,
    closeSeq: 40,
    status: 'complete' as const,
    generatedBy: 'model' as const,
    draft: {} as never,
    createdAt: new Date('2026-09-20T15:10:00.000Z'),
    review: { narrative: [{ text: 'The pool ran out under load.', evidence: [] }], lessons: [] } as never,
  }));
  const vault = new MemoryVaultService(
    {} as never,
    { webBaseUrl: 'https://app.landfalls.ai' } as never,
    store,
    presenter,
    { listComplete: jest.fn(async () => reviews) } as never,
    { getPicture: jest.fn(async () => ({ nodes: [], edges: [] })) } as never,
    { listActiveElements: jest.fn(async () => []), listEvidence: jest.fn(async () => []) } as never,
    { list: jest.fn(async () => []) } as never,
    { record: jest.fn() } as never,
  );
  const reader = new McpIncidentReader({} as never, {} as never, {} as never, {} as never, {} as never, {} as never, vault);
  return { reader, vault };
}

type Row = { path: string; title: string; kind: string; summary: string };
type Overview = { generatedAt: string; total: number; top: Row[]; folders: Array<{ folder: string; count: number; pages: Row[]; more: number }>; next: string };
type FolderPart = { folder: string; count: number; offset: number; pages: Row[]; nextOffset: number | null; next: string | null };
type PagePart = { path: string; title: string; kind: string; markdown: string; offset: number; totalChars: number; truncated: boolean; nextOffset: number | null; next: string | null; outgoing: Array<{ path: string; title: string }>; outgoingTotal: number; backlinks: Array<{ path: string; title: string }>; backlinksTotal: number; anchor?: { id: string; found: boolean; offset?: number; block?: string } };
const bytes = (result: ToolResult): number => Buffer.byteLength(result.content[0].text, 'utf8');

describe('incident memory over the hosted connector', () => {
  it('brain_index answers with an overview: the top-level pages, and each folder with its count and its first pages, with no internal id', async () => {
    const { reader, vault } = await setup();
    const res = await dispatchTool('brain_index', {}, scope(), reader);
    expect(res.isError).toBeUndefined();
    const view = body(res) as unknown as Overview;
    expect(Number.isNaN(Date.parse(view.generatedAt))).toBe(false);
    expect(view.top.map((p) => p.path)).toEqual(['Start here.md', 'AGENTS.md', 'index.md', 'log.md', 'health.md']);
    expect(Object.keys(view.top[0]).sort()).toEqual(['kind', 'path', 'summary', 'title']);
    // The folders are the vault's own, in its order: the list the connector validates against is the list index.md has.
    const index = (await vault.vault('acme', TENANT, { ids: 'omit' })).files.find((f) => f.path === 'index.md')!.content;
    expect([...index.matchAll(/^## ([a-z]+) \(\d+\)$/gm)].map((m) => m[1])).toEqual([...BRAIN_FOLDERS]);
    expect(view.folders.map((f) => f.folder)).toEqual([...BRAIN_FOLDERS]);
    const folder = (name: string) => view.folders.find((f) => f.folder === name)!;
    expect(folder('lessons')).toEqual({ folder: 'lessons', count: 1, more: 0, pages: [{ path: LESSON, title: 'checkout-api exhausts its pool', kind: 'lesson', summary: 'When concurrency exceeds the pool, checkout-api returns 5xx.' }] });
    expect(folder('incidents').pages.map((p) => p.path)).toEqual(['incidents/Acme 12 Checkout 5xx.md']);
    expect(folder('skills')).toMatchObject({ count: 5, more: 0 });
    expect(folder('resources')).toEqual({ folder: 'resources', count: 0, more: 0, pages: [] });
    expect(view.total).toBe(view.top.length + view.folders.reduce((n, f) => n + f.count, 0));
    expect(view.next).toContain('folder');
    // One representation only: no second copy of the pages as the text of index.md.
    expect(view).not.toHaveProperty('index');
    expect(view).not.toHaveProperty('pages');
    expect(res.content[0].text).not.toMatch(UUID);
  });

  it('brain_index lists one folder, a part at a time', async () => {
    const { reader } = await setup();
    const skills = body(await dispatchTool('brain_index', { folder: 'skills', limit: 2 }, scope(), reader)) as unknown as FolderPart;
    expect(skills).toMatchObject({ folder: 'skills', count: 5, offset: 0, nextOffset: 2 });
    expect(skills.pages.map((p) => p.path)).toEqual(['skills/brain-schema/SKILL.md', 'skills/brain-query/SKILL.md']);
    expect(skills.next).toBe('Call brain_index with folder "skills" and offset 2 for the next part.');
    const rest = body(await dispatchTool('brain_index', { folder: 'skills', limit: 100, offset: 2 }, scope(), reader)) as unknown as FolderPart;
    expect(rest.pages).toHaveLength(3);
    expect(rest).toMatchObject({ offset: 2, nextOffset: null, next: null });
    expect(body(await dispatchTool('brain_index', { folder: 'skills', offset: 50 }, scope(), reader))).toMatchObject({ count: 5, pages: [], nextOffset: null });
    expect(body(await dispatchTool('brain_index', { folder: 'resources' }, scope(), reader))).toMatchObject({ count: 0, pages: [], nextOffset: null });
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
    const view = body(res) as unknown as PagePart;
    expect(view).toMatchObject({ path: LESSON, title: 'checkout-api exhausts its pool', kind: 'lesson' });
    // A page that fits comes whole, and says so.
    expect(view).toMatchObject({ offset: 0, totalChars: view.markdown.length, truncated: false, nextOffset: null, next: null });
    expect(view).not.toHaveProperty('anchor');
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
    expect(skill.markdown).toContain('# Answer a question from incident memory');
  });

  it('brain_read takes a link with its block id as the path, and says whether the finding is there', async () => {
    const { reader } = await setup();
    // Exactly what a lesson's citation links to, as it stands in the page.
    const cited = body(await dispatchTool('brain_read', { path: 'incidents/Acme 12 Checkout 5xx#^ev-7' }, scope(), reader)) as unknown as PagePart;
    expect(cited.path).toBe('incidents/Acme 12 Checkout 5xx.md');
    expect(cited.anchor).toMatchObject({ id: '^ev-7', found: true });
    expect(cited.anchor!.block).toContain('> [!quote] Finding 7');
    expect(cited.anchor!.block).toContain('> pool exhausted under load');
    expect(cited.markdown.slice(cited.anchor!.offset!).startsWith('> [!quote] Finding 7')).toBe(true);
    // With the extension too, and a block the page does not have.
    expect((body(await dispatchTool('brain_read', { path: 'incidents/Acme 12 Checkout 5xx.md#^ev-7' }, scope(), reader)) as unknown as PagePart).anchor).toMatchObject({ found: true });
    const absent = body(await dispatchTool('brain_read', { path: 'incidents/Acme 12 Checkout 5xx#^ev-99' }, scope(), reader)) as unknown as PagePart;
    expect(absent.path).toBe('incidents/Acme 12 Checkout 5xx.md');
    expect(absent.anchor).toEqual({ id: '^ev-99', found: false });
    // A heading is found by its text.
    const heading = body(await dispatchTool('brain_read', { path: `${LESSON}#Connected to` }, scope(), reader)) as unknown as PagePart;
    expect(heading.anchor).toMatchObject({ id: 'Connected to', found: true });
    expect(heading.markdown.slice(heading.anchor!.offset!).startsWith('## Connected to')).toBe(true);
    // A fragment on a page that does not exist is still a miss, with the nearest pages for the page part.
    expect(body(await dispatchTool('brain_read', { path: 'lessons/checkout-api exhausts the pool#^ev-7' }, scope(), reader))).toMatchObject({ found: false, nearest: expect.arrayContaining([{ path: LESSON, title: 'checkout-api exhausts its pool' }]) });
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

  // The review's finding: at about a hundred lessons `brain_index` was 111 KB,
  // about 28,000 tokens, over the 25,000 a common client accepts in one tool
  // result. Nothing the connector returns may grow with incident memory like that.
  describe('every result stays small, however large incident memory (500 lessons)', () => {
    const LIMIT = 40_000;
    let reader: McpIncidentReader;
    let vault: MemoryVaultService;
    beforeAll(async () => {
      ({ reader, vault } = await largeBrain(500));
    });

    it('brain_index: the overview is well under 40 KB and names every folder with its count', async () => {
      const res = await dispatchTool('brain_index', {}, scope(), reader);
      expect(bytes(res)).toBeLessThan(LIMIT / 2);
      const view = body(res) as unknown as Overview;
      const lessons = view.folders.find((f) => f.folder === 'lessons')!;
      expect(lessons).toMatchObject({ count: 500, more: 500 - BRAIN_INDEX_PREVIEW });
      expect(lessons.pages).toHaveLength(BRAIN_INDEX_PREVIEW);
      expect(view.folders.find((f) => f.folder === 'incidents')).toMatchObject({ count: 40, more: 40 - BRAIN_INDEX_PREVIEW });
      expect(view.total).toBe(5 + 500 + 40 + 1 + 3 + 1 + 5);
      // Smaller than the same brain with a hundredth of the lessons would have been before.
      const whole = (await vault.vault('acme', TENANT, { ids: 'omit' })).files;
      expect(Buffer.byteLength(JSON.stringify(whole.map((f) => ({ path: f.path, title: f.title, kind: f.kind, summary: f.summary }))), 'utf8')).toBeGreaterThan(150_000);
    });

    it('brain_index with a folder: every part is under 40 KB, and the parts add up to the folder exactly', async () => {
      const seen: string[] = [];
      let offset: number | null = 0;
      let calls = 0;
      while (offset !== null) {
        const res = await dispatchTool('brain_index', { folder: 'lessons', offset }, scope(), reader);
        expect(bytes(res)).toBeLessThan(LIMIT);
        const part = body(res) as unknown as FolderPart;
        expect(part.count).toBe(500);
        expect(part.pages.length).toBeGreaterThan(0);
        expect(part.pages.length).toBeLessThanOrEqual(50);
        seen.push(...part.pages.map((p) => p.path));
        offset = part.nextOffset;
        calls += 1;
        expect(calls).toBeLessThan(60);
      }
      expect(seen).toHaveLength(500);
      expect(new Set(seen).size).toBe(500);
      // The largest part a client may ask for is bounded by bytes, not only by rows.
      const most = await dispatchTool('brain_index', { folder: 'lessons', limit: 100 }, scope(), reader);
      expect(bytes(most)).toBeLessThan(LIMIT);
      const part = body(most) as unknown as FolderPart;
      expect(part.nextOffset).toBe(part.pages.length);
    });

    it('brain_read: log.md and index.md come in parts that add up to the file, each a bounded answer', async () => {
      const files = (await vault.vault('acme', TENANT, { ids: 'omit' })).files;
      for (const path of ['log.md', 'index.md']) {
        const whole = files.find((f) => f.path === path)!.content;
        expect(whole.length).toBeGreaterThan(100_000);
        let text = '';
        let offset: number | null = 0;
        let parts = 0;
        while (offset !== null) {
          const res = await dispatchTool('brain_read', { path, offset }, scope(), reader);
          // 40,000 characters of page, its escapes, and at most thirty links each way.
          expect(bytes(res)).toBeLessThan(64_000);
          const part = body(res) as unknown as PagePart;
          expect(part.markdown.length).toBeLessThanOrEqual(40_000);
          expect(part.totalChars).toBe(whole.length);
          expect(part.offset).toBe(offset);
          expect(part.outgoing.length).toBeLessThanOrEqual(BRAIN_LINKS_MAX);
          expect(part.outgoingTotal).toBeGreaterThan(500);
          // A part ends at a line end, so no link or heading is cut in two.
          if (part.truncated) {
            expect(part.markdown.endsWith('\n')).toBe(true);
            expect(part.next).toBe(`This is a part of the page. Call brain_read with the same path and offset ${part.nextOffset} for the next part.`);
          }
          text += part.markdown;
          offset = part.nextOffset;
          parts += 1;
          expect(parts).toBeLessThan(50);
        }
        expect(parts).toBeGreaterThan(2);
        expect(text).toBe(whole);
      }
      // A smaller part on request, and a read past the end is empty, not an error.
      const small = body(await dispatchTool('brain_read', { path: 'log.md', maxChars: 1000 }, scope(), reader)) as unknown as PagePart;
      expect(small.markdown.length).toBeLessThanOrEqual(1000);
      expect(small.truncated).toBe(true);
      expect(body(await dispatchTool('brain_read', { path: 'log.md', offset: 9_000_000 }, scope(), reader))).toMatchObject({ markdown: '', truncated: false, nextOffset: null });
    });

    it('brain_search and brain_recent_changes at their largest are bounded too', async () => {
      expect(bytes(await dispatchTool('brain_search', { query: 'connection pool deploy', limit: 20 }, scope(), reader))).toBeLessThan(LIMIT);
      expect(bytes(await dispatchTool('brain_recent_changes', { limit: 50 }, scope(), reader))).toBeLessThan(LIMIT);
    });
  });
});
