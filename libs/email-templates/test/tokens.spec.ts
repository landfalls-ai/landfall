// The emails restate the marketing palette as constants, because email has no
// CSS custom properties. A restatement drifts silently — which is exactly how
// an email ends up "nearly" on-brand — so this reads the landing page's own
// token file and compares.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { brand } from '../src';

const TOKENS_CSS = readFileSync(
  join(__dirname, '../../../apps/marketing/src/ds/tokens.css'),
  'utf8',
);

/** Reads one `--name: value;` declaration out of the marketing token file. */
function cssToken(name: string): string {
  const match = new RegExp(`--${name}:\\s*([^;]+);`).exec(TOKENS_CSS);
  if (!match) throw new Error(`--${name} is no longer declared in tokens.css`);
  return match[1].trim();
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
    // tokens.css annotates some values with a trailing comment (`#da1e28; /*
    // error */`), which the regex already excludes.
    expect(cssToken(name).toLowerCase()).toBe(value.toLowerCase());
  });

  it('keeps a non-webfont fallback on every type stack', () => {
    // Only Apple Mail loads webfonts; Gmail and Outlook strip @font-face. A
    // stack that ends at a brand font ends at whatever the client picks.
    for (const stack of [brand.FONT_PIXEL, brand.FONT_DISPLAY, brand.FONT_BODY, brand.FONT_MONO]) {
      expect(stack.split(',').length).toBeGreaterThan(1);
      expect(stack).toMatch(/(monospace|sans-serif)\s*$/);
    }
  });
});
