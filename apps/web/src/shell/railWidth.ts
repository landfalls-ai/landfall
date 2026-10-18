// The rail's width, as a CSS variable on `<html>` rather than component state.
// `.shell-main`'s left offset and `.wr-root`'s are owned by every page that
// mounts alongside `AppRail` (`OrgDashboardPage`, `WarRoomPage`, …), so the
// width has to be readable without each page threading it through — same
// reasoning as `theme/theme.ts`'s `initTheme()`, which this mirrors: applied
// once before first paint (from `main.tsx`) so there is no flash from the
// default width to the stored one.
//
// specs/20261018-ui-overhaul (T030, research R2). The stored preference used to
// be a boolean that defaulted to expanded, so at 1024 px the rail took 19% of the
// screen and nothing ever gave the width back. It is now a mode on the SAME key:
//
//   '1'     expanded   an explicit choice, kept exactly as people made it before
//   '0'     collapsed  likewise
//   'auto'  automatic  (also a missing key): the viewport and the page decide
//
// An explicit choice wins at every width from 720 px up. Automatic means expanded
// from 1280 px, except inside a war room, which needs the width for its canvas and
// so keeps the icon rail until 1600 px. Under 720 px the rail is the phone bar and
// has no width at all.
import { BREAKPOINTS } from '@landfall/warroom-ui/src/ds/breakpoints';

const STORAGE_KEY = 'landfall.railExpanded';
export const RAIL_COLLAPSED_WIDTH = '56px';
export const RAIL_EXPANDED_WIDTH = '196px';

/** Automatic widths: the viewport width from which the rail expands, on a page and inside a room. */
export const AUTO_EXPANDED_FROM = BREAKPOINTS.compact;
export const AUTO_EXPANDED_IN_ROOM_FROM = BREAKPOINTS.regular;

export type RailMode = 'auto' | 'expanded' | 'collapsed';

/** The stored preference. A missing, unreadable or unknown value is automatic. */
export function getRailMode(): RailMode {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored === '1') return 'expanded';
    if (stored === '0') return 'collapsed';
    return 'auto';
  } catch {
    return 'auto';
  }
}

/** Persist the preference. It does not move the rail: `AppRail` recomputes and applies the width. */
export function setRailMode(mode: RailMode): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, mode === 'expanded' ? '1' : mode === 'collapsed' ? '0' : 'auto');
  } catch {
    /* ignore storage failures (e.g. private mode) */
  }
}

/**
 * Whether the icon+label rail is shown. Pure: the preference, the viewport width in CSS
 * pixels and whether the page is a war room (or one of its sibling views).
 *
 * Under 720 px the answer is always false: the rail is the phone bar there, so no width is
 * asked of it and the explicit choice is neither used nor lost.
 */
export function resolveRailExpanded(stored: RailMode, viewportWidth: number, inRoom: boolean): boolean {
  if (viewportWidth < BREAKPOINTS.phone) return false;
  if (stored === 'expanded') return true;
  if (stored === 'collapsed') return false;
  return viewportWidth >= (inRoom ? AUTO_EXPANDED_IN_ROOM_FROM : AUTO_EXPANDED_FROM);
}

/**
 * The lower edge of the width band a viewport falls in: 0, 720, 1280 or 1600. The rail's answer
 * can only change at these edges, so a resize listener that reports the band re-renders the rail
 * at the edges instead of on every pixel dragged.
 */
export function viewportBand(width: number): number {
  if (width >= BREAKPOINTS.regular) return BREAKPOINTS.regular;
  if (width >= BREAKPOINTS.compact) return BREAKPOINTS.compact;
  if (width >= BREAKPOINTS.phone) return BREAKPOINTS.phone;
  return 0;
}

/** The query parameters that make a URL one of the incident views (the war room and its siblings). */
export const ROOM_QUERY_KEYS = ['warroom', 'context', 'postmortem', 'comms', 'status'] as const;

/**
 * True when a location's query string is a war room view. `main.tsx` applies the rail width before the
 * route is known, so it reads the address instead: a room below 1600 px then paints with the icon rail
 * from the first frame and never flashes from 196 px to 56 px. Mirrors `parseRoute`, which treats any
 * non-empty value of these parameters as the route.
 */
export function isRoomUrl(search: string): boolean {
  const params = new URLSearchParams(search);
  return ROOM_QUERY_KEYS.some((key) => (params.get(key) ?? '') !== '');
}

interface RailWidthState {
  mode?: RailMode;
  width?: number;
  inRoom?: boolean;
}

/** Set `--rail-width` on `<html>` from the mode, the viewport and the page. Every field defaults to what the browser says now. */
export function applyRailWidth({ mode, width, inRoom }: RailWidthState = {}): void {
  if (typeof document === 'undefined') return;
  const expanded = resolveRailExpanded(
    mode ?? getRailMode(),
    width ?? window.innerWidth,
    inRoom ?? isRoomUrl(window.location.search),
  );
  document.documentElement.style.setProperty('--rail-width', expanded ? RAIL_EXPANDED_WIDTH : RAIL_COLLAPSED_WIDTH);
}
