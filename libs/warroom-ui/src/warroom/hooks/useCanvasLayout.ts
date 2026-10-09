// useCanvasLayout — feature 20260817-095429 (FR-016). React binding for the
// pure `state/canvasLayout.ts`: load the viewer's arrangement for one
// (incident, scope) on mount, expose reorder + resize, persist on change.
import React from 'react';
import {
  applyLayout,
  layoutKey,
  loadLayout,
  moveInOrder,
  pruneLayout,
  saveLayout,
  withOrder,
  withSize,
  type CanvasLayout,
  type CardSize,
} from '../state/canvasLayout';

export interface CanvasLayoutApi {
  order: (ids: readonly string[]) => string[];
  sizeOf: (id: string) => CardSize;
  move: (ids: readonly string[], fromId: string, toId: string) => void;
  resize: (id: string, size: CardSize) => void;
  reset: () => void;
  /**
   * 20260921-190000 (shared canvas wall): the current arrangement AS A WHOLE,
   * scoped to `ids` (the wall's current sortable items) — what "Share this
   * arrangement" sends. `order`/`sizeOf` above are read one call at a time
   * (a value per id, an id list applying the saved order to a given set);
   * this composes both into the one `CanvasLayout` a share's payload needs,
   * dropping any stale `size` entry for an id no longer present rather than
   * sharing dead weight.
   */
  snapshot: (ids: readonly string[]) => CanvasLayout;
  /**
   * 20260921-190000: replace the WHOLE layout at once — what adopting a
   * shared arrangement does. Deliberately no `ids` pruning: an adopted
   * arrangement is taken as given, not reconciled against what this viewer's
   * wall currently shows (unlike `move`, which prunes hidden cards from the
   * arrangement it's SAVING — an adopted one is being LOADED).
   */
  replaceAll: (next: CanvasLayout) => void;
}

export function useCanvasLayout(slug: string, incident: string, scope: string): CanvasLayoutApi {
  const key = layoutKey(slug, incident, scope);
  const [layout, setLayout] = React.useState<CanvasLayout>(() => loadLayout(key));
  React.useEffect(() => {
    setLayout(loadLayout(key));
  }, [key]);
  const update = React.useCallback(
    (next: CanvasLayout, ids?: readonly string[]) => {
      const pruned = ids ? pruneLayout(next, ids) : next;
      setLayout(pruned);
      saveLayout(key, pruned);
    },
    [key],
  );
  return React.useMemo(
    () => ({
      order: (ids) => applyLayout(ids, layout),
      sizeOf: (id) => layout.size[id] ?? {},
      move: (ids, fromId, toId) => update(withOrder(layout, moveInOrder(applyLayout(ids, layout), fromId, toId)), ids),
      resize: (id, size) => update(withSize(layout, id, size)),
      reset: () => update({ v: 1, order: [], size: {} }),
      snapshot: (ids) => {
        const ord = applyLayout(ids, layout);
        const size: Record<string, CardSize> = {};
        for (const id of ord) if (layout.size[id]) size[id] = layout.size[id];
        return { v: 1, order: ord, size };
      },
      replaceAll: (next) => update(next),
    }),
    [layout, update],
  );
}
