import {
  applyLayout,
  CARD_MIN_HEIGHT,
  layoutKey,
  loadLayout,
  moveInOrder,
  pruneLayout,
  saveLayout,
  withOrder,
  withSize,
  EMPTY_LAYOUT,
} from './canvasLayout';

describe('canvasLayout (FR-016/FR-017)', () => {
  it('saved order kept, new ids appended, stale ids ignored', () => {
    const layout = withOrder(EMPTY_LAYOUT, ['b', 'zz', 'a']);
    expect(applyLayout(['a', 'b', 'c'], layout)).toEqual(['b', 'a', 'c']);
  });
  it('moveInOrder moves a card before the target', () => {
    expect(moveInOrder(['a', 'b', 'c'], 'c', 'a')).toEqual(['c', 'a', 'b']);
    expect(moveInOrder(['a', 'b', 'c'], 'x', 'a')).toEqual(['a', 'b', 'c']);
  });
  it('size roundtrips through storage with clamping and pruning', () => {
    const key = layoutKey('acme', 'i-1', 'shared');
    let layout = withSize(EMPTY_LAYOUT, 'a', { h: 40, span: 2 });
    layout = withSize(layout, 'gone', { h: 300 });
    saveLayout(key, pruneLayout(withOrder(layout, ['gone', 'a']), ['a']));
    const back = loadLayout(key);
    expect(back.order).toEqual(['a']);
    expect(back.size).toEqual({ a: { h: CARD_MIN_HEIGHT, span: 2 } });
  });
  it('garbage in storage yields an empty layout', () => {
    window.localStorage.setItem('k', '{not json');
    expect(loadLayout('k')).toEqual({ v: 1, order: [], size: {} });
    window.localStorage.setItem('k', JSON.stringify({ v: 2, order: ['a'] }));
    expect(loadLayout('k').order).toEqual([]);
  });
});
