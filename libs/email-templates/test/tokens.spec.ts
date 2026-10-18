// The emails restate the public brand palette as constants, because email has
// no CSS custom properties. A restatement drifts silently, which is exactly how
// an email ends up "nearly" on-brand, so this reads the landing page's own
// token file and compares.
//
// Since PR #2391 that file mostly points at the app's tokens (`--signal:
// var(--ac2)`), so a value is followed through every `var(--x)` to the hex it
// ends at, looking in the marketing file first and then in the app's own
// (`libs/warroom-ui/src/ds/tokens.css`). Comparing the raw text would only
// prove that the email had been written down as a `var()`, which no email
// client can read.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { brand } from '../src';

const MARKETING_CSS = readFileSync(
  join(__dirname, '../../../apps/marketing/src/ds/tokens.css'),
  'utf8',
);
const APP_CSS = readFileSync(
  join(__dirname, '../../../libs/warroom-ui/src/ds/tokens.css'),
  'utf8',
);

/** The raw text of one `--name: value;` declaration, or null when absent. */
function declaration(css: string, name: string): string | null {
  // The first match is the light `:root` block; the app's dark overrides come
  // later in the file. A trailing `/* comment */` sits after the `;`, so the
  // pattern already excludes it.
  const match = new RegExp(`(?:^|[\\s;{])--${name}:\\s*([^;]+);`).exec(css);
  return match ? match[1].trim() : null;
}

/** Follows `var(--x)` references to a concrete value. */
function resolve(name: string, depth = 0): string {
  if (depth > 6) throw new Error(`--${name} refers to itself or nests too deep`);
  const raw = declaration(MARKETING_CSS, name) ?? declaration(APP_CSS, name);
  if (raw === null) throw new Error(`--${name} is declared in neither token file`);
  const reference = /^var\(--([a-z0-9-]+)\)$/i.exec(raw);
  return reference ? resolve(reference[1], depth + 1) : raw;
}

/** A resolved token that an email can use: a literal six-digit hex. */
function hexToken(name: string): string {
  const value = resolve(name).toLowerCase();
  if (!/^#[0-9a-f]{6}$/.test(value)) {
    throw new Error(`--${name} resolves to "${value}", which is not a six-digit hex colour`);
  }
  return value;
}

type Rgb = [number, number, number];

function toRgb(hex: string): Rgb {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
}

function toHex(rgb: Rgb): string {
  return `#${rgb.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}`;
}

/** Paints `fg` at `alpha` over an opaque `bg`, the way a client would. */
function blend(fg: string, alpha: number, bg: string): string {
  const f = toRgb(fg);
  const b = toRgb(bg);
  return toHex(f.map((c, i) => c * alpha + b[i] * (1 - alpha)) as Rgb);
}

