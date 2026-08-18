#!/usr/bin/env node
// Generates dist/sitemap.xml from the page registry in src/nav.ts, run by the
// docs `build` target right after `vite build` (apps/docs/project.json). The
// sitemap is GENERATED rather than hand-written so nav.ts's "one list, many
// consumers" property extends to it: a new page cannot ship without entering
// the sitemap, because there is no second list to forget to update.
//
// Tradeoff, stated plainly: nav.ts is TypeScript, and this is a plain .mjs
// script with zero dependencies (Constitution Principle I), so it cannot
// import the module directly without a TS loader. Instead it extracts the
// `path: '...'` literals with a regex. That is brittle against a rewrite of
// nav.ts's shape, so the failure mode is made LOUD, not quiet: if extraction
// finds fewer than EXPECTED_MIN routes, the script exits non-zero and fails
// the build, because a silently-shrunken sitemap would misinform crawlers
// for as long as nobody noticed. If you legitimately remove pages below the
// floor, lower EXPECTED_MIN in the same change.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const navSource = readFileSync(join(here, '..', 'src', 'nav.ts'), 'utf8');
const distDir = join(here, '..', 'dist');

// Today's page count. A build that finds fewer than this fails.
// Feature 20260818 (US4, T009): raised from 12 to 21 — 15 real pages already
// existed (this constant had gone stale since the GitHub integration feature
// added 3 without raising it) + 6 new pages from this feature.
const EXPECTED_MIN = 21;
const ORIGIN = 'https://docs.landfalls.ai';

// Match only the registry entries' own `path:` properties. Anchoring on the
// property name keeps stray strings elsewhere in the file out of the sitemap.
const routes = [...navSource.matchAll(/^\s*path:\s*'([^']*)'/gm)].map((m) => m[1]);

if (routes.length < EXPECTED_MIN) {
  console.error(
    `gen-sitemap: extracted only ${routes.length} routes from src/nav.ts ` +
      `(expected at least ${EXPECTED_MIN}). nav.ts's shape probably changed; ` +
      `fix the regex here rather than shipping a shrunken sitemap.`,
  );
  process.exit(1);
}
if (new Set(routes).size !== routes.length) {
  console.error('gen-sitemap: duplicate routes extracted from src/nav.ts.');
  process.exit(1);
}
if (!existsSync(distDir)) {
  console.error('gen-sitemap: dist/ does not exist. Run this after `vite build`.');
  process.exit(1);
}

// <loc> only, no <lastmod>: this script cannot know when a page's content
// actually changed, and stamping every deploy's build time would claim every
// page changed on every deploy, which teaches crawlers to ignore the field.
const xml =
  '<?xml version="1.0" encoding="UTF-8"?>\n' +
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
  routes.map((r) => `  <url><loc>${ORIGIN}${r === '/' ? '/' : r}</loc></url>`).join('\n') +
  '\n</urlset>\n';

writeFileSync(join(distDir, 'sitemap.xml'), xml);
console.log(`gen-sitemap: wrote sitemap.xml with ${routes.length} URLs.`);
