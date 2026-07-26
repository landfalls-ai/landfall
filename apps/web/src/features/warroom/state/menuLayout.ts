// menuLayout — per-user, per-device persistence for the right-edge side menu
// (feature 031, US2). A faithful mirror of chatLayout.ts (same manual-
// localStorage idiom, same clamp shape) so the menu opens/closes/resizes exactly
// like the chat. The one deliberate difference: the menu is CLOSED by default on
// a first visit (FR-010), where the chat opens by default.

const KEY = 'landfall.warroom.menuLayout';

export interface MenuLayout {
  /** Menu width in px when open (null = the default width). */
  width: number | null;
  /** Collapsed to the thin edge rail. */
  collapsed: boolean;
}

export const MENU_MIN_WIDTH = 240;
export const MENU_MAX_WIDTH = 460;

/** Closed by default on first visit (FR-010/SC-004). */
export const DEFAULT_MENU_LAYOUT: MenuLayout = { width: null, collapsed: true };

/**
 * Clamp a requested width into a usable range so the menu can never be dragged
 * off-screen or crowd out the chat/canvas: never below MENU_MIN_WIDTH, never
 * above MENU_MAX_WIDTH, and never more than 40% of the viewport. Pure — unit-tested.
 */
export function clampMenuWidth(px: number, viewportWidth: number): number {
  const upper = Math.min(MENU_MAX_WIDTH, Math.max(MENU_MIN_WIDTH, Math.floor(viewportWidth * 0.4)));
  return Math.min(Math.max(Math.round(px), MENU_MIN_WIDTH), upper);
}

export function loadMenuLayout(): MenuLayout {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULT_MENU_LAYOUT };
    const parsed = JSON.parse(raw) as Partial<MenuLayout>;
    const width =
      typeof parsed.width === 'number' && Number.isFinite(parsed.width) ? parsed.width : null;
    // Default-closed: only an explicit `collapsed === false` opens it.
    return { width, collapsed: parsed.collapsed !== false };
  } catch {
    return { ...DEFAULT_MENU_LAYOUT };
  }
}

export function saveMenuLayout(layout: MenuLayout): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(layout));
  } catch {
    /* storage unavailable — layout is best-effort, non-fatal */
  }
}
