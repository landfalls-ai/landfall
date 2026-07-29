// in-memory-secrets-backend.spec.ts — unit spec (feature 035, T020): put()
// replaces wholesale, get() returns {} when absent, delete() is idempotent, and
// the production guard (FR-012) refuses to construct when NODE_ENV=production.
import { InMemorySecretsBackend } from './in-memory-secrets-backend';

describe('InMemorySecretsBackend', () => {
  it('put() then get() round-trips the secret set', async () => {
    const backend = new InMemorySecretsBackend('test');
    const ref = await backend.put('ref-1', { apiKey: 'sk-123' });
    expect(ref).toBe('ref-1');
    expect(await backend.get('ref-1')).toEqual({ apiKey: 'sk-123' });
  });

  it('put() replaces wholesale — a key absent from the new set disappears', async () => {
    const backend = new InMemorySecretsBackend('test');
    await backend.put('ref-1', { apiKey: 'sk-123', webhook: 'https://x' });
    await backend.put('ref-1', { apiKey: 'sk-456' });
    expect(await backend.get('ref-1')).toEqual({ apiKey: 'sk-456' });
  });

  it('get() returns {} for an entry that was never written', async () => {
    const backend = new InMemorySecretsBackend('test');
    expect(await backend.get('missing')).toEqual({});
  });

  it('delete() is idempotent and removes the entry', async () => {
    const backend = new InMemorySecretsBackend('test');
    await backend.put('ref-1', { apiKey: 'sk-123' });
    await backend.delete('ref-1');
    expect(await backend.get('ref-1')).toEqual({});
    await expect(backend.delete('ref-1')).resolves.toBeUndefined(); // idempotent
  });

  it('refuses to construct when NODE_ENV=production (FR-012)', () => {
    expect(() => new InMemorySecretsBackend('production')).toThrow(/production/);
  });
});
