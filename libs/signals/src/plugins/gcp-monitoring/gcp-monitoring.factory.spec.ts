// gcp-monitoring.factory.spec.ts, epic #275 (story #279): GcpMonitoringSourceFactory's
// buildFrom() JWT-bearer token exchange, via injected fetch and a test-fixture RSA keypair
// (mirroring gcp-adapter.spec.ts's convention). No real Google Cloud project is contacted.
import { generateKeyPairSync } from 'node:crypto';
import { SourceConfigError } from '../factory';
import { GcpMonitoringSourceFactory } from './factory';
import { GcpMonitoringPlugin } from './gcp-monitoring.plugin';
import { createDefaultSourceFactoryRegistry } from '../../registry/default-factories';
import { GcpIntegrationAdapter } from '@landfall/integrations';

function seqFetch(steps: Array<{ ok: boolean; status: number; json?: unknown }>): typeof fetch {
  let i = 0;
  return (async () => {
    const s = steps[Math.min(i, steps.length - 1)];
    i += 1;
    return { ok: s.ok, status: s.status, json: async () => s.json ?? {} } as Response;
  }) as unknown as typeof fetch;
}

function saKey(): string {
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  return JSON.stringify({
    client_email: 'svc@proj.iam.gserviceaccount.com',
    private_key: privateKey,
    token_uri: 'https://oauth2.googleapis.com/token',
    project_id: 'proj-1',
  });
}

describe('GcpMonitoringSourceFactory (senior design review M2: corrected scope pair)', () => {
  it('sourceId/integrationId/proxyKey (research.md R0/S1: sourceId ≠ integrationId)', () => {
    const f = new GcpMonitoringSourceFactory();
    expect(f.sourceId).toBe('gcp-monitoring');
    expect(f.integrationId).toBe('gcp');
    expect(f.proxyKey).toBe('gcp');
  });

  it('buildFrom signs an assertion, exchanges a token, and constructs the plugin with the project id', async () => {
    const f = new GcpMonitoringSourceFactory();
    const fetchImpl = seqFetch([{ ok: true, status: 200, json: { access_token: 'gcp-tok' } }]);
    const plugin = await f.buildFrom({ serviceAccountJson: saKey() }, {}, { fetchImpl, now: () => 1_700_000_000_000 });
    expect(plugin).toBeInstanceOf(GcpMonitoringPlugin);
    expect(plugin.source).toBe('gcp-monitoring');
  });

  it('requests monitoring.read + logging.read — NEVER cloud-platform.read-only (senior design review M2)', async () => {
    const f = new GcpMonitoringSourceFactory();
    let sentBody = '';
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      sentBody = String(init?.body ?? '');
      return { ok: true, status: 200, json: async () => ({ access_token: 'gcp-tok' }) } as Response;
    }) as unknown as typeof fetch;
    await f.buildFrom({ serviceAccountJson: saKey() }, {}, { fetchImpl, now: () => 1_700_000_000_000 });
    const params = new URLSearchParams(sentBody);
    const assertion = params.get('assertion') ?? '';
    const [, claimB64] = assertion.split('.');
    const claim = JSON.parse(Buffer.from(claimB64, 'base64').toString('utf8')) as { scope?: string };
    expect(claim.scope).toBe('https://www.googleapis.com/auth/monitoring.read https://www.googleapis.com/auth/logging.read');
    expect(claim.scope).not.toContain('cloud-platform.read-only');
  });

  it('refuses malformed serviceAccountJson', async () => {
    const f = new GcpMonitoringSourceFactory();
    await expect(f.buildFrom({ serviceAccountJson: 'not json' }, {}, {})).rejects.toBeInstanceOf(SourceConfigError);
  });

  it('refuses a key missing client_email/private_key', async () => {
    const f = new GcpMonitoringSourceFactory();
    await expect(f.buildFrom({ serviceAccountJson: JSON.stringify({ project_id: 'p' }) }, {}, {})).rejects.toThrow(/client_email or private_key/);
  });

  it('refuses a non-2xx token exchange', async () => {
    const f = new GcpMonitoringSourceFactory();
    const fetchImpl = seqFetch([{ ok: false, status: 403, json: { error: 'access_denied' } }]);
    await expect(f.buildFrom({ serviceAccountJson: saKey() }, {}, { fetchImpl })).rejects.toThrow(/gcp token exchange HTTP 403/);
  });

  // research.md R6/R10: this feature's own local, self-contained FR-016 assertion.
  it('FR-016: telemetry capability and readability agree (local assertion, story #276 not yet live)', () => {
    expect(new GcpIntegrationAdapter().capabilities).toContain('telemetry');
    expect(createDefaultSourceFactoryRegistry().has('gcp-monitoring')).toBe(true);
  });
});
