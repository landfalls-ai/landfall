// vite.mcp-app.config.ts — builds Landfall's MCP App (feature 20260921-160000).
//
// A second, standalone build of this library's own widget renderers into one page.
// `apps/edge/electron.vite.config.ts` is the precedent for bundling `@landfall/*`
// from TypeScript source outside `apps/web`, and the alias note below is copied from
// it because the trap is real and cost that feature a build failure.
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

const r = (p: string): string => resolve(__dirname, p);

/**
 * Which frame this run builds (specs/20261008-150000-edge-components FR-10). One frame
 * per run, because each document must be ONE inlined chunk (`inlineDynamicImports`),
 * which Rollup allows only for a single input. `scripts/build-mcp-app.mjs` runs this
 * config once per frame and folds each output into its own generated constant.
 */
const FRAMES: Record<string, string> = { canvas: 'index.html', incidents: 'incidents.html', room: 'room.html' };
const frame = process.env.MCP_APP_FRAME ?? 'canvas';
if (!FRAMES[frame]) throw new Error(`vite.mcp-app.config: unknown MCP_APP_FRAME "${frame}"`);

export default defineConfig({
  plugins: [react()],
  // The entry document lives beside the renderers it mounts, so the root is that
  // directory; Rollup refuses to emit an HTML asset whose name resolves outside root.
  root: r('../../libs/warroom-ui/src/mcp-app'),
  resolve: {
    // ⚠️ ARRAY FORM, AND ORDER MATTERS. The object form does PREFIX replacement, so a
    // single `'@landfall/widget-catalog'` entry would rewrite deep imports too and the
    // build dies on ENOTDIR. (Edge hit exactly this with its CSS imports.)
    //
    // The card path reaches exactly ONE `@landfall/*` package. The Edge config's longer
    // list exists for the panel's API hop, which a read-only renderer never takes.
    alias: [
      { find: '@landfall/warroom-ui/src', replacement: r('../../libs/warroom-ui/src') },
      { find: /^@landfall\/warroom-ui$/, replacement: r('../../libs/warroom-ui/src/index.ts') },
      { find: '@landfall/widget-catalog/src', replacement: r('../../libs/widget-catalog/src') },
      { find: /^@landfall\/widget-catalog$/, replacement: r('../../libs/widget-catalog/src/index.ts') },
    ],
    // One React instance, or hooks throw at runtime inside the frame.
    dedupe: ['react', 'react-dom'],
  },
  build: {
    outDir: r(`dist/mcp-app/${frame}`),
    emptyOutDir: true,
    // FR-002: no external origin, at all. An 11.5 KB inline SVG in the design system
    // sits above Vite's 4096-byte default and would otherwise emit as a SEPARATE FILE,
    // which is exactly the guarantee this feature promises not to break. Zero means
    // every asset is inlined as a data URI or the build fails loudly.
    assetsInlineLimit: 0,
    cssCodeSplit: false,
    // Vite's module-preload polyfill calls `fetch()` on preloaded chunks. With one
    // inlined chunk there is nothing to preload, and a `fetch` in a document that
    // promises to make no network request is exactly the guarantee this feature
    // sells. The build-time assertion in `scripts/build-mcp-app.mjs` caught it.
    modulePreload: false,
    // One chunk, so the inliner has one script to fold in.
    rollupOptions: {
      input: r(`../../libs/warroom-ui/src/mcp-app/${FRAMES[frame]}`),
      output: { inlineDynamicImports: true, entryFileNames: 'app.js', assetFileNames: 'app.[ext]' },
    },
    // Loud rather than silent: the size assertion lives in the drift test, but a
    // runaway bundle should be visible here too.
    chunkSizeWarningLimit: 400,
  },
});
