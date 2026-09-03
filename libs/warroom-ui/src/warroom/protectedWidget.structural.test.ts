// Structural test — feature 20260903-101046 (US1, T022; research R6). The
// "no prompt can remove or move the protected widget" guarantee is structural,
// and this spec pins the client half of it: the wall never places a protected
// item in the sortable list, so `applyLayout` (the only thing that reads a
// saved order) never sees its id and cannot move it.
//
// The agent-facing half (no tool schema or edge event builder names a widget
// id for mutation) lives in `libs/contracts/test/agent-no-widget-mutation.spec.ts`:
// `@landfall/warroom-ui` is browser-only by construction and has no module
// mapping for `@landfall/contracts` or `@landfall/edge-consolidation` (see
// `package.json` `landfall.why` and `warroom/isDirectedAddress.ts`).
import { splitWallItems, type WallItem } from './CanvasWall';
import { applyLayout, moveInOrder, type CanvasLayout } from './state/canvasLayout';

const item = (id: string, protectedItem?: true): WallItem => ({
  id,
  ...(protectedItem ? { protected: true as const } : {}),
  render: () => null,
});

describe('protected widget: the wall split keeps protected ids away from the layout (T022)', () => {
  it('splitWallItems never puts a protected item in the sortable list, in any position', () => {
    for (const items of [
      [item('gov', true), item('a'), item('b')],
      [item('a'), item('gov', true), item('b')],
      [item('a'), item('b'), item('gov', true)],
    ]) {
      const { protected: protectedItems, sortable } = splitWallItems(items);
      expect(protectedItems.map((i) => i.id)).toEqual(['gov']);
      expect(sortable.map((i) => i.id)).toEqual(['a', 'b']);
    }
  });

  it('applyLayout cannot move a protected id: a saved order listing it last leaves the lane untouched', () => {
    const items = [item('gov', true), item('a'), item('b')];
    const { protected: protectedItems, sortable } = splitWallItems(items);
    const saved: CanvasLayout = { v: 1, order: ['b', 'a', 'gov'], size: {} };
    const ordered = applyLayout(sortable.map((i) => i.id), saved);
    expect(ordered).toEqual(['b', 'a']);
    expect(ordered).not.toContain('gov');
    // The lane renders in the given order, whatever the saved order says.
    expect(protectedItems.map((i) => i.id)).toEqual(['gov']);
  });

  it('two protected items keep their given order even when the saved order reverses them', () => {
    const { protected: protectedItems, sortable } = splitWallItems([item('p1', true), item('p2', true), item('a')]);
    const saved: CanvasLayout = { v: 1, order: ['p2', 'p1', 'a'], size: {} };
    expect(applyLayout(sortable.map((i) => i.id), saved)).toEqual(['a']);
    expect(protectedItems.map((i) => i.id)).toEqual(['p1', 'p2']);
  });

  it('a drag that names a protected id is a no-op on the sortable order', () => {
    // `CanvasWall.onDragEnd` passes only sortable ids; even if a protected id
    // reached `moveInOrder`, it is absent from the list and nothing moves.
    const sortableIds = ['a', 'b'];
    expect(moveInOrder(sortableIds, 'gov', 'a')).toEqual(['a', 'b']);
    expect(moveInOrder(sortableIds, 'a', 'gov')).toEqual(['a', 'b']);
  });

  it('applyLayout is unchanged for a wall with no protected item', () => {
    const saved: CanvasLayout = { v: 1, order: ['b'], size: {} };
    expect(applyLayout(['a', 'b', 'c'], saved)).toEqual(['b', 'a', 'c']);
  });
});
