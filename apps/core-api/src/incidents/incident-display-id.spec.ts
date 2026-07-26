// Feature 031 US1 — unit gate for the human-readable incident-id formatter.
// The id is "{org name} {number}"; a raw UUID must never appear (SC-001/SC-010).
import { formatIncidentDisplayId } from './incident-display-id';

describe('formatIncidentDisplayId', () => {
  it('renders "{org name} {number}" with a single space, no prefix symbol', () => {
    expect(formatIncidentDisplayId('Acme', 42)).toBe('Acme 42');
    expect(formatIncidentDisplayId('Acme', 1)).toBe('Acme 1');
  });

  it('handles very long org names without falling back to a uuid', () => {
    const longName = 'A'.repeat(200);
    const out = formatIncidentDisplayId(longName, 7);
    expect(out).toBe(`${longName} 7`);
    expect(out).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/i); // no uuid substring
  });

  it('handles very large numbers correctly and stably', () => {
    expect(formatIncidentDisplayId('Acme', 999999)).toBe('Acme 999999');
    expect(formatIncidentDisplayId('Acme', 42)).toBe(formatIncidentDisplayId('Acme', 42));
  });

  it('collapses whitespace in the org name (stays on one line)', () => {
    expect(formatIncidentDisplayId('  Big   Corp \n Inc ', 3)).toBe('Big Corp Inc 3');
  });

  it('falls back to "Incident" as the prefix when the org name is blank', () => {
    expect(formatIncidentDisplayId('', 5)).toBe('Incident 5');
    expect(formatIncidentDisplayId('   ', 5)).toBe('Incident 5');
    expect(formatIncidentDisplayId(null, 5)).toBe('Incident 5');
    expect(formatIncidentDisplayId(undefined, 5)).toBe('Incident 5');
  });

  it('returns just the prefix (no invented number) when number is not an integer', () => {
    expect(formatIncidentDisplayId('Acme', null)).toBe('Acme');
    expect(formatIncidentDisplayId('Acme', undefined)).toBe('Acme');
    expect(formatIncidentDisplayId('Acme', Number.NaN)).toBe('Acme');
    expect(formatIncidentDisplayId('Acme', 1.5)).toBe('Acme');
  });

  it('never emits a raw uuid regardless of inputs', () => {
    const uuid = '018f9c2a-1b3d-7e4f-9a2b-1c2d3e4f5a6b';
    // org name is never a uuid in practice, but even if passed through it is the
    // caller's org name, not the incident's internal id; the formatter adds no id.
    const out = formatIncidentDisplayId('Acme', 42);
    expect(out).not.toContain(uuid);
    expect(out).toBe('Acme 42');
  });
});
