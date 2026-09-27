// canvasLayout — feature 20260817-095429 (FR-016/FR-017). A viewer's OWN
// arrangement of the widget wall: card order plus per-card size, per
// incident and per scope (shared canvas / one sub-investigation), kept in
// localStorage like `chatLayout.ts` and `theme.ts` already do. Never sent to
// the server on its own — feature 20260921-190000 lets a viewer explicitly
// PUBLISH one (`hooks/useSharedLayout.ts`), which is a different act from
// this module ever sending one itself. Pure functions here; the hook
// (`hooks/useCanvasLayout.ts`) is the only place that touches React.
import { CARD_MIN_HEIGHT, CARD_MAX_HEIGHT } from '@landfall/widget-catalog';

export interface CardSize {
  /** Card height in px (content area scrolls inside). */
  h?: number;
  /** Width multiplier of the card's default flex basis (1 = default). */
  span?: 1 | 2 | 3;
}

export interface CanvasLayout {
  v: 1;
  order: string[];
  size: Record<string, CardSize>;
}

export const EMPTY_LAYOUT: CanvasLayout = { v: 1, order: [], size: {} };
// 20260921-190000: moved to `@landfall/widget-catalog` — the shared payload
// schema (`libs/contracts`) needs the same two numbers, and contracts cannot
// depend on this package (the dependency runs the other way). Re-exported
// here so every existing import from THIS module keeps working unchanged.
export { CARD_MIN_HEIGHT, CARD_MAX_HEIGHT };

export function layoutKey(slug: string, incident: string, scope: string): string {
  return `landfall.warroom.canvasLayout.${slug}.${incident}.${scope}`;
}

/** Saved order first (only ids that still exist), then anything new, in given order. */
export function applyLayout(ids: readonly string[], layout: CanvasLayout): string[] {
  const present = new Set(ids);
  const kept = layout.order.filter((id) => present.has(id));
  const seen = new Set(kept);
  return [...kept, ...ids.filter((id) => !seen.has(id))];
}

export function moveInOrder(ordered: readonly string[], fromId: string, toId: string): string[] {
  const from = ordered.indexOf(fromId);
  const to = ordered.indexOf(toId);
  if (from < 0 || to < 0 || from === to) return [...ordered];
  const next = [...ordered];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

export function withOrder(layout: CanvasLayout, order: string[]): CanvasLayout {
  return { ...layout, order };
}

export function withSize(layout: CanvasLayout, id: string, size: CardSize): CanvasLayout {
  const cur = layout.size[id] ?? {};
  const merged: CardSize = { ...cur, ...size };
  if (typeof merged.h === 'number') merged.h = Math.min(CARD_MAX_HEIGHT, Math.max(CARD_MIN_HEIGHT, Math.round(merged.h)));
  return { ...layout, size: { ...layout.size, [id]: merged } };
}

/** Drops size entries for ids that no longer exist (called on save). */
export function pruneLayout(layout: CanvasLayout, ids: readonly string[]): CanvasLayout {
  const present = new Set(ids);
  const size: Record<string, CardSize> = {};
  for (const [id, s] of Object.entries(layout.size)) if (present.has(id)) size[id] = s;
  return { v: 1, order: layout.order.filter((id) => present.has(id)), size };
}

/**
 * Turns an untrusted, already-parsed value into a `CanvasLayout` — never
 * throws, defaults every unrecognized shape to empty. Factored out of
 * `loadLayout` (feature 20260921-190000) so a value that arrives already
 * parsed — a shared arrangement's event payload, `sharedLayout.ts` — gets the
 * exact same sanitizing `loadLayout` applies to its own `JSON.parse`d
 * localStorage value, with no second copy of this logic to drift from it.
 */
export function sanitizeLayout(value: unknown): CanvasLayout {
  const parsed = (value ?? {}) as Partial<CanvasLayout>;
  if (parsed.v !== 1) return { ...EMPTY_LAYOUT, order: [], size: {} };
  const order = Array.isArray(parsed.order) ? parsed.order.filter((x): x is string => typeof x === 'string') : [];
  const size: Record<string, CardSize> = {};
  if (parsed.size && typeof parsed.size === 'object') {
    for (const [id, s] of Object.entries(parsed.size as Record<string, CardSize>)) {
      const out: CardSize = {};
      if (typeof s?.h === 'number' && Number.isFinite(s.h)) out.h = s.h;
      if (s?.span === 1 || s?.span === 2 || s?.span === 3) out.span = s.span;
      size[id] = out;
    }
  }
  return { v: 1, order, size };
}

export function loadLayout(key: string): CanvasLayout {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return { ...EMPTY_LAYOUT, order: [], size: {} };
    return sanitizeLayout(JSON.parse(raw));
  } catch {
    return { ...EMPTY_LAYOUT, order: [], size: {} };
  }
}

export function saveLayout(key: string, layout: CanvasLayout): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(layout));
  } catch {
    // storage full or unavailable: the layout is a convenience, never a fact
  }
}
