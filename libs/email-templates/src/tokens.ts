/**
 * Landfall's "storm to shore" brand tokens, restated for email.
 *
 * These are the same values as `apps/marketing/src/ds/tokens.css` — the public
 * brand system, not `apps/web`'s quiet product UI. They are restated as
 * constants rather than imported because email has no CSS custom properties:
 * Outlook's Word renderer and Gmail both drop `var()`, so every colour has to
 * be a literal in an inline `style` attribute by the time it is sent.
 *
 * Keep in sync with tokens.css. `test/tokens.spec.ts` asserts that by reading
 * the CSS file, so a drift is a failing test rather than an off-brand email.
 */

/** Sea: ground & interaction. */
export const DEEP_SEA = '#001141';
export const OPEN_WATER = '#001d6c';
export const CURRENT = '#0043ce';
export const SIGNAL = '#0f62fe';

/** Sky: surfaces & light. */
export const HAZE = '#a6c8ff';
export const SKY = '#d0e2ff';
export const HORIZON = '#edf5ff';
export const DAWN = '#ffd9be';

/** Shore: the calm & the signals. */
export const SHORE = '#007d79';
export const SHALLOWS = '#08bdba';
export const FOAM = '#3ddbd9';
export const STORM = '#da1e28';
export const WATCH = '#f1c21b';
export const ALL_CLEAR = '#24a148';

/** Ink. */
export const INK = '#04122e';
export const PAPER = '#eef4ff';

/**
 * Type stacks. The brand fonts are webfonts, and only Apple Mail / iOS Mail
 * will load them — Gmail and Outlook strip `@font-face` and `@import`. Every
 * fallback is therefore chosen to still read as the brand: the display and
 * pixel faces fall back to monospace (blocky, evenly spaced), and body copy
 * falls back to the system UI face. Nothing here depends on a webfont
 * arriving.
 */
export const FONT_PIXEL = `'Press Start 2P', 'Courier New', monospace`;
export const FONT_DISPLAY = `'Silkscreen', 'Courier New', monospace`;
export const FONT_BODY = `'IBM Plex Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif`;
export const FONT_MONO = `'IBM Plex Mono', 'Courier New', monospace`;

/** Body copy on a light surface / on a sea-dark surface (landing.css `.lf-lead`). */
export const INK_MUTED = 'rgba(4, 18, 46, 0.78)';
export const PAPER_MUTED = 'rgba(238, 244, 255, 0.85)';

/** The email canvas is 600px — the widest that survives every desktop client. */
export const CANVAS_WIDTH = 600;

/** Hard pixel-shadow offset, matching `.lf-btn` / `.lf-card--raised`. */
export const SHADOW_OFFSET = 4;
