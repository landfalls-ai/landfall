import { commsKindLabel, mainContextStateLabel } from './plainLabels';

describe('plain labels for the incident document tabs (2026-09-28)', () => {
  it('names a stakeholder message kind in plain words', () => {
    expect(commsKindLabel('status-update')).toBe('update');
    expect(commsKindLabel('milestone')).toBe('milestone');
    expect(commsKindLabel('all-clear')).toBe('all clear');
  });

  it('names where a main-context item ended up', () => {
    expect(mainContextStateLabel('in-context')).toBe('in shared context');
    expect(mainContextStateLabel('waiting')).toBe('waiting for a vote');
    expect(mainContextStateLabel('removed')).toBe('removed');
  });
});
