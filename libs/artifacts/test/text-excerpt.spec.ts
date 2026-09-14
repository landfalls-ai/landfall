import {
  ARTIFACT_EXCERPT_MAX_CHARS,
  excerptWindow,
  extractTextExcerpt,
  isTextIndexable,
} from '../src/text-excerpt';

const utf8 = (s: string) => new TextEncoder().encode(s);

describe('extractTextExcerpt — the searchable words of a shared file', () => {
  it('keeps the prose of a markdown summary, flattened to one line', () => {
    const md = '# Cache stampede\n\nThe **origin** fell over at 09:12.\n\n- key: sessions\n';
    expect(extractTextExcerpt(utf8(md), 'text/markdown')).toBe(
      '# Cache stampede The **origin** fell over at 09:12. - key: sessions',
    );
  });

  it('indexes plain text, csv and json; never html, pdf or images', () => {
    for (const t of [
      'text/plain',
      'text/markdown; charset=utf-8',
      'text/csv',
      'application/json',
    ]) {
      expect(isTextIndexable(t)).toBe(true);
    }
    for (const t of ['text/html', 'application/pdf', 'image/png']) {
      expect(isTextIndexable(t)).toBe(false);
      expect(extractTextExcerpt(utf8('<b>hi</b>'), t)).toBeUndefined();
    }
  });

  it('yields nothing for empty bytes or bytes that are not UTF-8', () => {
    expect(extractTextExcerpt(new Uint8Array(0), 'text/plain')).toBeUndefined();
    expect(extractTextExcerpt(new Uint8Array([0xff, 0xfe, 0xc3]), 'text/plain')).toBeUndefined();
    expect(extractTextExcerpt(utf8('   \n\t '), 'text/plain')).toBeUndefined();
  });

  it('caps the excerpt at the limit and cuts on a word boundary', () => {
    const word = 'stampede ';
    const long = word.repeat(1000);
    const out = extractTextExcerpt(utf8(long), 'text/plain')!;
    expect(out.length).toBeLessThanOrEqual(ARTIFACT_EXCERPT_MAX_CHARS);
    expect(out.endsWith('stampede')).toBe(true);
  });

  it('drops NUL bytes rather than carrying them into the timeline', () => {
    expect(extractTextExcerpt(utf8('a\0b'), 'text/plain')).toBe('ab');
  });
});

describe('excerptWindow — a snippet around the hit', () => {
  const text = `${'x'.repeat(300)} the ORIGIN rollback at 09:12 ${'y'.repeat(300)}`;

  it('centres on the first case-insensitive occurrence and marks both cuts', () => {
    const w = excerptWindow(text, 'origin rollback');
    expect(w).toContain('ORIGIN rollback');
    expect(w.startsWith('…')).toBe(true);
    expect(w.endsWith('…')).toBe(true);
    expect(w.length).toBeLessThanOrEqual(162);
  });

  it('falls back to the head of the text when the needle is absent', () => {
    expect(excerptWindow('short text', 'nope')).toBe('short text');
    expect(excerptWindow(text, 'nope').startsWith('xxxx')).toBe(true);
  });
});
