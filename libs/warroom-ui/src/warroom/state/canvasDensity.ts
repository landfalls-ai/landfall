// canvasDensity — how tightly this person likes the wall packed
// (feature 20260921-180000).
//
// A single global key, unlike its four siblings in this directory, and that is the
// point: `canvasLayout`, `canvasView`, `canvasHidden` and `canvasOverrides` are all
// scoped to an incident because they are about THAT incident. Density is about the
// person and their screen, so it follows `chatLayout` and `theme` instead and carries
// across every room they open.
//
// Manual localStorage, the app's idiom, rather than a persistence dependency. Storage
// failure is swallowed: a preference is best effort, and a private window that refuses
// to store should give somebody the default wall rather than an error.

const KEY = 'landfall.warroom.canvasDensity';

/**
 * `comfortable` is today's wall and stays the default. `compact` is for the long
 * incident that has accumulated twenty cards, where the question stops being "read this
 * chart" and becomes "see the shape of all of them at once".
 */
export type CanvasDensity = 'comfortable' | 'compact';

export const DEFAULT_DENSITY: CanvasDensity = 'comfortable';

/** The chart and topology heights each density asks a body to draw at. */
export const DENSITY_CHART_HEIGHT: Record<CanvasDensity, number> = { comfortable: 220, compact: 150 };
export const DENSITY_GRAPH_HEIGHT: Record<CanvasDensity, number> = { comfortable: 280, compact: 190 };

export function loadDensity(): CanvasDensity {
  try {
    return window.localStorage.getItem(KEY) === 'compact' ? 'compact' : DEFAULT_DENSITY;
  } catch {
    return DEFAULT_DENSITY;
  }
}

export function saveDensity(d: CanvasDensity): void {
  try {
    window.localStorage.setItem(KEY, d);
  } catch {
    /* storage unavailable — a preference is best effort, never fatal */
  }
}

/**
 * Does this card keep the size its viewer chose, rather than taking the density's?
 *
 * **An explicit choice outranks a global preference.** Somebody who dragged a card
 * wider did so because they wanted to see it, and a compact mode that shrank it anyway
 * would be overruling a specific instruction with a general one. So a card carrying an
 * explicit height or span is left alone.
 *
 * Note the known limit, recorded rather than hidden: a viewer who drags a card back to
 * span 1 is indistinguishable from one who never resized it, because the stored shape
 * has no way to say "deliberately default". That is the same lossy-default class as the
 * split-out shared-wall feature's adoption rule, and it is the reason that one needs
 * three states rather than two.
 */
export function keepsOwnSize(size: { h?: number; span?: number } | undefined): boolean {
  if (!size) return false;
  return typeof size.h === 'number' || (typeof size.span === 'number' && size.span > 1);
}
