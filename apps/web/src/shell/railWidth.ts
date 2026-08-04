// The rail's expand/collapse width, as a CSS variable on `<html>` rather than
// component state. `.shell-main`'s left offset is owned by every page that
// mounts alongside `AppRail` (`OrgDashboardPage`, `WarRoomPage`, …), so the
// width has to be readable without each page threading it through — same
// reasoning as `theme/theme.ts`'s `initTheme()`, which this mirrors: applied
// once before first paint (from `main.tsx`) so there is no flash from the
// default width to the stored one.
const STORAGE_KEY = 'landfall.railExpanded';
export const RAIL_COLLAPSED_WIDTH = '56px';
export const RAIL_EXPANDED_WIDTH = '196px';

/** Defaults to expanded — a rail that can be hidden must not default to
 * hidden (the exact regression feature 048 fixed once already; see `shell.css`). */
export function isRailExpanded(): boolean {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return stored === null ? true : stored === '1';
  } catch {
    return true;
  }
}

export function applyRailWidth(expanded: boolean = isRailExpanded()): void {
  document.documentElement.style.setProperty(
    '--rail-width',
    expanded ? RAIL_EXPANDED_WIDTH : RAIL_COLLAPSED_WIDTH,
  );
}

export function setRailExpanded(expanded: boolean): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, expanded ? '1' : '0');
  } catch {
    /* ignore storage failures (e.g. private mode) */
  }
  applyRailWidth(expanded);
}
