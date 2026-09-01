import { chipKey } from './chipKey';

describe('chipKey (feature 115, US2 bug fix)', () => {
  it('T019: two sessions from the SAME person with different agentInstanceId produce DIFFERENT keys', () => {
    const a = chipKey('user-a', 'agent-1');
    const b = chipKey('user-a', 'agent-2');
    expect(a).not.toBe(b);
  });

  it('two DIFFERENT people never collide even with the same agentInstanceId (defensive, should not occur in practice)', () => {
    const a = chipKey('user-a', 'agent-1');
    const b = chipKey('user-b', 'agent-1');
    expect(a).not.toBe(b);
  });

  it('does NOT collide for two plain members with no edge agent (empty agentInstanceId) — the collision keying purely by agentInstanceId would have had', () => {
    const a = chipKey('user-a', '');
    const b = chipKey('user-b', '');
    expect(a).not.toBe(b);
  });

  it('the same session produces the same key (stable, so React reconciliation is correct across re-renders)', () => {
    expect(chipKey('user-a', 'agent-1')).toBe(chipKey('user-a', 'agent-1'));
  });
});
