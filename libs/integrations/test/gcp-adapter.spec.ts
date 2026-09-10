// gcp-adapter.spec.ts — feature 018i: service-account JWT-bearer verify. Signs a
// real RS256 assertion with an EPHEMERAL keypair (proves the signing path), then
// runs token-exchange → CRM probe against sequenced injected-fetch fixtures. No real
// Google call is made.
import { generateKeyPairSync } from 'node:crypto';
import { GcpIntegrationAdapter } from '../src';

function seqFetch(steps: Array<{ ok: boolean; status: number; json?: unknown }>): typeof fetch {
  let i = 0;
  return (async () => {
    const s = steps[Math.min(i, steps.length - 1)];
    i += 1;
    return { ok: s.ok, status: s.status, json: async () => s.json ?? {} } as Response;
  }) as unknown as typeof fetch;
}

// A minimal, well-formed SA key with a genuine RSA private key so createSign works.
function saKey(): string {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  return JSON.stringify({ client_email: 'svc@proj.iam.gserviceaccount.com', private_key: privateKey, token_uri: 'https://oauth2.googleapis.com/token', project_id: 'proj' });
}

describe('GCP adapter (018i)', () => {
  const a = new GcpIntegrationAdapter();
  const ctxBase = { tenantId: 't', nowMs: 1_700_000_000_000 };

  it('cloud capability + single secret service-account-json field', () => {
    expect(a.capabilities).toContain('cloud');
    expect(a.configSchema.fields).toHaveLength(1);
    expect(a.configSchema.fields[0]).toMatchObject({ key: 'serviceAccountJson', type: 'secret', required: true });
  });

  // epic #275 (story #279, FR-015/FR-016): telemetry only claimed once genuinely readable —
  // GcpMonitoringPlugin/GcpMonitoringSourceFactory land in the same change.
  it('declares telemetry now that GcpMonitoringPlugin backs it (research.md R6/R10)', () => {
    expect(a.capabilities).toContain('telemetry');
  });

  it('connected when the signed assertion is accepted and the CRM probe succeeds', async () => {
    const fetchImpl = seqFetch([{ ok: true, status: 200, json: { access_token: 'ya29' } }, { ok: true, status: 200, json: { projects: [] } }]);
    const r = await a.verify({ serviceAccountJson: saKey() }, { ...ctxBase, fetchImpl });
    expect(r.status).toBe('connected');
  });

  it('failed when the token exchange is rejected', async () => {
    const fetchImpl = seqFetch([{ ok: false, status: 400, json: { error: 'invalid_grant' } }]);
    const r = await a.verify({ serviceAccountJson: saKey() }, { ...ctxBase, fetchImpl });
    expect(r.status).toBe('failed');
    expect(r.detail).toContain('token exchange');
  });

  it('failed when the CRM probe is forbidden (token valid, no viewer role)', async () => {
    const fetchImpl = seqFetch([{ ok: true, status: 200, json: { access_token: 'ya29' } }, { ok: false, status: 403 }]);
    const r = await a.verify({ serviceAccountJson: saKey() }, { ...ctxBase, fetchImpl });
    expect(r.status).toBe('failed');
    expect(r.detail).toContain('Resource Manager access');
  });

  it('failed on malformed JSON or missing key material', async () => {
    expect((await a.verify({ serviceAccountJson: 'not json' }, ctxBase)).status).toBe('failed');
    expect((await a.verify({ serviceAccountJson: JSON.stringify({ client_email: 'x' }) }, ctxBase)).detail).toContain('private_key');
    expect((await a.verify({}, ctxBase)).status).toBe('failed');
  });
});
