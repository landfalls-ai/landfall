// secrets-backend-conformance.ts — the SecretsBackend conformance battery
// (pluggable-core T031, contracts/plugin-contract.md §7). One `it()` per
// behaviour of the port (secrets-backend.port.ts), run unchanged against every
// implementation: in-memory in the unit project, Vault/OpenBao (and the AWS
// backend, where a LocalStack is present) in the integration project.
//
// The assertions are exactly the port's documented contract: a wholesale
// replace on `put`; `{}` (never null, never a throw) for a missing entry on
// `get`; an idempotent `delete`; and tenant-prefixed refs that never collide.
import { randomUUID } from 'node:crypto';
import { SecretsBackend, secretRef } from '../../integrations/secrets-backend.port';

export interface SecretsConformanceHarness {
  readonly backend: SecretsBackend;
  /** A ref no test has written to yet — a new one per call. */
  freshRef(): string;
}

export function runSecretsBackendConformance(
  getHarness: () => SecretsConformanceHarness | Promise<SecretsConformanceHarness>,
): void {
  const harness = async (): Promise<SecretsConformanceHarness> => getHarness();

  describe('SecretsBackend conformance', () => {
    it('put() returns the ref it was given', async () => {
      const { backend, freshRef } = await harness();
      const ref = freshRef();
      await expect(backend.put(ref, { token: 'a' })).resolves.toBe(ref);
    });

    it('get() round-trips exactly what put() stored', async () => {
      const { backend, freshRef } = await harness();
      const ref = freshRef();
      await backend.put(ref, { apiKey: 'k1', appKey: 'k2' });
      await expect(backend.get(ref)).resolves.toEqual({ apiKey: 'k1', appKey: 'k2' });
    });

    it('put() replaces wholesale: keys absent from the new set are gone (FR-013)', async () => {
      const { backend, freshRef } = await harness();
      const ref = freshRef();
      await backend.put(ref, { apiKey: 'k1', appKey: 'k2' });
      await backend.put(ref, { apiKey: 'k3' });
      await expect(backend.get(ref)).resolves.toEqual({ apiKey: 'k3' });
    });

    it('get() of a never-written ref resolves to {} rather than throwing', async () => {
      const { backend, freshRef } = await harness();
      await expect(backend.get(freshRef())).resolves.toEqual({});
    });

    it('delete() then get() resolves to {}', async () => {
      const { backend, freshRef } = await harness();
      const ref = freshRef();
      await backend.put(ref, { token: 'a' });
      await backend.delete(ref);
      await expect(backend.get(ref)).resolves.toEqual({});
    });

    it('delete() of a missing ref is idempotent (resolves, no error)', async () => {
      const { backend, freshRef } = await harness();
      const ref = freshRef();
      await expect(backend.delete(ref)).resolves.toBeUndefined();
      await expect(backend.delete(ref)).resolves.toBeUndefined();
    });

    it('get() returns a copy: mutating the result does not change the stored set', async () => {
      const { backend, freshRef } = await harness();
      const ref = freshRef();
      await backend.put(ref, { token: 'a' });
      const first = await backend.get(ref);
      first.token = 'tampered';
      await expect(backend.get(ref)).resolves.toEqual({ token: 'a' });
    });

    it('tenant-prefixed refs for two tenants never collide (SC-004)', async () => {
      const { backend } = await harness();
      const prefix = `landfall/conformance/${randomUUID()}`;
      const refA = secretRef(randomUUID(), 'datadog', 'default', prefix);
      const refB = secretRef(randomUUID(), 'datadog', 'default', prefix);
      await backend.put(refA, { apiKey: 'tenant-a' });
      await backend.put(refB, { apiKey: 'tenant-b' });
      await expect(backend.get(refA)).resolves.toEqual({ apiKey: 'tenant-a' });
      await expect(backend.get(refB)).resolves.toEqual({ apiKey: 'tenant-b' });
      await backend.delete(refA);
      await expect(backend.get(refB)).resolves.toEqual({ apiKey: 'tenant-b' });
    });

    it('two connections of one integration for one tenant are separate entries (FR-021)', async () => {
      const { backend } = await harness();
      const prefix = `landfall/conformance/${randomUUID()}`;
      const tenant = randomUUID();
      const refDefault = secretRef(tenant, 'aws', 'default', prefix);
      const refSecond = secretRef(tenant, 'aws', 'prod-account', prefix);
      await backend.put(refDefault, { roleArn: 'arn:1' });
      await backend.put(refSecond, { roleArn: 'arn:2' });
      await expect(backend.get(refDefault)).resolves.toEqual({ roleArn: 'arn:1' });
      await expect(backend.get(refSecond)).resolves.toEqual({ roleArn: 'arn:2' });
    });
  });
}
