// names.spec.ts: file names are valid on Windows, macOS and Linux, unique on
// a file system that ignores case, and stable (contracts/vault.md, FR-006).
import { assignNames, MAX_NAME_BYTES, MAX_NAME_CHARS, sanitizeFileName } from '../src/names';

// eslint-disable-next-line no-control-regex
const FORBIDDEN = /[*"\\/<>:|?#^[\]`\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/;
const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i;

function expectSafe(name: string): void {
  expect(name.length).toBeGreaterThan(0);
  expect(Array.from(name).length).toBeLessThanOrEqual(MAX_NAME_CHARS);
  expect(Buffer.byteLength(name, 'utf8')).toBeLessThanOrEqual(MAX_NAME_BYTES);
  // Cut between code points: the name survives a round trip through UTF-8.
  expect(Buffer.from(name, 'utf8').toString('utf8')).toBe(name);
  expect(name).not.toMatch(/\.md$/i);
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
  'the `pool` limit',
  '`',
  '\u6f22'.repeat(200),
  `${'\u6f22'.repeat(66)}\u{1F600}`,
  '\u{1F468}\u200d\u{1F469}\u200d\u{1F467}'.repeat(40),
  '\u202egnp.exe\u202c invoice',
  'zero\u200bwidth\ufeff and \u2066isolates\u2069',
  'notes.md',
  'Runbook.MD',
  'twice.md.md',
  '.md',
  `${'x'.repeat(117)}.md and more`,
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
    expect(Array.from(sanitizeFileName('\u00e9'.repeat(300)))).toHaveLength(100);
  });

  it('cuts at 200 UTF-8 bytes, between code points, so a name fits the 255 bytes a file system allows', () => {
    // 200 CJK characters are 600 bytes; 120 of them would still be 360.
    const cjk = sanitizeFileName('\u6f22'.repeat(200));
    expect(cjk).toBe('\u6f22'.repeat(66));
    expect(Buffer.byteLength(cjk, 'utf8')).toBe(198);
    const emoji = sanitizeFileName('\u{1F600}'.repeat(200));
    expect(emoji).toBe('\u{1F600}'.repeat(50));
    expect(Buffer.byteLength(emoji, 'utf8')).toBe(200);
    // A four-byte character that would straddle the limit is left out whole.
    const straddle = sanitizeFileName(`${'\u6f22'.repeat(66)}\u{1F600}`);
    expect(straddle).toBe('\u6f22'.repeat(66));
    for (const name of [cjk, emoji, straddle]) expect(Buffer.byteLength(`${name} (12).md`, 'utf8')).toBeLessThanOrEqual(255);
  });

  it('turns a backtick into a space: one in a name would hide every link to the page from the link reader', () => {
    expect(sanitizeFileName('the `pool` limit')).toBe('the pool limit');
    expect(sanitizeFileName('`')).toBe('Untitled');
  });

  it('removes characters nobody can see: direction marks and zero-width characters', () => {
    expect(sanitizeFileName('\u202egnp.exe\u202c invoice')).toBe('gnp.exe invoice');
    expect(sanitizeFileName('zero\u200bwidth\ufeff and \u2066isolates\u2069')).toBe('zerowidth and isolates');
    expect(sanitizeFileName('\u200e\u200f\u202a\u202b\u202c\u202d\u2067\u2068')).toBe('Untitled');
  });

  it('drops a trailing .md, so the extension is not written twice', () => {
    expect(sanitizeFileName('notes.md')).toBe('notes');
    expect(sanitizeFileName('Runbook.MD')).toBe('Runbook');
    expect(sanitizeFileName('twice.md.md')).toBe('twice');
    expect(sanitizeFileName('.md')).toBe('md');
    expect(sanitizeFileName('readme.md.txt')).toBe('readme.md.txt');
    expect(sanitizeFileName(`${'x'.repeat(117)}.md and more`)).toBe('x'.repeat(117));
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

  it('keeps a collision suffix inside the byte limit', () => {
    const names = assignNames(['a', 'b', 'c'].map((id) => ({ id, text: '\u6f22'.repeat(200), createdAt: id })));
    expect(names.get('a')).toBe('\u6f22'.repeat(66));
    expect(names.get('b')).toBe(`${'\u6f22'.repeat(65)} (2)`);
    for (const name of names.values()) {
      expect(Buffer.byteLength(name, 'utf8')).toBeLessThanOrEqual(MAX_NAME_BYTES);
      expect(Buffer.byteLength(`${name}.md`, 'utf8')).toBeLessThanOrEqual(255);
    }
    expect(new Set(names.values()).size).toBe(3);
  });

  it('keeps hostile and overlong duplicates safe and unique', () => {
    const requests = [...HOSTILE, ...HOSTILE, 'x'.repeat(300), 'x'.repeat(300)].map((text, i) => ({ id: `id-${String(i).padStart(3, '0')}`, text, createdAt: null }));
    const names = [...assignNames(requests).values()];
    expect(names).toHaveLength(requests.length);
    expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(requests.length);
    for (const name of names) expectSafe(name);
  });
  it('writes typographic punctuation in plain ASCII, so an English title gives an ASCII name', () => {
    // The first production export: Apple's unzip refused "... 09 23\u201309 31 UTC ... an\u2026.md".
    const name = sanitizeFileName('Crash loop confirmed from 09:23\u201309:31 UTC: web-edge-origin-1 an\u2026');
    expect(name).toBe('Crash loop confirmed from 09 23-09 31 UTC web-edge-origin-1 an');
    // eslint-disable-next-line no-control-regex
    expect(name).toMatch(/^[\x00-\x7f]+$/);
    expect(sanitizeFileName('The team\u2019s \u201cquick\u201d fix \u2014 reverted')).toBe("The team's 'quick' fix - reverted");
    // A title in another script keeps its letters.
    expect(sanitizeFileName('\u05ea\u05e7\u05dc\u05d4 \u2013 \u05e9\u05d9\u05e8\u05d5\u05ea')).toBe('\u05ea\u05e7\u05dc\u05d4 - \u05e9\u05d9\u05e8\u05d5\u05ea');
  });
});
