#!/usr/bin/env node
// Build-time prerender for the landing page: renders the whole page to static
// HTML so crawlers, and every first paint, get the real pitch without executing
// a byte of JavaScript. Runs from the marketing `build` target
// (apps/marketing/project.json) after BOTH vite builds, the client build (dist/)
// and the SSR build (dist/.ssr, see vite.ssr.config.ts's header for why a second
// Vite build is how TSX gets loaded under plain Node).
//
// Zero npm dependencies, per Constitution Principle I: React's own
// renderToString does the rendering, inside the SSR bundle, and the injection
// below is plain string work on the built index.html.
//
// Simpler than the docs equivalent in two ways. There is exactly one route, so
// no manifest and no deploy-workflow change (dist/index.html is already the file
// the deploy uploads with an explicit text/html content-type). And the head is
// already complete and static in index.html, so nothing here rewrites title,
// description, canonical, OG or JSON-LD: the only thing missing from the served
// HTML was the body.
//
// Every failure mode is LOUD (exit 1), same posture as the docs scripts:
// shipping an index.html whose body silently failed to render would put this
// site back where it started while looking fixed.
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const distDir = join(here, '..', 'dist');
const ssrBundle = join(distDir, '.ssr', 'entry-prerender.mjs');
const indexPath = join(distDir, 'index.html');

function fail(message) {
  console.error(`prerender: ${message}`);
  process.exit(1);
}

const { renderApp, SECTION_IDS } = await import(pathToFileURL(ssrBundle).href);

const body = renderApp();

// Three cheap honest smoke checks. A component that threw and got swallowed, or
// an App that rendered only its shell, must break the build rather than ship:
//  - <h1 proves the hero rendered at all;
//  - the problem section's id proves the section the funnel and the meta
//    description both depend on is present;
//  - a figure proves the illustrations resolved through the SSR build's asset
//    pipeline (the most likely thing to differ between the two builds).
if (!body.includes('<h1')) fail(`rendered no <h1> (got ${body.length} chars)`);
if (!body.includes('id="problem"')) fail('rendered no id="problem" section');
if (!body.includes('<figure')) fail('rendered no <figure>, so the chart illustrations are missing');

// Every section the funnel observes (App.tsx SECTION_IDS) must render with its
// id, or `landing.section_viewed` silently never fires for it. And the visible
// copy carries no em or en dash, the same rule as the head below.
if (!Array.isArray(SECTION_IDS) || SECTION_IDS.length === 0) fail('the SSR bundle exported no SECTION_IDS');
for (const id of SECTION_IDS) {
  if (!body.includes(`id="${id}"`)) fail(`rendered no id="${id}" section, but App.tsx tracks it`);
}
const bodyDash = body.search(/[\u2013\u2014]/);
if (bodyDash !== -1) {
  fail(`an em or en dash ships in the page body: ${JSON.stringify(body.slice(Math.max(0, bodyDash - 60), bodyDash + 20))}`);
}

// The source index.html carries long developer comments (why each icon, font
// and JSON-LD block is there). Comments ship in the served bytes, so they are
// stripped here, from the TEMPLATE only: React's renderToString puts `<!-- -->`
// markers between adjacent text nodes in the body, and hydration needs them.
// Then a loud check that no em or en dash reaches the served head, which is
// where they used to hide (the visible copy has none).
const template = readFileSync(indexPath, 'utf8').replace(/<!--[\s\S]*?-->\n?/g, '');
const dash = template.search(/[–—]/);
if (dash !== -1) {
  fail(`an em or en dash ships in dist/index.html: ${JSON.stringify(template.slice(Math.max(0, dash - 60), dash + 20))}`);
}
const rootDiv = '<div id="root"></div>';
if (!template.includes(rootDiv)) {
  fail(`could not find ${rootDiv} in dist/index.html — template changed?`);
}

// The route stamp mirrors the docs site's mechanism so main.tsx can tell
// prerendered markup from an empty shell and choose hydrate vs client render.
// This app has one route, so the value is always '/', but keeping the same
// attribute name means both apps' main.tsx read the same way.
const html = template.replace(rootDiv, `<div id="root" data-prerender-route="/">${body}</div>`);
writeFileSync(indexPath, html);

// The SSR bundle exists only to feed this script, so remove it: the deploy
// syncs all of dist/ and nothing under it should be un-deployable scaffolding.
rmSync(join(distDir, '.ssr'), { recursive: true, force: true });

console.log(`prerender: injected ${body.length} chars of markup into dist/index.html.`);
