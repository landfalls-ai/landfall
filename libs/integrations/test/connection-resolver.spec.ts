// connection-resolver.spec.ts — feature 046, FR-023.
//
// Mirrors contracts/connection-resolution.md's truth table row for row. The two
// rows that carry the requirement are "two connections, none named" (refuse) and
// "a requested id that no longer exists" (error, NOT a fallback) — the second is
// precisely FR-024's "silently reading the wrong AWS account", which the spec
// calls the worst outcome available.
import { resolveConnection, describeResolution, type ConnectionCandidate } from '../src';

const conn = (connectionId: string, configured = true): ConnectionCandidate => ({
  integrationId: 'aws',
  connectionId,
  configured,
});

describe('resolveConnection (FR-023 truth table)', () => {
  it('row 1 — no connections -> not-configured', () => {
    expect(resolveConnection('aws', [])).toEqual({ status: 'not-configured', integrationId: 'aws' });
  });

  it('row 2 — exactly one -> use it', () => {
    expect(resolveConnection('aws', [conn('a')])).toEqual({ status: 'ok', connectionId: 'a' });
  });

  it('row 3 — two with none named -> AMBIGUOUS, never a guess', () => {
    const r = resolveConnection('aws', [conn('b'), conn('a')]);
    expect(r).toEqual({ status: 'ambiguous', integrationId: 'aws', candidates: ['a', 'b'] });
    // Sorted, so the refusal message is deterministic.
    expect(describeResolution(r)).toContain('a, b');
  });

  it('row 4 — an explicit id always wins', () => {
    expect(resolveConnection('aws', [conn('a'), conn('b')], 'b')).toEqual({ status: 'ok', connectionId: 'b' });
  });

  it('row 5 — naming the only connection is fine', () => {
    expect(resolveConnection('aws', [conn('a')], 'a')).toEqual({ status: 'ok', connectionId: 'a' });
  });

  it('row 6 — a MISSING requested id is an ERROR, not a fallback to the one that remains', () => {
    const r = resolveConnection('aws', [conn('a')], 'z');
    expect(r).toEqual({ status: 'unknown-connection', integrationId: 'aws', requested: 'z' });
    // The point of the row: it did NOT resolve to 'a'.
    expect(r).not.toMatchObject({ status: 'ok' });
  });

  it('row 7 — a requested id against no connections still says unknown-connection', () => {
    expect(resolveConnection('aws', [], 'z')).toEqual({
      status: 'unknown-connection',
      integrationId: 'aws',
      requested: 'z',
    });
  });

  it('row 8 — a requested id against several still says unknown-connection, not ambiguous', () => {
    expect(resolveConnection('aws', [conn('a'), conn('b')], 'z')).toEqual({
      status: 'unknown-connection',
      integrationId: 'aws',
      requested: 'z',
    });
  });

  it('row 9 — an unconfigured row is not a connection', () => {
    expect(resolveConnection('aws', [conn('a', false)])).toEqual({ status: 'not-configured', integrationId: 'aws' });
  });

  it('ignores other providers\' rows, so a caller cannot forget to filter', () => {
    const mixed = [conn('a'), { integrationId: 'datadog', connectionId: 'dd', configured: true }];
    expect(resolveConnection('aws', mixed)).toEqual({ status: 'ok', connectionId: 'a' });
  });

  it('a partially configured provider does not affect a fully configured one (spec Edge Cases)', () => {
    const mixed = [
      { integrationId: 'datadog', connectionId: 'dd', configured: true },
      { integrationId: 'aws', connectionId: 'x', configured: false },
    ];
    expect(resolveConnection('datadog', mixed)).toEqual({ status: 'ok', connectionId: 'dd' });
    expect(resolveConnection('aws', mixed)).toEqual({ status: 'not-configured', integrationId: 'aws' });
  });

  it('every refusal reason is distinguishable — FR-004 requires not-configured to be tellable from a provider outage', () => {
    const reasons = [
      describeResolution(resolveConnection('aws', [])),
      describeResolution(resolveConnection('aws', [conn('a'), conn('b')])),
      describeResolution(resolveConnection('aws', [conn('a')], 'z')),
    ];
    expect(reasons[0]).toContain('not-configured');
    expect(reasons[1]).toContain('ambiguous');
    expect(reasons[2]).toContain('unknown-connection');
    expect(new Set(reasons).size).toBe(3);
  });
});
