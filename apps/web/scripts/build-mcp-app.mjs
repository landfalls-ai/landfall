// build-mcp-app.mjs — fold the MCP App's build output into ONE document, and emit it
// as a TypeScript module core-api can import (feature 20260921-160000).
//
// Why a generated module rather than an asset: core-api compiles with `lib: ["ES2023"]`
// and includes only `src/**/*.ts`, so it can neither compile TSX nor carry a copied
// asset through its webpack build. The repo already solves this shape once, in
// `libs/widget-catalog/src/widget-type-table.cjs`, for the same reason — a consumer
// that cannot import the source reads a generated snapshot of it instead.
//
// The inliner itself is small because the Vite config does the work: one entry chunk,
// one stylesheet, every asset already a data URI (`assetsInlineLimit: 0`).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

// This script runs AFTER `vite build --config vite.mcp-app.config.ts`, from
// `apps/web`, which is where the bundler lives. `libs/warroom-ui` deliberately owns no
// build tooling (its package points `main` at TypeScript source and it is consumed
// from source by both hosts), and `apps/edge` sets the same precedent by bundling that
// library from its own config rather than asking the library to build itself.
const dist = join(here, '..', 'dist', 'mcp-app');
const out = join(here, '..', '..', 'core-api', 'src', 'mcp-gateway', 'mcp-app-canvas.generated.ts');

const read = (name) => {
  const p = join(dist, name);
  if (!existsSync(p)) throw new Error(`build-mcp-app: expected ${p}. Run the vite build first.`);
  return readFileSync(p, 'utf8');
};

const js = read('app.js');
const css = read('app.css');

/** One document: the shell, the stylesheet inline, the script inline. */
const html = [
  '<!doctype html>',
  '<html lang="en">',
  '<head>',
  '<meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width, initial-scale=1">',
  '<title>Incident canvas</title>',
  `<style>${css}</style>`,
  '</head>',
  '<body>',
  '<div id="root"></div>',
  `<script type="module">${js}</script>`,
  '</body>',
  '</html>',
].join('\n');

// FR-002 / SC-003, asserted at BUILD time as well as in the drift test, so a bad
// bundle never reaches a committed artifact in the first place.
const externals = [
  [/\bsrc\s*=\s*["']https?:/i, 'an external script or image src'],
  [/\bhref\s*=\s*["']https?:/i, 'an external href'],
  [/@import\s+url\(\s*["']?https?:/i, 'an external CSS import'],
  [/\bfetch\s*\(/, 'a fetch call'],
  [/\bXMLHttpRequest\b/, 'an XMLHttpRequest'],
  [/\bnew\s+WebSocket\b/, 'a WebSocket'],
  [/\bnew\s+EventSource\b/, 'an EventSource'],
];
for (const [re, what] of externals) {
  if (re.test(html)) throw new Error(`build-mcp-app: the document contains ${what}. It must be self-contained (FR-002).`);
}

const KB = 1024;
const MAX_KB = 400;
const sizeKb = Math.ceil(Buffer.byteLength(html, 'utf8') / KB);
if (sizeKb > MAX_KB) {
  throw new Error(`build-mcp-app: the document is ${sizeKb} KB; the bound is ${MAX_KB} KB (SC-004).`);
}

const module = `// GENERATED FILE — DO NOT EDIT BY HAND.
//
// Landfall's MCP App: the incident canvas, rendered by this repository's own widget
// renderers (\`libs/warroom-ui\`), folded into one self-contained document.
//
// Regenerate with:
//
//     pnpm nx run warroom-ui:build-mcp-app
//
// core-api cannot compile TSX and its build copies no assets, so the document arrives
// as this module instead. \`libs/warroom-ui/test/mcp-app-drift.spec.ts\` asserts the
// committed copy is still self-contained and still within its size bound.
//
// Served by \`resources/read\` for \`ui://landfall/canvas.html\`. Its bytes deliberately
// never pass through the tool-result serializer.

/** One document. No external origin, no network, ${sizeKb} KB. */
export const MCP_APP_CANVAS_HTML = ${JSON.stringify(html)};

/** Size at generation time, in KB, for the drift test's bound. */
export const MCP_APP_CANVAS_KB = ${sizeKb};
`;

writeFileSync(out, module, 'utf8');
console.log(`build-mcp-app: wrote ${out} (${sizeKb} KB)`);