/** WCAG 2.x relative luminance. */
function luminance(hex: string): number {
  const [r, g, b] = toRgb(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio, 1 to 21. */
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe('brand tokens', () => {
  it.each([
    ['deep-sea', brand.DEEP_SEA],
    ['open-water', brand.OPEN_WATER],
    ['current', brand.CURRENT],
    ['signal', brand.SIGNAL],
    ['haze', brand.HAZE],
    ['sky', brand.SKY],
    ['horizon', brand.HORIZON],
    ['dawn', brand.DAWN],
    ['shore', brand.SHORE],
    ['shallows', brand.SHALLOWS],
    ['foam', brand.FOAM],
    ['storm', brand.STORM],
    ['watch', brand.WATCH],
    ['all-clear', brand.ALL_CLEAR],
    ['ink', brand.INK],
    ['paper', brand.PAPER],
  ])('--%s matches the marketing design system', (name, value) => {
    expect(hexToken(name)).toBe(value.toLowerCase());
  });

  it('takes the amber and the muted ink from the app, which marketing has no token for', () => {
    expect(hexToken('warn')).toBe(brand.WARN.toLowerCase());
    expect(hexToken('t2')).toBe(brand.INK_MUTED.toLowerCase());
  });

  it('writes the dimmed light-on-dark text as the hex a client would paint', () => {
    // landing.css dims white to 0.85 on a dark band; the footer uses 0.7 and
    // 0.55. Outlook drops `rgba()` on text, so the email carries the blend.
    expect(blend('#ffffff', 0.85, brand.DEEP_SEA)).toBe(brand.PAPER_MUTED);
    expect(blend('#ffffff', 0.7, brand.DEEP_SEA)).toBe(brand.FOOTER_MUTED);
    expect(blend('#ffffff', 0.55, brand.DEEP_SEA)).toBe(brand.FOOTER_FAINT);
  });

  it('writes the hairline and the band rule as the hex a client would paint', () => {
    // The app's --hair is black at 0.08 and landing.css draws the transcript
    // edge as white at 0.35. Outlook drops rgba() on a border, so the email
    // carries the blend: over white for the hairline, over the dark band for the rule.
    expect(declaration(APP_CSS, 'hair')).toBe('rgba(0, 0, 0, 0.08)');
    expect(blend('#000000', 0.08, brand.PAPER)).toBe(brand.HAIRLINE);
    expect(blend('#ffffff', 0.35, brand.DEEP_SEA)).toBe(brand.BAND_RULE);
  });

  it('takes its corner radii from the marketing design system', () => {
    expect(`${brand.RADIUS}px`).toBe(declaration(MARKETING_CSS, 'lf-radius'));
    expect(`${brand.RADIUS_SM}px`).toBe(declaration(MARKETING_CSS, 'lf-radius-sm'));
  });

  it('resolves var() references instead of comparing them as text', () => {
    // Guards the helper itself: `--signal` is `var(--ac2)` in tokens.css, and
    // a test that saw the string "var(--ac2)" would have failed for the wrong
    // reason, or been loosened until it proved nothing.
    expect(declaration(MARKETING_CSS, 'signal')).toBe('var(--ac2)');
    expect(resolve('signal')).toBe('#141414');
    expect(resolve('sky')).toBe(resolve('sf2'));
  });

  it('keeps a non-webfont fallback on every type stack', () => {
    // Only Apple Mail loads webfonts; Gmail and Outlook strip @font-face. A
    // stack that ends at a brand font ends at whatever the client picks.
    for (const stack of [brand.FONT_DISPLAY, brand.FONT_BODY, brand.FONT_MONO]) {
      expect(stack.split(',').length).toBeGreaterThan(1);
      expect(stack).toMatch(/(monospace|sans-serif)\s*$/);
    }
  });
});

describe('text contrast', () => {
  // Every pair below is a text colour the shell or a template really draws on
  // a background it really uses. WCAG AA for body text is 4.5 to 1.
  const AA = 4.5;

  const DARK_BANDS = [
    ['deep-sea', brand.DEEP_SEA],
    ['open-water', brand.OPEN_WATER],
    ['shore', brand.SHORE],
  ] as const;

  const LIGHT_SURFACES = [
    ['horizon (nav bar)', brand.HORIZON],
    ['paper (message body)', brand.PAPER],
    ['sky (story strip)', brand.SKY],
  ] as const;

  const darkPairs = DARK_BANDS.flatMap(([bandName, band]) => [
    [`paper on ${bandName}`, brand.PAPER, band],
    [`paper-muted on ${bandName}`, brand.PAPER_MUTED, band],
    [`foam eyebrow on ${bandName}`, brand.FOAM, band],
    // The transcript speaker label is drawn at 0.72 opacity by clients that
    // honour it, and at full strength by those that do not (Outlook).
    [`paper-muted at 0.72 on ${bandName}`, blend(brand.PAPER_MUTED, 0.72, band), band],
  ]);

  const lightPairs = LIGHT_SURFACES.flatMap(([surfaceName, surface]) => [
    [`ink on ${surfaceName}`, brand.INK, surface],
    [`ink-muted on ${surfaceName}`, brand.INK_MUTED, surface],
  ]);

  const otherPairs = [
    ['footer-muted on deep-sea', brand.FOOTER_MUTED, brand.DEEP_SEA],
    ['footer-faint on deep-sea', brand.FOOTER_FAINT, brand.DEEP_SEA],
    ['signal link on paper', brand.SIGNAL, brand.PAPER],
    ['paper on the signal button', brand.PAPER, brand.SIGNAL],
    ['paper on the warn button', brand.PAPER, brand.WARN],
    ['storm as text on paper', brand.STORM, brand.PAPER],
    ['all-clear as text on paper', brand.ALL_CLEAR, brand.PAPER],
  ];

  it.each([...darkPairs, ...lightPairs, ...otherPairs])(
    '%s is at least 4.5 to 1',
    (_label, foreground, background) => {
      expect(contrast(foreground as string, background as string)).toBeGreaterThanOrEqual(AA);
    },
  );

  it('keeps the transcript edge visible on the dark band (3 to 1 for a UI edge)', () => {
    for (const [, band] of DARK_BANDS) {
      expect(contrast(brand.BAND_RULE, band)).toBeGreaterThanOrEqual(3);
    }
  });

  it('measures contrast the way WCAG does', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#ffffff', '#ffffff')).toBeCloseTo(1, 5);
    // The app's documented value: --t3 on white is 4.7 to 1.
    expect(contrast(hexToken('t3'), '#ffffff')).toBeCloseTo(4.74, 1);
  });
});
