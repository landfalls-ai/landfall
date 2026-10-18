// rail-width.ts — how wide the shell's rail is, and who decides
// (specs/20261018-ui-overhaul, the Edge half of T031).
//
// The web's rail follows the window instead of taking 196 px of every screen
// (`apps/web/src/shell/railWidth.ts`): icons only until 1280 px, and inside a
// war room until 1600 px, unless the person chose. Edge's rail used to be
// expanded unless the person collapsed it, so the default 1160 px window left
// the page 896 px, which is under the 960 px at which the shared Settings
// layout (`SettingsLayout`) swaps its grouped navigation for a menu button.
// The same components looked narrower in Edge than on the web for no reason of
// their own. This is the same rule, with the same two breakpoints.
//
// Pure functions of numbers, so a spec can assert them without a window.

/** The rail's two widths, as `.edge-nav-rail` in panel.css. */
export const RAIL_EXPANDED_PX = 196;
export const RAIL_COLLAPSED_PX = 56;

/** The panel's left padding (`.edge-panel`). Org pages run flush to the right edge. */
export const PANEL_PAD_LEFT_PX = 24;

/** From this window width an automatic rail shows labels. */
export const RAIL_AUTO_EXPAND_PX = 1280;
/** Inside a war room, from this width: the room's canvas needs the width first. */
export const RAIL_AUTO_EXPAND_IN_ROOM_PX = 1600;

/** What the person chose with the toggle; `null` while they have not. */
export type RailChoice = boolean | null;

/** Whether the rail shows labels: the person's choice if they made one, else by window width. */
export function resolveRailExpanded(choice: RailChoice, windowWidth: number, inRoom: boolean): boolean {
  if (choice !== null) return choice;
  return windowWidth >= (inRoom ? RAIL_AUTO_EXPAND_IN_ROOM_PX : RAIL_AUTO_EXPAND_PX);
}

/**
 * Where the page starts, measured from the window's left edge: the panel's padding and the rail.
 * It is also what the shared war room reads as `--rail-width` (`warroom.css` `.wr-root` is
 * `position: fixed` and offsets itself by it, a variable only the web's rail used to set).
 */
export function contentLeft(railExpanded: boolean): number {
  return PANEL_PAD_LEFT_PX + (railExpanded ? RAIL_EXPANDED_PX : RAIL_COLLAPSED_PX);
}

/** The width an org page (or the room) gets beside the rail. */
export function contentWidth(windowWidth: number, railExpanded: boolean): number {
  return windowWidth - contentLeft(railExpanded);
}
