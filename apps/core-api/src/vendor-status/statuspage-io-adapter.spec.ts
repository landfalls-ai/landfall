// statuspage-io-adapter.spec.ts — specs/20260825-vendor-status-watch (DoD item 5: local
// runnability). Exercises the adapter against real, captured Cloudflare/GitHub Statuspage.io
// payloads (`libs/signals/src/plugins/vendor-status/fixtures/`) — no network in the test itself.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { StatuspageIoAdapter } from './statuspage-io-adapter';

const FIXTURES_DIR = resolve(__dirname, '../../../../libs/signals/src/plugins/vendor-status/fixtures');

function loadFixture(name: string): unknown {
  return JSON.parse(readFileSync(resolve(FIXTURES_DIR, name), 'utf8'));
}

function fetchStub(body: unknown): typeof fetch {
  return (async () =>
    ({
      ok: true,
      status: 200,
      json: async () => body,
    }) as unknown as Response) as unknown as typeof fetch;
}

describe('StatuspageIoAdapter (research.md R4/R6)', () => {
  it('parses a real captured Cloudflare incidents.json into the vendor_advisories row shape', async () => {
    const fixture = loadFixture('cloudflare-incidents.json');
    const adapter = new StatuspageIoAdapter(fetchStub(fixture));
    const advisories = await adapter.fetchIncidents('cloudflare');
    expect(advisories.length).toBeGreaterThan(0);
    const first = advisories[0];
    expect(first.provider).toBe('cloudflare');
    expect(typeof first.providerAdvisoryId).toBe('string');
    expect(typeof first.title).toBe('string');
    expect(['critical', 'major', 'minor', 'none']).toContain(first.impact);
    expect(typeof first.providerStatus).toBe('string');
    expect(Array.isArray(first.affectedComponents)).toBe(true);
    expect(first.url).toMatch(/^https:\/\//);
    expect(new Date(first.publishedAt).toString()).not.toBe('Invalid Date');
    expect(new Date(first.providerUpdatedAt).toString()).not.toBe('Invalid Date');
    expect(first.rawPayload).toBeDefined();
  });

  it('parses a real captured GitHub incidents.json', async () => {
    const fixture = loadFixture('github-incidents.json');
    const adapter = new StatuspageIoAdapter(fetchStub(fixture));
    const advisories = await adapter.fetchIncidents('github');
    expect(advisories.length).toBeGreaterThan(0);
    expect(advisories.every((a) => a.provider === 'github')).toBe(true);
  });

  it('throws on a non-2xx response (the caller records this against vendor_provider_health)', async () => {
    const failingFetch = (async () => ({ ok: false, status: 503 }) as unknown as Response) as unknown as typeof fetch;
    const adapter = new StatuspageIoAdapter(failingFetch);
    await expect(adapter.fetchIncidents('cloudflare')).rejects.toThrow(/503/);
  });

  it('throws on a malformed response body (no incidents array)', async () => {
    const adapter = new StatuspageIoAdapter(fetchStub({ notIncidents: [] }));
    await expect(adapter.fetchIncidents('cloudflare')).rejects.toThrow(/malformed/);
  });
});
