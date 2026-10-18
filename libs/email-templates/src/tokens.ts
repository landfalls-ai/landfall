/**
 * Landfall's brand tokens, restated for email.
 *
 * Since PR #2391 the public surfaces follow the app's monochrome look, so
 * these are the same values `apps/marketing/src/ds/tokens.css` resolves to:
 * near-black bands, white and off-white surfaces, the app's brick red and
 * forest green for status. The old "storm to shore" names are kept (they are
 * how the marketing file and the templates still refer to things), but they no
 * longer name blues and teals.
 *
 * They are restated as constants rather than imported because email has no CSS
 * custom properties: Outlook's Word renderer and Gmail both drop `var()`, so
 * every colour has to be a literal hex in an inline `style` attribute by the
 * time it is sent. Marketing's file mostly points at the app's tokens
 * (`--signal: var(--ac2)`), so each value below is the hex that chain ends at.
 *
 * Keep in sync with tokens.css. `test/tokens.spec.ts` asserts that by reading
 * the CSS files and following every `var(--x)` to its hex, so a drift is a
 * failing test rather than an off-brand email. The same file computes the
 * contrast of every text and background pair the layout uses.
 */

/** Sea: the dark bands (the app's near-black). */
export const DEEP_SEA = '#141414';
export const OPEN_WATER = '#141414';
export const CURRENT = '#141414';
export const SIGNAL = '#141414';

/** Sky: surfaces & light. */
export const HAZE = '#e4e4e4';
export const SKY = '#fafafa';
export const HORIZON = '#ffffff';
export const DAWN = '#fafafa';

/** Shore: neutral, with the app's status colours. */
export const SHORE = '#141414';
export const SHALLOWS = '#9a9a9a';
export const FOAM = '#d9d9d9';
export const STORM = '#c0271e';
// Mirrors the marketing `--watch` token, which is white in the monochrome palette. It is not a
// warning colour any more: a caution uses `WARN`.
export const WATCH = '#ffffff';
export const ALL_CLEAR = '#2e7d46';

/** Ink. */
export const INK = '#141414';
export const PAPER = '#ffffff';

/**
 * Amber for "attention, nothing is on fire". Marketing has no amber (its
 * `--watch` is the white focus ring on a dark band), so this one comes from
 * the app's own token file (`--warn`, 6.1:1 against white). The stale
 * integration email uses it for its button.
 */
export const WARN = '#8a5700';

/**
 * Type stacks. The app's own faces (Ploni, `libs/warroom-ui/src/ds/tokens.css`) are licensed web
 * fonts that Gmail and Outlook strip anyway, so an email uses the stack the app falls back to: the
 * reader's system UI face, sentence case, weight 600 for headings and buttons
 * (specs/20261018-ui-overhaul follow-ups; the pixel faces went with the old brand in #2391).
 * Mono is only for ids, times and transcripts. Nothing here depends on a webfont arriving.
 */
export const FONT_DISPLAY = `-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif`;
export const FONT_BODY = FONT_DISPLAY;
export const FONT_MONO = `ui-monospace, SFMono-Regular, Menlo, Consolas, 'Courier New', monospace`;

/**
 * Secondary text. `INK_MUTED` is the app's `--t2` on a light surface.
 * `PAPER_MUTED`, `FOOTER_MUTED` and `FOOTER_FAINT` are white at 0.85, 0.7 and
 * 0.55 opacity (landing.css `.lf-lead--onDark` and the footer) blended over
 * the dark band, written as hex because Outlook's renderer drops `rgba()` on
 * text. Against `DEEP_SEA` their contrast is 13.4, 9.4 and 6.2 to 1.
 */
export const INK_MUTED = '#5a5a5a';
export const PAPER_MUTED = '#dcdcdc';
export const FOOTER_MUTED = '#b9b9b9';
export const FOOTER_FAINT = '#959595';

/**
 * The hairline: the app's `--hair` (black at 0.08) painted over white, written as the
 * hex a client would show because Outlook's renderer drops `rgba()` on a border. Every
 * flat edge in the shell, the card and the nav bar uses it.
 */
export const HAIRLINE = '#ebebeb';

/**
 * The border of a transcript block on a dark band (landing.css `.lf-transcript`: white
 * at 0.35), blended over `DEEP_SEA` for the same reason. The block's own fill is
 * `rgba(20, 20, 20, 0.28)` on the same near-black, which paints nothing, so the email
 * leaves it out.
 */
export const BAND_RULE = '#666666';

/** The email canvas is 600px — the widest that survives every desktop client. */
export const CANVAS_WIDTH = 600;

/**
 * Corner radii, the marketing site's `--lf-radius` (cards, buttons, the canvas) and
 * `--lf-radius-sm` (the transcript block). Outlook's Word renderer ignores `border-radius`
 * and draws the same shapes square, which is a fine fallback for a flat design.
 */
export const RADIUS = 12;
export const RADIUS_SM = 8;
