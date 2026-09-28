import {
  INCIDENT_SEVERITIES,
  SEVERITY_HINT,
  isIncidentSeverity,
  severityChip,
  severityChipTitle,
  severityLabel,
} from './severity';

describe('severity helpers (2026-09-28, room copy and declare)', () => {
  it('lists sev1..sev4 with one plain word each', () => {
    expect([...INCIDENT_SEVERITIES]).toEqual(['sev1', 'sev2', 'sev3', 'sev4']);
    for (const s of INCIDENT_SEVERITIES) expect(SEVERITY_HINT[s]).toMatch(/^[A-Z][a-z]+$/);
    expect(isIncidentSeverity('sev4')).toBe(true);
    expect(isIncidentSeverity('P1')).toBe(false);
  });

  it('prints a level the way the room already does', () => {
    expect(severityLabel('sev2')).toBe('SEV2');
  });

  it('the decided severity wins; a proposal shows only without one, marked as such', () => {
    expect(severityChip('sev1', 'sev3')).toEqual({ value: 'sev1', proposed: false });
    expect(severityChip(null, 'sev3')).toEqual({ value: 'sev3', proposed: true });
    expect(severityChip(null, null)).toBeNull();
    expect(severityChip(undefined, '')).toBeNull();
  });

  it('the hover text says who decided, or where a proposal came from', () => {
    expect(severityChipTitle({ value: 'sev1', proposed: false })).toBe('Severity SEV1, set by a person in this room');
    expect(severityChipTitle({ value: 'sev2', proposed: true }, 'datadog priority=P2')).toBe(
      'Proposed SEV2 from the alert (datadog priority=P2). Nobody has set a severity yet.',
    );
    expect(severityChipTitle({ value: 'sev2', proposed: true })).toBe('Proposed SEV2 from the alert. Nobody has set a severity yet.');
  });
});
