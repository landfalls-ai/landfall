import { projectInvestigators, ROSTER_STALE_MS } from './investigators';

const T0 = Date.parse('2026-08-17T07:00:00Z');
const at = (m: number) => new Date(T0 + m * 60_000).toISOString();
const ev = (type: string, m: number, agent = 'a1', extra: Record<string, unknown> = {}) => ({
  type,
  occurredAt: at(m),
  payload: { humanActorId: 'u1', agentInstanceId: agent, displayName: 'jhonny', edgeAgentLabel: 'edge-agent', kind: 'member', ...extra },
});

describe('projectInvestigators (FR-012)', () => {
  it('an investigator who left is still listed, as left', () => {
    const roster = projectInvestigators(
      [ev('edge.participant.joined', 0), ev('edge.widget', 5), ev('edge.participant.left', 10)],
      [],
      T0 + 60 * 60_000,
    );
    expect(roster).toHaveLength(1);
    expect(roster[0]).toMatchObject({ humanActorId: 'u1', displayName: 'jhonny', edgeAgentLabel: 'edge-agent', state: 'left' });
  });
  it('no left event and silent beyond the stale window ⇒ away; recent ⇒ present', () => {
    const events = [ev('edge.participant.joined', 0), ev('edge.finding', 5)];
    expect(projectInvestigators(events, [], T0 + 5 * 60_000 + ROSTER_STALE_MS + 1)[0].state).toBe('away');
    expect(projectInvestigators(events, [], T0 + 5 * 60_000 + 1000)[0].state).toBe('present');
  });
  it('live presence refines the state', () => {
    const events = [ev('edge.participant.joined', 0)];
    const roster = projectInvestigators(events, [{ humanActorId: 'u1', agentInstanceId: 'a1', status: 'present' }], T0 + 60 * 60_000);
    expect(roster[0].state).toBe('present');
  });
  it('three sessions of one person are three entries; a left one sorts last', () => {
    const roster = projectInvestigators(
      [ev('edge.participant.joined', 0, 'a1'), ev('edge.participant.joined', 1, 'a2'), ev('edge.participant.joined', 2, 'a3'), ev('edge.participant.left', 3, 'a1')],
      [{ humanActorId: 'u1', agentInstanceId: 'a2', status: 'present' }],
      T0 + 4 * 60_000,
    );
    expect(roster.map((r) => [r.agentInstanceId, r.state])).toEqual([['a2', 'present'], ['a3', 'present'], ['a1', 'left']]);
  });
  it('never exposes anything but names on the entry used for labels', () => {
    const roster = projectInvestigators([ev('edge.widget', 0, 'a1', { displayName: undefined })], [], T0);
    expect(roster[0].displayName).toBeUndefined();
    expect(roster[0].edgeAgentLabel).toBe('edge-agent');
  });
});
