import { answersFor, attachAutoReplies } from './answers';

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

describe('attachAutoReplies (FR-021)', () => {
  const q = { seq: 1, type: 'chat.message', payload: { text: 'what is the issue?', displayName: 'jhonny' } };
  const denied = { seq: 2, type: 'agent.query', payload: { denied: true } };
  const reply = { seq: 3, type: 'agent.message', payload: { text: 'Re: …', disclosedAsTemplated: true, inReplyToSeq: 1 } };
  const real = { seq: 4, type: 'agent.message', payload: { text: 'a synthesized answer' } };
  it('moves the templated reply directly under its question, keeps the rest in order', () => {
    expect(attachAutoReplies([q, denied, reply, real]).map((e) => e.seq)).toEqual([1, 3, 2, 4]);
  });
  it('an orphan reply keeps its own place; non-templated replies are untouched', () => {
    expect(attachAutoReplies([denied, reply, real]).map((e) => e.seq)).toEqual([2, 3, 4]);
  });
});

describe('email-shaped asker names and quoted-question fallback (follow-up)', () => {
  it('@jhonny answers a question asked as jhonny@landfalls.ai', () => {
    const m = answersFor([ask(1, 'jhonny@landfalls.ai'), find(2, '@jhonny re "what is the issue?"')]);
    expect(m.get(1)?.map((a) => a.seq)).toEqual([2]);
  });
  it('an auto-reply whose inReplyToSeq is missing snaps under the question it quotes', () => {
    const q = { seq: 1, type: 'chat.message', payload: { text: 'what is the issue ?', displayName: 'jhonny@landfalls.ai' } };
    const denied = { seq: 2, type: 'agent.query', payload: { denied: true } };
    const reply = { seq: 3, type: 'agent.message', payload: { text: 'Re: "what is the issue ?" — still gathering signal', disclosedAsTemplated: true } };
    expect(attachAutoReplies([q, denied, reply]).map((e) => e.seq)).toEqual([1, 3, 2]);
  });
});
