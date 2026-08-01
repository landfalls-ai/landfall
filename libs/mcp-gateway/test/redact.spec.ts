// redact.spec.ts — the identity guardrail and the credential guardrail
// (feature 042, T014/T015; SC-013, SC-014).
import {
  RedactionViolation,
  assertNoRawIdentifiers,
  redact,
  serializeToolResult,
} from '../src/redact';

describe('key-shaped redaction', () => {
  it('drops secret-shaped keys wherever they appear', () => {
    const out = redact({
      incident: 'Acme 42',
      accessToken: 'abc',
      nested: { refreshToken: 'x', clientSecret: 'y', apiKey: 'z', ok: 1 },
      list: [{ authorization: 'Bearer x', keep: true }],
    }) as Record<string, unknown>;
    expect(out).toEqual({
      incident: 'Acme 42',
      nested: { ok: 1 },
      list: [{ keep: true }],
    });
  });

  it('drops raw-identifier keys, INCLUDING incidentId (research D16.1 — 030 exempted it)', () => {
    const out = redact({
      incident: 'Acme 42',
      incidentId: 'x',
      tenantId: 'y',
      userId: 'z',
      humanActorId: 'a',
      grantId: 'b',
      who: 'Dana Okafor',
    }) as Record<string, unknown>;
    expect(out).toEqual({ incident: 'Acme 42', who: 'Dana Okafor' });
  });

  it('is pure and total — same input, same output; primitives pass through', () => {
    const input = { a: [1, 'two', null, true], b: { c: 'd' } };
    expect(redact(input)).toEqual(redact(input));
    expect(redact('scalar')).toBe('scalar');
    expect(redact(null)).toBeNull();
  });
});

describe('value-shaped assertion — the layer feature 030 did not have', () => {
  it('FAILS a serialized result containing a UUID-shaped string, whatever the key is called', () => {
    expect(() =>
      assertNoRawIdentifiers(JSON.stringify({ note: '0190b3e1-2c4d-7a8b-9c0d-1e2f3a4b5c6d' })),
    ).toThrow(RedactionViolation);
    expect(() =>
      serializeToolResult({ harmlessLookingField: '0190B3E1-2C4D-7A8B-9C0D-1E2F3A4B5C6D' }),
    ).toThrow(RedactionViolation);
  });

  it('FAILS a serialized result containing a JWT', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    expect(() => assertNoRawIdentifiers(JSON.stringify({ text: jwt }))).toThrow(RedactionViolation);
  });

  it('FAILS a serialized result containing an opaque connector refresh token', () => {
    expect(() =>
      assertNoRawIdentifiers(JSON.stringify({ t: 'lf_mcp_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789' })),
    ).toThrow(RedactionViolation);
    // 64 hex characters is the shape of a SHA-256 digest — refused.
    expect(() => assertNoRawIdentifiers(JSON.stringify({ t: 'ab12'.repeat(16) }))).toThrow(
      RedactionViolation,
    );
    // Ordinary long prose is not token-shaped and must pass.
    expect(() =>
      assertNoRawIdentifiers(JSON.stringify({ t: 'the quick brown fox '.repeat(8) })),
    ).not.toThrow();
  });

  it('carries no sample of the offending value in its message (FR-014)', () => {
    const secret = '0190b3e1-2c4d-7a8b-9c0d-1e2f3a4b5c6d';
    try {
      assertNoRawIdentifiers(JSON.stringify({ x: secret }));
      throw new Error('expected a violation');
    } catch (e) {
      expect((e as Error).message).not.toContain(secret);
      expect((e as Error).message).toContain('UUID-shaped string');
    }
  });

  it('PASSES a clean manager-shaped result', () => {
    expect(() =>
      serializeToolResult({
        incident: 'Acme 42',
        severity: { value: 'sev-1', confidence: 'established', basis: 'recorded-fact' },
        ownership: { engaged: [{ name: 'Dana Okafor', role: 'member', doing: 'checking the CDN' }] },
        stakeholderUpdate: 'We are investigating an issue reported at 14:02 UTC.',
      }),
    ).not.toThrow();
  });
});
