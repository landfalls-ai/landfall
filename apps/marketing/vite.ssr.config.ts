import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

// Second build config: bundles src/entry-prerender.tsx into ONE Node-loadable
// ESM file that scripts/prerender.mjs imports after the normal client build.
// Mirrors apps/docs/vite.ssr.config.ts, whose header carries the full rationale
// for why a second Vite build is how TSX gets loaded under plain `node`. Short
// version: every alternative (tsx/ts-node/jiti, Node's experimental type
// stripping, pre-transpiling with tsc) either adds an npm dependency, which
// Constitution Principle I rules out, or cannot resolve the Vite-isms this
// import graph is full of (`import.meta.env`, `.svg` and `.css` imports).
// A Vite SSR build is the one option where the same plugin pipeline and env
// handling as the real client build produce the Node bundle, so asset URLs and
// inlined env values agree with the client bundle by construction. That
// agreement is exactly what hydration correctness rests on.
//
// Output goes inside dist (dist/.ssr) deliberately: the repo's gitignore covers
// dist/, and prerender.mjs deletes the directory when it finishes, so the
// bundle never reaches S3.
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      // Browser-only library, never exercised during prerendering. See the
      // stub's own header comment.
      'posthog-js': fileURLToPath(new URL('./src/prerender/posthog-stub.ts', import.meta.url)),
    },
  },
  build: {
    ssr: 'src/entry-prerender.tsx',
    outDir: 'dist/.ssr',
    // Must match the client build's setting (vite.config.ts, where the "why"
    // comment lives). Both builds have to agree on every asset URL, or an
    // `<img src>` that one build inlined as a data URI and the other emitted as
    // a file is a hydration mismatch on that element.
    assetsInlineLimit: 0,
    rollupOptions: {
      output: {
        // Explicit ESM with an .mjs name: this package has no `"type": "module"`,
        // so a plain .js file would be loaded as CJS by Node and fail on the ESM
        // output.
        format: 'es',
        entryFileNames: 'entry-prerender.mjs',
      },
    },
  },
});
