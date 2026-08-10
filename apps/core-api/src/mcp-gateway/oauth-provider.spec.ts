// oauth-provider.spec.ts — parseResourceUrl/buildResourceUrl, incl. the
// GLOBAL, organization-agnostic form (feature 086, T002).
import { buildResourceUrl, normalizeResource, parseResourceUrl } from './oauth-provider';

const BASE = 'https://api-dev.landfalls.ai';

describe('buildResourceUrl / parseResourceUrl round-trip', () => {
  it('round-trips the org-wide form unchanged', () => {
    const url = buildResourceUrl(BASE, 'acme');
    expect(url).toBe(`${BASE}/o/acme/mcp`);
    expect(parseResourceUrl(url, BASE)).toEqual({ slug: 'acme' });
  });

  it('round-trips the incident-scoped form unchanged', () => {
    const url = buildResourceUrl(BASE, 'acme', 42);
    expect(url).toBe(`${BASE}/o/acme/i/42/mcp`);
    expect(parseResourceUrl(url, BASE)).toEqual({ slug: 'acme', incidentNumber: 42 });
  });

  it('round-trips the GLOBAL form (feature 086) — no slug, ever', () => {
    const url = buildResourceUrl(BASE);
    expect(url).toBe(`${BASE}/mcp`);
    const parsed = parseResourceUrl(url, BASE);
    expect(parsed).toEqual({});
    expect(parsed?.slug).toBeUndefined();
  });

  it('the three forms never collide with each other', () => {
    const global = buildResourceUrl(BASE);
    const org = buildResourceUrl(BASE, 'acme');
    const incident = buildResourceUrl(BASE, 'acme', 42);
    expect(new Set([global, org, incident]).size).toBe(3);
  });

  it.each(['acme', 'mcp-corp', 'landfall'])('a slug literally named like a path segment still parses (%s)', (slug) => {
    expect(parseResourceUrl(buildResourceUrl(BASE, slug), BASE)).toEqual({ slug });
  });

  it('refuses an off-origin resource for every form', () => {
    expect(parseResourceUrl('https://evil.example/mcp', BASE)).toBeNull();
    expect(parseResourceUrl('https://evil.example/o/acme/mcp', BASE)).toBeNull();
  });

  it('refuses malformed or unrecognized paths', () => {
    expect(parseResourceUrl(`${BASE}/`, BASE)).toBeNull();
    expect(parseResourceUrl(`${BASE}/o/acme`, BASE)).toBeNull();
    expect(parseResourceUrl(`${BASE}/o/acme/i/notanumber/mcp`, BASE)).toBeNull();
    expect(parseResourceUrl(`${BASE}/o/acme/i/-1/mcp`, BASE)).toBeNull();
    expect(parseResourceUrl('not a url', BASE)).toBeNull();
  });

  it('normalizeResource treats the global form the same trailing-slash-insensitive way', () => {
    expect(normalizeResource(`${BASE}/mcp/`)).toBe(normalizeResource(`${BASE}/mcp`));
  });
});
