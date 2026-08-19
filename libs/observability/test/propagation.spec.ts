import { withSpan } from '../src/propagation';

// withSpan's underlying tracer is a no-op tracer outside a real initTelemetry()
// call (getTracer() falls back safely — see telemetry.ts), so these specs
// assert withSpan's own control flow (attributes accepted, return value
// propagated, errors rethrown) rather than real span export.
describe('withSpan — hardening pass (issue #167, FR-007a)', () => {
  it('returns the wrapped function\'s resolved value', async () => {
    const result = await withSpan('test.op', async () => 42);
    expect(result).toBe(42);
  });

  it('accepts an attributes argument without throwing (additive signature)', async () => {
    const result = await withSpan(
      'test.op',
      async () => 'ok',
      { 'incident.id': 'inc-1', 'tenant.id': 'tenant-1' },
    );
    expect(result).toBe('ok');
  });

  it('behaves identically when attributes is omitted (backward compatibility)', async () => {
    const result = await withSpan('test.op', () => 'sync-ok');
    expect(result).toBe('sync-ok');
  });

  it('rethrows an error from the wrapped function', async () => {
    await expect(
      withSpan('test.op', async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
  });

  it('rethrows an error from the wrapped function even with attributes supplied', async () => {
    await expect(
      withSpan(
        'test.op',
        async () => {
          throw new Error('boom-with-attrs');
        },
        { 'incident.id': 'inc-2' },
      ),
    ).rejects.toThrow('boom-with-attrs');
  });
});
