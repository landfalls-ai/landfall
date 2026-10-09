#!/usr/bin/env node
// Build-time prerender: renders all routes from src/nav.ts to static HTML so
// crawlers (and everyone else) get real body text, a per-route <title>,
// description, canonical, and JSON-LD without executing a byte of JavaScript.
// Runs from the docs `build` target (apps/docs/project.json) after BOTH vite
// builds: the client build (dist/) and the SSR build (dist/.ssr, see
// vite.ssr.config.ts's header for why a second Vite build is how TSX gets
// loaded under plain Node). Zero npm dependencies, per Constitution
// Principle I: React's own renderToString does the rendering (inside the SSR
// bundle), and the head surgery below is plain string work on the built
// index.html.
//
// Output layout, decided by how CloudFront actually serves this bucket
// (deploy/aws/modules/static_site/main.tf): the origin is the S3 REST
// endpoint behind Origin Access Control, which does NO directory-index
// resolution: `default_root_object` applies to `/` only, and a request for
// /getting-started fetches the object literally keyed `getting-started` or
// falls to the 403->index.html SPA fallback. dist/getting-started/index.html
// would therefore never be served for the clean URL. So:
//   - the root route overwrites dist/index.html in place (served for `/` via
//     default_root_object, and for any unknown path via the SPA fallback);
//   - every other route becomes an EXTENSIONLESS file, dist/_pages/<route>,
//     which the deploy workflow syncs to the bucket ROOT as the literal key
//     (with an explicit text/html content-type, since extensionless files
//     defeat content-type guessing) — see deploy-aws-dev.yml's deploy-docs
//     job. They sit under _pages/ rather than at the top of dist/ so the
//     workflow's main `aws s3 sync dist/` pass can exclude them wholesale.
// Trailing-slash URLs (/getting-started/) still take the SPA fallback and get
// the homepage file; main.tsx detects the route mismatch via the
// data-prerender-route stamp and client-renders, which is exactly the
// pre-prerender behavior for every request.
//
// Every failure mode here is LOUD (process exit 1), same posture as
// gen-sitemap.mjs: shipping a build with silently-missing or
// silently-homepage-flavored route HTML would misinform crawlers for as long
// as nobody noticed.
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const distDir = join(here, '..', 'dist');
const ssrBundle = join(distDir, '.ssr', 'entry-prerender.mjs');

const { PAGES, buildJsonLd, canonicalFor, renderPage } = await import(
  pathToFileURL(ssrBundle).href
);

// Developer comments ship in the served bytes, so they come out of the
// template here (the rendered body is injected later and keeps React's own
// `<!-- -->` hydration markers).
const template = readFileSync(join(distDir, 'index.html'), 'utf8').replace(/<!--[\s\S]*?-->\n?/g, '');
const publicDir = join(here, '..', 'public');

function fail(message) {
  console.error(`prerender: ${message}`);
  process.exit(1);
}

function escapeHtml(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
}

/** Replace exactly one regex match, failing loudly on zero (a template drift
 * this script didn't anticipate must break the build, not ship quietly). */
function replaceOnce(html, pattern, replacement, what) {
  if (!pattern.test(html)) fail(`could not find ${what} in dist/index.html — template changed?`);
  return html.replace(pattern, replacement);
}

