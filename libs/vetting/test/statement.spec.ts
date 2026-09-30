// statement.spec.ts — a claim's words, twice (spec 20260929-230000,
// FR-018 to FR-020).
import { flattenStatement, keepLines, splitStatement, stagedEvent, projectClaims, STATEMENT_MAX, type VettingEvent } from '../src';
import { projectGovernance } from '../src/governance';

const actor = { humanActorId: 'h-1', agentInstanceId: '', displayName: 'Dana', kind: 'member' as const };

describe('splitStatement', () => {
  it('keeps a one-line statement as it is, with no second copy', () => {
    expect(splitStatement('origin returned 502 at 09:23')).toEqual({ statement: 'origin returned 502 at 09:23' });
  });

  it('flattens line breaks for the statement and keeps them in statementText', () => {
    const raw = 'Line one.\n\n- A: 1\n- B: 2\n\n\n\nSources: x';
    expect(splitStatement(raw)).toEqual({
      statement: 'Line one. - A: 1 - B: 2 Sources: x',
      statementText: 'Line one.\n\n- A: 1\n- B: 2\n\nSources: x',
    });
  });

  it('matches the old sanitiser for anything under the limit', () => {
    const raw = '  a\tb\u0007c   d  ';
    expect(flattenStatement(raw)).toBe('a b c d');
    expect(keepLines(raw)).toBe('a b c d');
  });

  it('marks a cut with an ellipsis and keeps the longer text', () => {
    const raw = 'x'.repeat(3000);
    const { statement, statementText } = splitStatement(raw);
    expect(statement.length).toBe(STATEMENT_MAX);
    expect(statement.endsWith('…')).toBe(true);
    expect(statementText).toBe(raw);
  });
});

describe('claim.staged carries both', () => {
  it('stamps statementText at genesis, for every writer', () => {
    const ev = stagedEvent({ claimClass: 'observation', statement: 'Head.\n- a: 1\n- b: 2', actor }, '2026-09-29T10:00:00.000Z');
    expect(ev.payload['statement']).toBe('Head. - a: 1 - b: 2');
    expect(ev.payload['statementText']).toBe('Head.\n- a: 1\n- b: 2');
    const plain = stagedEvent({ claimClass: 'observation', statement: 'one line', actor }, '2026-09-29T10:00:00.000Z');
    expect('statementText' in plain.payload).toBe(false);
  });

  it('reaches the claim and the governance view, and is blank once withdrawn', () => {
    const staged = stagedEvent({ claimClass: 'observation', statement: 'Head.\n- a: 1\n- b: 2', actor }, '2026-09-29T10:00:00.000Z');
    const events: VettingEvent[] = [{ seq: 5, type: staged.type, payload: staged.payload, occurredAt: '2026-09-29T10:00:00.000Z', actorId: 'h-1', actorType: 'human' } as unknown as VettingEvent];
    const claim = projectClaims(events, { gateEnabled: true }).claims[0];
    expect(claim.statementText).toBe('Head.\n- a: 1\n- b: 2');
    const view = projectGovernance(events as never, { gate: { mode: 'on' } });
    expect(view.items[0].statementText).toBe('Head.\n- a: 1\n- b: 2');
    const withdrawn = [...events, { seq: 6, type: 'claim.withdrawn', payload: { claimSeq: 5, humanActorId: 'h-1' }, occurredAt: '2026-09-29T10:01:00.000Z', actorId: 'h-1', actorType: 'human' } as unknown as VettingEvent];
    const w = projectClaims(withdrawn, { gateEnabled: true }).claims[0];
    expect(w.state).toBe('withdrawn');
    expect(w.statementText).toBeUndefined();
  });
});
