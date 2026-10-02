// names.spec.ts: file names are valid on Windows, macOS and Linux, unique on
// a file system that ignores case, and stable (contracts/vault.md, FR-006).
import { assignNames, MAX_NAME_CHARS, sanitizeFileName } from '../src/names';

// eslint-disable-next-line no-control-regex
const FORBIDDEN = /[*"\\/<>:|?#^[\]\u0000-\u001f\u007f]/;
const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i;

function expectSafe(name: string): void {
  expect(name.length).toBeGreaterThan(0);
  expect(Array.from(name).length).toBeLessThanOrEqual(MAX_NAME_CHARS);
  expect(name).not.toMatch(FORBIDDEN);
  expect(name).not.toMatch(/[. ]$/);
  expect(name).not.toMatch(/^[. ]/);
  expect(name).not.toMatch(/\s{2,}/);
  expect(name).not.toMatch(RESERVED);
  expect(name).not.toContain('%%');
}

const HOSTILE = [
  'a/b\\c',
  'what: is this?',
  'pipes | and <angles> and "quotes"',
  'star * hash # caret ^ [brackets]',
  'trailing dots...',
  '   spaced   out   ',
  '...leading dots',
  'x'.repeat(300),
  '',
  '   ',
  '///',
  'CON',
  'nul.txt',
  'Lpt1',
  'tab\there\nand a newline',
  'comment %% marker %%%',
  'emoji \u{1F600} title',
  `${'\u{1F600}'.repeat(200)}`,
  '[[lessons/Other]]',
  '..',
  '.',
];

describe('sanitizeFileName', () => {
  it.each(HOSTILE)('makes a safe name from %j', (title) => {
    expectSafe(sanitizeFileName(title));
  });

  it('follows the contract: forbidden characters become a space, runs collapse, ends are trimmed', () => {
    expect(sanitizeFileName('a/b\\c')).toBe('a b c');
    expect(sanitizeFileName('what: is this?')).toBe('what is this');
    expect(sanitizeFileName('star * hash # caret ^ [brackets]')).toBe('star hash caret brackets');
    expect(sanitizeFileName('trailing dots...')).toBe('trailing dots');
    expect(sanitizeFileName('Acme 3 Checkout errors')).toBe('Acme 3 Checkout errors');
  });

  it('cuts at 120 characters', () => {
    expect(sanitizeFileName('x'.repeat(300))).toBe('x'.repeat(120));
    expect(Array.from(sanitizeFileName('\u{1F600}'.repeat(200)))).toHaveLength(120);
  });

  it('names an empty title rather than returning nothing', () => {
    expect(sanitizeFileName('')).toBe('Untitled');
    expect(sanitizeFileName('???')).toBe('Untitled');
  });

  it('is stable: the same title always gives the same name', () => {
    for (const title of HOSTILE) expect(sanitizeFileName(title)).toBe(sanitizeFileName(title));
  });
});

describe('assignNames', () => {
  it('gives duplicates (2), (3) with the oldest keeping the plain name', () => {
    const names = assignNames([
      { id: 'c', text: 'Same title', createdAt: '2026-03-01T00:00:00.000Z' },
      { id: 'a', text: 'Same title', createdAt: '2026-01-01T00:00:00.000Z' },
      { id: 'b', text: 'Same title', createdAt: '2026-02-01T00:00:00.000Z' },
    ]);
    expect(names.get('a')).toBe('Same title');
    expect(names.get('b')).toBe('Same title (2)');
    expect(names.get('c')).toBe('Same title (3)');
  });

  it('does not depend on the order the items arrive in', () => {
    const items = [
      { id: 'a', text: 'T', createdAt: '2026-01-01T00:00:00.000Z' },
      { id: 'b', text: 'T', createdAt: '2026-02-01T00:00:00.000Z' },
      { id: 'c', text: 't', createdAt: '2026-03-01T00:00:00.000Z' },
    ];
    const forward = assignNames(items);
    const backward = assignNames([...items].reverse());
    expect([...forward].sort()).toEqual([...backward].sort());
  });

  it('treats names that differ only by case as a collision', () => {
    const names = assignNames([
      { id: 'a', text: 'Cache', createdAt: '2026-01-01T00:00:00.000Z' },
      { id: 'b', text: 'cache', createdAt: '2026-02-01T00:00:00.000Z' },
    ]);
    expect(names.get('a')).toBe('Cache');
    expect(names.get('b')).toBe('cache (2)');
  });

  it('never hands out a name twice, even when a title already ends in (2)', () => {
    const names = assignNames([
      { id: 'a', text: 'A', createdAt: '1' },
      { id: 'b', text: 'A (2)', createdAt: '2' },
      { id: 'c', text: 'A', createdAt: '3' },
      { id: 'd', text: 'A', createdAt: '4' },
    ]);
    const all = [...names.values()].map((n) => n.toLowerCase());
    expect(new Set(all).size).toBe(4);
  });

  it('keeps hostile and overlong duplicates safe and unique', () => {
    const requests = [...HOSTILE, ...HOSTILE, 'x'.repeat(300), 'x'.repeat(300)].map((text, i) => ({ id: `id-${String(i).padStart(3, '0')}`, text, createdAt: null }));
    const names = [...assignNames(requests).values()];
    expect(names).toHaveLength(requests.length);
    expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(requests.length);
    for (const name of names) expectSafe(name);
  });
});
