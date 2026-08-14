// policy.spec.ts — gate tests for the server-enforced upload policy (US3,
// FR-005/SC-003) and the safe-render classification (US2, FR-004).
import {
  ALLOWED_TYPES,
  MAX_ARTIFACT_BYTES,
  checkUploadPolicy,
  classifySafeRenderMode,
} from '../src';

describe('checkUploadPolicy — limits & allow-list (US3)', () => {
  it('accepts an allow-listed type within the size cap', () => {
    expect(checkUploadPolicy({ contentType: 'text/html', size: 1024 })).toEqual({ ok: true });
    expect(checkUploadPolicy({ contentType: 'image/png', size: MAX_ARTIFACT_BYTES })).toEqual({ ok: true });
  });

  it('normalizes a content type with charset parameters', () => {
    expect(checkUploadPolicy({ contentType: 'text/html; charset=utf-8', size: 10 })).toEqual({ ok: true });
    expect(checkUploadPolicy({ contentType: 'TEXT/HTML', size: 10 })).toEqual({ ok: true });
  });

  it('rejects an oversized artifact with a clear reason (too_large)', () => {
    const r = checkUploadPolicy({ contentType: 'text/html', size: MAX_ARTIFACT_BYTES + 1 });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe('too_large');
      expect(r.reason).toMatch(/exceeds .*MiB/);
    }
  });

  it('rejects a zero-byte / empty artifact (empty)', () => {
    const zero = checkUploadPolicy({ contentType: 'text/html', size: 0 });
    expect(zero.ok).toBe(false);
    if (!zero.ok) expect(zero.code).toBe('empty');
    const nan = checkUploadPolicy({ contentType: 'text/html', size: Number.NaN });
    expect(nan.ok).toBe(false);
  });

  it('rejects a disallowed type deny-by-default (unsupported_type)', () => {
    for (const ct of ['application/x-msdownload', 'image/svg+xml', 'application/octet-stream', '']) {
      const r = checkUploadPolicy({ contentType: ct, size: 10 });
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.code).toBe('unsupported_type');
        expect(r.reason).toContain('not allowed');
      }
    }
  });

  it('SVG is excluded from the allow-list (smaller attack surface, v1)', () => {
    expect(ALLOWED_TYPES.has('image/svg+xml')).toBe(false);
  });
});

describe('classifySafeRenderMode — render mode (US2)', () => {
  it('maps HTML and SVG to the locked-down sandboxed iframe', () => {
    expect(classifySafeRenderMode('text/html')).toBe('sandboxed-iframe');
    expect(classifySafeRenderMode('text/html; charset=utf-8')).toBe('sandboxed-iframe');
    expect(classifySafeRenderMode('image/svg+xml')).toBe('sandboxed-iframe');
  });

  it('maps images and PDF to inline', () => {
    for (const ct of ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf']) {
      expect(classifySafeRenderMode(ct)).toBe('inline');
    }
  });

  it('maps text/csv/json to escaped text', () => {
    for (const ct of ['text/plain', 'text/csv', 'application/json']) {
      expect(classifySafeRenderMode(ct)).toBe('text');
    }
  });

  it('maps markdown to the dedicated markdown render mode (feature 115) — not escaped text', () => {
    expect(classifySafeRenderMode('text/markdown')).toBe('markdown');
  });

  it('maps anything unknown to download (never rendered)', () => {
    expect(classifySafeRenderMode('application/x-msdownload')).toBe('download');
    expect(classifySafeRenderMode('')).toBe('download');
  });
});
