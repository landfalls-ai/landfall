import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

// Second build config: bundles src/entry-prerender.tsx into ONE Node-loadable
// ESM file that scripts/prerender.mjs imports after the normal client build.
//
// Why a second Vite build, rather than the alternatives for loading TSX under
// plain `node`:
// - tsx/ts-node/a jiti-style loader: new npm dependencies, ruled out flat
//   (Constitution Principle I; this feature ships with zero new packages).
// - Node's own experimental type-stripping: does not resolve Vite-isms
//   (`import.meta.env`, `.svg`/`.css` imports), which App.tsx's import graph
//   is full of.
// - Pre-transpiling with the already-present `tsc`: same Vite-ism problem,
//   plus a parallel tsconfig to maintain.
// A Vite SSR build is the one option where the exact same plugin pipeline and
// env handling as the real client build produce the Node bundle, so asset
// URLs and inlined `import.meta.env` values in the prerendered HTML agree
// with the client bundle by construction. That agreement is what hydration
// correctness rests on.
//
// The output goes INSIDE dist (dist/.ssr) deliberately: the repo's gitignore
// covers dist/, and prerender.mjs deletes the directory when it finishes, so
// the bundle never reaches S3 (the deploy syncs dist/ after the whole build
// target, by which point .ssr is gone).
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      // Browser-only library, never exercised during prerendering — see the
      // stub's own header comment.
      'posthog-js': fileURLToPath(new URL('./src/prerender/posthog-stub.ts', import.meta.url)),
    },
  },
  build: {
    ssr: 'src/entry-prerender.tsx',
    outDir: 'dist/.ssr',
    // Must match the client build's setting (vite.config.ts, where the "why"
    // comment lives): both builds have to agree on every asset URL.
    assetsInlineLimit: 0,
    rollupOptions: {
      output: {
        // Explicit ESM with an .mjs name: this package has no `"type":
        // "module"`, so a plain .js file would be loaded as CJS by Node and
        // fail on the ESM output.
        format: 'es',
        entryFileNames: 'entry-prerender.mjs',
      },
    },
  },
});
