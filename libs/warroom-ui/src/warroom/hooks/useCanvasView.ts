// useCanvasView — feature 20260904-130050. React binding for the pure
// `state/canvasView.ts`: load the viewer's window/live choice for one room on
// mount, expose setters, persist on change.
import React from 'react';
import { loadView, saveView, viewKey, withLive, withWindow, type CanvasView, type CanvasWindowChoice, type LiveInterval } from '../state/canvasView';

export interface CanvasViewApi {
  view: CanvasView;
  setWindow: (w: CanvasWindowChoice) => void;
  setLive: (live: boolean, intervalMs?: LiveInterval) => void;
}

export function useCanvasView(slug: string, incident: string): CanvasViewApi {
  const key = viewKey(slug, incident);
  const [view, setView] = React.useState<CanvasView>(() => loadView(key));
  React.useEffect(() => {
    setView(loadView(key));
  }, [key]);
  const update = React.useCallback(
    (next: CanvasView) => {
      setView(next);
      saveView(key, next);
    },
    [key],
  );
  return React.useMemo(
    () => ({
      view,
      setWindow: (w) => update(withWindow(view, w)),
      setLive: (live, intervalMs) => update(withLive(view, live, intervalMs)),
    }),
    [view, update],
  );
}
