import {
  INCIDENT_SEVERITIES,
  SEVERITY_HINT,
  SEVERITY_TONE,
  isIncidentSeverity,
  proposalOrigin,
  severityChip,
  severityChipTitle,
  severityLabel,
  severityLevel,
  sortBySeverity,
} from './severity';

describe('sortBySeverity (specs/20261018-ui-overhaul, FR-021)', () => {
  it('orders SEV1 to SEV4 whatever the input order or case', () => {
    expect(sortBySeverity(['sev3', 'SEV2', 'sev4', 'sev1'])).toEqual(['sev1', 'SEV2', 'sev3', 'sev4']);
  });

  it('puts unknown values last, in their original order', () => {
    expect(sortBySeverity(['unknown', 'sev2', 'p1', 'sev1'])).toEqual(['sev1', 'sev2', 'unknown', 'p1']);
  });
});

describe('severity tones (specs/20261018-ui-overhaul, T026)', () => {
  it('gives every level a tone: red, amber, plain, dim', () => {
    expect(SEVERITY_TONE).toEqual({ sev1: 'danger', sev2: 'warning', sev3: 'neutral', sev4: 'muted' });
    for (const s of INCIDENT_SEVERITIES) expect(SEVERITY_TONE[s]).toBeDefined();
  });

  it('SEV2 is no longer the same tone as SEV3 and SEV4', () => {
    expect(new Set(Object.values(SEVERITY_TONE)).size).toBe(4);
  });

  it('reads a level out of whatever string arrives', () => {
    expect(severityLevel('sev1')).toBe('sev1');
    expect(severityLevel('SEV-2')).toBe('sev2');
    expect(severityLevel('P3')).toBe('sev3');
    expect(severityLevel('4')).toBe('sev4');
    expect(severityLevel(' Critical ')).toBe('sev1');
    expect(severityLevel('high')).toBe('sev2');
    expect(severityLevel('minor')).toBe('sev3');
    expect(severityLevel('low')).toBe('sev4');
  });

  it('returns null for what is no level', () => {
    expect(severityLevel('')).toBeNull();
    expect(severityLevel('unknown')).toBeNull();
    expect(severityLevel('SEV-9')).toBeNull();
  });
});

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
    expect(severityChipTitle({ value: 'sev2', proposed: true }, 'datadog priority=P2', 'datadog')).toBe(
      'Proposed SEV2 by the Datadog alert that opened this room (datadog priority=P2). Nobody has set a severity yet.',
    );
  });

  // PR review: a proposal is worded by the source that opened the room, not
  // "from the alert" whatever it was, and names no source it does not know.
  it('words a proposal by its source, and claims no alert when there is no source', () => {
    const chip = { value: 'sev4', proposed: true };
    expect(severityChipTitle(chip, 'edge-investigation declared (provisional, unconfirmed)', 'edge-investigation')).toBe(
      "Proposed SEV4 when a teammate's local investigation opened this room (edge-investigation declared (provisional, unconfirmed)). Nobody has set a severity yet.",
    );
    expect(severityChipTitle({ value: 'sev3', proposed: true }, 'manual default', 'manual')).toBe(
      'Proposed SEV3 when this room was opened by hand (manual default). Nobody has set a severity yet.',
    );
    expect(severityChipTitle({ value: 'sev2', proposed: true })).toBe('Proposed SEV2. Nobody has set a severity yet.');
    expect(severityChipTitle({ value: 'sev2', proposed: true }, 'x', null)).not.toContain('alert');
  });

  it('names each source the way people know it', () => {
    expect(proposalOrigin('pagerduty')).toBe('by the PagerDuty alert that opened this room');
    expect(proposalOrigin('cloudwatch')).toBe('by the CloudWatch alert that opened this room');
    expect(proposalOrigin('cortex-xdr')).toBe('by the Cortex XDR alert that opened this room');
    expect(proposalOrigin('heartbeat')).toBe('when a heartbeat check went quiet');
    expect(proposalOrigin('vendor-status')).toBe("from a vendor's status page");
    expect(proposalOrigin('remote')).toBe('by an alert from a connected data source');
    expect(proposalOrigin('some-future-source')).toBe('by the some-future-source alert that opened this room');
    expect(proposalOrigin(null)).toBeNull();
    expect(proposalOrigin('  ')).toBeNull();
  });
});