let written = 0;
for (const page of PAGES) {
  const body = renderPage(page.path);
  // <h1 is the cheapest honest smoke check that a real page rendered: every
  // docs page opens with one, and an empty/near-empty render (a component
  // that threw and was swallowed somewhere) must not ship.
  if (!body.includes('<h1')) fail(`route ${page.path} rendered no <h1> — got ${body.length} chars`);

  let html = template;
  html = replaceOnce(
    html,
    /<title>[\s\S]*?<\/title>/,
    `<title>${escapeHtml(page.title)}</title>`,
    '<title>',
  );
  // [\s\S]*? because the built template keeps the source's multi-line
  // attribute formatting. name="description" cannot over-match the OG/Twitter
  // description tags: those use property="og:description" / name="twitter:…".
  html = replaceOnce(
    html,
    /<meta\s+name="description"[\s\S]*?\/>/,
    `<meta name="description" content="${escapeHtml(page.description)}" />`,
    'the description meta tag',
  );
  // The social-card tags get the same per-route treatment. Before this, only
  // name="description" was replaced, so every docs link unfurled in Slack or
  // iMessage with the homepage's static title and description regardless of
  // which page was shared. head.ts mirrors these four upserts for the
  // SPA-fallback path.
  html = replaceOnce(
    html,
    /<meta\s+property="og:title"[\s\S]*?\/>/,
    `<meta property="og:title" content="${escapeHtml(page.title)}" />`,
    'the og:title meta tag',
  );
  html = replaceOnce(
    html,
    /<meta\s+name="twitter:title"[\s\S]*?\/>/,
    `<meta name="twitter:title" content="${escapeHtml(page.title)}" />`,
    'the twitter:title meta tag',
  );
  html = replaceOnce(
    html,
    /<meta\s+property="og:description"[\s\S]*?\/>/,
    `<meta property="og:description" content="${escapeHtml(page.description)}" />`,
    'the og:description meta tag',
  );
  html = replaceOnce(
    html,
    /<meta\s+name="twitter:description"[\s\S]*?\/>/,
    `<meta name="twitter:description" content="${escapeHtml(page.description)}" />`,
    'the twitter:description meta tag',
  );
  // Canonical + JSON-LD are inserted (the template deliberately carries
  // neither; see index.html's own comment on the old hardcoded canonical).
  // The JSON-LD script carries the same data-lf-jsonld marker head.ts keys
  // on, so the runtime upsert updates THIS tag in place rather than appending
  // a second, duplicate graph. `<` is escaped inside the JSON so no value can
  // ever form a premature `</script>`.
  const jsonLd = JSON.stringify(buildJsonLd(page.path, page.title, page.description)).replace(
    /</g,
    '\\u003c',
  );
  html = replaceOnce(
    html,
    /<\/head>/,
    `  <link rel="canonical" href="${canonicalFor(page.path)}" />\n` +
      `    <script type="application/ld+json" data-lf-jsonld>${jsonLd}</script>\n  </head>`,
    '</head>',
  );
  // The rendered markup goes inside #root (hydrated by main.tsx), and the
  // route stamp records which route's markup this file carries — main.tsx
  // hydrates only when the stamp matches the address actually being served
  // (the SPA fallback hands the homepage file to other paths).
  html = replaceOnce(
    html,
    /<div id="root"><\/div>/,
    `<div id="root" data-prerender-route="${page.path}">${body}</div>`,
    'the empty #root div',
  );

  // Three content gates (2026-10-06), each loud, because each one shipped
  // before anyone noticed: an empty picture frame, a picture whose file does
  // not exist, and an em or en dash in what a reader sees.
  if (body.includes('screenshot-pending')) fail(`route ${page.path} still has an empty picture frame (screenshot-pending)`);
  for (const m of body.matchAll(/<img[^>]*\ssrc="(\/images\/[^"]+)"/g)) {
    if (!existsSync(join(publicDir, m[1]))) fail(`route ${page.path} shows ${m[1]}, which does not exist under apps/docs/public`);
  }
  const dash = html.search(/[\u2013\u2014]/);
  if (dash !== -1) {
    fail(`route ${page.path} ships an em or en dash: ${JSON.stringify(html.slice(Math.max(0, dash - 60), dash + 20))}`);
  }

  if (page.path === '/') {
    writeFileSync(join(distDir, 'index.html'), html);
  } else {
    const out = join(distDir, '_pages', page.path.replace(/^\//, ''));
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, html);
  }
  written += 1;
}

// The SSR bundle exists only to feed this script — remove it so nothing under
// dist/ but real deployable files remains (the deploy syncs all of dist/).
rmSync(join(distDir, '.ssr'), { recursive: true, force: true });

if (written !== PAGES.length) fail(`wrote ${written} of ${PAGES.length} pages`);

// A manifest of the bucket keys the _pages/ files must land on, so the deploy
// workflow derives them from nav.ts (via this script) instead of hardcoding a
// second copy of the route list that could silently drift. It needs the list
// twice, for two different reasons:
//   1. to `aws s3 cp` each file to its extensionless key with an explicit
//      text/html content-type (an extensionless object otherwise syncs as
//      binary/octet-stream, which makes a browser download the page instead of
//      render it);
//   2. to pass `--exclude <key>` on the main `aws s3 sync --delete` pass. That
//      is the subtle one: those keys live at the bucket ROOT but the local
//      files live under _pages/, so without an explicit exclude the sync sees
//      a destination object with no local counterpart and deletes the page
//      that the previous deploy just uploaded.
const routeKeys = PAGES.filter((p) => p.path !== '/').map((p) => p.path.replace(/^\//, ''));
writeFileSync(join(distDir, '_pages', 'routes.txt'), `${routeKeys.join('\n')}\n`);

console.log(
  `prerender: wrote ${written} routes (dist/index.html + ${written - 1} under dist/_pages/, ` +
    `manifest dist/_pages/routes.txt).`,
);
