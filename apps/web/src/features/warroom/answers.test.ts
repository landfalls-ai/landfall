import { answersFor } from './answers';

const ask = (seq: number, name = 'jhonny') => ({ seq, type: 'chat.message', payload: { text: 'what is the issue?', displayName: name } });
const find = (seq: number, text: string) => ({ seq, type: 'edge.finding', occurredAt: '2026-08-17T08:06:00Z', payload: { text, displayName: 'jhonny', edgeAgentLabel: 'edge-agent' } });

describe('answersFor (FR-022)', () => {
  it('links a later @-mention to the question', () => {
    const m = answersFor([ask(1), find(9, '@jhonny re "what is the issue?" — the alert is driven by …')]);
    expect(m.get(1)?.map((a) => a.seq)).toEqual([9]);
    expect(m.get(1)?.[0].displayName).toBe('jhonny');
  });
  it('no mention, no link; mention of a longer name is not a prefix match', () => {
    expect(answersFor([ask(1), find(2, 'root cause: …')]).size).toBe(0);
    expect(answersFor([ask(1, 'jo'), find(2, '@john here')]).size).toBe(0);
  });
  it('two answers accumulate; earlier findings never answer later questions', () => {
    const m = answersFor([find(1, '@jhonny early'), ask(2), find(3, '@Jhonny: one'), find(4, '@jhonny, two')]);
    expect(m.get(2)?.map((a) => a.seq)).toEqual([3, 4]);
  });
});
