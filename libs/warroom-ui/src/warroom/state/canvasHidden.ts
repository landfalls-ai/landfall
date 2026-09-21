// canvasHidden — feature 20260921-092354 (widget menu + info view, research R5,
// data-model §3). Which cards one viewer has hidden from their wall, per
// incident and per scope, a sibling of `canvasLayout.ts` in the same storage
// and under the same rule: a hidden set is how one person likes to look at
// the room, not a fact about the incident. Never sent to the server. The
// status and remediation cards can never be hidden (FR-025), by id: nothing
// sets `WallItem.protected` any more. Pure functions here; the hook
// (`hooks/useHiddenWidgets.ts`) is the only place that touches React.
import { STATUS_WIDGET_ID } from '../../widgets/statusOverlay';
import { REMEDIATION_WIDGET_ID } from '../suggestions';

export interface CanvasHidden {
  v: 1;
  ids: string[];
}

export const EMPTY_HIDDEN: CanvasHidden = { v: 1, ids: [] };

/** Ids that are never written and ignored on load. */
export const NEVER_HIDDEN: readonly string[] = [STATUS_WIDGET_ID, REMEDIATION_WIDGET_ID];

export function hiddenKey(slug: string, incident: string, scope: string): string {
  return `landfall.warroom.canvasHidden.${slug}.${incident}.${scope}`;
}

function sanitize(ids: readonly string[]): string[] {
  const out: string[] = [];
  for (const id of ids) if (!NEVER_HIDDEN.includes(id) && !out.includes(id)) out.push(id);
  return out;
}

/** Drops ids that are not on the canvas any more (called on load and on save). */
export function pruneHidden(hidden: CanvasHidden, presentIds: readonly string[]): CanvasHidden {
  const present = new Set(presentIds);
  return { v: 1, ids: sanitize(hidden.ids.filter((id) => present.has(id))) };
}

export function withHidden(hidden: CanvasHidden, id: string): CanvasHidden {
  if (NEVER_HIDDEN.includes(id) || hidden.ids.includes(id)) return hidden;
  return { v: 1, ids: [...hidden.ids, id] };
}

export function withoutHidden(hidden: CanvasHidden, id: string): CanvasHidden {
  if (!hidden.ids.includes(id)) return hidden;
  return { v: 1, ids: hidden.ids.filter((x) => x !== id) };
}

export function loadHidden(key: string): CanvasHidden {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return { v: 1, ids: [] };
    const parsed = JSON.parse(raw) as Partial<CanvasHidden>;
    if (parsed.v !== 1 || !Array.isArray(parsed.ids)) return { v: 1, ids: [] };
    return { v: 1, ids: sanitize(parsed.ids.filter((x): x is string => typeof x === 'string')) };
  } catch {
    return { v: 1, ids: [] };
  }
}

export function saveHidden(key: string, hidden: CanvasHidden): void {
  try {
    window.localStorage.setItem(key, JSON.stringify({ v: 1, ids: sanitize(hidden.ids) }));
  } catch {
    // storage full or unavailable: hiding is a convenience, never a fact
  }
}
