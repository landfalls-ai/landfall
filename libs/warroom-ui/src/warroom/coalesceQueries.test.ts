import { groupChatRows, isQueryGroup } from './coalesceQueries';

const q = (seq: number, denied = true) => ({ seq, type: 'agent.query', payload: { denied, resource: 'logs' } });
const chat = (seq: number) => ({ seq, type: 'chat.message', payload: { text: 'hi' } });

describe('groupChatRows (FR-005)', () => {
  it('a lone query stays a row', () => {
    const rows = groupChatRows([chat(1), q(2), chat(3)]);
    expect(rows).toHaveLength(3);
    expect(isQueryGroup(rows[1])).toBe(false);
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
});
