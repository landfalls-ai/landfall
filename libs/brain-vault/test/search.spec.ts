// search.spec.ts: searchVault ranks a title match above a match in the text
// and returns a snippet (contracts/vault.md section 2).
import { renderVault, searchVault } from '../src';
import { sampleInput } from './fixture';

const files = renderVault(sampleInput(), { ids: 'omit' });

describe('searchVault', () => {
  it('ranks a page whose title matches above pages that only mention the word', () => {
    const results = searchVault(files, 'stampede', 10);
    expect(results[0].path).toBe('lessons/Cache stampede follows a cold deploy.md');
    const titled = results.filter((r) => r.title.toLowerCase().includes('stampede'));
    const untitled = results.filter((r) => !r.title.toLowerCase().includes('stampede'));
    expect(untitled.length).toBeGreaterThan(0);
    expect(results.indexOf(untitled[0])).toBeGreaterThan(results.indexOf(titled[titled.length - 1]));
  });

  it('returns path, title, kind, summary and a snippet around the match', () => {
    const [first] = searchVault(files, 'hit rate', 5);
    expect(Object.keys(first).sort()).toEqual(['kind', 'path', 'snippet', 'summary', 'title']);
    const cache = searchVault(files, 'session-cache', 20).find((r) => r.path === 'resources/session-cache.md');
    expect(cache?.kind).toBe('resource');
    expect(cache?.snippet.toLowerCase()).toContain('session');
    for (const result of searchVault(files, 'checkout', 20)) {
      expect(result.snippet.length).toBeLessThanOrEqual(210);
      expect(result.snippet).not.toContain('\n');
      expect(result.snippet).not.toContain('[[');
      expect(result.snippet).not.toContain('landfall_url');
    }
  });

  it('finds a resource page first when its title is searched', () => {
    expect(searchVault(files, 'Checkout API', 3)[0].path).toBe('resources/checkout-api.md');
    expect(searchVault(files, 'stripe', 3)[0].path).toBe('resources/stripe.md');
  });

  it('honours the limit and answers nothing for nothing', () => {
    expect(searchVault(files, 'checkout', 2)).toHaveLength(2);
    expect(searchVault(files, '', 5)).toEqual([]);
    expect(searchVault(files, '   ', 5)).toEqual([]);
    expect(searchVault(files, 'zzzzqqqq', 5)).toEqual([]);
    expect(searchVault(files, 'checkout', 0)).toEqual([]);
  });

  it('searches Markdown pages only', () => {
    for (const result of searchVault(files, 'resources', 50)) expect(result.path.endsWith('.md')).toBe(true);
  });

  it('is deterministic', () => {
    expect(searchVault(files, 'cache deploy', 10)).toEqual(searchVault(files, 'cache deploy', 10));
  });
  it('does not show a block id that closes a line in a snippet', () => {
    const hits = searchVault(files, 'external dependency', 10);
    expect(hits.length).toBeGreaterThan(0);
    for (const hit of hits) expect(hit.snippet).not.toContain('^summary');
  });
});
