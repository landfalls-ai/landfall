import { groupParticipantsByHuman } from './groupParticipants';

describe('groupParticipantsByHuman', () => {
  it('folds one row per person, listing their agents and summing contributions', () => {
    const rows = groupParticipantsByHuman([
      { humanActorId: 'h-bob', agentInstanceId: 'a1', displayName: 'collab-bob', edgeAgentLabel: 'bob-1', contributions: 2, items: ['finding: x'] },
      { humanActorId: 'h-bob', agentInstanceId: 'a2', displayName: 'collab-bob', edgeAgentLabel: 'bob-observer', contributions: 1, items: ['queried edge/search'] },
      { humanActorId: 'h-carol', agentInstanceId: 'a3', displayName: 'collab-carol', edgeAgentLabel: 'carol-1', contributions: 1, items: ['shared artifact'] },
      { humanActorId: 'diagnosis-agent', displayName: 'Diagnosis Agent', contributions: 6, items: ['hypothesis'] },
    ]);
    expect(rows).toHaveLength(3);
    const bob = rows.find((r) => r.humanActorId === 'h-bob')!;
    expect(bob.agentLabels).toEqual(['bob-1', 'bob-observer']);
    expect(bob.contributions).toBe(3);
    expect(bob.items).toEqual(['finding: x', 'queried edge/search']);
  });
  it('keeps an empty input empty', () => {
    expect(groupParticipantsByHuman([])).toEqual([]);
  });
});
