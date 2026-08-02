// prisma-config-store.spec.ts — unit spec for the pure pieces of the durable
// ConfigStore (feature 041, T011): the row ↔ port field mapping and the
// blank-secret filtering rule from the spec's Edge Cases. The Prisma/RLS/
// SecretsBackend-touching methods are covered by the Testcontainers +
// LocalStack integration spec (integration-config-durability.integration-spec.ts).
import { effectiveSecrets, toStoredIntegration, type ConfigRow } from './prisma-config-store';

describe('toStoredIntegration (row -> port mapping)', () => {
  const baseRow: ConfigRow = {
    integrationId: 'slack',
    connectionId: 'default',
    label: null,
    configured: true,
    nonSecrets: { workspace: 'acme' },
    secretKeys: ['botToken'],
    secretRef: 'landfall/tenants/t1/integrations/slack',
    configuredAt: new Date('2026-07-29T10:00:00.000Z'),
    lastHealthCheckAt: new Date('2026-07-29T11:00:00.000Z'),
    lastHealthStatus: 'connected',
  };

  it('maps every field, converting timestamps to ISO strings', () => {
    expect(toStoredIntegration(baseRow)).toEqual({
      integrationId: 'slack',
      connectionId: 'default',
      configured: true,
      nonSecrets: { workspace: 'acme' },
      secretKeys: ['botToken'],
      configuredAt: '2026-07-29T10:00:00.000Z',
      lastHealthCheckAt: '2026-07-29T11:00:00.000Z',
      lastHealthStatus: 'connected',
    });
  });

  it('never carries secretRef or secret values into the port shape', () => {
    const mapped = toStoredIntegration(baseRow) as unknown as Record<string, unknown>;
    expect(mapped.secretRef).toBeUndefined();
    expect(mapped.secrets).toBeUndefined();
  });

  it('reports undefined health when never checked, not null', () => {
    const row: ConfigRow = { ...baseRow, lastHealthCheckAt: null, lastHealthStatus: null };
    const mapped = toStoredIntegration(row);
    expect(mapped.lastHealthCheckAt).toBeUndefined();
    expect(mapped.lastHealthStatus).toBeUndefined();
  });

  it('defaults a null nonSecrets column to an empty object', () => {
    const row: ConfigRow = { ...baseRow, nonSecrets: null };
    expect(toStoredIntegration(row).nonSecrets).toEqual({});
  });
});

describe('effectiveSecrets (blank-value filtering, spec Edge Cases)', () => {
  it('keeps non-blank values, coerced to strings', () => {
    expect(effectiveSecrets({ apiKey: 'sk-123', count: 42 })).toEqual({ apiKey: 'sk-123', count: '42' });
  });

  it('drops undefined, null, empty-string and whitespace-only values', () => {
    expect(effectiveSecrets({ a: undefined, b: null, c: '', d: '   ', e: 'kept' })).toEqual({ e: 'kept' });
  });

  it('an all-blank input produces an empty object (no secret-manager entry)', () => {
    expect(effectiveSecrets({ a: '', b: '  ' })).toEqual({});
    expect(effectiveSecrets({})).toEqual({});
  });
});
