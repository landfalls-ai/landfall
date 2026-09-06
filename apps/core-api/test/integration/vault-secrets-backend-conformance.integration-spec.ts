// vault-secrets-backend-conformance.integration-spec.ts — the SecretsBackend
// conformance battery against a REAL OpenBao (KV v2, dev mode) started by
// Testcontainers (pluggable-core T031, research.md R7). OpenBao's HTTP API is
// Vault's, so this is also the proof for INTEGRATION_SECRETS_BACKEND=vault
// against HashiCorp Vault. No Nest app is booted: the backend is a plain class
// over `fetch`, and the resolver is what production wires it through.
import { randomUUID } from 'node:crypto';
import { startOpenBao, type StartedOpenBao } from '@landfall/testing';
import { runSecretsBackendConformance } from '../../src/secrets/conformance/secrets-backend-conformance';
import { VaultSecretsBackend } from '../../src/secrets/vault-secrets-backend';

describe('VaultSecretsBackend against OpenBao', () => {
  let bao: StartedOpenBao;
  let backend: VaultSecretsBackend;

  beforeAll(async () => {
    bao = await startOpenBao();
    backend = new VaultSecretsBackend({ addr: bao.addr, token: bao.token, mount: 'secret' });
  });

  afterAll(async () => {
    await bao?.stop();
  });

  runSecretsBackendConformance(() => ({
    backend,
    freshRef: () => `landfall/conformance/${randomUUID()}/integrations/test`,
  }));

  it('stores under <mount>/data/landfall/<ref>: the raw KV v2 read sees the same values', async () => {
    const ref = `landfall/tenants/${randomUUID()}/integrations/datadog`;
    await backend.put(ref, { apiKey: 'k1' });
    const res = await fetch(`${bao.addr}/v1/secret/data/landfall/${ref}`, {
      headers: { 'X-Vault-Token': bao.token },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { data: Record<string, string> } };
    expect(body.data.data).toEqual({ apiKey: 'k1' });
  });

  it('delete() removes every version (metadata delete), not just the latest', async () => {
    const ref = `landfall/tenants/${randomUUID()}/integrations/datadog`;
    await backend.put(ref, { apiKey: 'v1' });
    await backend.put(ref, { apiKey: 'v2' });
    await backend.delete(ref);
    const res = await fetch(`${bao.addr}/v1/secret/metadata/landfall/${ref}`, {
      headers: { 'X-Vault-Token': bao.token },
    });
    expect(res.status).toBe(404);
  });
});
