// links.spec.ts: reading links, paths and changes back out of the files
// (contracts/vault.md section 2: linksOf, resolvePath).
import { backlinksOf, linksOf, nearestPages, outgoingOf, recentChanges, renderVault, resolvePath, wikiLinksIn } from '../src';
import { sampleInput } from './fixture';

const files = renderVault(sampleInput(), { ids: 'include' });
const STAMPEDE = 'lessons/Cache stampede follows a cold deploy.md';
const ACME3 = 'incidents/Acme 3 Checkout errors for EU customers.md';

describe('wikiLinksIn', () => {
  it('reads target, anchor and label, in properties and in text', () => {
    const links = wikiLinksIn('---\nresource: "[[resources/a|A]]"\n---\nSee [[lessons/B]] and [[incidents/C#^ev-5|C, finding 5]].');
    expect(links.map((l) => [l.target, l.anchor, l.label])).toEqual([
      ['resources/a', null, 'A'],
      ['lessons/B', null, null],
      ['incidents/C', '^ev-5', 'C, finding 5'],
    ]);
  });

  it('ignores links in code and escaped brackets', () => {
    const text = ['Use `[[lessons/Title]]` to link.', '```', '[[lessons/In a fence]]', '```', 'An escaped \\[\\[lessons/Not a link\\]\\] stays text.', 'A real [[lessons/Real]].'].join('\n');
    expect(wikiLinksIn(text).map((l) => l.target)).toEqual(['lessons/Real']);
  });
});

describe('linksOf', () => {
  it('lists resolved links between Markdown pages, each pair once, no page to itself', () => {
    const links = linksOf(files);
    expect(links).toEqual(expect.arrayContaining([{ from: STAMPEDE, to: ACME3 }, { from: STAMPEDE, to: 'resources/checkout-api.md' }, { from: ACME3, to: STAMPEDE }]));
    expect(new Set(links.map((l) => `${l.from}>${l.to}`)).size).toBe(links.length);
    for (const link of links) {
      expect(link.from).not.toBe(link.to);
      expect(link.from.endsWith('.md')).toBe(true);
      expect(files.some((f) => f.path === link.to)).toBe(true);
    }
    // The incident page cites its own blocks; that is not a link to another page.
    expect(links.some((l) => l.from === ACME3 && l.to === ACME3)).toBe(false);
  });

  it('gives a page its outgoing links and its backlinks with the linking line', () => {
    expect(outgoingOf(files, STAMPEDE).map((o) => o.path)).toEqual(expect.arrayContaining([ACME3, 'resources/checkout-api.md', 'lessons/Deploys cause checkout latency.md']));
    const backlinks = backlinksOf(files, STAMPEDE);
    const fromIncident = backlinks.find((b) => b.path === ACME3);
    expect(fromIncident?.title).toBe('Acme 3: Checkout errors for EU customers');
    expect(fromIncident?.context).toContain('[[lessons/Cache stampede follows a cold deploy|');
    expect(backlinks.map((b) => b.path)).toEqual(expect.arrayContaining(['index.md', 'log.md', 'resources/checkout-api.md']));
    expect(outgoingOf(files, 'maps/Architecture.canvas')).toEqual([]);
    expect(backlinksOf(files, 'no/such/page.md')).toEqual([]);
  });
});

