import { groupChatRows, isQueryGroup } from './coalesceQueries';

const q = (seq: number, denied = true) => ({ seq, type: 'agent.query', payload: { denied, resource: 'logs' } });
const eq = (seq: number, who: string) => ({ seq, type: 'edge.query', payload: { source: 'edge', operation: 'search', humanActorId: `h-${who}`, displayName: who } });
const chat = (seq: number) => ({ seq, type: 'chat.message', payload: { text: 'hi' } });
const join = (seq: number, who: string) => ({ seq, type: 'edge.participant.joined', payload: { humanActorId: `h-${who}`, displayName: who } });

describe('groupChatRows (FR-005, widened 2026-09-13)', () => {
  it('even a lone query is folded into an activity line', () => {
    const rows = groupChatRows([chat(1), q(2), chat(3)]);
    expect(rows).toHaveLength(3);
    expect(isQueryGroup(rows[1])).toBe(true);
  });
  it('77 consecutive denied queries become one group', () => {
    const rows = groupChatRows(Array.from({ length: 77 }, (_, i) => q(i + 1)));
    expect(rows).toHaveLength(1);
    const g = rows[0];
    expect(isQueryGroup(g) && g.total === 77 && g.denied === 77 && g.firstSeq === 1).toBe(true);
  });
  it('interleaved chat splits groups and counts denied vs allowed', () => {
    const rows = groupChatRows([q(1), q(2, false), chat(3), q(4), q(5), q(6)]);
    expect(rows).toHaveLength(3);
    const a = rows[0];
    const b = rows[2];
    expect(isQueryGroup(a) && a.total === 2 && a.denied === 1).toBe(true);
    expect(isQueryGroup(b) && b.total === 3 && b.denied === 3).toBe(true);
  });
  it("companions' edge.query rows fold into the same activity line and name who queried", () => {
    const rows = groupChatRows([q(1), eq(2, 'carol'), eq(3, 'carol'), eq(4, 'bob'), chat(5)]);
    expect(rows).toHaveLength(2);
    const g = rows[0];
    expect(isQueryGroup(g) && g.total === 4 && g.by).toEqual(['Beacon', 'carol', 'bob']);
  });
  it('consecutive joins by the same person collapse to one; a different person still shows', () => {
    const rows = groupChatRows([join(1, 'bob'), join(2, 'bob'), join(3, 'carol'), join(4, 'bob')]);
    expect(rows.map((r) => (isQueryGroup(r) ? 'group' : r.seq))).toEqual([1, 3, 4]);
  });
});
