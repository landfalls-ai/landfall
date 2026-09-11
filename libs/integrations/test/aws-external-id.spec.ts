// aws-external-id.spec.ts — 604-aws-iam-onboarding (Story 1 / issue #605, T005).
import { generateExternalId } from '../src';

describe('generateExternalId (FR-001/FR-002)', () => {
  it('produces 256 bits of entropy (32 raw bytes) base64url-encoded', () => {
    const value = generateExternalId();
    // base64url of 32 bytes is 43 chars with no trailing '=' padding.
    expect(value).toHaveLength(43);
    expect(value).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(Buffer.from(value, 'base64url')).toHaveLength(32);
  });

  it('never uses standard base64 characters ("+", "/", "=") — safe to embed in JSON with no escaping', () => {
    for (let i = 0; i < 50; i++) {
      expect(generateExternalId()).not.toMatch(/[+/=]/);
    }
  });

  it('is unique across calls — no two connections ever share a value (FR-002)', () => {
    const values = new Set(Array.from({ length: 200 }, () => generateExternalId()));
    expect(values.size).toBe(200);
  });
});
