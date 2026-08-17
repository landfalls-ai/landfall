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
    }),
    [layout, update],
  );
}
