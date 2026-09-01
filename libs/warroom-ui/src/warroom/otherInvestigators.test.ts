import { otherInvestigators, type EdgeTrailEvent } from './otherInvestigators';

function edgeFinding(humanActorId: string, text: string, extra: Partial<EdgeTrailEvent['payload']> = {}, seq = 1): EdgeTrailEvent {
  return { seq, type: 'edge.finding', payload: { humanActorId, text, ...extra } };
}

describe('otherInvestigators (feature 115, US3)', () => {
  it('T023/SC-004: includes another investigator\'s finding when opening a DIFFERENT investigator\'s sub-investigation', () => {
    const events: EdgeTrailEvent[] = [
      edgeFinding('user-a', 'origin pool unhealthy', { displayName: 'Alice' }, 1),
      edgeFinding('user-b', 'DB pool exhausted', { displayName: 'Bob' }, 2),
    ];
    const groups = otherInvestigators(events, 'user-a');
    expect(groups).toHaveLength(1);
    expect(groups[0].humanActorId).toBe('user-b');
    expect(groups[0].displayName).toBe('Bob');
    expect(groups[0].trail).toHaveLength(1);
  });

  it('excludes the FOCUSED investigator\'s own events', () => {
    const events: EdgeTrailEvent[] = [
      edgeFinding('user-a', 'origin pool unhealthy', {}, 1),
      edgeFinding('user-b', 'DB pool exhausted', {}, 2),
    ];
    const groups = otherInvestigators(events, 'user-a');
    expect(groups.some((g) => g.humanActorId === 'user-a')).toBe(false);
  });

  it('T024/FR-008: NEVER includes the diagnosis agent\'s agent.* family, regardless of who is viewed', () => {
    const events: EdgeTrailEvent[] = [
      { seq: 1, type: 'agent.finding', payload: { text: 'origin 502s spiking' } },
      { seq: 2, type: 'agent.hypothesis.raised', payload: { statement: 'origin regression' } },
      edgeFinding('user-b', 'DB pool exhausted', {}, 3),
    ];
    const groups = otherInvestigators(events, 'user-a');
    expect(groups).toHaveLength(1);
    expect(groups[0].humanActorId).toBe('user-b');
    // No group is ever keyed by an empty/absent humanActorId (which is what
    // an agent.* event's payload would produce if it were accidentally
    // included — this asserts the exclusion is real, not incidental).
    expect(groups.every((g) => g.humanActorId.length > 0)).toBe(true);
  });

  it('T025 (Edge Case 3): a single-investigator room produces an empty list — no misleading placeholder group', () => {
    const events: EdgeTrailEvent[] = [edgeFinding('user-a', 'origin pool unhealthy', {}, 1)];
    expect(otherInvestigators(events, 'user-a')).toEqual([]);
  });

  it('groups multiple events from the SAME other investigator under one entry', () => {
    const events: EdgeTrailEvent[] = [
      edgeFinding('user-b', 'DB pool exhausted', { displayName: 'Bob' }, 1),
      { seq: 2, type: 'edge.query', payload: { humanActorId: 'user-b', source: 'cloudwatch', operation: 'getMetricData', resource: 'db/connections' } },
    ];
    const groups = otherInvestigators(events, 'user-a');
    expect(groups).toHaveLength(1);
    expect(groups[0].trail).toHaveLength(2);
  });

  it('a malformed event with no humanActorId is skipped, not grouped under an empty key', () => {
    const events: EdgeTrailEvent[] = [{ seq: 1, type: 'edge.finding', payload: { text: 'no attribution' } }];
    expect(otherInvestigators(events, 'user-a')).toEqual([]);
  });
});
