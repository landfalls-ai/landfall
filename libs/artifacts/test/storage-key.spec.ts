// storage-key.spec.ts — gate tests for content addressing + object-key layout
// (US1/FR-006, D3): stable hash for identical bytes, tenant+incident prefixing,
// and an extension derived from the VALIDATED content type — never the client
// filename (no path traversal).
import { contentAddress, extForContentType, objectKey } from '../src';

describe('contentAddress', () => {
  it('is stable + identical for identical bytes', () => {
    const a = contentAddress(Buffer.from('<html>hi</html>'));
    const b = contentAddress(Buffer.from('<html>hi</html>'));
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it('differs for different bytes', () => {
    expect(contentAddress(Buffer.from('a'))).not.toBe(contentAddress(Buffer.from('b')));
  });
});

describe('extForContentType', () => {
  it('derives the extension from the content type, not a filename', () => {
    expect(extForContentType('text/html')).toBe('.html');
    expect(extForContentType('image/png')).toBe('.png');
    expect(extForContentType('application/pdf')).toBe('.pdf');
    expect(extForContentType('text/html; charset=utf-8')).toBe('.html');
  });

  it('falls back to .bin for an unknown type', () => {
    expect(extForContentType('application/x-weird')).toBe('.bin');
  });
});

describe('objectKey', () => {
  it('is prefixed by tenant + incident (isolation baked into the key)', () => {
    const key = objectKey('t_acme', 'inc_123', 'a'.repeat(64), '.html');
    expect(key).toBe(`tenants/t_acme/incidents/inc_123/artifacts/${'a'.repeat(64)}.html`);
  });

  it('is a pure function of (tenant, incident, sha, ext) — no client input', () => {
    const sha = contentAddress(Buffer.from('same bytes'));
    const k1 = objectKey('t1', 'i1', sha, extForContentType('text/html'));
    const k2 = objectKey('t1', 'i1', sha, extForContentType('text/html'));
    expect(k1).toBe(k2);
    // a different tenant/incident produces a different key (no cross-scope collision)
    expect(objectKey('t2', 'i1', sha, '.html')).not.toBe(k1);
    expect(objectKey('t1', 'i2', sha, '.html')).not.toBe(k1);
  });

  it('neutralizes any path-traversal characters in the components', () => {
    const key = objectKey('../evil', 'inc/../../x', 'sha', '.html');
    expect(key).not.toContain('..');
    expect(key.startsWith('tenants/')).toBe(true);
    // exactly the 4 fixed structural separators — no extra path depth smuggled in
    expect(key.split('/')).toHaveLength(6);
  });
});
