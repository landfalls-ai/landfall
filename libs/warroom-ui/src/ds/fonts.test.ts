// fonts.test.ts — Landfall Edge T016.
//
// THE QUESTION: does `ds/fonts.css` resolve under Electron's custom protocol
// rather than only under an HTTP origin? research.md R1's reuse targets flag it
// specifically, and it is the kind of thing that is invisible until the panel
// ships and renders in a fallback system font on somebody's laptop.
//
// THE ANSWER, and why it is a test rather than a note: a `url()` in a
// stylesheet resolves against the STYLESHEET'S OWN URL. A RELATIVE one
// therefore works identically under `http://localhost:5173/assets/…`, under
// `file://`, and under a custom `app://` protocol — the bundler rewrites it to
// an emitted asset path at build time and the browser never needs an origin.
// An ABSOLUTE, origin-rooted one (`/assets/fonts/x.otf`) resolves against the
// document origin, which an Electron renderer loaded from a file or a custom
// scheme does not have in the form the web app assumes. Same for an external
// CDN URL, which additionally would not work offline — and a responder's laptop
// during an incident is exactly where "it needs the network to render" is
// unacceptable.
//
// So the property is: every font URL in this file is relative, points at a file
// that exists, and nothing is fetched from an origin. Asserted, so a later
// edit that pastes in a Google Fonts `@import` fails here instead of in the
// panel.
import { existsSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';

const FONTS_CSS = resolve(__dirname, 'fonts.css');
const css = readFileSync(FONTS_CSS, 'utf8');

/** Every `url(...)` in the stylesheet, unquoted. */
const urls = [...css.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)].map((m) => m[1].trim());

describe('ds/fonts.css resolves without an HTTP origin (T016)', () => {
  it('declares font faces at all — a passing test over an empty file proves nothing', () => {
    expect(css).toContain('@font-face');
    expect(urls.length).toBeGreaterThanOrEqual(9);
  });

  it('every font URL is RELATIVE to the stylesheet', () => {
    for (const url of urls) {
      // Not origin-rooted: `/assets/...` resolves against the document origin,
      // which a custom-protocol renderer does not have in the form the web app
      // assumes.
      expect(isAbsolute(url)).toBe(false);
      expect(url.startsWith('/')).toBe(false);
      // And explicitly relative, so a bundler rewrites it rather than treating
      // it as a bare specifier.
      expect(url.startsWith('./') || url.startsWith('../')).toBe(true);
    }
  });

  it('fetches nothing from a network origin', () => {
    // A CDN font would also make the panel depend on connectivity to render —
    // on a responder's laptop, mid-incident, which is the worst possible place
    // for that dependency.
    for (const url of urls) {
      expect(url).not.toMatch(/^(https?:)?\/\//i);
      expect(url).not.toMatch(/^data:/i); // not wrong, but it would mean the
      // fonts were inlined by hand rather than emitted, which is a different
      // decision than the one this file makes.
    }
    expect(css).not.toMatch(/@import\s+url\(\s*['"]?https?:/i);
    expect(css.toLowerCase()).not.toContain('fonts.googleapis.com');
    expect(css.toLowerCase()).not.toContain('fonts.gstatic.com');
  });

  it('every referenced font file actually exists next to the stylesheet', () => {
    // The half a URL-shape check cannot see. A relative URL pointing at a file
    // that moved is still relative, and still renders in a fallback font.
    for (const url of urls) {
      const file = resolve(dirname(FONTS_CSS), url.split('?')[0].split('#')[0]);
      expect({ url, exists: existsSync(file) }).toEqual({ url, exists: true });
    }
  });

  it('ships only the weights the UI declares', () => {
    // Every `src` belongs to a `@font-face` — a URL outside one would be an
    // asset nothing renders, shipped into a notarized bundle for no reason.
    const faces = css.split('@font-face').length - 1;
    expect(urls.length).toBe(faces);
  });
});
