import { countFindings, isFindingEvent, isNote } from './findings';

describe('countFindings', () => {
  const ev = (type: string, payload: Record<string, unknown> = {}) => ({ type, payload });
  it('counts agent and edge findings, not notes or anything else', () => {
    const events = [
      ev('agent.finding', { text: 'a' }),
      ev('edge.finding', { text: 'b' }),
      ev('edge.finding', { text: '@jhonny re', contributionKind: 'note' }),
      ev('edge.hypothesis', {}),
      ev('agent.query', {}),
      ev('chat.message', {}),
    ];
    expect(countFindings(events)).toBe(2);
  });
  it('an edge.finding without the marker is a finding (older CLI, unchanged behaviour)', () => {
    expect(isFindingEvent(ev('edge.finding', {}))).toBe(true);
    expect(isNote(undefined)).toBe(false);
  });
});
