// in-memory-driver.conformance.spec.ts — runs the shared CXI-1 conformance
// suite (../conformance/conformance-suite.ts) against InMemoryContextDriver.
// A thin adapter, not a reimplementation of the assertions (research.md R6).
import { randomUUID } from 'node:crypto';
import { InMemoryContextDriver } from '../src/in-memory-driver';
import { runContextDriverConformance, type ConformanceHarness } from '../conformance/conformance-suite';
import type { ContextScope } from '../src/types';

const driver = new InMemoryContextDriver('test');

const harness: ConformanceHarness = {
  driver,
  freshScope(): ContextScope {
    return { tenantId: randomUUID(), incidentId: randomUUID() };
  },
  crossTenantScope(scope: ContextScope): ContextScope {
    return { tenantId: randomUUID(), incidentId: scope.incidentId };
  },
};

runContextDriverConformance(() => harness);

describe('InMemoryContextDriver-specific behavior', () => {
  it('refuses to construct with NODE_ENV=production (FR-014, matches InMemorySecretsBackend)', () => {
    expect(() => new InMemoryContextDriver('production')).toThrow(/must never be used in production/);
  });

  it('declares nativeTenantIsolation: false, honestly', () => {
    expect(driver.capabilities().nativeTenantIsolation).toBe(false);
  });

  it('creates a scope implicitly on first write — append() to a never-seen scope succeeds', async () => {
    const scope: ContextScope = { tenantId: randomUUID(), incidentId: randomUUID() };
    const result = await driver.append(scope, { type: 'edge.finding', payload: { text: 'first' } }, randomUUID());
    expect(result.seq).toBe(0);
    const read = await driver.read(scope);
    expect(read).toHaveLength(1);
  });

  it('read()/head() refuse a scope nothing has ever written to (uniform with the cross-tenant case)', async () => {
    const scope: ContextScope = { tenantId: randomUUID(), incidentId: randomUUID() };
    await expect(driver.read(scope)).rejects.toMatchObject({ name: 'ContextDriverNotFoundError' });
    await expect(driver.head(scope)).rejects.toMatchObject({ name: 'ContextDriverNotFoundError' });
  });
});
