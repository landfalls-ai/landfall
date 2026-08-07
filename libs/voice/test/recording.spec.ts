// recording.spec.ts — feature 051: the pure audio-recording model. Every
// allow-list entry + a representative refusal, every policy code, the key
// layout (incl. a crafted `..`-bearing id), retention clamping at both bounds
// and for NULL, expiry arithmetic across a DST boundary, descendOnly in both
// directions and when equal, isExpired at the exact boundary. Injected clock,
// zero I/O (SC-004, SC-008, SC-009).
import {
  AUDIO_CONTENT_TYPES,
  checkAudioChunkPolicy,
  computeExpiresAt,
  descendOnly,
  effectiveRetentionDays,
  extForAudioType,
  isExpired,
  RETENTION_DEFAULTS,
  recordingObjectKey,
} from '../src';

describe('extForAudioType / AUDIO_CONTENT_TYPES (deny-by-default)', () => {
  it('maps every allow-listed type to its extension', () => {
    for (const [ct, ext] of Object.entries(AUDIO_CONTENT_TYPES)) {
      expect(extForAudioType(ct)).toBe(ext);
    }
  });

  it('strips a codec parameter before matching', () => {
    expect(extForAudioType('audio/webm;codecs=opus')).toBe('.webm');
  });

  it('returns null (no .bin fallback) for anything off the list', () => {
    expect(extForAudioType('audio/flac')).toBeNull();
    expect(extForAudioType('application/octet-stream')).toBeNull();
    expect(extForAudioType('')).toBeNull();
    expect(extForAudioType(undefined)).toBeNull();
  });
});

describe('checkAudioChunkPolicy', () => {
  const caps = { maxChunkBytes: 1000, maxRecordingBytes: 5000, currentTotalBytes: 0 };

  it('accepts a well-formed first chunk', () => {
    expect(checkAudioChunkPolicy({ contentType: 'audio/webm', size: 500 }, caps)).toEqual({ ok: true });
  });

  it('empty: zero or non-finite size', () => {
    expect(checkAudioChunkPolicy({ contentType: 'audio/webm', size: 0 }, caps)).toMatchObject({ ok: false, code: 'empty' });
    expect(checkAudioChunkPolicy({ contentType: 'audio/webm', size: Number.NaN }, caps)).toMatchObject({ ok: false, code: 'empty' });
    expect(checkAudioChunkPolicy({ contentType: 'audio/webm', size: -5 }, caps)).toMatchObject({ ok: false, code: 'empty' });
  });

  it('unsupported_type: off the allow-list', () => {
    expect(checkAudioChunkPolicy({ contentType: 'audio/flac', size: 10 }, caps)).toMatchObject({ ok: false, code: 'unsupported_type' });
  });

  it('type_mismatch: differs from the type fixed by the first chunk', () => {
    expect(
      checkAudioChunkPolicy({ contentType: 'audio/ogg', size: 10, existingContentType: 'audio/webm' }, caps),
    ).toMatchObject({ ok: false, code: 'type_mismatch' });
    // same type as fixed — fine
    expect(
      checkAudioChunkPolicy({ contentType: 'audio/webm', size: 10, existingContentType: 'audio/webm' }, caps),
    ).toEqual({ ok: true });
  });

  it('chunk_too_large: exceeds the per-chunk cap, refused not truncated', () => {
    expect(checkAudioChunkPolicy({ contentType: 'audio/webm', size: 1001 }, caps)).toMatchObject({ ok: false, code: 'chunk_too_large' });
    expect(checkAudioChunkPolicy({ contentType: 'audio/webm', size: 1000 }, caps)).toEqual({ ok: true }); // exact boundary is OK
  });

  it('recording_too_large: would push the recording past its total cap', () => {
    const nearFull = { ...caps, currentTotalBytes: 4600 };
    expect(checkAudioChunkPolicy({ contentType: 'audio/webm', size: 500 }, nearFull)).toMatchObject({ ok: false, code: 'recording_too_large' });
    expect(checkAudioChunkPolicy({ contentType: 'audio/webm', size: 400 }, nearFull)).toEqual({ ok: true }); // exact boundary is OK
  });
});

