// integrations.spec.ts — feature-018a gate: the registry lists SAFE descriptors
// (no secret values), validates config, and runs the health check → connected/failed.
import { IntegrationRegistry, MockIntegrationAdapter, validateConfig, partitionSecrets } from '../src';

const reg = () => new IntegrationRegistry().register(new MockIntegrationAdapter());
const ctx = { tenantId: 't-1' };

describe('integration framework (feature 018a)', () => {
  it('describe() lists capabilities + schema and NEVER a secret value', () => {
    const d = reg().describe();
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ id: 'mock', capabilities: ['chat'] });
    // schema declares the secret field but carries no value
    const secretField = d[0].configSchema.fields.find((f) => f.type === 'secret');
    expect(secretField?.key).toBe('apiKey');
    expect(JSON.stringify(d)).not.toContain('sk-'); // no credential material leaks
  });

  it('describe(capability) filters by capability', () => {
    expect(reg().describe('chat')).toHaveLength(1);
    expect(reg().describe('paging')).toHaveLength(0);
  });

  it('validateConfig requires the required fields', () => {
    const schema = new MockIntegrationAdapter().configSchema;
    expect(validateConfig(schema, { apiKey: 'sk-123' }).ok).toBe(true);
    const bad = validateConfig(schema, {});
    expect(bad.ok).toBe(false);
    expect(bad.missing).toContain('apiKey');
  });

  it('partitionSecrets routes secret fields away from plain config', () => {
    const schema = new MockIntegrationAdapter().configSchema;
    const { secrets, nonSecrets } = partitionSecrets(schema, { apiKey: 'sk-123', baseUrl: 'https://x' });
    expect(secrets).toEqual({ apiKey: 'sk-123' });
    expect(nonSecrets).toEqual({ baseUrl: 'https://x' });
  });

  it('runHealthCheck: connected on valid config; failed on missing required', async () => {
    const ok = await reg().runHealthCheck('mock', { apiKey: 'sk-123' }, ctx);
    expect(ok).toMatchObject({ ok: true, status: 'connected' });
    expect(ok.checkedAt).toBeTruthy();

    const missing = await reg().runHealthCheck('mock', {}, ctx);
    expect(missing).toMatchObject({ ok: false, status: 'failed' });
    expect(missing.detail).toContain('apiKey');
  });

  it('runHealthCheck: a failing verify (bad health URL) → failed, never throws; unknown id → failed', async () => {
    const fakeFetch = (async () => ({ ok: false, status: 401 } as Response)) as unknown as typeof fetch;
    const bad = await reg().runHealthCheck('mock', { apiKey: 'sk-1', baseUrl: 'https://x/health' }, { ...ctx, fetchImpl: fakeFetch });
    expect(bad.status).toBe('failed');
    expect(bad.detail).toContain('401');
    const unknown = await reg().runHealthCheck('nope', {}, ctx);
    expect(unknown.status).toBe('failed');
  });
});
