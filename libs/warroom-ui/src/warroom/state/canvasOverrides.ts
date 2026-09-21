// canvasOverrides — feature 20260921-102919 (widget brush zoom, research R4,
// data-model §2). Which widgets one viewer has zoomed to a narrower window than
// the canvas, per incident and per scope, a sibling of `canvasHidden.ts` in
// the same storage and under the same rule: a zoom is how one person looks at
// a chart, not a fact about the incident. Never sent to the server as state
// (it rides the batched read as `windows`). Pure functions here; the hook
// (`hooks/useWindowOverrides.ts`) is the only place that touches React.
import { parseWindow } from '@landfall/widget-catalog';

export interface OverrideWindow {
  from: string;
  to: string;
}

export interface CanvasOverrides {
  v: 1;
  windows: Record<string, OverrideWindow>;
}

export const EMPTY_OVERRIDES: CanvasOverrides = { v: 1, windows: {} };

export function overridesKey(slug: string, incident: string, scope: string): string {
  return `landfall.warroom.canvasOverrides.${slug}.${incident}.${scope}`;
}

/** A window is kept only when `parseWindow` accepts it (well-formed, ordered, not future, bounded). */
function validWindow(w: unknown, now: number): OverrideWindow | undefined {
  if (!w || typeof w !== 'object') return undefined;
  const o = w as Record<string, unknown>;
  if (typeof o.from !== 'string' || typeof o.to !== 'string') return undefined;
  const parsed = parseWindow({ from: o.from, to: o.to }, now);
  if ('error' in parsed) return undefined;
  return { from: o.from, to: o.to };
}

/** Drops ids that are not on the canvas any more. An EMPTY canvas is "not loaded yet", never a reason to prune. */
export function pruneOverrides(o: CanvasOverrides, presentIds: readonly string[]): CanvasOverrides {
  if (presentIds.length === 0) return o;
  const present = new Set(presentIds);
  const windows: Record<string, OverrideWindow> = {};
  let dropped = false;
  for (const [id, w] of Object.entries(o.windows)) {
    if (present.has(id)) windows[id] = w;
    else dropped = true;
  }
  return dropped ? { v: 1, windows } : o;
}

export function withOverride(o: CanvasOverrides, id: string, w: OverrideWindow): CanvasOverrides {
  const cur = o.windows[id];
  if (cur && cur.from === w.from && cur.to === w.to) return o;
  return { v: 1, windows: { ...o.windows, [id]: { from: w.from, to: w.to } } };
}

export function withoutOverride(o: CanvasOverrides, id: string): CanvasOverrides {
  if (!(id in o.windows)) return o;
  const windows = { ...o.windows };
  delete windows[id];
  return { v: 1, windows };
}

export function loadOverrides(key: string, now: number = Date.now()): CanvasOverrides {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return { v: 1, windows: {} };
    const parsed = JSON.parse(raw) as Partial<CanvasOverrides>;
    if (parsed.v !== 1 || !parsed.windows || typeof parsed.windows !== 'object' || Array.isArray(parsed.windows)) return { v: 1, windows: {} };
    const windows: Record<string, OverrideWindow> = {};
    for (const [id, w] of Object.entries(parsed.windows as Record<string, unknown>)) {
      const valid = validWindow(w, now);
      if (valid) windows[id] = valid;
    }
    return { v: 1, windows };
  } catch {
    return { v: 1, windows: {} };
  }
}

export function saveOverrides(key: string, o: CanvasOverrides): void {
  try {
    window.localStorage.setItem(key, JSON.stringify({ v: 1, windows: o.windows }));
  } catch {
    // storage full or unavailable: a zoom is a convenience, never a fact
  }
}