describe('recordingObjectKey', () => {
  it('lays out tenant/incident/recording/seq with the extension', () => {
    expect(recordingObjectKey('t1', 'i1', 'r1', 0, '.webm')).toBe('tenants/t1/incidents/i1/recordings/r1/000000.webm');
    expect(recordingObjectKey('t1', 'i1', 'r1', 41, 'webm')).toBe('tenants/t1/incidents/i1/recordings/r1/000041.webm'); // dot optional
  });

  it('zero-pads to 6 digits so lexicographic order equals numeric order', () => {
    expect(recordingObjectKey('t', 'i', 'r', 999999, '.webm')).toBe('tenants/t/incidents/i/recordings/r/999999.webm');
    expect(recordingObjectKey('t', 'i', 'r', 5, '.webm')).toBe('tenants/t/incidents/i/recordings/r/000005.webm');
  });

  it('sanitizes a crafted `..`-bearing id — no path traversal', () => {
    const key = recordingObjectKey('../../etc', 'i1', '../secrets', 0, '.webm');
    expect(key).not.toContain('..');
    expect(key).not.toContain('/../');
    expect(key).toBe('tenants/______etc/incidents/i1/recordings/___secrets/000000.webm');
  });
});

describe('effectiveRetentionDays', () => {
  const limits = RETENTION_DEFAULTS;

  it('NULL/undefined ⇒ the platform default', () => {
    expect(effectiveRetentionDays(null, limits)).toBe(30);
    expect(effectiveRetentionDays(undefined, limits)).toBe(30);
  });

  it('clamps at both bounds — no out-of-range or absent value (SC-008)', () => {
    expect(effectiveRetentionDays(0, limits)).toBe(1);
    expect(effectiveRetentionDays(-10, limits)).toBe(1);
    expect(effectiveRetentionDays(3650, limits)).toBe(90);
    expect(effectiveRetentionDays(90, limits)).toBe(90);
    expect(effectiveRetentionDays(1, limits)).toBe(1);
  });

  it('passes an in-range value through unchanged (truncated to an integer)', () => {
    expect(effectiveRetentionDays(7, limits)).toBe(7);
    expect(effectiveRetentionDays(7.9, limits)).toBe(7);
  });
});

describe('computeExpiresAt (start-anchored)', () => {
  it('adds N days to the start time', () => {
    expect(computeExpiresAt('2026-08-03T10:14:03.000Z', 30)).toBe('2026-09-02T10:14:03.000Z');
  });

  it('is correct across a DST boundary (UTC arithmetic — DST-agnostic by construction)', () => {
    // US DST ended 2026-11-01; a 7-day window spanning it must still be exactly 7*24h later in UTC.
    const start = '2026-10-29T12:00:00.000Z';
    const expiry = computeExpiresAt(start, 7);
    expect(Date.parse(expiry) - Date.parse(start)).toBe(7 * 24 * 60 * 60 * 1000);
    expect(expiry).toBe('2026-11-05T12:00:00.000Z');
  });
});

describe('descendOnly (FR-024 monotone rule)', () => {
  it('returns the earlier candidate when it moves earlier', () => {
    expect(descendOnly('2026-09-02T00:00:00.000Z', '2026-08-10T00:00:00.000Z')).toBe('2026-08-10T00:00:00.000Z');
  });

  it('keeps the current value when the candidate would move it later', () => {
    expect(descendOnly('2026-08-10T00:00:00.000Z', '2026-09-02T00:00:00.000Z')).toBe('2026-08-10T00:00:00.000Z');
  });

  it('is a no-op when the two are equal', () => {
    expect(descendOnly('2026-08-10T00:00:00.000Z', '2026-08-10T00:00:00.000Z')).toBe('2026-08-10T00:00:00.000Z');
  });
});

describe('isExpired', () => {
  it('is true exactly at the boundary (<=) and false one ms before', () => {
    expect(isExpired('2026-08-10T00:00:00.000Z', '2026-08-10T00:00:00.000Z')).toBe(true);
    expect(isExpired('2026-08-10T00:00:00.000Z', '2026-08-10T00:00:00.001Z')).toBe(true);
    expect(isExpired('2026-08-10T00:00:00.000Z', '2026-08-09T23:59:59.999Z')).toBe(false);
  });
});
