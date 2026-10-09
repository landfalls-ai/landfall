// useWindowOverrides — feature 20260921-102919 (research R4). React binding for
// the pure `state/canvasOverrides.ts`, mirroring `useHiddenWidgets`: load the
// viewer's per-widget zoom windows for one (incident, scope) on mount, prune
// them whenever the ids on the canvas change, expose set / clear, persist on
// change. Lives in the page because both the batched read (`useLiveWidgets`)
// and the card chrome (`CanvasPanel`) need the same map.
import React from 'react';
import {
  loadOverrides,
  overridesKey,
  pruneOverrides,
  saveOverrides,
  withOverride,
  withoutOverride,
  type CanvasOverrides,
  type OverrideWindow,
} from '../state/canvasOverrides';

export interface WindowOverridesApi {
  overrides: Record<string, OverrideWindow>;
  set: (id: string, w: OverrideWindow) => void;
  clear: (id: string) => void;
}

/**
 * An EMPTY canvas is "not loaded yet" (the events query starts as `[]`), not
 * "every zoomed widget is gone": `pruneOverrides` already returns its input
 * unchanged for `[]`, so a reload never wipes the viewer's zooms.
 */
export function useWindowOverrides(slug: string, incident: string, scope: string, presentIds: readonly string[]): WindowOverridesApi {
  const key = overridesKey(slug, incident, scope);
  const presentRef = React.useRef(presentIds);
  presentRef.current = presentIds;
  const [state, setState] = React.useState<CanvasOverrides>(() => pruneOverrides(loadOverrides(key), presentIds));
  // A key change (another incident or scope) reloads from storage.
  React.useEffect(() => {
    setState(pruneOverrides(loadOverrides(key), presentRef.current));
  }, [key]);
  // Every change to the ids on the canvas prunes the overrides (and persists the prune).
  const presentKey = presentIds.join(' ');
  React.useEffect(() => {
    setState((cur) => {
      const pruned = pruneOverrides(cur, presentRef.current);
      if (pruned === cur) return cur;
      saveOverrides(key, pruned);
      return pruned;
    });
  }, [key, presentKey]);
  const update = React.useCallback(
    (next: CanvasOverrides) => {
      setState(next);
      saveOverrides(key, next);
    },
    [key],
  );
  return React.useMemo(
    () => ({
      overrides: state.windows,
      set: (id, w) => update(withOverride(state, id, w)),
      clear: (id) => update(withoutOverride(state, id)),
    }),
    [state, update],
  );
}
