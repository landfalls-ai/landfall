// fake-source-adapter.spec.ts, 20260906-204144-data-source-sdk (T016). The adapter holds no
// credential and calls no API; what matters is its shape (one non-secret field, id `fake`)
// and that verify() reports connected without touching the network.
import { FakeSourceIntegrationAdapter, IntegrationRegistry, validateConfig } from '../src';

describe('FakeSourceIntegrationAdapter (20260906-204144-data-source-sdk)', () => {
  const adapter = new FakeSourceIntegrationAdapter();

  it('is the `fake` telemetry provider with exactly one non-secret seed field', () => {
    expect(adapter.id).toBe('fake');
    expect(adapter.capabilities).toEqual(['telemetry']);
    expect(adapter.configSchema.fields.map((f) => [f.key, f.type, f.required ?? false])).toEqual([['seed', 'text', false]]);
  });

  it('verify() is connected with no config and echoes the seed when one is given', async () => {
    const fetchImpl = jest.fn() as unknown as typeof fetch;
    const empty = await adapter.verify({}, { tenantId: 't', fetchImpl });
    expect(empty).toMatchObject({ ok: true, status: 'connected' });
    const seeded = await adapter.verify({ seed: 'demo' }, { tenantId: 't', fetchImpl });
    expect(seeded.detail).toContain('demo');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('registers like any other adapter and validates an empty config as complete', () => {
    const registry = new IntegrationRegistry().register(adapter);
    expect(registry.get('fake')?.name).toBe(adapter.name);
    expect(validateConfig(adapter.configSchema, {}).ok).toBe(true);
  });
});
