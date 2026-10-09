// Feature 031 US1 (web) — the human-readable incident-id formatter never emits a
// raw uuid; the top bar shows "{org name} {number}" (SC-001/SC-010).
import { formatIncidentDisplayId } from './incidentDisplayId';

describe('formatIncidentDisplayId (web)', () => {
  it('renders "{org name} {number}"', () => {
    expect(formatIncidentDisplayId('Acme', 42)).toBe('Acme 42');
  });

  it('falls back to "Incident" prefix when the org name is missing', () => {
    expect(formatIncidentDisplayId(null, 7)).toBe('Incident 7');
    expect(formatIncidentDisplayId('', 7)).toBe('Incident 7');
  });

  it('never emits a raw uuid and returns just the prefix without a number', () => {
    expect(formatIncidentDisplayId('Acme', null)).toBe('Acme');
    expect(formatIncidentDisplayId('Acme', 42)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/i);
  });
});
