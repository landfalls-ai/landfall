import { commsKindLabel, mainContextStateLabel, timelineKindLabel } from './plainLabels';

describe('plain labels for the incident document tabs (2026-09-28)', () => {
  it('names a stakeholder message kind in plain words', () => {
    expect(commsKindLabel('status-update')).toBe('update');
    expect(commsKindLabel('milestone')).toBe('milestone');
    expect(commsKindLabel('all-clear')).toBe('all clear');
  });

  it('names every postmortem timeline kind without internal separators', () => {
    const kinds = [
      'finding',
      'hypothesis',
      'edge-finding',
      'edge-query',
      'edge-hypothesis',
      'edge-widget',
      'edge-action.proposed',
      'remediation-executed',
      'remediation-applied-externally',
      'remediation-failed',
      'artifact-shared',
      'alert-repeated',
      'alert-recovered',
      'something-new.kind',
    ];
    for (const k of kinds) {
      const label = timelineKindLabel(k);
      expect(label).not.toMatch(/[-_.]/);
      expect(label.length).toBeGreaterThan(0);
    }
    expect(timelineKindLabel('edge-finding')).toBe('finding');
    expect(timelineKindLabel('remediation-applied-externally')).toBe('applied outside Landfall');
    expect(timelineKindLabel('edge-action.proposed')).toBe('suggestion');
  });

  it('names where a main-context item ended up', () => {
    expect(mainContextStateLabel('in-context')).toBe('in main context');
    expect(mainContextStateLabel('waiting')).toBe('waiting for a vote');
    expect(mainContextStateLabel('removed')).toBe('removed');
  });
});
