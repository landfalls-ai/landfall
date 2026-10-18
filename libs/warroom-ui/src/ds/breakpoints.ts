// breakpoints, specs/20261018-ui-overhaul (T016, research R2). The four named
// widths every layout decision uses: phone below 720, compact 720 to 1279,
// regular 1280 to 1599, wide from 1600. CSS repeats these numbers in its media
// and container queries because custom properties do not work in media
// queries; change a number here and in the stylesheets together.

export const BREAKPOINTS = { phone: 720, compact: 1280, regular: 1600 } as const;

export type Breakpoint = 'phone' | 'compact' | 'regular' | 'wide';

/** The named width class of a viewport or container width in CSS pixels. */
export function breakpointFor(width: number): Breakpoint {
  if (width < BREAKPOINTS.phone) return 'phone';
  if (width < BREAKPOINTS.compact) return 'compact';
  if (width < BREAKPOINTS.regular) return 'regular';
  return 'wide';
}

/** True below 720 px. */
export function isPhone(width: number): boolean {
  return breakpointFor(width) === 'phone';
}

/** True below 1280 px (phone included): the rail and side panels collapse. */
export function isCompact(width: number): boolean {
  return width < BREAKPOINTS.compact;
}
