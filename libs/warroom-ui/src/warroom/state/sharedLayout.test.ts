import { latestSharedLayout } from './sharedLayout';

const share = (seq: number, scope: string, order: string[], sharedBy?: string) => ({
  type: 'canvas.layout.saved',
  seq,
  payload: { scope, layout: { v: 1, order, size: {} }, ...(sharedBy ? { displayName: sharedBy } : {}) },
});

describe('latestSharedLayout', () => {
  it('finds nothing when nothing was ever shared for this scope', () => {
    expect(latestSharedLayout([], 'shared')).toBeNull();
    expect(latestSharedLayout([{ type: 'incident.opened', seq: 0, payload: {} }], 'shared')).toBeNull();
  });
  it('the latest share wins by SEQ, not by array position', () => {
    const events = [share(5, 'shared', ['a']), share(2, 'shared', ['b'])]; // out of order on purpose
    expect(latestSharedLayout(events, 'shared')?.layout.order).toEqual(['a']);
    expect(latestSharedLayout(events, 'shared')?.seq).toBe(5);
  });
  it('two scopes are independent', () => {
    const events = [share(1, 'shared', ['a']), share(2, 'sub:h-dana', ['b'])];
    expect(latestSharedLayout(events, 'shared')?.layout.order).toEqual(['a']);
    expect(latestSharedLayout(events, 'sub:h-dana')?.layout.order).toEqual(['b']);
    expect(latestSharedLayout(events, 'sub:someone-else')).toBeNull();
  });
  it('carries the stamped sharer name', () => {
    expect(latestSharedLayout([share(1, 'shared', ['a'], 'Dana')], 'shared')?.sharedBy).toBe('Dana');
    expect(latestSharedLayout([share(1, 'shared', ['a'])], 'shared')?.sharedBy).toBeUndefined();
  });
  it('ignores an event of a different type', () => {
    expect(latestSharedLayout([{ type: 'widget.pinned', seq: 1, payload: { scope: 'shared' } }], 'shared')).toBeNull();
  });
  it('skips a malformed payload rather than throwing, and an earlier valid share still wins', () => {
    const corrupt = { type: 'canvas.layout.saved', seq: 5, payload: { scope: 'shared', layout: 'not-an-object' } };
    const events = [share(1, 'shared', ['a']), corrupt];
    expect(() => latestSharedLayout(events, 'shared')).not.toThrow();
    expect(latestSharedLayout(events, 'shared')?.seq).toBe(1);
  });
  it('a row with no seq is skipped (never a candidate)', () => {
    const noSeq = { type: 'canvas.layout.saved', payload: { scope: 'shared', layout: { v: 1, order: ['x'], size: {} } } };
    expect(latestSharedLayout([noSeq], 'shared')).toBeNull();
  });
});
