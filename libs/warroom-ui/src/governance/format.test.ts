import { actorName, clockTime, confidenceText, proposerLabel, refKey, relativeTime } from './format';

const NOW = '2026-09-03T12:00:00.000Z';

describe('relativeTime', () => {
  it('rounds down to the coarsest unit that is at least one', () => {
    expect(relativeTime('2026-09-03T11:59:40.000Z', NOW)).toBe('just now');
    expect(relativeTime('2026-09-03T11:56:00.000Z', NOW)).toBe('4m ago');
    expect(relativeTime('2026-09-03T09:30:00.000Z', NOW)).toBe('2h ago');
    expect(relativeTime('2026-08-31T12:00:00.000Z', NOW)).toBe('3d ago');
  });

  it('treats a future or unparsable time as nothing alarming', () => {
    expect(relativeTime('2026-09-03T12:05:00.000Z', NOW)).toBe('just now');
    expect(relativeTime('not a date', NOW)).toBe('');
    expect(relativeTime(undefined, NOW)).toBe('');
  });
});

describe('the other helpers', () => {
  it('prints a UTC clock and an empty string for a missing time', () => {
    expect(clockTime('2026-09-03T09:05:00.000Z')).toBe('09:05Z');
    expect(clockTime(undefined)).toBe('');
  });

  it('names actors by display name with the kind for non-members', () => {
    expect(actorName({ displayName: 'Dana', kind: 'member' })).toBe('Dana');
    expect(actorName({ displayName: 'Vic', kind: 'guest' })).toBe('Vic (guest)');
    expect(actorName({ displayName: 'Beacon', kind: 'agent' })).toBe('Beacon (agent)');
    expect(actorName(undefined)).toBe('Participant');
  });

  it('labels an agent proposer with the human it acts for', () => {
    expect(proposerLabel({ displayName: 'Beacon', kind: 'agent', viaAgent: 'Dana', humanActorId: 'h1' })).toBe('Beacon (agent) via Dana');
    expect(proposerLabel({ displayName: 'Dana', kind: 'member', humanActorId: 'h1' })).toBe('Dana');
  });

  it('keys refs by kind', () => {
    expect(refKey({ kind: 'finding', seq: 7 })).toBe('finding:7');
    expect(refKey({ kind: 'proposal', proposalId: 'p-1', openedAtSeq: 3 })).toBe('proposal:p-1');
    expect(confidenceText(0.7)).toBe('0.7');
    expect(confidenceText(undefined)).toBe('');
  });
});

describe('actorLabel (spec 20260929-201526, FR-003)', () => {
  const { actorLabel, isBeacon, ownerName } = jest.requireActual('./format') as typeof import('./format');
  it('names Beacon as the server stamps it', () => {
    const b = { displayName: 'Diagnosis Agent', kind: 'agent' as const, agentLabel: 'Diagnosis Agent', humanActorId: '' };
    expect(actorLabel(b)).toBe('Beacon');
    expect(isBeacon(b)).toBe(true);
    expect(ownerName(b)).toBeUndefined();
  });
  it('names an edge agent by its owner and label', () => {
    expect(actorLabel({ displayName: 'pickjonathan', kind: 'agent', agentLabel: 'Codex', humanActorId: 'h-pj' })).toBe('pickjonathan’s Codex');
  });
  it('falls back to "agent" when the label repeats the owner (a connector agent)', () => {
    expect(actorLabel({ displayName: 'pickjonathan', kind: 'agent', agentLabel: 'pickjonathan', humanActorId: 'h-pj' })).toBe('pickjonathan’s agent');
    expect(actorLabel({ displayName: 'pickjonathan', kind: 'agent', agentLabel: 'agent', humanActorId: 'h-pj' })).toBe('pickjonathan’s agent');
  });
  it('names a person by name', () => {
    expect(actorLabel({ displayName: 'jhonny', kind: 'member', humanActorId: 'h-j' })).toBe('jhonny');
    expect(ownerName({ displayName: 'pickjonathan', kind: 'agent', agentLabel: 'Codex', humanActorId: 'h-pj' })).toBe('pickjonathan');
  });
});

describe('item links (spec 20260929-201526, FR-028)', () => {
  const { itemParam, parseItemParam } = jest.requireActual('./format') as typeof import('./format');
  it('round-trips a finding and a proposal', () => {
    expect(itemParam({ kind: 'finding', seq: 25 })).toBe('finding-25');
    expect(parseItemParam('finding-25')).toEqual({ kind: 'finding', seq: 25 });
    expect(parseItemParam(itemParam({ kind: 'proposal', proposalId: 'p-0', openedAtSeq: 10 }))).toEqual({ kind: 'proposal', proposalId: 'p-0', openedAtSeq: 0 });
  });
  it('ignores anything malformed', () => {
    expect(parseItemParam('finding-')).toBeNull();
    expect(parseItemParam('<script>')).toBeNull();
    expect(parseItemParam(null)).toBeNull();
  });
});
