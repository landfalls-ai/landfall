import {
  applyLayout,
  CARD_MAX_HEIGHT,
  CARD_MIN_HEIGHT,
  layoutKey,
  loadLayout,
  moveInOrder,
  pruneLayout,
  sanitizeLayout,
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
  // 20260921-190000: the two constants moved to @landfall/widget-catalog and are
  // re-exported here — the values must not have moved with them.
  it('re-exports the same card-size bounds', () => {
    expect(CARD_MIN_HEIGHT).toBe(160);
    expect(CARD_MAX_HEIGHT).toBe(1200);
  });
  // sanitizeLayout is loadLayout's own parsing, factored out so the shared-layout
  // fold (an event payload, already parsed — never a JSON string) applies the
  // identical rules loadLayout applies to its localStorage value.
  it('sanitizeLayout accepts an already-parsed value with the same rules loadLayout applies', () => {
    // Clamping is `withSize`'s job (before a save), not the parser's — a value
    // already in storage or on the wire is trusted numerically, only shaped.
    expect(sanitizeLayout({ v: 1, order: ['a', 2, 'b'], size: { a: { h: 40, span: 2 }, b: { span: 9 } } })).toEqual({
      v: 1,
      order: ['a', 'b'],
      size: { a: { h: 40, span: 2 }, b: {} },
    });
    expect(sanitizeLayout({ v: 2, order: ['a'] })).toEqual({ v: 1, order: [], size: {} });
    expect(sanitizeLayout(null)).toEqual({ v: 1, order: [], size: {} });
    expect(sanitizeLayout(undefined)).toEqual({ v: 1, order: [], size: {} });
  });
});
