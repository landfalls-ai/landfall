// resolve-context-driver.spec.ts — feature 118 (CXI-2), US1's fail-fast
// assertion (FR-008, spec.md Acceptance Scenario 1.3): CONTEXT_DRIVER=grpc
// with no CXI_ENDPOINT is a thrown configuration error, never a silent
// fallback to the Postgres driver (research.md R10).
import { resolveContextDriver } from './resolve-context-driver';
import type { PostgresContextDriver } from './postgres-context-driver';

const POSTGRES_DRIVER = { name: 'postgres' } as unknown as PostgresContextDriver;

function configWith(driver: 'postgres' | 'grpc', cxiEndpoint?: string) {
  return { contextDriver: { driver, cxiEndpoint } } as unknown as Parameters<typeof resolveContextDriver>[0];
}

describe('resolveContextDriver', () => {
  it('returns the injected PostgresContextDriver directly when CONTEXT_DRIVER is unset/postgres (FR-005 — byte-identical default)', () => {
    expect(resolveContextDriver(configWith('postgres'), POSTGRES_DRIVER)).toBe(POSTGRES_DRIVER);
  });

  it('throws synchronously when CONTEXT_DRIVER=grpc but CXI_ENDPOINT is unset — never a silent fallback to postgres', () => {
    expect(() => resolveContextDriver(configWith('grpc', undefined), POSTGRES_DRIVER)).toThrow(/CXI_ENDPOINT is required/);
  });

  it('does not return the postgres driver on the grpc branch even when it throws (fails closed, not open)', () => {
    let result: unknown;
    try {
      result = resolveContextDriver(configWith('grpc'), POSTGRES_DRIVER);
    } catch {
      result = 'threw';
    }
    expect(result).toBe('threw');
  });
});