describe('resolvePath', () => {
  it('resolves a path with or without the extension, in any case', () => {
    expect(resolvePath(files, STAMPEDE)).toEqual({ path: STAMPEDE, redirected: false });
    expect(resolvePath(files, 'lessons/Cache stampede follows a cold deploy')).toEqual({ path: STAMPEDE, redirected: false });
    expect(resolvePath(files, 'LESSONS/cache stampede follows a cold deploy.MD')).toEqual({ path: STAMPEDE, redirected: false });
    expect(resolvePath(files, 'maps/Architecture.canvas')).toEqual({ path: 'maps/Architecture.canvas', redirected: false });
    expect(resolvePath(files, 'Start here')).toEqual({ path: 'Start here.md', redirected: false });
  });

  it('resolves a bare page name', () => {
    expect(resolvePath(files, 'checkout-api')).toEqual({ path: 'resources/checkout-api.md', redirected: false });
  });

  it('resolves an earlier title as a redirect, alone or as the old path', () => {
    expect(resolvePath(files, 'Checkout slows down after a deploy')).toEqual({ path: STAMPEDE, redirected: true });
    expect(resolvePath(files, 'lessons/Checkout slows down after a deploy.md')).toEqual({ path: STAMPEDE, redirected: true });
    expect(resolvePath(files, 'lessons/checkout slows down after a deploy')).toEqual({ path: STAMPEDE, redirected: true });
  });

  describe('an earlier title that held characters a file name cannot (FR-006)', () => {
    // Two lessons renamed away from titles whose file names differed from the titles.
    const input = sampleInput();
    const renamed = (id: string, title: string, earlier: string): (typeof input.lessons)[number] => ({
      ...input.lessons[0],
      id,
      title,
      createdAt: '2026-09-28T00:00:00.000Z',
      sourceIncidents: [],
      evidence: [],
      links: [],
      usedIn: [],
      history: [{ seq: 1, type: 'memory.entry.revised', actor: 'Learning pass', at: '2026-09-28T00:00:00.000Z', summary: 'Refined.', previous: { title: earlier, summary: 'x' } }],
    });
    input.lessons.push(renamed('0199b000-0000-7000-8000-0000000000d1', 'Redis evicts keys when memory is full', 'Redis: evictions under load?'), renamed('0199b000-0000-7000-8000-0000000000d2', 'Limits on CPU and memory', 'CPU/memory limits'));
    const rendered = renderVault(input, { ids: 'include' });
    const REDIS = 'lessons/Redis evicts keys when memory is full.md';
    const LIMITS = 'lessons/Limits on CPU and memory.md';
    // The aliases alone must carry this: a redirect page is not written when its name is taken.
    const withoutRedirectPages = rendered.filter((f) => f.kind !== 'redirect');

    it.each([
      ['with the redirect pages', rendered],
      ['from the aliases alone', withoutRedirectPages],
    ])('resolves the old page address, %s', (_, list) => {
      expect(resolvePath(list, 'lessons/Redis evictions under load.md')).toEqual({ path: REDIS, redirected: true });
      expect(resolvePath(list, 'lessons/Redis evictions under load')).toEqual({ path: REDIS, redirected: true });
      expect(resolvePath(list, 'Redis evictions under load')).toEqual({ path: REDIS, redirected: true });
      expect(resolvePath(list, 'lessons/CPU memory limits.md')).toEqual({ path: LIMITS, redirected: true });
    });

    it.each([
      ['with the redirect pages', rendered],
      ['from the aliases alone', withoutRedirectPages],
    ])('resolves the earlier title as it was written, a slash in it included, %s', (_, list) => {
      expect(resolvePath(list, 'Redis: evictions under load?')).toEqual({ path: REDIS, redirected: true });
      expect(resolvePath(list, 'CPU/memory limits')).toEqual({ path: LIMITS, redirected: true });
      expect(resolvePath(list, 'cpu/MEMORY limits')).toEqual({ path: LIMITS, redirected: true });
    });

    it('still reads a real path as a path', () => {
      expect(resolvePath(rendered, 'resources/checkout-api')).toEqual({ path: 'resources/checkout-api.md', redirected: false });
      expect(resolvePath(rendered, 'incidents/CPU memory limits')).toBeNull();
    });
  });

  it('answers null for what does not exist', () => {
    expect(resolvePath(files, 'lessons/No such lesson.md')).toBeNull();
    expect(resolvePath(files, '')).toBeNull();
    expect(resolvePath(files, 'incidents/Checkout slows down after a deploy')).toBeNull();
  });
});

describe('nearestPages', () => {
  it('offers the closest pages for a path that does not exist', () => {
    const nearest = nearestPages(files, 'lessons/Cache stampede after a deploy.md', 5);
    expect(nearest.length).toBeGreaterThan(0);
    expect(nearest.length).toBeLessThanOrEqual(5);
    expect(nearest[0]).toEqual({ path: STAMPEDE, title: 'Cache stampede follows a cold deploy' });
  });

  it('offers nothing for nothing', () => {
    expect(nearestPages(files, '', 5)).toEqual([]);
    expect(nearestPages(files, 'zzzzqqqq', 5)).toEqual([]);
  });
});

describe('recentChanges', () => {
  it('reads the log back as data, newest first, with the page each entry is about', () => {
    const changes = recentChanges(files, 50);
    expect(changes.length).toBeGreaterThan(8);
    expect(changes[0]).toEqual({ date: '2026-09-27', action: 'replaced', title: 'Deploys cause checkout latency', path: 'lessons/Deploys cause checkout latency.md' });
    expect(changes.map((c) => c.action)).toEqual(expect.arrayContaining(['learned', 'refined', 'supported again', 'reviewed', 'evidence withdrawn', 'added by a person']));
    expect([...changes.map((c) => c.date)].sort().reverse()).toEqual(changes.map((c) => c.date));
    for (const change of changes) expect(files.some((f) => f.path === change.path)).toBe(true);
  });

  it('honours the limit', () => {
    expect(recentChanges(files, 3)).toHaveLength(3);
    expect(recentChanges(files, 0)).toEqual([]);
  });
});
