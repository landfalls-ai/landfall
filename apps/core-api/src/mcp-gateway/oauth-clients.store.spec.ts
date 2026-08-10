// oauth-clients.store.spec.ts — the registration sweep predicate and the
// resource-URL parser (feature 042, T022a, T054).
import { isSweepableClient } from './oauth-clients.store';
import { buildResourceUrl, parseResourceUrl } from './oauth-provider';

const NOW = new Date('2026-08-01T12:00:00.000Z');
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000);
const ahead = (days: number) => new Date(NOW.getTime() + days * 86_400_000);

describe('isSweepableClient — never sweep a client in active use', () => {
  it('sweeps a registration that expired and was NEVER used', () => {
    expect(isSweepableClient({ lastUsedAt: null, expiresAt: ago(1) }, NOW)).toBe(true);
  });

  it('does NOT sweep a registration that has been used, however old it is', () => {
    // The important case: a manager's working connection must not vanish
    // silently because its registration record aged out.
    expect(isSweepableClient({ lastUsedAt: ago(400), expiresAt: ago(365) }, NOW)).toBe(false);
  });

  it('does NOT sweep an unused registration that has not expired yet', () => {
    expect(isSweepableClient({ lastUsedAt: null, expiresAt: ahead(10) }, NOW)).toBe(false);
  });
});

describe('parseResourceUrl — pinning a credential to an organization', () => {
  const BASE = 'https://api-dev.landfalls.ai';

  it('parses the organization-wide resource', () => {
    expect(parseResourceUrl(`${BASE}/o/acme/mcp`, BASE)).toEqual({ slug: 'acme' });
  });

  it('parses an incident-scoped resource', () => {
    expect(parseResourceUrl(`${BASE}/o/acme/i/42/mcp`, BASE)).toEqual({
      slug: 'acme',
      incidentNumber: 42,
    });
  });

  // Feature 086: `{base}/mcp` — the GLOBAL, organization-agnostic resource —
  // used to be in the "malformed" list below. It is now a deliberately
  // recognized third form (no slug at all); see oauth-provider.spec.ts for
  // its full round-trip coverage. Re-locked here, consciously, not silently.
  it('parses the GLOBAL resource — no slug (feature 086)', () => {
    expect(parseResourceUrl(`${BASE}/mcp`, BASE)).toEqual({});
  });

  it('REFUSES a resource on another host — a crafted resource must not point elsewhere', () => {
    expect(parseResourceUrl('https://evil.example/o/acme/mcp', BASE)).toBeNull();
    expect(parseResourceUrl('https://api-dev.landfalls.ai.evil.example/o/acme/mcp', BASE)).toBeNull();
  });

  it.each([
    `${BASE}/o/acme`,
    `${BASE}/o/acme/i/mcp`,
    `${BASE}/o/acme/i/0/mcp`,
    `${BASE}/o/acme/i/-1/mcp`,
    `${BASE}/o/acme/i/abc/mcp`,
    'not-a-url',
    '',
  ])('REFUSES the malformed resource %p', (resource) => {
    expect(parseResourceUrl(resource, BASE)).toBeNull();
  });

  it('round-trips with buildResourceUrl', () => {
    expect(parseResourceUrl(buildResourceUrl(BASE, 'acme'), BASE)).toEqual({ slug: 'acme' });
    expect(parseResourceUrl(buildResourceUrl(BASE, 'acme', 7), BASE)).toEqual({
      slug: 'acme',
      incidentNumber: 7,
    });
  });
});
