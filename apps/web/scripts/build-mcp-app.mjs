// build-mcp-app.mjs — build each of Landfall's MCP App frames, fold each build into
// ONE document, and emit each document as a TypeScript module core-api can import
// (feature 20260921-160000; one constant per frame since
// specs/20261008-150000-edge-components, FR-10 and review finding 4).
//
// Why a generated module rather than an asset: core-api compiles with `lib: ["ES2023"]`
// and includes only `src/**/*.ts`, so it can neither compile TSX nor carry a copied
// asset through its webpack build. The repo already solves this shape once, in
// `libs/widget-catalog/src/widget-type-table.cjs`, for the same reason — a consumer
// that cannot import the source reads a generated snapshot of it instead.
//
// Why one vite run per frame: each document must be one inlined chunk, and Rollup's
// `inlineDynamicImports` allows only a single input. So this script runs
// `vite build --config vite.mcp-app.config.ts` once per frame with `MCP_APP_FRAME` set,
// and the inliner stays small because the Vite config does the work: one entry chunk,
// one stylesheet, every asset already a data URI (`assetsInlineLimit: 0`).
//
// Usage: `node scripts/build-mcp-app.mjs` builds every frame. `--no-vite` folds the
// existing `dist/mcp-app/<frame>/` outputs without rebuilding them.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const webRoot = join(here, '..');

// `libs/warroom-ui` deliberately owns no build tooling (its package points `main` at
// TypeScript source and it is consumed from source by both hosts), and `apps/edge`
// sets the same precedent by bundling that library from its own config rather than
// asking the library to build itself. So the bundler runs from `apps/web`.
const distRoot = join(webRoot, 'dist', 'mcp-app');
const outDir = join(webRoot, '..', 'core-api', 'src', 'mcp-gateway');

/** Every frame: its build name, its URI, the constant it becomes, and its page title. */
const FRAMES = [
  { frame: 'canvas', uri: 'ui://landfall/canvas.html', constant: 'MCP_APP_CANVAS', title: 'Incident canvas', what: 'the incident canvas, rendered by this repository\'s own widget renderers' },
  { frame: 'incidents', uri: 'ui://landfall/incidents.html', constant: 'MCP_APP_INCIDENTS', title: 'Open incidents', what: 'the incident switchboard drawn for `list_incidents`' },
  { frame: 'room', uri: 'ui://landfall/room.html', constant: 'MCP_APP_ROOM', title: 'War room', what: 'the room card drawn for `get_room`' },
];

const KB = 1024;
// SC-004 of specs/20260921-160000-mcp-apps-server, revised to 450 KB by
// specs/20261018-ui-overhaul: every card's tips and menus now use the shared,
// keyboard- and touch-reachable overlay layer (Radix tooltip and popover), which
// took the canvas frame from about 320 KB to 410 KB. The typefaces stay out.
const MAX_KB = 450;

// FR-002 / SC-003, asserted at BUILD time as well as in the drift test, so a bad
// bundle never reaches a committed artifact in the first place.
const EXTERNALS = [
  [/\bsrc\s*=\s*["']https?:/i, 'an external script or image src'],
  [/\bhref\s*=\s*["']https?:/i, 'an external href'],
  [/@import\s+url\(\s*["']?https?:/i, 'an external CSS import'],
  [/\bfetch\s*\(/, 'a fetch call'],
  [/\bXMLHttpRequest\b/, 'an XMLHttpRequest'],
  [/\bnew\s+WebSocket\b/, 'a WebSocket'],
  [/\bnew\s+EventSource\b/, 'an EventSource'],
];

const skipVite = process.argv.includes('--no-vite');

for (const f of FRAMES) {
  if (!skipVite) {
    execFileSync('pnpm', ['exec', 'vite', 'build', '--config', 'vite.mcp-app.config.ts'], {
      cwd: webRoot,
      stdio: 'inherit',
      env: { ...process.env, MCP_APP_FRAME: f.frame },
    });
  }

  const dist = join(distRoot, f.frame);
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
    `<title>${f.title}</title>`,
    `<style>${css}</style>`,
    '</head>',
    '<body>',
    '<div id="root"></div>',
    `<script type="module">${js}</script>`,
    '</body>',
    '</html>',
  ].join('\n');

  for (const [re, what] of EXTERNALS) {
    if (re.test(html)) throw new Error(`build-mcp-app: ${f.frame} contains ${what}. It must be self-contained (FR-002).`);
  }

  const sizeKb = Math.ceil(Buffer.byteLength(html, 'utf8') / KB);
  if (sizeKb > MAX_KB) {
    throw new Error(`build-mcp-app: ${f.frame} is ${sizeKb} KB; the bound is ${MAX_KB} KB (SC-004).`);
  }

  const module = `// GENERATED FILE — DO NOT EDIT BY HAND.
//
// Landfall's MCP App: ${f.what}, built from \`libs/warroom-ui\` and folded into one
// self-contained document.
//
// Regenerate every frame with:
//
//     pnpm nx run web:build-mcp-app
//
// core-api cannot compile TSX and its build copies no assets, so the document arrives
// as this module instead. \`apps/core-api/test/mcp-app-document.spec.ts\` asserts the
// committed copy is still self-contained and still within its size bound.
//
// Served by \`resources/read\` for \`${f.uri}\`, and for no other URI. Its bytes
// deliberately never pass through the tool-result serializer.

/** One document. No external origin, no network, ${sizeKb} KB. */
export const ${f.constant}_HTML = ${JSON.stringify(html)};

/** Size at generation time, in KB, for the drift test's bound. */
export const ${f.constant}_KB = ${sizeKb};
`;

  const out = join(outDir, `mcp-app-${f.frame}.generated.ts`);
  writeFileSync(out, module, 'utf8');
  console.log(`build-mcp-app: wrote ${out} (${sizeKb} KB)`);
}
